import { GitHubNotConfiguredError } from './github-errors';

/**
 * What this deployment knows about its GitHub App.
 *
 * Read once per call rather than captured at module load, so a process that
 * gains credentials from a secret refresh does not need restarting, and tests
 * can set the environment per case.
 */
export interface GitHubAppConfig {
  /** The App's URL slug. Needed to build the install link. */
  readonly appSlug: string;
  readonly appId: string;
  readonly hasPrivateKey: boolean;
  /** True only when an installation token can actually be minted. */
  readonly isConfigured: boolean;
}

export function readGitHubAppConfig(): GitHubAppConfig {
  const appSlug = (process.env.GITHUB_APP_SLUG ?? '').trim();
  const appId = (process.env.GITHUB_APP_ID ?? '').trim();
  const hasPrivateKey = Boolean(
    process.env.GITHUB_APP_PRIVATE_KEY?.trim() ||
      process.env.GITHUB_APP_PRIVATE_KEY_BASE64?.trim(),
  );

  return {
    appSlug,
    appId,
    hasPrivateKey,
    isConfigured: Boolean(appSlug && appId && hasPrivateKey),
  };
}

export function requireGitHubAppConfig(): GitHubAppConfig {
  const config = readGitHubAppConfig();

  if (!config.isConfigured) {
    throw new GitHubNotConfiguredError(
      'This deployment has no usable GitHub App credentials (slug, app id and private key).',
    );
  }

  return config;
}

/**
 * Where to send a browser to install the App, or to change which repositories
 * an existing installation shares.
 *
 * `installations/new`, not `installations/select_target`.
 *
 * This used to use `select_target`, on the reasoning that it handles both a
 * first install and a returning user picking a different account with one link.
 * It does — but `new` is the entry point GitHub documents as carrying a `state`
 * parameter through to the setup URL, and the whole handshake depends on that
 * value coming back. `select_target` is the account picker GitHub's own Install
 * button links to; it is not documented to preserve arbitrary query parameters,
 * and a `state` that does not survive the round trip is indistinguishable, at
 * the callback, from a forged installation id — so it is refused, and connecting
 * a repository fails with INSTALL_HANDSHAKE_INVALID no matter how many times it
 * is retried.
 *
 * `new` handles the returning user too: GitHub sends an account that already
 * has the App installed to its configuration page rather than erroring.
 */
export function gitHubAppInstallUrl(): string | null {
  const { appSlug } = readGitHubAppConfig();
  return appSlug ? `https://github.com/apps/${appSlug}/installations/new` : null;
}

/** Where to change one existing installation's repository selection. */
export function gitHubInstallationManageUrl(installationId: string): string | null {
  const { appSlug } = readGitHubAppConfig();
  if (!appSlug) return null;

  // GitHub resolves this to the right owner (user or org) settings page itself,
  // so the caller does not have to know which of the two it is.
  return `https://github.com/settings/installations/${encodeURIComponent(installationId)}`;
}
