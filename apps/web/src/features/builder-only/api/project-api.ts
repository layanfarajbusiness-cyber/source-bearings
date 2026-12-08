import 'server-only';

/**
 * Reads of the project a workspace is showing.
 *
 * A project is one connected repository. Its name, its repository and its last
 * run come from the workspace's own connection records — never from GitHub —
 * so a workspace page renders its header even while the provider is down.
 *
 * Every read keeps the `ReadResult` shape, because a failed read must never
 * collapse into an empty success — "not connected" and "we could not tell you
 * whether it is connected" are different sentences.
 */
import type {
  BuilderOnlySnapshotsResponse,
  ConnectedRepositoriesResponse,
  ConnectedRepositorySummary,
  ReadResult,
  SystemContext,
  SystemOverviewResponse,
} from '@procli/contracts';

import { apiGet } from '../../../server/api-client';

export interface BuilderOnlyProject {
  readonly projectId: string;
  readonly name: string;
  /** The connected repository behind the project, when it is still connected. */
  readonly repository: ConnectedRepositorySummary | null;
}

/** `GET /api/repositories/connected` — every connected repository, no provider read. */
export async function readConnectedRepositories(): Promise<
  ReadResult<ConnectedRepositorySummary[]>
> {
  // Never cached: this is read straight after a run is started or a
  // repository is disconnected, and a cached answer would undo what the
  // reader just did.
  const result = await apiGet<ConnectedRepositoriesResponse>('/api/repositories/connected', {
    revalidate: 0,
  });

  if (result.status !== 'OK') return result;

  return {
    status: 'OK',
    data: Array.isArray(result.data?.connected) ? result.data.connected : [],
  };
}

/**
 * The project a workspace is open on.
 *
 * A project whose repository has since been disconnected is still a project:
 * its analysis is kept. It is answered with its id for a name and no
 * repository, so the workspace can say so rather than pretending it vanished.
 */
export async function readBuilderOnlyProject(
  projectId: string,
): Promise<ReadResult<BuilderOnlyProject>> {
  const result = await readConnectedRepositories();

  if (result.status !== 'OK') return result;

  const repository = result.data.find((entry) => entry.projectId === projectId) ?? null;

  return {
    status: 'OK',
    data: { projectId, name: repository?.projectName ?? projectId, repository },
  };
}

/**
 * The project's analysed-snapshot context.
 *
 * Read from the canonical System Model endpoint, so every destination agrees
 * about which commit is on screen. Only the context is kept — the inventory
 * counts that come with it are each destination's to render, with their
 * coverage attached.
 */
export async function readBuilderOnlyContext(
  projectId: string,
  options: { snapshot?: string } = {},
): Promise<ReadResult<SystemContext>> {
  const search = options.snapshot ? `?snapshot=${encodeURIComponent(options.snapshot)}` : '';
  const result = await apiGet<SystemOverviewResponse>(
    `/api/projects/${encodeURIComponent(projectId)}/system/overview${search}`,
  );

  if (result.status !== 'OK') return result;

  return { status: 'OK', data: result.data.context };
}

/** `GET /api/projects/:id/builder-only/snapshots` — newest first. */
export async function readBuilderOnlySnapshots(
  projectId: string,
): Promise<ReadResult<BuilderOnlySnapshotsResponse>> {
  return apiGet<BuilderOnlySnapshotsResponse>(
    `/api/projects/${encodeURIComponent(projectId)}/builder-only/snapshots`,
    { revalidate: 0 },
  );
}
