/**
 * The flow catalogue: search, filters, order and a bounded window.
 *
 * Total and closed, in both directions. A filter value the catalogue does not
 * recognise is rejected by the router before it reaches here, and a filter
 * that matches nothing returns nothing rather than quietly widening — a filter
 * the server ignored produces a screen showing more than the reader asked for
 * with the chip still lit, and they will read the extra rows as matches.
 *
 * The window is bounded rather than paged by convention. A repository with two
 * thousand routes can produce thousands of flows, and a catalogue that shipped
 * all of them would send the whole data graph to the browser on first paint —
 * which §20 forbids for exactly the reason a reader would discover the hard
 * way.
 */
import type {
  DataFlowCatalogueRowDto,
  DataFlowCompleteness,
  DataFlowFacetsDto,
  DataFlowOperation,
  DataFlowStartKind,
  DataFlowTerminalKind,
} from '@procli/contracts';

import { DEFAULT_DATA_FLOW_PAGE_SIZE, MAX_DATA_FLOW_PAGE_SIZE } from './data-flow.constants';

export type DataFlowSort = 'COMPLETENESS' | 'NAME' | 'STEPS' | 'FIELDS' | 'UNRESOLVED';

export const DATA_FLOW_SORTS = [
  'COMPLETENESS',
  'NAME',
  'STEPS',
  'FIELDS',
  'UNRESOLVED',
] as const satisfies readonly DataFlowSort[];

export interface DataFlowFilters {
  readonly query?: string;
  readonly applicationSubjectIds?: readonly string[];
  readonly routeText?: string;
  readonly startKinds?: readonly DataFlowStartKind[];
  readonly terminalKinds?: readonly DataFlowTerminalKind[];
  readonly operations?: readonly DataFlowOperation[];
  readonly stores?: readonly string[];
  readonly completeness?: readonly DataFlowCompleteness[];
  readonly onlyExternal?: boolean;
  readonly onlyAsynchronous?: boolean;
  readonly onlyUnresolved?: boolean;
}

export interface DataFlowWindowRequest {
  readonly filters?: DataFlowFilters;
  readonly sort?: DataFlowSort;
  readonly offset?: number;
  readonly limit?: number;
}

export interface DataFlowWindow {
  readonly rows: readonly DataFlowCatalogueRowDto[];
  readonly total: number;
  readonly offset: number;
  readonly limit: number;
}

const COMPLETENESS_RANK: Readonly<Record<DataFlowCompleteness, number>> = {
  COMPLETE: 0,
  PARTIAL: 1,
  UNRESOLVED: 2,
};

function matches(row: DataFlowCatalogueRowDto, filters: DataFlowFilters): boolean {
  if (filters.query) {
    const needle = filters.query.toLowerCase();
    const haystack = [
      row.name,
      row.startLabel,
      row.terminalLabel,
      row.routePattern ?? '',
      row.applicationName ?? '',
      ...row.storeNames,
    ]
      .join(' ')
      .toLowerCase();
    if (!haystack.includes(needle)) return false;
  }

  if (filters.applicationSubjectIds && filters.applicationSubjectIds.length > 0) {
    if (!row.applicationSubjectId) return false;
    if (!filters.applicationSubjectIds.includes(row.applicationSubjectId)) return false;
  }

  if (filters.routeText) {
    const route = (row.routePattern ?? '').toLowerCase();
    if (!route.includes(filters.routeText.toLowerCase())) return false;
  }

  if (filters.startKinds && filters.startKinds.length > 0) {
    if (!filters.startKinds.includes(row.startKind)) return false;
  }

  if (filters.terminalKinds && filters.terminalKinds.length > 0) {
    if (!row.terminalKinds.some((kind) => filters.terminalKinds!.includes(kind))) return false;
  }

  if (filters.operations && filters.operations.length > 0) {
    if (!row.operations.some((operation) => filters.operations!.includes(operation))) return false;
  }

  if (filters.stores && filters.stores.length > 0) {
    const names = new Set([...row.storeSubjectIds, ...row.storeNames]);
    if (!filters.stores.some((store) => names.has(store))) return false;
  }

  if (filters.completeness && filters.completeness.length > 0) {
    if (!filters.completeness.includes(row.completeness)) return false;
  }

  if (filters.onlyExternal && !row.hasExternalBoundary) return false;
  if (filters.onlyAsynchronous && !row.hasAsynchronousBoundary) return false;
  if (filters.onlyUnresolved && row.unresolvedCount === 0) return false;

  return true;
}

function compare(
  sort: DataFlowSort,
): (left: DataFlowCatalogueRowDto, right: DataFlowCatalogueRowDto) => number {
  // Every comparator falls back to the flow id, so two rows that tie sort the
  // same way on every run. Without it a stable-looking list reorders between
  // requests and a reader reads the reordering as change.
  const tie = (left: DataFlowCatalogueRowDto, right: DataFlowCatalogueRowDto): number =>
    left.flowId.localeCompare(right.flowId);

  switch (sort) {
    case 'NAME':
      return (left, right) => left.name.localeCompare(right.name) || tie(left, right);
    case 'STEPS':
      return (left, right) => right.stepCount - left.stepCount || tie(left, right);
    case 'FIELDS':
      return (left, right) => right.fieldCount - left.fieldCount || tie(left, right);
    case 'UNRESOLVED':
      return (left, right) => right.unresolvedCount - left.unresolvedCount || tie(left, right);
    default:
      return (left, right) =>
        COMPLETENESS_RANK[left.completeness] - COMPLETENESS_RANK[right.completeness] ||
        left.name.localeCompare(right.name) ||
        tie(left, right);
  }
}

export function selectDataFlowWindow(
  rows: readonly DataFlowCatalogueRowDto[],
  request: DataFlowWindowRequest = {},
): DataFlowWindow {
  const filters = request.filters ?? {};
  const matched = rows.filter((row) => matches(row, filters));
  const sorted = [...matched].sort(compare(request.sort ?? 'COMPLETENESS'));

  const limit = Math.min(
    Math.max(1, request.limit ?? DEFAULT_DATA_FLOW_PAGE_SIZE),
    MAX_DATA_FLOW_PAGE_SIZE,
  );
  // Clamped to the length, not to the last index. Clamping to `length - 1`
  // turned a request for the page after the last one into a request for the
  // final row, so a client paging by `offset += limit` was served row 24
  // again as page two, with `offset: 24` echoed back to confirm it.
  const offset = Math.max(0, Math.min(request.offset ?? 0, sorted.length));

  return {
    rows: sorted.slice(offset, offset + limit),
    total: sorted.length,
    offset,
    limit,
  };
}

/**
 * The values the filter controls offer.
 *
 * Taken from the flows that exist rather than from the vocabulary, so a filter
 * never offers a value that would match nothing — an empty result from a
 * control the interface itself offered reads as a broken page rather than as
 * an honest absence.
 */
export function dataFlowFacets(rows: readonly DataFlowCatalogueRowDto[]): DataFlowFacetsDto {
  const applications = new Map<string, string>();
  const routePatterns = new Set<string>();
  const startKinds = new Set<DataFlowStartKind>();
  const terminalKinds = new Set<DataFlowTerminalKind>();
  const operations = new Set<DataFlowOperation>();
  const stores = new Map<string, string | undefined>();

  for (const row of rows) {
    if (row.applicationSubjectId) {
      applications.set(row.applicationSubjectId, row.applicationName ?? row.applicationSubjectId);
    }
    if (row.routePattern) routePatterns.add(row.routePattern);
    startKinds.add(row.startKind);
    for (const kind of row.terminalKinds) terminalKinds.add(kind);
    for (const operation of row.operations) operations.add(operation);
    // From the row's own name/id pairs. These were previously zipped from two
    // independently sorted lists by position, which bound a store name to
    // whichever subject id sorted beside it - an entity matched to a subject
    // by array index rather than by evidence.
    for (const store of row.stores) {
      if (store.subjectId !== undefined || !stores.has(store.name)) {
        stores.set(store.name, store.subjectId);
      }
    }
  }

  return {
    applications: [...applications.entries()]
      .map(([id, name]) => ({ id, name }))
      .sort((left, right) => left.name.localeCompare(right.name)),
    routePatterns: [...routePatterns].sort(),
    startKinds: [...startKinds].sort(),
    terminalKinds: [...terminalKinds].sort(),
    operations: [...operations].sort(),
    stores: [...stores.entries()]
      .map(([name, id]) => ({ name, id }))
      .sort((left, right) => left.name.localeCompare(right.name)),
  };
}
