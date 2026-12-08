import 'server-only';

import type {
  ReadResult,
  RepositoryConnectionOverview,
  WorkspaceRunSummary,
} from '@procli/contracts';

import { apiGet } from '../../../server/api-client';

/**
 * Reads for the connect page.
 *
 * Nothing here computes state. The API decides whether a workspace is connected
 * and what each run achieved; this passes it through. A failed read stays a
 * named unavailability rather than becoming an empty overview, because "no
 * repositories" and "we could not find out" lead to opposite next actions.
 */

/** `GET /api/repositories` — installations, available repositories, connections. */
export async function readConnectionOverview(): Promise<
  ReadResult<RepositoryConnectionOverview>
> {
  // Never cached: this page is read immediately after connecting, running or
  // disconnecting something, and a cached answer would show the state the
  // reader just changed.
  return apiGet<RepositoryConnectionOverview>('/api/repositories', { revalidate: 0 });
}

/** `GET /api/repositories/runs/:runId` — polling one in-flight run. */
export async function readWorkspaceRun(
  runId: string,
): Promise<ReadResult<WorkspaceRunSummary>> {
  return apiGet<WorkspaceRunSummary>(`/api/repositories/runs/${encodeURIComponent(runId)}`, {
    revalidate: 0,
  });
}
