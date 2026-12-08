/**
 * A link from a piece of evidence to the code it points at.
 *
 * Pinned to the analysed commit, never to a branch. A branch link drifts: the
 * lines it highlights today are different lines next week, and the moment they
 * are, the evidence stops matching the claim it was cited for. Evidence that
 * silently rots is worse than no link, because nobody notices.
 *
 * Every part is escaped rather than concatenated. The repository name and the
 * file path arrive from a provider payload and travel through a database — a
 * URL built by joining them is a URL somebody else gets to shape. The origin
 * is a constant here for the same reason: whatever a repository claims to be
 * called, the link goes to github.com or it is not built.
 */

const GITHUB_ORIGIN = 'https://github.com';

export interface GitHubBlobLink {
  /** `owner/repo`, as the provider reports it. */
  readonly repository?: string;
  readonly commitSha?: string;
  readonly path: string;
  readonly startLine: number;
  readonly endLine: number;
}

/** Each path segment escaped, with the separators left as separators. */
function encodePath(path: string): string {
  return path
    .split('/')
    .filter((segment) => segment.length > 0)
    .map((segment) => encodeURIComponent(segment))
    .join('/');
}

/**
 * The deep link, or nothing.
 *
 * Undefined when the repository or the commit is unknown. A link missing
 * either would either not resolve or resolve to the wrong thing, and an
 * "Open in GitHub" action that lands somewhere unrelated is worse than an
 * action that is not offered.
 */
export function githubBlobUrl(link: GitHubBlobLink): string | undefined {
  const { repository, commitSha, path, startLine, endLine } = link;
  if (!repository || !commitSha || !path) return undefined;

  const [owner, name] = repository.split('/');
  if (!owner || !name) return undefined;

  const fragment =
    endLine > startLine ? `#L${String(startLine)}-L${String(endLine)}` : `#L${String(startLine)}`;

  return [
    GITHUB_ORIGIN,
    encodeURIComponent(owner),
    encodeURIComponent(name),
    'blob',
    encodeURIComponent(commitSha),
    encodePath(path),
  ].join('/') + fragment;
}
