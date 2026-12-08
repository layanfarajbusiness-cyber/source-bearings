import {
  RepositoryConnectionError,
  type ProviderCommitDetails,
  type ProviderInstallationDetails,
  type ProviderRepositoryDetails,
  type ProviderSourceSnapshot,
  type RepositoryProviderGateway,
} from '@procli/application/repositories/repository-ports';

import {
  gitHubAppInstallUrl,
  gitHubInstallationManageUrl,
  readGitHubAppConfig,
} from './github-app-config';
import {
  createInstallationToken,
  downloadRepositorySource,
  forgetInstallationToken,
  getCommit,
  getInstallation,
  listInstallationRepositories,
} from './github-client';
import {
  GitHubApiError,
  GitHubCredentialsInvalidError,
  GitHubNotConfiguredError,
} from './github-errors';

/**
 * GitHub, expressed as the provider port.
 *
 * This is the only place in the system that knows GitHub exists, and the only
 * place that decides what a GitHub failure *means*. Every error leaves here as
 * a `RepositoryConnectionError` with its code already chosen, because the
 * information needed to choose — the HTTP status, the rate-limit headers, the
 * distinction between a request that failed and one that was never made — is
 * available here and nowhere above.
 */
export class GitHubRepositoryGateway implements RepositoryProviderGateway {
  readonly provider = 'github' as const;

  isConfigured(): boolean {
    return readGitHubAppConfig().isConfigured;
  }

  installUrl(): string | null {
    return gitHubAppInstallUrl();
  }

  manageUrl(installationId: string): string | null {
    return gitHubInstallationManageUrl(installationId);
  }

  async readInstallation(installationId: string): Promise<ProviderInstallationDetails> {
    return this.guard(installationId, async () => {
      const installation = await getInstallation(installationId);

      return {
        installationId: installation.id,
        accountLogin: installation.accountLogin,
        accountType: installation.accountType,
        repositorySelection: installation.repositorySelection,
      };
    });
  }

  async listRepositories(installationId: string): Promise<ProviderRepositoryDetails[]> {
    return this.guard(installationId, async () => {
      const repositories = await listInstallationRepositories(installationId);

      return repositories.map((repository) => ({
        externalId: repository.id,
        owner: repository.owner,
        name: repository.name,
        fullName: repository.fullName,
        defaultBranch: repository.defaultBranch,
        visibility: repository.visibility,
        pushedAt: repository.pushedAt,
      }));
    });
  }

  async resolveCommit(input: {
    installationId: string;
    owner: string;
    repo: string;
    ref: string;
  }): Promise<ProviderCommitDetails> {
    return this.guard(input.installationId, async () => {
      try {
        return await getCommit(input);
      } catch (error) {
        // A 404 on a ref is a missing branch, not a missing repository — the
        // repository was listed a moment ago. Saying "branch not found" sends
        // the reader to the branch picker instead of to GitHub's settings.
        if (error instanceof GitHubApiError && error.kind === 'not_found') {
          throw new RepositoryConnectionError({
            code: 'BRANCH_NOT_FOUND',
            message: `The branch "${input.ref}" does not exist in this repository.`,
            retryable: false,
          });
        }
        throw error;
      }
    });
  }

  async readSource(input: {
    installationId: string;
    owner: string;
    repo: string;
    commitSha: string;
  }): Promise<ProviderSourceSnapshot> {
    return this.guard(input.installationId, () => downloadRepositorySource(input));
  }

  /**
   * Runs a call and translates whatever it throws.
   *
   * A rejected token is also dropped from the cache here. Without that, a token
   * revoked mid-hour would keep being handed out until it expired, turning one
   * recoverable failure into an hour of them.
   */
  private async guard<T>(installationId: string, work: () => Promise<T>): Promise<T> {
    try {
      return await work();
    } catch (error) {
      if (error instanceof RepositoryConnectionError) throw error;

      if (error instanceof GitHubApiError && error.kind === 'unauthorized') {
        forgetInstallationToken(installationId);
      }

      throw translate(error);
    }
  }
}

function translate(error: unknown): RepositoryConnectionError {
  if (error instanceof GitHubNotConfiguredError) {
    return new RepositoryConnectionError({
      code: 'PROVIDER_NOT_CONFIGURED',
      message:
        'This deployment has no GitHub App configured. That is a Procli configuration problem, ' +
        'not something you can fix from here — contact support.',
      retryable: false,
      technicalMessage: error.message,
    });
  }

  if (error instanceof GitHubCredentialsInvalidError) {
    return new RepositoryConnectionError({
      code: 'PROVIDER_CREDENTIALS_INVALID',
      message:
        "GitHub rejected Procli's own app credentials. Nothing you change on GitHub will fix " +
        'this — contact support.',
      retryable: false,
      technicalMessage: error.message,
    });
  }

  if (error instanceof GitHubApiError) {
    switch (error.kind) {
      case 'rate_limited':
        return new RepositoryConnectionError({
          code: 'PROVIDER_RATE_LIMITED',
          message: retryAdvice(error.retryAfterSeconds),
          retryable: true,
          technicalMessage: error.message,
        });

      // GitHub answers a bad app JWT with 401. The credential in question is
      // ours, not the user's, so this is never reported as their permissions.
      case 'unauthorized':
        return new RepositoryConnectionError({
          code: 'PROVIDER_CREDENTIALS_INVALID',
          message:
            "GitHub rejected Procli's own app credentials. Nothing you change on GitHub will fix " +
            'this — contact support.',
          retryable: false,
          technicalMessage: error.message,
        });

      case 'forbidden':
        return new RepositoryConnectionError({
          code: 'PROVIDER_FORBIDDEN',
          message:
            'GitHub refused this request for the connected installation. Open "Manage repositories" ' +
            'and check the Procli app still has access.',
          retryable: false,
          technicalMessage: error.message,
        });

      case 'not_found':
        return new RepositoryConnectionError({
          code: 'INSTALLATION_MISSING_ON_PROVIDER',
          message:
            'The GitHub installation Procli has on record no longer exists. Reconnect GitHub to ' +
            'link it again.',
          retryable: false,
          technicalMessage: error.message,
        });

      case 'timeout':
        return new RepositoryConnectionError({
          code: 'PROVIDER_TIMEOUT',
          message: 'GitHub did not respond in time. Try again in a moment.',
          retryable: true,
          technicalMessage: error.message,
        });

      // A limit this deployment enforces, not a refusal from GitHub. Reported
      // as its own code so the page can name the size and offer the two things
      // that actually help, instead of asking for a retry that cannot work.
      case 'too_large':
        return new RepositoryConnectionError({
          code: 'REPOSITORY_TOO_LARGE',
          message:
            `${error.message} Run the workspace on a smaller branch, or contact support to have the ` +
            'limit raised for this workspace.',
          retryable: false,
          technicalMessage: error.message,
        });

      case 'unreachable':
        return new RepositoryConnectionError({
          code: 'PROVIDER_UNREACHABLE',
          message: 'GitHub could not be reached. Try again in a moment.',
          retryable: true,
          technicalMessage: error.message,
        });

      default:
        return new RepositoryConnectionError({
          code: 'CONNECTION_FAILED',
          message:
            'GitHub returned a response Procli did not expect. Nothing was changed — try again, ' +
            'and contact support if it persists.',
          retryable: true,
          technicalMessage: error.message,
        });
    }
  }

  return new RepositoryConnectionError({
    code: 'CONNECTION_FAILED',
    message:
      'Procli could not complete this request, and could not determine why. Nothing was changed — ' +
      'try again, and contact support if it persists.',
    retryable: true,
    technicalMessage: error instanceof Error ? error.message : String(error),
  });
}

/** Turns a reset window into advice, or says so when GitHub did not give one. */
function retryAdvice(retryAfterSeconds: number | null): string {
  if (retryAfterSeconds === null || !Number.isFinite(retryAfterSeconds)) {
    return 'GitHub is rate-limiting requests. Wait a few minutes, then try again.';
  }

  const minutes = Math.ceil(retryAfterSeconds / 60);

  return minutes <= 1
    ? 'GitHub is rate-limiting requests. Try again in about a minute.'
    : `GitHub is rate-limiting requests. Try again in about ${minutes} minutes.`;
}

/** Warms nothing and proves the credentials work, for a readiness check. */
export async function verifyGitHubAppCredentials(installationId: string): Promise<void> {
  await createInstallationToken(installationId);
}
