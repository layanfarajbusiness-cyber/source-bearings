/**
 * A GitHub failure with enough shape to answer "what do I do now?".
 *
 * `kind` distinguishes the failure modes a caller can act on differently: wait
 * out a rate limit, re-authorize the installation, or escalate a signing key
 * that GitHub rejects. Collapsing these into one error is what forces a caller
 * to show one message for every GitHub problem, most of which will be wrong.
 */
export type GitHubFailureKind =
  | 'rate_limited'
  | 'unauthorized'
  | 'forbidden'
  | 'not_found'
  | 'timeout'
  | 'unreachable'
  /**
   * The response was well-formed and simply too big for this deployment to
   * read. Not an error GitHub reported — a limit Procli enforces — but it
   * arrives on the same path, and collapsing it into `unknown` is what turns
   * "this repository is too large" into "could not determine why".
   */
  | 'too_large'
  | 'unknown';

export class GitHubApiError extends Error {
  readonly status: number;
  readonly kind: GitHubFailureKind;
  /** Seconds until the limit resets, when GitHub said. */
  readonly retryAfterSeconds: number | null;

  constructor(input: {
    status: number;
    kind: GitHubFailureKind;
    message: string;
    retryAfterSeconds?: number | null;
  }) {
    super(input.message);
    this.name = 'GitHubApiError';
    this.status = input.status;
    this.kind = input.kind;
    this.retryAfterSeconds = input.retryAfterSeconds ?? null;
  }
}

/** Raised before any request is made, when the deployment has no App credentials. */
export class GitHubNotConfiguredError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'GitHubNotConfiguredError';
  }
}

/**
 * Raised when the App id and private key are present but unusable — a truncated
 * key, the wrong app's key, a base64 blob that decodes to nothing. It never
 * reaches GitHub, so there is no HTTP status to classify it by, and it must not
 * be reported as "GitHub is down".
 */
export class GitHubCredentialsInvalidError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'GitHubCredentialsInvalidError';
  }
}
