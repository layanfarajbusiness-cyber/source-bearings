/**
 * Search, filters, sorting and the bounded table window.
 *
 * Nothing here collects more than it returns. `selectRouteTable` retains at
 * most `limit` rows and counts the rest as they pass, so the caller gets the
 * total it needs to draw a pager without this module ever holding the thing
 * the total describes. The tree does the same with its own rows; both share
 * the filtering and the ordering below so a route cannot be in one view and
 * missing from the other.
 *
 * Every ordering is total, ending in a tie-break on the canonical subject id.
 * Two routes can therefore never compare equal, and no result depends on the
 * incidental order of the graph the extractor produced.
 */
import type { KnowledgeDerivationState } from '@procli/contracts';

import type {
  RouteFilters,
  RouteRecord,
  RouteStructure,
  RouteSearchable,
  RouteTableRow,
  RouteTableView,
  RouteWindowRequest,
} from './types';

/**
 * How many rows a page asks for by default.
 *
 * Chosen to overfill a tall viewport rather than to match one: a window that
 * exactly fills the screen shows a blank strip during a scroll, and a window
 * of a few dozen gives back the bound this whole module exists to keep.
 */
export const DEFAULT_ROUTE_WINDOW_LIMIT = 60;

/** Just the part of the index these functions read. */
interface RecordSource {
  readonly routes: readonly RouteRecord[];
}

function compareText(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0;
}

/**
 * Tree order: branch path first, shallower before deeper, then the route.
 *
 * Comparing branch keys element by element makes every branch contiguous,
 * which is what lets the tree walk find a span boundary without an index. The
 * shorter path sorting first puts a directory's own routes above its
 * sub-directories — `/projects` above `/projects/[projectId]`.
 */
export function compareTree(left: RouteRecord, right: RouteRecord): number {
  const depth = Math.min(left.branchKeys.length, right.branchKeys.length);

  for (let level = 0; level < depth; level += 1) {
    const a = left.branchKeys[level]!;
    const b = right.branchKeys[level]!;
    if (a !== b) return a < b ? -1 : 1;
  }

  if (left.branchKeys.length !== right.branchKeys.length) {
    return left.branchKeys.length - right.branchKeys.length;
  }

  return compareText(left.path, right.path) || compareText(left.subjectId, right.subjectId);
}

export function comparePath(left: RouteRecord, right: RouteRecord): number {
  return (
    compareText(left.urlPath ?? left.path, right.urlPath ?? right.path) ||
    compareText(left.subjectId, right.subjectId)
  );
}

export function compareIncompleteness(left: RouteRecord, right: RouteRecord): number {
  return right.incompleteness - left.incompleteness || compareText(left.subjectId, right.subjectId);
}

function matchesFilters(route: RouteRecord, filters: RouteFilters | undefined): boolean {
  if (!filters) return true;

  if (filters.applicationIds?.length) {
    const key = route.applicationId ?? route.applicationName;
    if (!filters.applicationIds.includes(key)) return false;
  }
  if (filters.families?.length && !filters.families.includes(route.family)) return false;
  if (filters.kinds?.length && !filters.kinds.includes(route.kind)) return false;
  if (filters.segmentKinds?.length && !filters.segmentKinds.includes(route.segmentKind)) {
    return false;
  }
  if (filters.authentication && filters.authentication !== route.authentication) return false;
  if (filters.reachability && filters.reachability !== route.reachability) return false;
  if (
    filters.derivations?.length &&
    !filters.derivations.includes(route.derivation as KnowledgeDerivationState)
  ) {
    return false;
  }
  if (filters.unresolvedOnly && route.unresolvedOutbound === 0 && route.derivation !== 'BROKEN') {
    return false;
  }
  if (filters.structures?.length && !filters.structures.some((structure) => has(route, structure))) {
    return false;
  }
  if (filters.sourceDirectory) {
    const directory = route.directory ?? '';
    if (directory !== filters.sourceDirectory && !directory.startsWith(`${filters.sourceDirectory}/`)) {
      return false;
    }
  }

  return true;
}

function has(route: RouteRecord, structure: RouteStructure): boolean {
  switch (structure) {
    case 'ROUTE_GROUP':
      return route.routeGroups.length > 0;
    case 'PARALLEL':
      return route.parallelSlots.length > 0;
    case 'INTERCEPTING':
      return route.intercepting !== undefined;
  }
}

/**
 * Search terms, all of which must match.
 *
 * All rather than any, because a builder narrowing 2,000 routes types more
 * words to get fewer results. An any-match search does the opposite of what
 * the typing means.
 */
export function queryTerms(query: string | undefined): string[] {
  return (query ?? '')
    .toLowerCase()
    .split(/\s+/)
    .filter((term) => term.length > 0);
}

export function filterRoutes(index: RecordSource, request: RouteWindowRequest): RouteRecord[] {
  const terms = queryTerms(request.query);

  return index.routes.filter(
    (route) =>
      matchesFilters(route, request.filters) &&
      terms.every((term) => route.haystack.includes(term)),
  );
}

/**
 * Where the search landed, so a result can say why it is here.
 *
 * A route matched on its handler's name and a route matched on its URL look
 * identical in a list, and the reader who typed the term is the one who cannot
 * tell them apart — they searched precisely because they did not know where
 * the thing was.
 */
export function matchedFieldsOf(
  route: RouteRecord,
  terms: readonly string[],
): RouteSearchable[] {
  if (terms.length === 0) return [];
  return route.searchable.filter((entry) => terms.some((term) => entry.folded.includes(term)));
}

function tableRow(route: RouteRecord, terms: readonly string[]): RouteTableRow {
  return {
    subjectId: route.subjectId,
    name: route.humanName,
    path: route.path,
    urlPath: route.urlPath,
    pathConflict: route.pathConflict,
    kind: route.kind,
    family: route.family,
    applicationName: route.applicationName,
    containerLabel: route.groupingLabel,
    authentication: route.authentication,
    reachability: route.reachability,
    derivation: route.derivation,
    filePath: route.filePath,
    limitationCodes: route.limitationCodes,
    unresolvedOutbound: route.unresolvedOutbound,
    matchedFields: matchedFieldsOf(route, terms),
  };
}

/** A bounded page of the route inventory, in the requested order. */
export function selectRouteTable(
  index: RecordSource,
  request: RouteWindowRequest,
): RouteTableView {
  const limit = Math.max(0, request.limit ?? DEFAULT_ROUTE_WINDOW_LIMIT);
  const offset = Math.max(0, request.offset ?? 0);
  const terms = queryTerms(request.query);

  const records = filterRoutes(index, request).sort(
    request.sort === 'INCOMPLETENESS'
      ? compareIncompleteness
      : request.sort === 'PATH'
        ? comparePath
        : compareTree,
  );

  const rows = records.slice(offset, offset + limit).map((route) => tableRow(route, terms));

  return {
    rows,
    offset,
    limit,
    matchedRoutes: records.length,
    truncated: records.length > offset + rows.length,
  };
}
