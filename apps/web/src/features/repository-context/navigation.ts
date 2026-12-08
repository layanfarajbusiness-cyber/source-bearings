/**
 * Where repository connection lives.
 *
 * The repositories page is the entrance to the product: every workspace is
 * opened from it, and connecting a repository is what creates one.
 */
export const REPOSITORIES_NAV_QUESTION = 'Repositories';

export const REPOSITORIES_PAGE = {
  title: 'Your repositories',
  purpose: 'Open a workspace to trace routes, user journeys, and data flows back to source.',
  help: 'Choose which repositories the GitHub App can read when you install it.',
} as const;

export function repositoriesPath(): string {
  return '/understand/repositories';
}

/** Where the browser starts the GitHub install handshake. */
export function installStartPath(): string {
  return '/api/github/install';
}

/**
 * Where an action may send the reader back to, besides the repositories page.
 *
 * Only paths inside a workspace, and only as a path: an action that redirected
 * to whatever a form field said would be an open redirect.
 */
export function safeReturnPath(candidate: string | null | undefined): string | null {
  if (!candidate) return null;
  return /^\/understand\/workspace\/[^/?#\s]+(?:\/[a-z-]+)?$/.test(candidate) ? candidate : null;
}
