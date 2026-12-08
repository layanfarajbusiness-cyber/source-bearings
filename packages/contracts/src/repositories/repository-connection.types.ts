/**
 * Shared types for connecting a repository and running the workspace against it.
 *
 * These mirror the payloads `/api/repositories...` returns. Two rules shape
 * every type here:
 *
 *   - A repository the provider could not be read for is never rendered as
 *     "no repositories". An unreadable list and an empty list mean different
 *     things to someone deciding whether their delivery is connected, so the
 *     overview carries an explicit `unavailability` alongside whatever it could
 *     still read.
 *   - A workspace run states what it covered. A run that finished with a
 *     truncated tree, or with an extractor that understood half the files, is
 *     not the same fact as a clean run, and the summary keeps that attached to
 *     the result rather than reporting a bare "completed".
 */

/** The providers a repository can be connected from. Only GitHub is built. */
export type RepositoryProvider = 'github' | 'gitlab' | 'uploaded_git' | 'uploaded_snapshot';

/**
 * Where the tenant stands with the provider.
 *
 * `PROVIDER_NOT_CONFIGURED` is deliberately distinct from `NOT_CONNECTED`: the
 * first is a deployment that has no GitHub App credentials and cannot be fixed
 * by the person looking at the screen, and telling them to "connect GitHub"
 * would send them off to solve a problem that is not theirs.
 */
export type RepositoryConnectionStatus =
  | 'PROVIDER_NOT_CONFIGURED'
  | 'NOT_CONNECTED'
  | 'CONNECTED';

/**
 * Why a read of the provider, or a connection attempt, failed.
 *
 * Split by what the reader can do about it rather than by HTTP status, because
 * "wait out a rate limit", "re-authorize the app", and "contact support because
 * our signing key is wrong" are three different next actions that a single
 * `SYNC_FAILED` cannot express.
 */
export type RepositoryConnectionErrorCode =
  /** The provider answered, and said no. */
  | 'PROVIDER_RATE_LIMITED'
  | 'PROVIDER_FORBIDDEN'
  | 'INSTALLATION_MISSING_ON_PROVIDER'
  | 'REPOSITORY_MISSING_ON_PROVIDER'
  | 'PROVIDER_TIMEOUT'
  | 'PROVIDER_UNREACHABLE'
  /** The request never reached the provider — ours to fix, not the user's. */
  | 'PROVIDER_NOT_CONFIGURED'
  | 'PROVIDER_CREDENTIALS_INVALID'
  /** Account and flow state. */
  | 'INSTALLATION_NOT_LINKED'
  | 'INSTALLATION_OWNED_BY_ANOTHER_TENANT'
  | 'INSTALL_HANDSHAKE_INVALID'
  /**
   * The provider never sent the handshake state back at all.
   *
   * Separate from `INSTALL_HANDSHAKE_INVALID`, which means a state arrived and
   * was refused — expired, already used, or issued to another workspace. This
   * one means none arrived, which is a configuration fault in the install link
   * or the App's setup URL rather than anything the person clicking can fix by
   * trying again. Collapsing the two tells someone to retry a fault that
   * retrying cannot clear.
   */
  | 'INSTALL_STATE_MISSING'
  /**
   * The API is running its startup diagnostic rather than serving.
   *
   * Not a repository fault at all, but it arrives on every repository call
   * while a service is misconfigured, and a page that renders it as an unnamed
   * 503 sends the reader looking for a fault in the wrong system.
   */
  | 'SERVICE_NOT_CONFIGURED'
  | 'REPOSITORY_NOT_CONNECTED'
  /**
   * The repository is bigger than this deployment reads in one snapshot.
   *
   * Separate from `CONNECTION_FAILED` because it is neither a fault nor a
   * transient one: nothing about the connection is broken, retrying the same
   * repository unchanged will refuse it again, and the only useful next steps
   * — run a smaller branch, or ask for the limit to be raised — are ones the
   * reader can only take if they are told the size is what stopped it.
   */
  | 'REPOSITORY_TOO_LARGE'
  | 'BRANCH_NOT_FOUND'
  /**
   * The caller authenticated, but has no tenant membership to connect anything
   * to. Named separately from "not connected" because the fix is an invitation,
   * not a GitHub install, and sending them to GitHub would waste their time.
   */
  | 'ACTOR_NOT_PROVISIONED'
  /** The cause could not be determined. Never claimed to be one of the above. */
  | 'CONNECTION_FAILED';

/** A named failure, safe to render, carrying its own correlation reference. */
export interface RepositoryUnavailability {
  code: RepositoryConnectionErrorCode;
  /** One sentence: what happened, and who can fix it. */
  message: string;
  /** Whether repeating the same request could plausibly succeed. */
  retryable: boolean;
  correlationId?: string;
  occurredAt?: string;
}

/** One GitHub App installation, as the tenant sees it. */
export interface ProviderInstallationSummary {
  installationId: string;
  provider: RepositoryProvider;
  /** The org or user the app is installed on. */
  accountLogin: string;
  accountType: 'User' | 'Organization' | 'Unknown';
  /** Whether the install grants every repository or a chosen subset. */
  repositorySelection: 'all' | 'selected';
  linkedAt: string;
  /** Where to send the browser to change which repositories are shared. */
  manageUrl: string | null;
}

/**
 * A repository the installation grants access to but which is not connected to
 * a project yet. Read live from the provider; nothing here is stored, so the
 * list is never a stale copy of the tenant's real access.
 */
export interface AvailableRepository {
  externalId: string;
  installationId: string;
  owner: string;
  name: string;
  fullName: string;
  defaultBranch: string;
  visibility: 'private' | 'internal' | 'public';
  /** Set when this repository is already connected, so it is not offered twice. */
  connectedRepositoryId?: string;
  pushedAt?: string;
}

/** How far a connected repository has got towards a readable workspace. */
export type WorkspaceRunState =
  | 'NEVER_RUN'
  | 'QUEUED'
  | 'CAPTURING_SNAPSHOT'
  | 'EXTRACTING'
  | 'BUILDING_WORKSPACE'
  | 'COMPLETED'
  | 'FAILED';

/**
 * What a run managed to cover.
 *
 * Present on completed runs as well as failed ones. A run that completed over a
 * truncated tree produced a real workspace and an incomplete one at the same
 * time, and dropping the qualification here would let a partial extraction be
 * read as a clean bill of health.
 */
export interface WorkspaceRunCoverage {
  /** Fraction of authored application files the extractor understood, 0–1. */
  extractionCoverage: number;
  filesRead: number;
  /** Stated limitations, e.g. a provider tree the provider itself truncated. */
  limitations: string[];
}

/** The outcome of running the workspace over one commit of one repository. */
export interface WorkspaceRunSummary {
  runId: string;
  repositoryId: string;
  projectId: string;
  fullName: string;
  branch: string;
  state: WorkspaceRunState;
  commitSha: string | null;
  commitMessage: string | null;
  startedAt: string;
  finishedAt: string | null;
  /** The snapshot this run captured, once it has one. */
  snapshotId: string | null;
  /** The analysis run in the fact layer, once the workspace is built. */
  scanId: string | null;
  coverage: WorkspaceRunCoverage | null;
  /** Set only when `state` is `FAILED`. */
  failure: RepositoryUnavailability | null;
  /**
   * True when the run is queued and nothing has started it for long enough that
   * waiting is no longer the explanation.
   *
   * A queued run and a queued run nobody is draining look identical on screen,
   * and the second one never changes. Saying which it is turns a page that
   * appears to have ignored the click into a page that names a deployment with
   * no worker attached to it — the one thing the reader could not have deduced
   * and the operator can act on.
   */
  stalled?: boolean;
}

/** A repository connected to a project, with the state of its last run. */
export interface ConnectedRepositorySummary {
  repositoryId: string;
  projectId: string;
  projectName: string;
  provider: RepositoryProvider;
  installationId: string | null;
  owner: string | null;
  name: string;
  fullName: string;
  defaultBranch: string | null;
  visibility: 'private' | 'internal' | 'public' | null;
  connectedAt: string;
  /** The most recent run, or a `NEVER_RUN` summary when there has been none. */
  latestRun: WorkspaceRunSummary | null;
  /** Where the built workspace can be opened, once there is one to open. */
  workspaceHref: string | null;
}

/** Everything the "Connect a repository" page reads in one request. */
export interface RepositoryConnectionOverview {
  status: RepositoryConnectionStatus;
  /** Where to send the browser to install the app. Null when unconfigured. */
  installUrl: string | null;
  installations: ProviderInstallationSummary[];
  /** Repositories the installations grant, minus the ones already connected. */
  available: AvailableRepository[];
  connected: ConnectedRepositorySummary[];
  /**
   * Set when the provider could not be read. The stored connections are still
   * returned alongside it — they are facts about this tenant, and a provider
   * outage does not unconnect them.
   */
  unavailability: RepositoryUnavailability | null;
  readAt: string;
}

/** `POST /api/repositories/installations` — completing the install handshake. */
export interface ConnectInstallationRequest {
  provider: RepositoryProvider;
  installationId: string;
}

/** `POST /api/repositories` — connecting one repository to a project. */
export interface ConnectRepositoryRequest {
  provider: RepositoryProvider;
  installationId: string;
  fullName: string;
  /** Defaults to the repository's default branch when omitted. */
  branch?: string;
  /** Defaults to the repository name when omitted. */
  projectName?: string;
}

/** `POST /api/repositories/:repositoryId/runs` — running the workspace. */
export interface StartWorkspaceRunRequest {
  /** Defaults to the connected repository's default branch. */
  branch?: string;
}

/** `GET /api/repositories/connected` — the stored connections, no provider read. */
export interface ConnectedRepositoriesResponse {
  connected: ConnectedRepositorySummary[];
}
