/**
 * What the application needs from a source provider, and nothing about how it
 * gets it.
 *
 * The gateway is the only thing that knows GitHub exists. Everything above it
 * works in terms of "list the repositories this grant covers" and "read the
 * source at this commit", which is what makes adding GitLab a new adapter
 * rather than a second copy of the connection flow.
 *
 * The adapter also owns translation of failure. It is the only layer that can
 * tell a rate limit from a revoked installation from an unparseable signing
 * key, so it raises `RepositoryConnectionError` with a code already chosen —
 * the application never re-guesses a cause from an HTTP status it cannot see.
 */
import type {
  RepositoryConnectionErrorCode,
  RepositoryProvider,
  RepositoryUnavailability,
} from "@procli/contracts";

export interface RepositoryActor {
  readonly tenantId: string;
  readonly userId: string;
  readonly correlationId: string;
}

/** A named, renderable failure. Carries its own advice about retrying. */
export class RepositoryConnectionError extends Error {
  readonly code: RepositoryConnectionErrorCode;
  readonly retryable: boolean;
  /** Detail for logs. Never rendered — it can name repositories and orgs. */
  readonly technicalMessage: string | undefined;

  constructor(input: {
    code: RepositoryConnectionErrorCode;
    message: string;
    retryable: boolean;
    technicalMessage?: string;
  }) {
    super(input.message);
    this.name = "RepositoryConnectionError";
    this.code = input.code;
    this.retryable = input.retryable;
    this.technicalMessage = input.technicalMessage;
  }

  toUnavailability(correlationId?: string): RepositoryUnavailability {
    return {
      code: this.code,
      message: this.message,
      retryable: this.retryable,
      correlationId,
      occurredAt: new Date().toISOString(),
    };
  }
}

/**
 * Turns anything thrown into a named failure.
 *
 * The fallback deliberately says the cause could not be determined rather than
 * picking the most likely one. A wrong specific answer sends someone to fix
 * something that was never broken, which costs more than an honest "unknown".
 */
export function toRepositoryConnectionError(error: unknown): RepositoryConnectionError {
  if (error instanceof RepositoryConnectionError) return error;

  return new RepositoryConnectionError({
    code: "CONNECTION_FAILED",
    message:
      "Procli could not complete this request, and could not determine why. " +
      "Nothing was changed — try again, and contact support if it persists.",
    retryable: true,
    technicalMessage: error instanceof Error ? error.message : String(error),
  });
}

export interface ProviderInstallationDetails {
  readonly installationId: string;
  readonly accountLogin: string;
  readonly accountType: "User" | "Organization" | "Unknown";
  readonly repositorySelection: "all" | "selected";
}

export interface ProviderRepositoryDetails {
  readonly externalId: string;
  readonly owner: string;
  readonly name: string;
  readonly fullName: string;
  readonly defaultBranch: string;
  readonly visibility: "private" | "internal" | "public";
  readonly pushedAt: string | null;
}

export interface ProviderCommitDetails {
  readonly sha: string;
  readonly message: string;
  readonly authorName: string | null;
  readonly authoredAt: string;
}

export interface ProviderSourceFile {
  readonly path: string;
  readonly content: string;
}

export interface ProviderSourceSnapshot {
  readonly files: readonly ProviderSourceFile[];
  /** Paths present but not read: binaries, generated output, oversized files. */
  readonly skippedCount: number;
  /** True when a cap stopped the read before the archive was exhausted. */
  readonly truncated: boolean;
}

export interface RepositoryProviderGateway {
  readonly provider: RepositoryProvider;
  /** False when this deployment holds no usable credentials for the provider. */
  isConfigured(): boolean;
  /** Where to send a browser to grant access. Null when unconfigured. */
  installUrl(): string | null;
  /** Where to change one installation's repository selection. */
  manageUrl(installationId: string): string | null;
  readInstallation(installationId: string): Promise<ProviderInstallationDetails>;
  listRepositories(installationId: string): Promise<ProviderRepositoryDetails[]>;
  /** The commit a branch points at right now. A snapshot is taken of this. */
  resolveCommit(input: {
    installationId: string;
    owner: string;
    repo: string;
    ref: string;
  }): Promise<ProviderCommitDetails>;
  readSource(input: {
    installationId: string;
    owner: string;
    repo: string;
    commitSha: string;
  }): Promise<ProviderSourceSnapshot>;
}
