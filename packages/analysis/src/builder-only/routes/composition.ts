/**
 * What this application contains, counted only where counting is licensed.
 *
 * Overview is almost entirely numbers, which makes it the surface where a
 * claim is most easily overstated. `0 redirects` and `nothing here reads
 * redirects` are the same pixels and opposite meanings, and the reader most
 * likely to be misled is the one this product exists for — somebody who does
 * not already know their own system and therefore cannot spot the difference.
 *
 * So every category names the knowledge domain that licenses it, and a
 * category whose domain is unavailable yields `null` rather than a number the
 * component then has to remember not to draw. Structural categories rest on
 * `ROUTES`; anything read from a relationship — an authentication gate, an
 * inbound path, an unresolved destination — rests on `ACTIONS`, because that
 * is the domain relationship extraction reports itself under.
 *
 * Every category also carries the filter that opens it. A count a reader
 * cannot act on is a fact withheld: they came to Overview to find out what is
 * in their application, and the next question is always "which ones".
 */
import type {
  ApplicationKnowledgeGraphDto,
  CountState,
  KnowledgeDomain,
  KnowledgeDomainCoverage,
} from '@procli/contracts';

import type { GlossaryTerm } from './glossary';
import { routeFamilyOf } from './hierarchy';
import type { RouteFilters, RouteIndex, RouteRecord } from './types';

/* --------------------------------------------- may a number be stated at all */

/**
 * Whether the Routes destination may state a number at all.
 *
 * The natural implementation of a route count is to count route subjects and
 * render the result. On a repository whose route extraction never ran that
 * produces `0`, and `0` is indistinguishable on screen from a real answer
 * while being a statement about Procli rather than about the application.
 *
 * So the count is read against its domain coverage before it exists. An
 * unavailable domain yields `null` — not a zero to be hidden later by a
 * careful component, because a number that must not be shown should not be in
 * the data the component receives.
 *
 * This lives beside the composition categories because it is the same
 * decision: one module owns what a count is licensed to claim, and a second
 * one would eventually license something this one refuses.
 */
export interface RouteCoverageReading {
  readonly state: KnowledgeDomainCoverage['state'];
  readonly countState: CountState;
  /** The number of routes, or `null` when no number may be claimed. */
  readonly count: number | null;
  readonly limitationCodes: readonly string[];
  /** One sentence a reader can act on, never containing a count. */
  readonly headline: string;
}

/** Said when the graph carries no `ROUTES` coverage entry at all. */
export const ROUTES_COVERAGE_ABSENT = 'ROUTES_COVERAGE_ABSENT';

const HEADLINES: Readonly<Record<KnowledgeDomainCoverage['state'], string>> = {
  AVAILABLE:
    'Procli read the route definitions in the analysed commit. Every route below comes from source it could follow.',
  PARTIAL:
    'Route extraction is partial for this commit. What is listed was read from source; what is missing has not been read yet, and is not a statement that it is absent.',
  UNAVAILABLE:
    'Route extraction is unavailable for this commit, so nothing here describes how many entry points this application has.',
};

const COUNT_STATE: Readonly<Record<KnowledgeDomainCoverage['state'], CountState>> = {
  AVAILABLE: 'KNOWN',
  PARTIAL: 'PARTIAL',
  UNAVAILABLE: 'UNAVAILABLE',
};

export function routeCoverageReading(
  graph: ApplicationKnowledgeGraphDto,
): RouteCoverageReading {
  const coverage = graph.coverage.find((entry) => entry.domain === 'ROUTES');

  // A graph with no ROUTES coverage has not said the domain is empty; it has
  // said nothing. The honest reading of silence is unavailable.
  const state = coverage?.state ?? 'UNAVAILABLE';
  const limitationCodes = coverage ? [...coverage.limitationCodes] : [ROUTES_COVERAGE_ABSENT];

  const count =
    state === 'UNAVAILABLE'
      ? null
      : graph.subjects.filter((subject) => routeFamilyOf(subject.type) !== undefined).length;

  return {
    state,
    countState: COUNT_STATE[state],
    count,
    limitationCodes,
    headline: HEADLINES[state],
  };
}

/* ------------------------------------------------- the composition categories */

export const ROUTE_COMPOSITION_KEYS = [
  'PAGES',
  'APIS',
  'REDIRECTS',
  'LAYOUTS',
  'ROUTE_GROUPS',
  'DYNAMIC',
  'CATCH_ALL',
  'PARALLEL',
  'INTERCEPTING',
  'AUTHENTICATED',
  'INBOUND_EVIDENCED',
  'REACHABILITY_UNKNOWN',
  'UNRESOLVED',
] as const;

export type RouteCompositionKey = (typeof ROUTE_COMPOSITION_KEYS)[number];

export interface RouteCompositionCategory {
  readonly key: RouteCompositionKey;
  readonly label: string;
  /** Null whenever the domain behind this category does not license a number. */
  readonly count: number | null;
  readonly countState: CountState;
  readonly domain: KnowledgeDomain;
  readonly limitationCodes: readonly string[];
  /** One sentence a non-coder can act on. Never a runtime claim. */
  readonly explanation: string;
  readonly term?: GlossaryTerm;
  /**
   * The filtered Routes view this count opens.
   *
   * Expressed as filters rather than as a URL: how a filter becomes an address
   * is the web layer's business, and an analysis module that knew would be a
   * second place the query format lives.
   */
  readonly filters: RouteFilters;
  /** Some categories are only legible in the tree. */
  readonly preferredView?: 'HIERARCHY' | 'TABLE';
  /**
   * What the link opens, where that is not the thing counted.
   *
   * A route group is not a route, so "2" and the list behind it describe
   * different sets. Saying which is the difference between a link and a
   * number that appears not to add up.
   */
  readonly opensLabel?: string;
}

interface Definition {
  readonly key: RouteCompositionKey;
  readonly label: string;
  readonly domain: KnowledgeDomain;
  readonly explanation: string;
  readonly term?: GlossaryTerm;
  readonly filters: RouteFilters;
  readonly preferredView?: 'HIERARCHY' | 'TABLE';
  readonly opensLabel?: string;
  /** Counts the matching routes, or something else where a route is not the unit. */
  readonly count: (routes: readonly RouteRecord[]) => number;
}

function countWhere(predicate: (route: RouteRecord) => boolean) {
  return (routes: readonly RouteRecord[]): number => routes.filter(predicate).length;
}

const DEFINITIONS: readonly Definition[] = [
  {
    key: 'PAGES',
    label: 'Page routes',
    domain: 'ROUTES',
    explanation: 'Addresses a visitor can open and see something at.',
    term: 'PAGE',
    filters: { kinds: ['PAGE'] },
    count: countWhere((route) => route.kind === 'PAGE'),
  },
  {
    key: 'APIS',
    label: 'API routes',
    domain: 'ROUTES',
    explanation: 'Addresses other software calls rather than a person visits.',
    term: 'API_ROUTE',
    filters: { kinds: ['API'] },
    count: countWhere((route) => route.kind === 'API'),
  },
  {
    key: 'REDIRECTS',
    label: 'Redirects',
    domain: 'ROUTES',
    explanation: 'Addresses that send the visitor straight on somewhere else.',
    term: 'REDIRECT',
    filters: { kinds: ['REDIRECT'] },
    count: countWhere((route) => route.kind === 'REDIRECT'),
  },
  {
    key: 'LAYOUTS',
    label: 'Layouts',
    domain: 'ROUTES',
    explanation: 'Frames drawn around the pages beneath them.',
    term: 'LAYOUT',
    filters: { kinds: ['LAYOUT'] },
    preferredView: 'HIERARCHY',
    count: countWhere((route) => route.kind === 'LAYOUT'),
  },
  {
    key: 'ROUTE_GROUPS',
    label: 'Route groups',
    domain: 'ROUTES',
    explanation: 'Folders that organise the source without appearing in any address.',
    term: 'ROUTE_GROUP',
    filters: { structures: ['ROUTE_GROUP'] },
    preferredView: 'HIERARCHY',
    opensLabel: 'Opens the routes filed inside them.',
    // Counted as distinct groups rather than as routes inside them: a reader
    // asking how many groups there are is asking about the folders.
    count: (routes) =>
      new Set(
        routes.flatMap((route) =>
          route.routeGroups.map((group) => `${route.applicationId ?? route.applicationName}\u0001${group}`),
        ),
      ).size,
  },
  {
    key: 'DYNAMIC',
    label: 'Dynamic routes',
    domain: 'ROUTES',
    explanation: 'Addresses with a part that stands for a value, like [projectId].',
    term: 'DYNAMIC_SEGMENT',
    filters: { segmentKinds: ['DYNAMIC'] },
    count: countWhere((route) => route.segmentKind === 'DYNAMIC'),
  },
  {
    key: 'CATCH_ALL',
    label: 'Catch-all routes',
    domain: 'ROUTES',
    explanation: 'Addresses that match everything remaining beneath them.',
    term: 'CATCH_ALL',
    filters: { segmentKinds: ['CATCH_ALL', 'OPTIONAL'] },
    count: countWhere(
      (route) => route.segmentKind === 'CATCH_ALL' || route.segmentKind === 'OPTIONAL',
    ),
  },
  {
    key: 'PARALLEL',
    label: 'Parallel routes',
    domain: 'ROUTES',
    explanation: 'Slots filled alongside the main page of a screen.',
    term: 'PARALLEL_ROUTE',
    filters: { structures: ['PARALLEL'] },
    preferredView: 'HIERARCHY',
    count: countWhere((route) => route.parallelSlots.length > 0),
  },
  {
    key: 'INTERCEPTING',
    label: 'Intercepting routes',
    domain: 'ROUTES',
    explanation: 'Routes that take over another address in certain situations.',
    term: 'INTERCEPTING_ROUTE',
    filters: { structures: ['INTERCEPTING'] },
    preferredView: 'HIERARCHY',
    count: countWhere((route) => route.intercepting !== undefined),
  },
  {
    key: 'AUTHENTICATED',
    label: 'Routes with an authentication gate',
    domain: 'ACTIONS',
    explanation:
      'Routes where Procli found a sign-in or permission check. Routes without one are not proven to be open.',
    term: 'AUTHENTICATION_EVIDENCE',
    filters: { authentication: 'REQUIRED' },
    count: countWhere((route) => route.authentication === 'REQUIRED'),
  },
  {
    key: 'INBOUND_EVIDENCED',
    label: 'Routes something leads to',
    domain: 'ACTIONS',
    explanation: 'Routes Procli found another part of the application navigating to.',
    term: 'REACHABILITY',
    filters: { reachability: 'INBOUND_EVIDENCED' },
    count: countWhere((route) => route.reachability === 'INBOUND_EVIDENCED'),
  },
  {
    key: 'REACHABILITY_UNKNOWN',
    label: 'Routes with no inbound path found',
    domain: 'ACTIONS',
    explanation:
      'Procli found nothing leading to these. That is not the same as proving nobody can reach them.',
    term: 'REACHABILITY',
    filters: { reachability: 'NO_INBOUND_EVIDENCE' },
    count: countWhere((route) => route.reachability === 'NO_INBOUND_EVIDENCE'),
  },
  {
    key: 'UNRESOLVED',
    label: 'Routes with an unresolved destination',
    domain: 'ACTIONS',
    explanation:
      'The code points somewhere Procli could not follow — often a destination decided while the application runs.',
    term: 'UNRESOLVED_RELATIONSHIP',
    filters: { unresolvedOnly: true },
    count: countWhere((route) => route.unresolvedOutbound > 0 || route.derivation === 'BROKEN'),
  },
];

/**
 * The composition of one application, or of every route in the index.
 *
 * `applicationKey` narrows to one application; omitting it counts everything,
 * which is the repository summary. Neither combines two applications' trees —
 * that happens in the hierarchy, and this is a count.
 */
export function routeComposition(
  graph: ApplicationKnowledgeGraphDto,
  index: RouteIndex,
  options: { readonly applicationKey?: string } = {},
): readonly RouteCompositionCategory[] {
  const byDomain = new Map(graph.coverage.map((entry) => [entry.domain, entry]));

  const routes = options.applicationKey
    ? index.routes.filter(
        (route) => (route.applicationId ?? route.applicationName) === options.applicationKey,
      )
    : index.routes;

  return DEFINITIONS.map((definition) => {
    const coverage = byDomain.get(definition.domain);
    const state = coverage?.state ?? 'UNAVAILABLE';

    return {
      key: definition.key,
      label: definition.label,
      // Null when unlicensed — not the number of rows that happen to exist.
      // Rows can exist for reasons well short of a survey, and a total built
      // from the survivors reads as a complete inventory.
      count: state === 'UNAVAILABLE' ? null : definition.count(routes),
      countState: COUNT_STATE[state],
      domain: definition.domain,
      limitationCodes: coverage?.limitationCodes ?? ['COVERAGE_NOT_REPORTED'],
      explanation: definition.explanation,
      term: definition.term,
      filters: definition.filters,
      preferredView: definition.preferredView,
      opensLabel: definition.opensLabel,
    };
  });
}
