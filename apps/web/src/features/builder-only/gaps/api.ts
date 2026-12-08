import 'server-only';

/**
 * The Gaps destination's reads, and its one write.
 *
 * Every read stays an `ReadResult`. A catalogue that could not be read
 * must arrive as a named unavailability, never as an empty catalogue — an
 * empty catalogue renders as an application with nothing wrong with it, which
 * is the specific lie this destination exists not to tell.
 *
 * The snapshot is forwarded rather than defaulted, so the findings answer for
 * the commit the rest of the workspace is pinned to instead of quietly reading
 * the latest analysis. That matters more here than anywhere else in Builder
 * Only: a finding's lifecycle is a statement about two commits, and reading
 * the wrong one turns "this is new" into a claim about the wrong change.
 */
import type {
  ReadResult,
  DuplicationResponse,
  GapAnnotationDto,
  GapFindingView,
  GapsCatalogueResponse,
  ReconciliationResponse,
} from '@procli/contracts';

import { apiGet, apiSend } from '../../../server/api-client';

function base(projectId: string): string {
  return `/api/projects/${encodeURIComponent(projectId)}/builder-only`;
}

function withSnapshot(path: string, snapshot: string | undefined, search: string): string {
  const parameters = new URLSearchParams(search);
  if (snapshot) parameters.set('snapshot', snapshot);
  const serialized = parameters.toString();
  return serialized ? `${path}?${serialized}` : path;
}

/**
 * Never cached, on every read below.
 *
 * These payloads are projected for the *reader*: a copy for someone with
 * source visibility carries paths, line ranges, symbols and field names that
 * another reader's copy of the same URL must not contain. The shared default keeps a response for fifteen
 * seconds, and whether two readers share an entry depends on whether the
 * framework counts the session header as part of the cache key — which is not
 * a thing this feature should rely on to keep source out of the wrong hands.
 */
const UNCACHED = { revalidate: 0 } as const;

export async function readGapsCatalogue(
  projectId: string,
  options: { snapshot?: string; search?: string } = {},
): Promise<ReadResult<GapsCatalogueResponse>> {
  return apiGet<GapsCatalogueResponse>(
    withSnapshot(`${base(projectId)}/gaps`, options.snapshot, options.search ?? ''),
    UNCACHED,
  );
}

/**
 * One root cause, with everything its detail view needs.
 *
 * Addressed by fingerprint rather than by id, so a link somebody shared last
 * week still opens the same problem after a re-analysis — which is exactly
 * when they want to check whether it is still there.
 */
export async function readGapFinding(
  projectId: string,
  fingerprint: string,
  options: { snapshot?: string } = {},
): Promise<ReadResult<GapFindingView>> {
  return apiGet<GapFindingView>(
    withSnapshot(
      `${base(projectId)}/gaps/${encodeURIComponent(fingerprint)}`,
      options.snapshot,
      '',
    ),
    UNCACHED,
  );
}

export async function readReconciliation(
  projectId: string,
  options: { snapshot?: string; search?: string } = {},
): Promise<ReadResult<ReconciliationResponse>> {
  return apiGet<ReconciliationResponse>(
    withSnapshot(`${base(projectId)}/reconciliation`, options.snapshot, options.search ?? ''),
    UNCACHED,
  );
}

export async function readDuplication(
  projectId: string,
  options: { snapshot?: string; search?: string } = {},
): Promise<ReadResult<DuplicationResponse>> {
  return apiGet<DuplicationResponse>(
    withSnapshot(`${base(projectId)}/duplication`, options.snapshot, options.search ?? ''),
    UNCACHED,
  );
}

/**
 * A reader's note on one finding.
 *
 * The only write on this surface, and it writes beside the analysis rather
 * than into it. Authorization is decided on the server; this just carries the
 * request. A browser-side check here would be decoration.
 */
export async function writeGapAnnotation(
  projectId: string,
  fingerprint: string,
  body: { status: string; note?: string; reason?: string },
  options: { snapshot?: string } = {},
): Promise<ReadResult<GapAnnotationDto>> {
  return apiSend<GapAnnotationDto>(
    withSnapshot(
      `${base(projectId)}/gaps/${encodeURIComponent(fingerprint)}/annotation`,
      options.snapshot,
      '',
    ),
    { method: 'POST', body },
  );
}
