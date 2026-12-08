import AdmZip from "adm-zip";
import { createWriteStream } from "node:fs";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, isAbsolute, join, normalize, resolve, sep } from "node:path";
import type { ScanProduct, ScanTarget } from "@procli/shared/scan-target";
import {
  normalizeScanTarget,
  resolveTargetPathInsideRoot,
} from "@procli/shared/scan-target";
import {
  ProcliScanError,
  createCorrelationId,
  type ScanErrorCode,
} from "@procli/shared/scan-errors";

function parseGithubRepoUrl(repoUrl: string): { owner: string; repo: string } {
  const normalized = repoUrl.trim().replace(/\.git$/, "");

  const match = normalized.match(/^https:\/\/github\.com\/([^/]+)\/([^/]+)$/);

  if (!match) {
    throw new Error("Dashboard scans currently require a GitHub repository URL.");
  }

  return {
    owner: match[1],
    repo: match[2],
  };
}

async function downloadGithubZip(input: {
  repoUrl: string;
  commitSha: string;
  githubToken?: string;
  targetZipPath: string;
  correlationId: string;
}): Promise<number> {
  const { owner, repo } = parseGithubRepoUrl(input.repoUrl);
  const maxArchiveBytes = readPositiveIntegerEnv(
    "PROCLI_SCAN_MAX_ARCHIVE_BYTES",
    250 * 1024 * 1024,
  );

  const url = `https://api.github.com/repos/${owner}/${repo}/zipball/${encodeURIComponent(input.commitSha)}`;

  const headers: Record<string, string> = {
    "accept": "application/vnd.github+json",
    "user-agent": "procli-dashboard-engine",
  };

  if (input.githubToken) {
    headers.authorization = `Bearer ${input.githubToken}`;
  }

  const response = await fetch(url, {
    headers,
    redirect: "follow",
  });

  if (!response.ok) {
    // GitHub throttles unauthenticated requests to ~60/hour and returns 403
    // (rate limit) or 429 once exhausted. Surface an actionable message so the
    // failure is not mistaken for a generic outage.
    const rateLimited = response.status === 403 || response.status === 429;
    const rateLimitRemainingZero =
      response.headers.get("x-ratelimit-remaining") === "0";

    if (rateLimited && (rateLimitRemainingZero || !input.githubToken)) {
      throw scanError({
        code: "RATE_LIMITED",
        correlationId: input.correlationId,
        stage: "FETCHING_REPOSITORY",
        retryable: true,
        userMessage:
          "GitHub is rate-limiting repository downloads. Retry later or check the connected GitHub installation.",
        safeDetails: { owner, repo },
        statusCode: 429,
      });
    }

    throw scanError({
      code: response.status === 404 ? "REPOSITORY_NOT_FOUND" : "REPOSITORY_FETCH_FAILED",
      correlationId: input.correlationId,
      stage: "FETCHING_REPOSITORY",
      retryable: response.status >= 500,
      userMessage:
        response.status === 404
          ? "The selected repository or branch could not be downloaded from GitHub."
          : "Procli could not fetch the repository from GitHub. Retry the scan if repository access is still valid.",
      technicalMessage: `GitHub zipball download failed with status ${response.status}.`,
      safeDetails: { owner, repo, status: response.status },
      statusCode: response.status === 404 ? 404 : 502,
    });
  }

  if (!response.body) {
    throw scanError({
      code: "REPOSITORY_FETCH_FAILED",
      correlationId: input.correlationId,
      stage: "FETCHING_REPOSITORY",
      retryable: true,
      userMessage: "GitHub did not return a repository archive body. Retry the scan.",
      statusCode: 502,
    });
  }

  let downloadedBytes = 0;
  const writer = createWriteStream(input.targetZipPath, { flags: "wx" });
  const finished = new Promise<void>((resolveWriter, rejectWriter) => {
    writer.once("finish", resolveWriter);
    writer.once("error", rejectWriter);
  });

  try {
    for await (const chunk of response.body as unknown as AsyncIterable<Uint8Array>) {
      downloadedBytes += chunk.byteLength;
      if (downloadedBytes > maxArchiveBytes) {
        writer.destroy();
        throw scanError({
          code: "REPOSITORY_TOO_LARGE",
          correlationId: input.correlationId,
          stage: "FETCHING_REPOSITORY",
          retryable: false,
          userMessage:
            "This repository archive is larger than the current scan limit. Select a specific folder and try again.",
          safeDetails: { maxArchiveBytes },
          statusCode: 413,
        });
      }

      if (!writer.write(chunk)) {
        await new Promise<void>((resolveWriter) => writer.once("drain", resolveWriter));
      }
    }
  } finally {
    writer.end();
  }

  await finished;

  return downloadedBytes;
}

async function githubJson<T>(input: {
  path: string;
  githubToken?: string;
  correlationId: string;
}): Promise<T> {
  const headers: Record<string, string> = {
    accept: "application/vnd.github+json",
    "user-agent": "procli-dashboard-engine",
  };

  if (input.githubToken) {
    headers.authorization = `Bearer ${input.githubToken}`;
  }

  const response = await fetch(`https://api.github.com${input.path}`, {
    headers,
  });

  if (!response.ok) {
    throw scanError({
      code: response.status === 404 ? "BRANCH_NOT_FOUND" : "BRANCH_FETCH_FAILED",
      correlationId: input.correlationId,
      stage: "PREPARING",
      retryable: response.status >= 500 || response.status === 429,
      userMessage:
        response.status === 404
          ? "The selected branch no longer exists. Refresh branches and choose another branch."
          : "Procli could not verify the selected branch on GitHub. Retry the scan.",
      technicalMessage: `GitHub API failed ${response.status} for ${input.path}.`,
      safeDetails: { status: response.status },
      statusCode: response.status === 404 ? 404 : 502,
    });
  }

  return response.json() as Promise<T>;
}

async function resolveGithubCommit(input: {
  repoUrl: string;
  branch: string;
  githubToken?: string;
  correlationId: string;
}): Promise<string> {
  const { owner, repo } = parseGithubRepoUrl(input.repoUrl);
  const encodedBranch = encodeURIComponent(input.branch);
  const result = await githubJson<{ sha?: string }>({
    path: `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/commits/${encodedBranch}`,
    githubToken: input.githubToken,
    correlationId: input.correlationId,
  });

  if (!result.sha || !/^[a-f0-9]{40}$/i.test(result.sha)) {
    throw scanError({
      code: "BRANCH_FETCH_FAILED",
      correlationId: input.correlationId,
      stage: "PREPARING",
      retryable: true,
      userMessage: "GitHub returned an invalid commit for the selected branch. Retry the scan.",
      statusCode: 502,
    });
  }

  return result.sha;
}

async function extractArchiveSafely(input: {
  zipPath: string;
  rootPath: string;
  correlationId: string;
}): Promise<{
  extractedFiles: number;
  extractedBytes: number;
}> {
  const maxExtractedBytes = readPositiveIntegerEnv(
    "PROCLI_SCAN_MAX_EXTRACTED_BYTES",
    750 * 1024 * 1024,
  );
  const maxExtractedFiles = readPositiveIntegerEnv("PROCLI_SCAN_MAX_EXTRACTED_FILES", 75000);
  const maxCompressionRatio = readPositiveIntegerEnv("PROCLI_SCAN_MAX_COMPRESSION_RATIO", 80);
  let extractedFiles = 0;
  let extractedBytes = 0;

  try {
    const zip = new AdmZip(input.zipPath);
    const entries = zip.getEntries();

    for (const entry of entries) {
      const normalizedEntryName = entry.entryName.replace(/\\/g, "/");
      if (entry.isDirectory) continue;

      const stripped = stripArchiveRoot(normalizedEntryName);
      if (!stripped) continue;

      const normalized = normalize(stripped).replace(/\\/g, "/");
      if (
        normalized.includes("\0") ||
        normalized === "." ||
        normalized === ".." ||
        normalized.startsWith("../") ||
        normalized.includes("/../") ||
        isAbsolute(normalized)
      ) {
        throw new Error(`Unsafe archive entry: ${normalizedEntryName}`);
      }

      const targetPath = resolve(input.rootPath, normalized);
      const relativeToRoot = targetPath.startsWith(input.rootPath + sep);
      if (!relativeToRoot) {
        throw new Error(`Archive entry escapes root: ${normalizedEntryName}`);
      }

      const uncompressedSize = Number(entry.header.size ?? 0);
      const compressedSize = Math.max(1, Number(entry.header.compressedSize ?? 1));
      if (uncompressedSize > compressedSize * maxCompressionRatio) {
        throw new Error(`Archive entry compression ratio is too high: ${normalizedEntryName}`);
      }

      extractedFiles += 1;
      extractedBytes += uncompressedSize;
      if (extractedFiles > maxExtractedFiles) {
        throw scanError({
          code: "TOO_MANY_FILES",
          correlationId: input.correlationId,
          stage: "FETCHING_REPOSITORY",
          retryable: false,
          userMessage:
            "This repository has more files than the current scan limit. Select a specific folder and try again.",
          safeDetails: { maxExtractedFiles },
          statusCode: 413,
        });
      }

      if (extractedBytes > maxExtractedBytes) {
        throw scanError({
          code: "REPOSITORY_TOO_LARGE",
          correlationId: input.correlationId,
          stage: "FETCHING_REPOSITORY",
          retryable: false,
          userMessage:
            "This repository is larger than the current scan limit. Select a specific folder and try again.",
          safeDetails: { maxExtractedBytes },
          statusCode: 413,
        });
      }

      await mkdir(dirname(targetPath), { recursive: true });
      await writeFile(targetPath, entry.getData());
    }
  } catch (error) {
    if (error instanceof ProcliScanError) {
      throw error;
    }

    throw scanError({
      code: "ARCHIVE_EXTRACTION_FAILED",
      correlationId: input.correlationId,
      stage: "FETCHING_REPOSITORY",
      retryable: false,
      userMessage:
        "Procli could not safely extract the selected repository archive. Retry with a smaller folder or contact support.",
      technicalMessage: error instanceof Error ? error.message : String(error),
      statusCode: 422,
    });
  }

  return { extractedFiles, extractedBytes };
}

function stripArchiveRoot(entryName: string): string {
  const parts = entryName.split("/").filter(Boolean);
  if (parts.length <= 1) return "";
  return parts.slice(1).join("/");
}

function readPositiveIntegerEnv(name: string, fallback: number): number {
  const raw = process.env[name];
  const parsed = raw ? Number(raw) : NaN;
  return Number.isFinite(parsed) && parsed > 0 ? Math.floor(parsed) : fallback;
}

function scanError(input: {
  code: ScanErrorCode;
  correlationId: string;
  stage: "PREPARING" | "FETCHING_REPOSITORY";
  retryable: boolean;
  userMessage: string;
  technicalMessage?: string;
  safeDetails?: Record<string, unknown>;
  statusCode: number;
}): ProcliScanError {
  return new ProcliScanError(
    {
      code: input.code,
      userMessage: input.userMessage,
      technicalMessage: input.technicalMessage,
      stage: input.stage,
      retryable: input.retryable,
      correlationId: input.correlationId,
      safeDetails: input.safeDetails,
    },
    input.statusCode,
  );
}

export async function checkoutRepository(input: {
  repoUrl: string;
  branch?: string;
  githubToken?: string;
  target?: ScanTarget;
  product?: ScanProduct;
  correlationId?: string;
}): Promise<{
  rootPath: string;
  selectedPath: string;
  target: ScanTarget;
  commitSha: string;
  extractedFiles: number;
  extractedBytes: number;
  cleanup: () => Promise<void>;
}> {
  const correlationId = input.correlationId ?? createCorrelationId("checkout");
  const rootPath = await mkdtemp(join(tmpdir(), "procli-dashboard-repo-"));

  try {
    const target = normalizeScanTarget({
      ...input.target,
      branch: input.target?.branch ?? input.branch,
      defaultBranch: input.branch ?? "main",
    });
    const commitSha = await resolveGithubCommit({
      repoUrl: input.repoUrl,
      branch: target.branch,
      githubToken: input.githubToken,
      correlationId,
    });
    const zipPath = join(rootPath, "repo.zip");

    await downloadGithubZip({
      repoUrl: input.repoUrl,
      commitSha,
      githubToken: input.githubToken,
      targetZipPath: zipPath,
      correlationId,
    });

    const extraction = await extractArchiveSafely({
      zipPath,
      rootPath,
      correlationId,
    });

    await rm(zipPath, { force: true });

    const selectedPath = await resolveTargetPathInsideRoot({
      rootPath,
      target,
      product: input.product ?? "quality",
    });

    return {
      rootPath,
      selectedPath,
      target: {
        ...target,
        commitSha,
      },
      commitSha,
      extractedFiles: extraction.extractedFiles,
      extractedBytes: extraction.extractedBytes,
      cleanup: () => rm(rootPath, { recursive: true, force: true }),
    };
  } catch (error) {
    await rm(rootPath, { recursive: true, force: true });
    throw error;
  }
}
