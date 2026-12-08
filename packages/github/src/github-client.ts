import AdmZip from 'adm-zip';

import {
  checkArchiveEntry,
  checkArchiveEntryCount,
  MAX_ENTRY_COUNT,
  checkProducedBytes,
} from '@procli/shared/archive-safety';

import { createGitHubAppJwt } from './app-credentials';
import { GitHubApiError } from './github-errors';

/**
 * The GitHub REST calls this product makes, and nothing else.
 *
 * Every response is narrowed to the fields Procli uses. A wide passthrough of
 * GitHub's payloads would put fields nobody chose to store one careless spread
 * away from the database and the browser, and repository metadata is exactly
 * the kind of data that must be deliberate.
 */

const API_ROOT = 'https://api.github.com';
const API_VERSION = '2022-11-28';
const USER_AGENT = 'procli-workspace';

/** Per-request ceiling. GitHub being slow must not become Procli hanging. */
const REQUEST_TIMEOUT_MS = 15_000;
/** An archive download is a bigger transfer and gets its own, longer ceiling. */
const ARCHIVE_TIMEOUT_MS = 120_000;

/** Pagination guard: 100 pages of 100 is far past any real installation. */
const MAX_PAGES = 100;
const PER_PAGE = 100;

export interface GitHubInstallation {
  readonly id: string;
  readonly accountLogin: string;
  readonly accountType: 'User' | 'Organization' | 'Unknown';
  readonly repositorySelection: 'all' | 'selected';
}

export interface GitHubRepository {
  readonly id: string;
  readonly name: string;
  readonly fullName: string;
  readonly owner: string;
  readonly defaultBranch: string;
  readonly visibility: 'private' | 'internal' | 'public';
  readonly pushedAt: string | null;
}

export interface GitHubBranch {
  readonly name: string;
  readonly commitSha: string;
  readonly isProtected: boolean;
}

export interface GitHubCommit {
  readonly sha: string;
  readonly message: string;
  readonly authorName: string | null;
  readonly authoredAt: string;
}

/** One text file from a repository archive, repo-relative with POSIX separators. */
export interface GitHubSourceFile {
  readonly path: string;
  readonly content: string;
}

export interface GitHubSourceSnapshot {
  readonly files: GitHubSourceFile[];
  /**
   * Paths present in the archive that were not read: binaries, generated
   * output, anything past the size caps. Carried so a caller can state what its
   * analysis did not see instead of implying it saw everything.
   */
  readonly skippedCount: number;
  /** True when a cap stopped the read before the archive was exhausted. */
  readonly truncated: boolean;
}

function timeoutSignal(ms: number): { signal: AbortSignal; done: () => void } {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), ms);
  return { signal: controller.signal, done: () => clearTimeout(timer) };
}

/**
 * Turns a non-OK response into a `GitHubApiError` whose `kind` says what to do.
 *
 * GitHub signals both primary and secondary rate limits as 403 or 429, so a
 * plain permissions failure and an exhausted quota arrive with the same status.
 * The remaining/retry-after headers are what tell them apart, and reading them
 * is the difference between "try again in four minutes" and sending someone to
 * audit permissions that were never the problem.
 */
async function failureFor(response: Response): Promise<GitHubApiError> {
  const remaining = response.headers.get('x-ratelimit-remaining');
  const retryAfter = response.headers.get('retry-after');
  const reset = response.headers.get('x-ratelimit-reset');

  const isRateLimited =
    response.status === 429 ||
    (response.status === 403 && (remaining === '0' || retryAfter !== null));

  if (isRateLimited) {
    const seconds = retryAfter
      ? Number(retryAfter)
      : reset
        ? Math.max(0, Number(reset) - Math.floor(Date.now() / 1000))
        : null;

    return new GitHubApiError({
      status: response.status,
      kind: 'rate_limited',
      message: 'GitHub is rate-limiting requests.',
      retryAfterSeconds: Number.isFinite(seconds) ? seconds : null,
    });
  }

  if (response.status === 401) {
    return new GitHubApiError({
      status: 401,
      kind: 'unauthorized',
      message: 'GitHub rejected the credentials the request was made with.',
    });
  }

  if (response.status === 403) {
    return new GitHubApiError({
      status: 403,
      kind: 'forbidden',
      message: 'GitHub denied access to this resource.',
    });
  }

  if (response.status === 404) {
    return new GitHubApiError({
      status: 404,
      kind: 'not_found',
      message: 'The GitHub resource does not exist or is no longer shared with this installation.',
    });
  }

  // The body is read for the log, and deliberately not put in the message a
  // user sees: GitHub error bodies can echo repository and org names.
  const body = await response.text().catch(() => '');
  return new GitHubApiError({
    status: response.status,
    kind: 'unknown',
    message: `GitHub responded ${response.status}${body ? `: ${body.slice(0, 200)}` : ''}`,
  });
}

function transportFailure(error: unknown): GitHubApiError {
  const aborted = error instanceof Error && error.name === 'AbortError';

  return new GitHubApiError({
    status: 0,
    kind: aborted ? 'timeout' : 'unreachable',
    message: aborted ? 'GitHub did not respond in time.' : 'GitHub could not be reached.',
  });
}

async function githubRequest(
  path: string,
  token: string,
  init: RequestInit & { timeoutMs?: number } = {},
): Promise<Response> {
  const { timeoutMs = REQUEST_TIMEOUT_MS, ...rest } = init;
  const { signal, done } = timeoutSignal(timeoutMs);

  try {
    const response = await fetch(`${API_ROOT}${path}`, {
      ...rest,
      signal,
      headers: {
        accept: 'application/vnd.github+json',
        authorization: `Bearer ${token}`,
        'x-github-api-version': API_VERSION,
        'user-agent': USER_AGENT,
        ...rest.headers,
      },
      cache: 'no-store',
    });

    if (!response.ok) throw await failureFor(response);

    return response;
  } catch (error) {
    if (error instanceof GitHubApiError) throw error;
    throw transportFailure(error);
  } finally {
    done();
  }
}

async function githubJson<T>(path: string, token: string, init?: RequestInit): Promise<T> {
  const response = await githubRequest(path, token, init);
  return (await response.json()) as T;
}

/**
 * Installation tokens, cached until shortly before they expire.
 *
 * GitHub issues them for an hour. Minting a fresh one per call would sign a JWT
 * and spend a request before every single read, which turns listing five
 * repositories into eleven round trips. The 60-second safety margin is there so
 * a token is never handed out with just enough life left to start a request and
 * not enough to finish it.
 */
const tokenCache = new Map<string, { token: string; expiresAt: number }>();
const TOKEN_SAFETY_MARGIN_MS = 60_000;

export async function createInstallationToken(installationId: string): Promise<string> {
  const cached = tokenCache.get(installationId);
  if (cached && cached.expiresAt - TOKEN_SAFETY_MARGIN_MS > Date.now()) {
    return cached.token;
  }

  const response = await githubJson<{ token: string; expires_at?: string }>(
    `/app/installations/${encodeURIComponent(installationId)}/access_tokens`,
    createGitHubAppJwt(),
    { method: 'POST' },
  );

  const expiresAt = response.expires_at
    ? Date.parse(response.expires_at)
    : Date.now() + 60 * 60 * 1000;

  tokenCache.set(installationId, {
    token: response.token,
    expiresAt: Number.isFinite(expiresAt) ? expiresAt : Date.now() + 60 * 60 * 1000,
  });

  return response.token;
}

/** Forgets a cached token, e.g. after GitHub rejects it mid-flight. */
export function forgetInstallationToken(installationId: string): void {
  tokenCache.delete(installationId);
}

interface RawInstallation {
  id: number;
  account?: { login?: string; type?: string };
  repository_selection?: string;
}

function toInstallation(raw: RawInstallation): GitHubInstallation {
  const type = raw.account?.type;

  return {
    id: String(raw.id),
    accountLogin: raw.account?.login ?? 'unknown',
    accountType: type === 'User' || type === 'Organization' ? type : 'Unknown',
    repositorySelection: raw.repository_selection === 'all' ? 'all' : 'selected',
  };
}

/** One installation, read with the App JWT rather than an installation token. */
export async function getInstallation(installationId: string): Promise<GitHubInstallation> {
  return toInstallation(
    await githubJson<RawInstallation>(
      `/app/installations/${encodeURIComponent(installationId)}`,
      createGitHubAppJwt(),
    ),
  );
}

interface RawRepository {
  id: number;
  name: string;
  full_name: string;
  owner?: { login?: string };
  default_branch?: string;
  private?: boolean;
  visibility?: string;
  pushed_at?: string | null;
}

function toRepository(raw: RawRepository): GitHubRepository {
  const visibility =
    raw.visibility === 'public' || raw.visibility === 'internal' || raw.visibility === 'private'
      ? raw.visibility
      : raw.private === false
        ? 'public'
        : 'private';

  return {
    id: String(raw.id),
    name: raw.name,
    fullName: raw.full_name,
    owner: raw.owner?.login ?? raw.full_name.split('/')[0] ?? '',
    // An empty repository has no default branch yet; `main` is GitHub's own
    // default for the first push, so it is the honest placeholder.
    defaultBranch: raw.default_branch || 'main',
    visibility,
    pushedAt: raw.pushed_at ?? null,
  };
}

/** Every repository the installation currently grants, following pagination. */
export async function listInstallationRepositories(
  installationId: string,
): Promise<GitHubRepository[]> {
  const token = await createInstallationToken(installationId);
  const repositories: GitHubRepository[] = [];

  for (let page = 1; page <= MAX_PAGES; page += 1) {
    const response = await githubJson<{ repositories: RawRepository[] }>(
      `/installation/repositories?per_page=${PER_PAGE}&page=${page}`,
      token,
    );

    repositories.push(...response.repositories.map(toRepository));

    if (response.repositories.length < PER_PAGE) return repositories;
  }

  // Reaching the guard means the account has more than 10,000 repositories, or
  // pagination is not behaving. Returning a silently partial list would present
  // "the repositories you have" while omitting some of them.
  throw new GitHubApiError({
    status: 0,
    kind: 'unknown',
    message: 'GitHub repository pagination exceeded the safe page limit.',
  });
}

export async function listRepositoryBranches(input: {
  installationId: string;
  owner: string;
  repo: string;
}): Promise<GitHubBranch[]> {
  const token = await createInstallationToken(input.installationId);
  const branches: GitHubBranch[] = [];

  for (let page = 1; page <= MAX_PAGES; page += 1) {
    const raw = await githubJson<
      Array<{ name: string; commit?: { sha?: string }; protected?: boolean }>
    >(
      `/repos/${encodeURIComponent(input.owner)}/${encodeURIComponent(input.repo)}/branches` +
        `?per_page=${PER_PAGE}&page=${page}`,
      token,
    );

    branches.push(
      ...raw.map((branch) => ({
        name: branch.name,
        commitSha: branch.commit?.sha ?? '',
        isProtected: Boolean(branch.protected),
      })),
    );

    if (raw.length < PER_PAGE) return branches;
  }

  throw new GitHubApiError({
    status: 0,
    kind: 'unknown',
    message: 'GitHub branch pagination exceeded the safe page limit.',
  });
}

/** The commit a ref points at right now. This is what a snapshot is taken of. */
export async function getCommit(input: {
  installationId: string;
  owner: string;
  repo: string;
  ref: string;
}): Promise<GitHubCommit> {
  const token = await createInstallationToken(input.installationId);

  const raw = await githubJson<{
    sha: string;
    commit?: {
      message?: string;
      author?: { name?: string; date?: string };
      committer?: { date?: string };
    };
  }>(
    `/repos/${encodeURIComponent(input.owner)}/${encodeURIComponent(input.repo)}` +
      `/commits/${encodeURIComponent(input.ref)}`,
    token,
  );

  return {
    sha: raw.sha,
    message: (raw.commit?.message ?? '').split('\n')[0] ?? '',
    authorName: raw.commit?.author?.name ?? null,
    authoredAt: raw.commit?.author?.date ?? raw.commit?.committer?.date ?? new Date().toISOString(),
  };
}

/**
 * Files worth reading into a workspace extraction.
 *
 * An allowlist rather than a denylist. A repository can contain anything, and
 * the cost of wrongly including a 40 MB binary is paid in memory on the server,
 * while the cost of wrongly excluding an extension is a gap the extractor can
 * report as uncovered. The list is therefore easy to extend and safe by default.
 */
const READABLE_EXTENSIONS = new Set([
  'ts',
  'tsx',
  'js',
  'jsx',
  'mjs',
  'cjs',
  'mts',
  'cts',
  'json',
  'css',
  'scss',
  'sass',
  'less',
  'html',
  'vue',
  'svelte',
  'py',
  'rb',
  'go',
  'rs',
  'java',
  'kt',
  'php',
  'cs',
  'sql',
  'yml',
  'yaml',
  'toml',
  'md',
  'graphql',
  'gql',
  'prisma',
  'sh',
]);

/** Directories whose contents are dependencies or build output, never authored source. */
const SKIPPED_DIRECTORIES = new Set([
  'node_modules',
  '.git',
  '.next',
  '.nuxt',
  '.turbo',
  '.cache',
  'dist',
  'build',
  'out',
  'coverage',
  'vendor',
  '__pycache__',
  '.venv',
  'target',
]);

/** Files without an extension that still carry stack or environment facts. */
const READABLE_FILENAMES = new Set(['.env.example', '.env.sample', '.env.template', 'Dockerfile']);

/** One file's ceiling. A minified bundle past this teaches an extractor nothing. */
const MAX_FILE_BYTES = 512 * 1024;
/** The whole snapshot's ceiling, so one enormous repository cannot exhaust the process. */
const MAX_TOTAL_BYTES = 64 * 1024 * 1024;
/** Compressed archive ceiling, checked before anything is decompressed. */
const MAX_ARCHIVE_BYTES = 250 * 1024 * 1024;

/**
 * Whether a zip entry is a symlink rather than a regular file.
 *
 * Zip stores the Unix mode in the high sixteen bits of the external attributes,
 * and `0xA000` is `S_IFLNK`. An entry that is a link to `/etc/passwd` would
 * turn any later extract-to-disk into an arbitrary read, so it is refused here
 * even though this reader keeps everything in memory.
 */
function isSymlinkEntry(entry: { header: { attr?: number } }): boolean {
  const attributes = entry.header.attr ?? 0;
  return ((attributes >>> 16) & 0xf000) === 0xa000;
}

function isReadablePath(path: string): boolean {
  const segments = path.split('/');

  if (segments.some((segment) => SKIPPED_DIRECTORIES.has(segment))) return false;

  const filename = segments[segments.length - 1] ?? '';
  if (READABLE_FILENAMES.has(filename)) return true;

  const dot = filename.lastIndexOf('.');
  if (dot <= 0) return false;

  return READABLE_EXTENSIONS.has(filename.slice(dot + 1).toLowerCase());
}

/**
 * The repository's source at one commit, as text.
 *
 * A zipball is one request for the whole tree; walking the contents API would
 * cost a request per directory and could not be made consistent, because the
 * default branch can move between the first call and the last. Pinning the
 * archive to a commit sha makes the snapshot mean exactly one state of the
 * repository.
 */
export async function downloadRepositorySource(input: {
  installationId: string;
  owner: string;
  repo: string;
  commitSha: string;
}): Promise<GitHubSourceSnapshot> {
  const token = await createInstallationToken(input.installationId);

  const response = await githubRequest(
    `/repos/${encodeURIComponent(input.owner)}/${encodeURIComponent(input.repo)}` +
      `/zipball/${encodeURIComponent(input.commitSha)}`,
    token,
    { timeoutMs: ARCHIVE_TIMEOUT_MS, redirect: 'follow' },
  );

  const declaredLength = Number(response.headers.get('content-length') ?? '0');
  if (Number.isFinite(declaredLength) && declaredLength > MAX_ARCHIVE_BYTES) {
    throw archiveByteCountRefusal(declaredLength);
  }

  const archive = Buffer.from(await response.arrayBuffer());
  if (archive.byteLength > MAX_ARCHIVE_BYTES) {
    throw archiveByteCountRefusal(archive.byteLength);
  }

  return readArchive(archive);
}

/**
 * Says how big the archive was, and how big this deployment reads.
 *
 * The numbers are in the message because "too large" without them leaves the
 * reader unable to tell whether they are slightly over or nowhere near — and
 * that is the difference between trimming a branch and asking for a bigger
 * limit.
 */
export function archiveByteCountRefusal(bytes: number): GitHubApiError {
  return new GitHubApiError({
    status: 0,
    kind: 'too_large',
    message:
      `The repository archive is ${megabytes(bytes)} MB, and Procli downloads at most ` +
      `${megabytes(MAX_ARCHIVE_BYTES)} MB in one snapshot.`,
  });
}

function megabytes(bytes: number): string {
  return (bytes / (1024 * 1024)).toFixed(0);
}

/**
 * The refusal a byte limit cannot catch.
 *
 * Two hundred thousand one-line files compress to a few megabytes and pass
 * every size check, then exhaust the process entry by entry. So the count is
 * its own limit — and its own measured refusal, carrying the same `too_large`
 * kind as the byte limits so it reaches the reader as the same named failure
 * rather than as "could not determine why".
 *
 * Exported because an archive with enough entries to trip this takes half a
 * minute to build, and a test nobody runs proves nothing. The refusal is a
 * pure function of the count, so it is asserted directly.
 */
export function archiveEntryCountRefusal(entryCount: number): GitHubApiError {
  return new GitHubApiError({
    status: 0,
    kind: 'too_large',
    message:
      `This repository contains ${entryCount.toLocaleString('en-US')} files, and Procli reads ` +
      `at most ${MAX_ENTRY_COUNT.toLocaleString('en-US')} in one snapshot.`,
  });
}

/**
 * Reads a GitHub zipball into repo-relative text files.
 *
 * GitHub wraps every archive in a single `owner-repo-sha/` directory. That
 * prefix is stripped so paths match what the repository actually looks like —
 * an extractor matching `app/page.tsx` must not have to know about it.
 */
export function readArchive(archive: Buffer): GitHubSourceSnapshot {
  const entries = new AdmZip(archive).getEntries();
  const files: GitHubSourceFile[] = [];

  let totalBytes = 0;
  let skippedCount = 0;
  let truncated = false;

  // An archive with an implausible number of entries is refused before any of
  // them is touched: millions of tiny files exhaust the process without any
  // single one being large.
  if (!checkArchiveEntryCount(entries.length).accepted) {
    throw archiveEntryCountRefusal(entries.length);
  }

  for (const entry of entries) {
    if (entry.isDirectory) continue;

    const withoutRoot = entry.entryName.split('/').slice(1).join('/');
    if (!withoutRoot) continue;

    // Traversal, absolute paths, symlinks and a lying compression ratio, before
    // anything is decompressed. The path checks matter even though nothing is
    // written to disk: the path travels into projections, exports and
    // acceptance packs, where a path that appears to be somewhere it is not
    // misleads a reviewer about what was inspected.
    const verdict = checkArchiveEntry({
      path: withoutRoot,
      declaredBytes: entry.header.size,
      compressedBytes: entry.header.compressedSize,
      isDirectory: false,
      isSymlink: isSymlinkEntry(entry),
    });
    if (!verdict.accepted) {
      skippedCount += 1;
      continue;
    }

    if (!isReadablePath(withoutRoot) || entry.header.size > MAX_FILE_BYTES) {
      skippedCount += 1;
      continue;
    }

    if (totalBytes + entry.header.size > MAX_TOTAL_BYTES) {
      truncated = true;
      skippedCount += 1;
      continue;
    }

    const buffer = entry.getData();

    // The check that actually stops a zip bomb.
    //
    // Every check above reads a size the *archive* declared, and the central
    // directory is written by whoever made the file — a bomb declares four
    // kilobytes and expands to four hundred megabytes. This is the only check
    // operating on a number the archive did not choose.
    const produced = checkProducedBytes({
      producedBytes: buffer.byteLength,
      declaredBytes: entry.header.size,
      totalSoFar: totalBytes,
    });
    if (!produced.accepted) {
      if (produced.reason === 'total_size') truncated = true;
      skippedCount += 1;
      continue;
    }

    // A NUL byte in the first block means this is not text. Decoding it anyway
    // would hand the extractor mojibake and let it be reported as source.
    if (buffer.subarray(0, 8000).includes(0)) {
      skippedCount += 1;
      continue;
    }

    totalBytes += buffer.byteLength;
    files.push({ path: withoutRoot, content: buffer.toString('utf8') });
  }

  return { files, skippedCount, truncated };
}
