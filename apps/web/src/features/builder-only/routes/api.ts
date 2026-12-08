import 'server-only';

/**
 * The Routes destination's read of the Application Knowledge Graph.
 *
 * A thin wrapper over the shared server reader, kept for one reason: the read
 * stays an `ReadResult`. A graph that could not be read must arrive as a
 * named unavailability, never as an empty graph — an empty graph renders as an
 * application with no entry points, which is the specific lie this destination
 * exists not to tell.
 *
 * The snapshot is forwarded rather than defaulted, so the catalogue answers for
 * the commit the rest of the workspace is pinned to instead of quietly reading
 * the latest analysis.
 */
import type {
  ApplicationKnowledgeGraphDto,
  ReadResult,
  PageModelView,
  PageReconstructionResult,
} from '@procli/contracts';

import { apiGet } from '../../../server/api-client';

export function routeGraphPath(projectId: string, snapshot?: string): string {
  const base = `/api/projects/${encodeURIComponent(projectId)}/builder-only/knowledge-graph`;
  return snapshot ? `${base}?snapshot=${encodeURIComponent(snapshot)}` : base;
}

export async function readBuilderOnlyRouteGraph(
  projectId: string,
  options: { snapshot?: string } = {},
): Promise<ReadResult<ApplicationKnowledgeGraphDto>> {
  return apiGet<ApplicationKnowledgeGraphDto>(routeGraphPath(projectId, options.snapshot));
}

/**
 * One route's reconstructed page.
 *
 * Kept as an `ReadResult` like every other Builder Only read, and for a
 * sharper reason here than elsewhere: a route with no reconstructed page must
 * arrive as a named unavailability. An empty page renders as a route that
 * draws nothing, and a reader has no way to tell that from a page Source Bearings
 * simply never rebuilt.
 */
export function pageModelPath(projectId: string, routeSubjectId: string, snapshot?: string): string {
  const base = `/api/projects/${encodeURIComponent(projectId)}/builder-only/page-model/${encodeURIComponent(routeSubjectId)}`;
  return snapshot ? `${base}?snapshot=${encodeURIComponent(snapshot)}` : base;
}

export async function readBuilderOnlyPageModel(
  projectId: string,
  routeSubjectId: string,
  options: { snapshot?: string } = {},
): Promise<ReadResult<PageModelView>> {
  return apiGet<PageModelView>(pageModelPath(projectId, routeSubjectId, options.snapshot));
}

/**
 * One route's reconstruction outcome, with its page when there is one.
 *
 * Preferred over the page-model read: every existing route answers 200 with a
 * stored reason, so the interface never has to interpret a 404. A 404 here
 * means the route itself is not in the analysed model.
 */
export function pageReconstructionPath(
  projectId: string,
  routeSubjectId: string,
  snapshot?: string,
): string {
  const base = `/api/projects/${encodeURIComponent(projectId)}/builder-only/page-reconstruction/${encodeURIComponent(routeSubjectId)}`;
  return snapshot ? `${base}?snapshot=${encodeURIComponent(snapshot)}` : base;
}

export async function readBuilderOnlyPageReconstruction(
  projectId: string,
  routeSubjectId: string,
  options: { snapshot?: string } = {},
): Promise<ReadResult<PageReconstructionResult>> {
  return apiGet<PageReconstructionResult>(
    pageReconstructionPath(projectId, routeSubjectId, options.snapshot),
  );
}
