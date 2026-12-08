import type {
  RepositoryConnectionErrorCode,
  WorkspaceRunState,
} from '@procli/contracts';
import type { Tone } from '@procli/ui';

/**
 * What each outcome means, in words the reader can act on.
 *
 * Every one of these could be rendered as "Something went wrong connecting to
 * GitHub." That sentence is wrong for most of them: reconnecting does nothing
 * about a rate limit, about a signing key GitHub rejected, or about an account
 * that was never invited to the workspace — and two of those are not the
 * reader's to fix at all. Naming the cause is the difference between a person
 * knowing what to do next and a person guessing.
 *
 * The codes are produced by the server. Nothing is inferred here.
 */

interface Advice {
  /** What happened, in one sentence. */
  readonly message: string;
  /** What to do about it. Omitted when there is genuinely nothing to do. */
  readonly nextStep?: string;
  /** Whether repeating the same action could plausibly work. */
  readonly retryable: boolean;
}

const ADVICE: Record<RepositoryConnectionErrorCode, Advice> = {
  PROVIDER_RATE_LIMITED: {
    message: 'GitHub is rate-limiting requests from Source Bearings right now.',
    nextStep: 'Wait a few minutes, then refresh. Nothing was changed.',
    retryable: true,
  },
  PROVIDER_FORBIDDEN: {
    message: 'GitHub refused this request for the connected installation.',
    nextStep: 'Open “Manage repositories” on GitHub and check the Source Bearings app still has access.',
    retryable: false,
  },
  INSTALLATION_MISSING_ON_PROVIDER: {
    message: 'The GitHub installation Source Bearings has on record no longer exists.',
    nextStep: 'Connect GitHub again to link a current installation.',
    retryable: false,
  },
  REPOSITORY_MISSING_ON_PROVIDER: {
    message: 'That repository is not shared with this GitHub installation.',
    nextStep: 'Add it under “Manage repositories” on GitHub, then refresh this page.',
    retryable: false,
  },
  PROVIDER_TIMEOUT: {
    message: 'GitHub did not respond in time.',
    nextStep: 'Try again in a moment.',
    retryable: true,
  },
  PROVIDER_UNREACHABLE: {
    message: 'GitHub could not be reached.',
    nextStep: 'Try again in a moment.',
    retryable: true,
  },
  // Never reached GitHub. Saying so stops the reader hunting through settings
  // that were never the problem.
  PROVIDER_NOT_CONFIGURED: {
    message: 'This deployment has no GitHub App configured, so nothing can be connected.',
    nextStep: 'This is a Source Bearings configuration problem, not yours — contact support.',
    retryable: false,
  },
  PROVIDER_CREDENTIALS_INVALID: {
    message: "GitHub rejected Source Bearings's own app credentials.",
    nextStep: 'Nothing you change on GitHub will fix this — contact support.',
    retryable: false,
  },
  INSTALLATION_NOT_LINKED: {
    message: 'No GitHub installation is connected to this workspace yet.',
    nextStep: 'Connect GitHub to grant Source Bearings access to your repositories.',
    retryable: false,
  },
  INSTALLATION_OWNED_BY_ANOTHER_TENANT: {
    message: 'That GitHub installation is already connected to a different Source Bearings workspace.',
    nextStep: 'Disconnect it there first, or install the app on another GitHub account.',
    retryable: false,
  },
  INSTALL_HANDSHAKE_INVALID: {
    message: 'That GitHub link expired or was already used, so it was not used again.',
    nextStep: 'Start the connection again from this page. The link is valid for 15 minutes.',
    retryable: false,
  },
  /*
   * Distinct from the above, because the fixes are different and the operator
   * cannot act on a code that covers both.
   *
   * These two used to share INSTALL_HANDSHAKE_INVALID, on the reasoning that
   * which check failed is only useful to someone probing the endpoint. That was
   * the wrong trade. A prober learns nothing exploitable from the distinction —
   * they cannot mint a state either way, and the protection is the unguessable
   * 32-byte token, not the vagueness of the error. Meanwhile the person who
   * actually needs it, the one configuring the deployment, was told "expired or
   * did not come from this browser" for a state that was never sent at all, and
   * retried forever against a fault retrying cannot fix.
   */
  INSTALL_STATE_MISSING: {
    message: 'GitHub did not send back the one-time code that ties this install to your workspace, so nothing was connected.',
    nextStep:
      "Check the App's Setup URL and that the connection was started from this page. If it was, the API may be serving an older install link.",
    retryable: false,
  },
  SERVICE_NOT_CONFIGURED: {
    message: 'The Source Bearings API is not running — it stopped at startup because its configuration is incomplete.',
    nextStep: 'Open the API URL directly; it serves the list of problems it found.',
    retryable: false,
  },
  REPOSITORY_NOT_CONNECTED: {
    message: 'That repository is not connected to this workspace.',
    retryable: false,
  },
  BRANCH_NOT_FOUND: {
    message: 'That branch does not exist in the repository.',
    nextStep: 'Check the branch name and run the workspace again.',
    retryable: false,
  },
  ACTOR_NOT_PROVISIONED: {
    message: 'Your account is not a member of this workspace, so nothing can be connected to it.',
    nextStep: 'Ask a workspace administrator to invite you.',
    retryable: false,
  },
  REPOSITORY_TOO_LARGE: {
    message: 'This repository is larger than Source Bearings reads in one snapshot, so no workspace was built.',
    nextStep:
      'Scan a smaller branch, or contact support to have the limit raised for this workspace.',
    retryable: false,
  },
  // Deliberately last, and deliberately says the cause was not determined
  // rather than naming one at random.
  CONNECTION_FAILED: {
    message: 'Source Bearings could not complete this, and could not determine why.',
    nextStep: 'Nothing was changed — try again, and contact support if it persists.',
    retryable: true,
  },
};

/** Advice for a code, including codes the API layer itself produces. */
export function adviceFor(code: string): Advice {
  if (code in ADVICE) return ADVICE[code as RepositoryConnectionErrorCode];

  if (code === 'API_NOT_CONFIGURED' || code === 'API_UNREACHABLE') {
    return {
      message: 'The Source Bearings API could not be reached, so nothing on this page could be read.',
      nextStep: 'Connections already made are unaffected. Try again in a moment.',
      retryable: true,
    };
  }

  return ADVICE.CONNECTION_FAILED;
}

/**
 * Codes whose server message measures *this* run and so cannot be written here.
 *
 * The advice above is written in advance and knows nothing about the
 * repository that failed. For a size refusal, the two numbers — how big it is,
 * how big Source Bearings reads — are the whole difference between "trim a branch" and
 * "ask for a bigger limit", so the server's measured sentence is shown as well
 * rather than replaced by a general one.
 */
const MEASURED_CODES = new Set<string>(['REPOSITORY_TOO_LARGE']);

/**
 * The server's own sentence, when it says something the advice cannot.
 *
 * Returns null for every other code, because a server message that only
 * restates the advice would put the same sentence on screen twice.
 */
export function measuredDetail(failure: {
  readonly code: string;
  readonly message?: string;
}): string | null {
  if (!MEASURED_CODES.has(failure.code)) return null;

  const message = failure.message?.trim();
  return message ? message : null;
}

/** One sentence combining what happened and what to do. */
export function sentenceFor(code: string): string {
  const advice = adviceFor(code);
  return advice.nextStep ? `${advice.message} ${advice.nextStep}` : advice.message;
}

interface RunPresentation {
  readonly label: string;
  readonly tone: Tone;
  /** What the state means for the reader, not for the job queue. */
  readonly description: string;
  /** True while the state is expected to change on its own. */
  readonly inProgress: boolean;
}

const RUN_STATES: Record<WorkspaceRunState, RunPresentation> = {
  NEVER_RUN: {
    label: 'Not run yet',
    tone: 'NEUTRAL',
    description:
      'This repository is connected but has never been analysed, so nothing is known about it yet.',
    inProgress: false,
  },
  QUEUED: {
    label: 'Queued',
    tone: 'ACTION',
    description: 'The run has been accepted and is about to start.',
    inProgress: true,
  },
  CAPTURING_SNAPSHOT: {
    label: 'Capturing commit',
    tone: 'ACTION',
    description: 'Resolving the branch to the exact commit this run will be judged against.',
    inProgress: true,
  },
  EXTRACTING: {
    label: 'Reading source',
    tone: 'ACTION',
    description: 'Downloading the repository at that commit.',
    inProgress: true,
  },
  BUILDING_WORKSPACE: {
    label: 'Building workspace',
    tone: 'ACTION',
    description: 'Turning the source into routes, services and the evidence that connects them.',
    inProgress: true,
  },
  COMPLETED: {
    label: 'Workspace built',
    tone: 'READY',
    description: 'The workspace is ready to open. Check its coverage before treating it as complete.',
    inProgress: false,
  },
  FAILED: {
    label: 'Run failed',
    tone: 'CRITICAL',
    description: 'No workspace was built from this commit.',
    inProgress: false,
  },
};

/**
 * What a run that has stayed queued means.
 *
 * Deliberately says who can fix it. A run nobody picks up is a deployment
 * without a worker process attached to its queue, and no amount of clicking the
 * button again changes that — telling the reader to retry would send them round
 * the same loop that brought them here.
 */
export const STALLED_RUN_NOTE =
  'This run was accepted but nothing has started it, which means no Source Bearings worker is ' +
  'draining the queue for this deployment. It will start on its own as soon as one is ' +
  'running; clicking again will not change that.';

export function runPresentation(state: WorkspaceRunState): RunPresentation {
  return RUN_STATES[state];
}

/** Extraction coverage as a percentage, or an honest dash when unknown. */
export function coverageLabel(extractionCoverage: number | null | undefined): string {
  if (typeof extractionCoverage !== 'number' || !Number.isFinite(extractionCoverage)) {
    return 'Unknown';
  }

  return `${Math.round(extractionCoverage * 100)}%`;
}
