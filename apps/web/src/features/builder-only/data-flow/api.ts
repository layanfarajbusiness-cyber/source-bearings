import 'server-only';

/**
 * The Data Flow destination's reads.
 *
 * All three stay `ReadResult`. A catalogue that could not be read must
 * arrive as a named unavailability, never as an empty catalogue — an empty
 * catalogue renders as an application where nothing happens to a value, which
 * is the specific lie this destination exists not to tell.
 *
 * The snapshot is forwarded rather than defaulted, so the flows answer for the
 * commit the rest of the workspace is pinned to instead of quietly reading the
 * latest analysis.
 */
import type {
  ReadResult,
  DataFlowCatalogueResponse,
  DataFlowTraceResponse,
  DataFlowView,
} from '@procli/contracts';

import { apiGet } from '../../../server/api-client';

function base(projectId: string): string {
  return `/api/projects/${encodeURIComponent(projectId)}/builder-only`;
}

function withSnapshot(path: string, snapshot: string | undefined, search: string): string {
  const parameters = new URLSearchParams(search);
  if (snapshot) parameters.set('snapshot', snapshot);
  const serialized = parameters.toString();
  return serialized ? `${path}?${serialized}` : path;
}

export function dataFlowCataloguePath(
  projectId: string,
  search: string,
  snapshot?: string,
): string {
  return withSnapshot(`${base(projectId)}/data-flow`, snapshot, search);
}

export async function readDataFlowCatalogue(
  projectId: string,
  options: { snapshot?: string; search?: string } = {},
): Promise<ReadResult<DataFlowCatalogueResponse>> {
  return apiGet<DataFlowCatalogueResponse>(
    dataFlowCataloguePath(projectId, options.search ?? '', options.snapshot),
    // Never cached. These payloads are projected for the *reader*: a
    // builder's copy carries paths, line ranges, symbols and source
    // excerpts that another reader's copy of the same URL must not contain. The
    // shared default keeps a response for fifteen seconds, and whether
    // two readers share an entry depends on whether the framework counts
    // the session header as part of the cache key - which is not a thing
    // this feature should be relying on to keep source out of the wrong
    // hands.
    { revalidate: 0 },
  );
}

/**
 * One flow, with its excerpts.
 *
 * Read only for the flow a reader has open. Fetching a flow per catalogue row
 * would mean one request per starting point in the application to draw a list
 * nobody has opened yet.
 */
export async function readDataFlow(
  projectId: string,
  flowId: string,
  options: { snapshot?: string } = {},
): Promise<ReadResult<DataFlowView>> {
  return apiGet<DataFlowView>(
    withSnapshot(`${base(projectId)}/data-flow/${encodeURIComponent(flowId)}`, options.snapshot, ''),
    // Never cached. These payloads are projected for the *reader*: a
    // builder's copy carries paths, line ranges, symbols and source
    // excerpts that another reader's copy of the same URL must not contain. The
    // shared default keeps a response for fifteen seconds, and whether
    // two readers share an entry depends on whether the framework counts
    // the session header as part of the cache key - which is not a thing
    // this feature should be relying on to keep source out of the wrong
    // hands.
    { revalidate: 0 },
  );
}

/** The flows that touch one canonical subject, in one direction. */
export async function readDataFlowTrace(
  projectId: string,
  subjectId: string,
  direction: 'UPSTREAM' | 'DOWNSTREAM',
  options: { snapshot?: string } = {},
): Promise<ReadResult<DataFlowTraceResponse>> {
  return apiGet<DataFlowTraceResponse>(
    withSnapshot(
      `${base(projectId)}/data-flow-trace/${encodeURIComponent(subjectId)}`,
      options.snapshot,
      `direction=${direction}`,
    ),
    // Never cached, for the reason given on the two reads above.
    { revalidate: 0 },
  );
}
