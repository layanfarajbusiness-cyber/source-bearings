/**
 * The URL, read into a request, and written back as links.
 *
 * Total and closed: a value the analysis layer does not recognise is dropped
 * rather than carried through. That matters more than it sounds. A filter
 * value forwarded unchecked reaches a comparison that matches nothing, and the
 * page then shows an empty catalogue for a repository full of routes — an
 * honest component rendering a dishonest result because the request was never
 * validated.
 *
 * Parsing is also what makes the whole surface shareable. Which view is open,
 * which application is selected, what was searched, what is filtered, which
 * branches are expanded and which route is selected all live in the URL, so a
 * link to what somebody is looking at opens the same thing for the next
 * person — and the browser's back button works because there is no state
 * anywhere else to fall out of step with it.
 */
import {
  EXPAND_ALL,
  MAX_EXPANSION_IDS,
  ROUTE_FAMILIES,
  ROUTE_DERIVATION_LABELS,
  ROUTE_FAMILY_LABELS,
  ROUTE_KINDS,
  ROUTE_KIND_LABELS,
  ROUTE_SEGMENT_KINDS,
  ROUTE_SEGMENT_KIND_LABELS,
  ROUTE_STRUCTURES,
  ROUTE_STRUCTURE_LABELS,
} from '@procli/analysis/builder-only/routes';
import type {
  RouteAuthenticationReading,
  RouteFamily,
  RouteFilters,
  RouteKind,
  RouteReachabilityReading,
  RouteSegmentKind,
  RouteSort,
  RouteStructure,
  RouteWindowRequest,
} from '@procli/analysis/builder-only/routes';
import type { KnowledgeDerivationState } from '@procli/contracts';

/** The most rows a URL may ask a single render to produce. */
export const MAX_ROUTE_WINDOW_LIMIT = 200;

/** The three coordinated views of one route set. */
export const ROUTE_VIEWS = ['hierarchy', 'table', 'map'] as const;
export type RouteView = (typeof ROUTE_VIEWS)[number];

export const ROUTE_VIEW_LABELS: Readonly<Record<RouteView, string>> = {
  hierarchy: 'Hierarchy',
  table: 'Table',
  map: 'Map',
};

/**
 * Earlier spellings of a view, still honoured.
 *
 * The map was called "local context" and lived at `view=context`; links built
 * then are still in people's notes and must open the same thing.
 */
const VIEW_ALIASES: Readonly<Record<string, RouteView>> = { context: 'map' };

/** How far the map follows outgoing relationships from the selected route. */
export const MAP_DEPTHS = [1, 2, 3] as const;
export type MapDepth = (typeof MAP_DEPTHS)[number];
export const DEFAULT_MAP_DEPTH: MapDepth = 2;

/** Parameters that belong to one route's page and mean nothing on another. */
export const PAGE_SELECTION_PARAMETERS = ['node', 'state', 'evidence', 'overlay'] as const;

const DERIVATIONS: readonly KnowledgeDerivationState[] = [
  'PROVEN',
  'RESOLVED',
  'INFERRED',
  'UNKNOWN',
  'BROKEN',
];

const AUTHENTICATIONS: readonly RouteAuthenticationReading[] = ['REQUIRED', 'NOT_ESTABLISHED'];
const REACHABILITIES: readonly RouteReachabilityReading[] = [
  'INBOUND_EVIDENCED',
  'NO_INBOUND_EVIDENCE',
];

export type RouteQueryParameters = Readonly<Record<string, string | string[] | undefined>>;

export interface ActiveFilter {
  /** What the reader sees in the active-filter summary. */
  readonly label: string;
  /** The parameter to drop to remove it. */
  readonly parameter: string;
  readonly value?: string;
}

export interface RouteCatalogueQuery {
  readonly request: RouteWindowRequest;
  readonly view: RouteView;
  /** The application the reader selected, or undefined for all of them. */
  readonly applicationKey?: string;
  /** The route whose explanation is open, if any. */
  readonly focusRouteId?: string;
  /**
   * Whether the selected route's page workspace is open, rather than a
   * catalogue view with the route's explanation beside it.
   *
   * A route with no catalogue view named opens its page: that is what a link
   * to a route has always opened, and the catalogue views name themselves.
   */
  readonly pageOpen: boolean;
  /** How many steps outwards the map follows. */
  readonly mapDepth: MapDepth;
  /** What the search box shows, kept verbatim so the reader sees their words. */
  readonly searchText: string;
  /** Every filter in force, so the screen can list and clear them. */
  readonly activeFilters: readonly ActiveFilter[];
}

function values(parameter: string | string[] | undefined): string[] {
  if (parameter === undefined) return [];
  return Array.isArray(parameter) ? parameter : [parameter];
}

function single(parameter: string | string[] | undefined): string | undefined {
  return values(parameter)[0];
}

function only<T extends string>(candidates: readonly T[], given: readonly string[]): T[] {
  return candidates.filter((candidate) => given.includes(candidate));
}

function positiveInteger(given: string | undefined, fallback: number, cap: number): number {
  const parsed = Number.parseInt(given ?? '', 10);
  if (!Number.isFinite(parsed) || parsed < 0) return fallback;
  return Math.min(parsed, cap);
}

const SORTS: Readonly<Record<string, RouteSort>> = {
  path: 'PATH',
  incompleteness: 'INCOMPLETENESS',
  hierarchy: 'HIERARCHY',
};

export function parseRouteCatalogueQuery(
  parameters: RouteQueryParameters,
): RouteCatalogueQuery {
  const searchText = single(parameters.q)?.trim() ?? '';

  const families = only<RouteFamily>([...ROUTE_FAMILIES], values(parameters.family));
  const kinds = only<RouteKind>([...ROUTE_KINDS], values(parameters.kind));
  const segmentKinds = only<RouteSegmentKind>(
    [...ROUTE_SEGMENT_KINDS],
    values(parameters.segment),
  );
  const derivations = only<KnowledgeDerivationState>(DERIVATIONS, values(parameters.derivation));
  const authentication = only<RouteAuthenticationReading>(
    AUTHENTICATIONS,
    values(parameters.auth),
  )[0];
  const reachability = only<RouteReachabilityReading>(
    REACHABILITIES,
    values(parameters.reach),
  )[0];
  const structures = only<RouteStructure>([...ROUTE_STRUCTURES], values(parameters.structure));
  const unresolvedOnly = single(parameters.unresolved) === '1';
  const sourceDirectory = single(parameters.dir);
  const applicationKey = single(parameters.app);

  // A search over a collapsed hierarchy hides its own matches, so searching
  // opens the tree. Expansion is otherwise explicit, one branch at a time, and
  // capped — the expansion travels in the URL and a URL that grows with the
  // repository stops being a link anybody can send.
  const expandEverything = searchText.length > 0 || single(parameters.expand) === 'all';
  const openBranches = values(parameters.open)
    .filter((branch) => branch.length > 0)
    .slice(0, MAX_EXPANSION_IDS);

  const requestedView = single(parameters.view) ?? '';
  const namedView: RouteView | undefined = (ROUTE_VIEWS as readonly string[]).includes(
    requestedView,
  )
    ? (requestedView as RouteView)
    : VIEW_ALIASES[requestedView];
  const view: RouteView = namedView ?? 'hierarchy';

  const depthGiven = Number.parseInt(single(parameters.depth) ?? '', 10);
  const mapDepth: MapDepth = (MAP_DEPTHS as readonly number[]).includes(depthGiven)
    ? (depthGiven as MapDepth)
    : DEFAULT_MAP_DEPTH;

  const filters: RouteFilters = {
    applicationIds: applicationKey ? [applicationKey] : undefined,
    families,
    kinds,
    segmentKinds,
    derivations,
    authentication,
    reachability,
    unresolvedOnly: unresolvedOnly ? true : undefined,
    structures,
    sourceDirectory,
  };

  const focusRouteId = single(parameters.route);

  return {
    request: {
      query: searchText.length > 0 ? searchText : undefined,
      filters,
      sort: SORTS[single(parameters.sort) ?? ''] ?? 'HIERARCHY',
      expandedGroupIds: expandEverything ? [EXPAND_ALL] : [...openBranches].sort(),
      offset: positiveInteger(single(parameters.offset), 0, Number.MAX_SAFE_INTEGER),
      limit: positiveInteger(single(parameters.limit), 60, MAX_ROUTE_WINDOW_LIMIT),
      revealSubjectId: focusRouteId,
    },
    view,
    applicationKey,
    focusRouteId,
    pageOpen: focusRouteId !== undefined && namedView === undefined,
    mapDepth,
    searchText,
    activeFilters: activeFiltersOf(parameters, filters, searchText),
  };
}

/**
 * What is currently narrowing the results, in the reader's words.
 *
 * Shown rather than implied. A filtered view that looks like an unfiltered one
 * is how somebody concludes their application has four routes, and the reader
 * least able to notice is the one who arrived on a link somebody else built.
 */
function activeFiltersOf(
  parameters: RouteQueryParameters,
  filters: RouteFilters,
  searchText: string,
): ActiveFilter[] {
  const active: ActiveFilter[] = [];

  if (searchText.length > 0) active.push({ label: `Search: ${searchText}`, parameter: 'q' });

  const application = single(parameters.app);
  if (application) active.push({ label: 'One application', parameter: 'app' });

  for (const family of filters.families ?? []) {
    active.push({
      label: `Family: ${ROUTE_FAMILY_LABELS[family]}`,
      parameter: 'family',
      value: family,
    });
  }
  for (const kind of filters.kinds ?? []) {
    active.push({ label: `Type: ${ROUTE_KIND_LABELS[kind]}`, parameter: 'kind', value: kind });
  }
  for (const segment of filters.segmentKinds ?? []) {
    active.push({
      label: `Segment: ${ROUTE_SEGMENT_KIND_LABELS[segment]}`,
      parameter: 'segment',
      value: segment,
    });
  }
  for (const derivation of filters.derivations ?? []) {
    active.push({
      label: `Evidence: ${ROUTE_DERIVATION_LABELS[derivation]}`,
      parameter: 'derivation',
      value: derivation,
    });
  }
  if (filters.authentication) {
    active.push({
      label:
        filters.authentication === 'REQUIRED'
          ? 'Authentication gate found'
          : 'No authentication gate found',
      parameter: 'auth',
    });
  }
  if (filters.reachability) {
    active.push({
      label:
        filters.reachability === 'INBOUND_EVIDENCED'
          ? 'Something leads here'
          : 'No inbound path found',
      parameter: 'reach',
    });
  }
  if (filters.unresolvedOnly) {
    active.push({ label: 'Unresolved or broken only', parameter: 'unresolved' });
  }
  for (const structure of filters.structures ?? []) {
    active.push({
      label: ROUTE_STRUCTURE_LABELS[structure],
      parameter: 'structure',
      value: structure,
    });
  }
  if (filters.sourceDirectory) {
    active.push({ label: `Source folder: ${filters.sourceDirectory}`, parameter: 'dir' });
  }

  return active;
}

/** Parameters that narrow results, as opposed to ones that position the view. */
const FILTER_PARAMETERS = [
  'q',
  // The application is a filter, whatever it is called on screen. Leaving it
  // out of "clear all" would narrow the results while the summary beside them
  // says nothing is narrowing them.
  'app',
  'family',
  'kind',
  'segment',
  'derivation',
  'auth',
  'reach',
  'unresolved',
  'structure',
  'dir',
];

/** Parameters a new search or filter invalidates. */
const POSITION_PARAMETERS = ['offset'];

export type QueryChange = Readonly<Record<string, string | readonly string[] | undefined>>;

function serialize(basePath: string, search: URLSearchParams): string {
  search.sort();
  const serialized = search.toString();
  return serialized ? `${basePath}?${serialized}` : basePath;
}

/**
 * A link to this view with some parameters changed.
 *
 * Built from the parameters already parsed rather than from the request, so a
 * reader's own search text survives a click on a filter unchanged.
 */
export function routesHref(
  basePath: string,
  parameters: RouteQueryParameters,
  changes: QueryChange,
  options: { readonly resetOffset?: boolean } = {},
): string {
  const search = new URLSearchParams();

  for (const [key, value] of Object.entries(parameters)) {
    if (key in changes) continue;
    if (options.resetOffset !== false && POSITION_PARAMETERS.includes(key)) continue;
    for (const entry of values(value)) search.append(key, entry);
  }

  for (const [key, value] of Object.entries(changes)) {
    if (value === undefined) continue;
    for (const entry of Array.isArray(value) ? value : [value]) search.append(key, entry);
  }

  return serialize(basePath, search);
}

/**
 * A link that sets or clears a parameter that holds exactly one value.
 *
 * Authentication and reachability are readings with two opposed values, and
 * only one can be in force. Toggling them as a list would leave both in the
 * URL, the parser would keep the first, and the screen would draw two filters
 * as active while honouring one of them.
 */
export function toggleSingleValueHref(
  basePath: string,
  parameters: RouteQueryParameters,
  parameter: string,
  value: string,
): string {
  const current = single(parameters[parameter]);
  return routesHref(basePath, parameters, {
    [parameter]: current === value ? undefined : value,
  });
}

/** A link that adds or removes one value of a multi-valued parameter. */
export function toggleValueHref(
  basePath: string,
  parameters: RouteQueryParameters,
  parameter: string,
  value: string,
): string {
  const current = new Set(values(parameters[parameter]));
  if (current.has(value)) current.delete(value);
  else current.add(value);

  return routesHref(basePath, parameters, { [parameter]: [...current].sort() });
}

/**
 * A link that opens or closes one branch, leaving everything else alone.
 *
 * Expansion is a list rather than a single value because a reader opens
 * several branches at once while comparing them, and a URL that could hold
 * only one would close the previous branch on every click.
 */
export function toggleBranchHref(
  basePath: string,
  parameters: RouteQueryParameters,
  branchId: string,
): string {
  const open = values(parameters.open).filter((branch) => branch !== branchId);
  const opening = open.length === values(parameters.open).length;

  // Insertion order, not sorted order. At the cap a sorted list would drop
  // whichever branch happened to sort last, so a click could close a branch
  // the reader never touched — or silently do nothing at all. Keeping the
  // order means the branch that goes is the one opened longest ago, and the
  // one the reader just asked for is always the one that arrives.
  const next = opening ? [...open, branchId] : open;

  return routesHref(basePath, parameters, {
    open: next.slice(Math.max(0, next.length - MAX_EXPANSION_IDS)),
    // Closing or opening a branch changes what is at each row index, so the
    // page position no longer means anything.
    offset: undefined,
  });
}

/**
 * A link that selects a route and keeps the reader in the view they are in.
 *
 * The view is written explicitly: a route link with no view opens the route's
 * page, and a reader clicking through the hierarchy wants the hierarchy to
 * stay put with the explanation beside it. The previous route's element,
 * state and evidence are dropped — they name things on a page nobody is
 * looking at any more.
 */
export function selectRouteHref(
  basePath: string,
  parameters: RouteQueryParameters,
  subjectId: string,
  view: RouteView | 'page',
): string {
  const cleared = Object.fromEntries(PAGE_SELECTION_PARAMETERS.map((key) => [key, undefined]));
  return routesHref(basePath, parameters, {
    ...cleared,
    route: subjectId,
    view: view === 'page' ? undefined : view,
  });
}

/** A link to one route's page workspace, in the page or X-ray view. */
export function routePageHref(
  basePath: string,
  parameters: RouteQueryParameters,
  subjectId: string,
  mode: 'page' | 'xray' = 'page',
): string {
  const cleared = Object.fromEntries(PAGE_SELECTION_PARAMETERS.map((key) => [key, undefined]));
  return routesHref(basePath, parameters, {
    ...cleared,
    route: subjectId,
    view: mode === 'xray' ? 'xray' : undefined,
  });
}

/** A link that clears every filter and keeps the reader where they are. */
export function clearFiltersHref(
  basePath: string,
  parameters: RouteQueryParameters,
): string {
  const search = new URLSearchParams();

  for (const [key, value] of Object.entries(parameters)) {
    if (FILTER_PARAMETERS.includes(key) || POSITION_PARAMETERS.includes(key)) continue;
    for (const entry of values(value)) search.append(key, entry);
  }

  return serialize(basePath, search);
}

/** A link that drops one active filter and keeps the rest. */
export function dropFilterHref(
  basePath: string,
  parameters: RouteQueryParameters,
  filter: ActiveFilter,
): string {
  if (filter.value === undefined) {
    return routesHref(basePath, parameters, { [filter.parameter]: undefined });
  }
  return toggleValueHref(basePath, parameters, filter.parameter, filter.value);
}

/**
 * The link a composition count opens.
 *
 * The analysis layer describes the filtered view it wants as filters; turning
 * that into an address is this module's business, and nowhere else's.
 */
export function filtersHref(
  basePath: string,
  filters: RouteFilters,
  options: { readonly view?: RouteView; readonly applicationKey?: string; readonly snapshot?: string } = {},
): string {
  const search = new URLSearchParams();

  if (options.view) search.append('view', options.view);
  if (options.applicationKey) search.append('app', options.applicationKey);
  if (options.snapshot) search.append('snapshot', options.snapshot);

  for (const family of filters.families ?? []) search.append('family', family);
  for (const kind of filters.kinds ?? []) search.append('kind', kind);
  for (const segment of filters.segmentKinds ?? []) search.append('segment', segment);
  for (const derivation of filters.derivations ?? []) search.append('derivation', derivation);
  if (filters.authentication) search.append('auth', filters.authentication);
  if (filters.reachability) search.append('reach', filters.reachability);
  if (filters.unresolvedOnly) search.append('unresolved', '1');
  for (const structure of filters.structures ?? []) search.append('structure', structure);
  if (filters.sourceDirectory) search.append('dir', filters.sourceDirectory);

  return serialize(basePath, search);
}
