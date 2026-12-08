/**
 * The shapes the route catalogue works in.
 *
 * None of these is a second route identity. Every one of them carries the
 * canonical `KnowledgeSubjectDto.id` through as `subjectId`, holds no copy of
 * a subject, and exists only to answer a presentation question the contract is
 * not required to answer: what contains a route, what a row in a windowed view
 * looks like, and how much of a neighbourhood was shown.
 *
 * The readings below are deliberately two-valued where a third value would be
 * a guess. "Unauthenticated" and "unreachable" are claims about the
 * application; the absence of an auth edge or an inbound edge is a claim about
 * the analysis, and they are not the same sentence.
 */
import type {
  KnowledgeDerivationState,
  KnowledgeRelationshipDto,
  KnowledgeSubjectDto,
} from '@procli/contracts';

/** Route families, in the order the hierarchy presents them. */
export const ROUTE_FAMILIES = ['PAGE', 'API', 'SERVER_ACTION', 'WEBHOOK', 'JOB'] as const;
export type RouteFamily = (typeof ROUTE_FAMILIES)[number];

export const ROUTE_FAMILY_LABELS: Readonly<Record<RouteFamily, string>> = {
  PAGE: 'Pages',
  API: 'APIs',
  SERVER_ACTION: 'Server actions',
  WEBHOOK: 'Webhooks',
  JOB: 'Jobs',
};

/**
 * What a route *is*, as distinct from the family it belongs to.
 *
 * A family answers "where does this sort"; a kind answers "what happens when
 * somebody reaches this". They separate because the framework's special files
 * are all pages by family and none of them is a page a person visits: a
 * `loading` file is a state shown during one, and rendering the two the same
 * way is how an interface ends up claiming an application has twice the pages
 * it has.
 */
export const ROUTE_KINDS = [
  'PAGE',
  'API',
  'REDIRECT',
  'LAYOUT',
  'TEMPLATE',
  'LOADING',
  'ERROR',
  'NOT_FOUND',
  'DEFAULT',
  'SERVER_ACTION',
  'WEBHOOK',
  'JOB',
  'UNKNOWN',
] as const;
export type RouteKind = (typeof ROUTE_KINDS)[number];

export const ROUTE_KIND_LABELS: Readonly<Record<RouteKind, string>> = {
  PAGE: 'Page',
  API: 'API route',
  REDIRECT: 'Redirect',
  LAYOUT: 'Layout',
  TEMPLATE: 'Template',
  LOADING: 'Loading state',
  ERROR: 'Error state',
  NOT_FOUND: 'Not-found state',
  DEFAULT: 'Parallel-route fallback',
  SERVER_ACTION: 'Server action',
  WEBHOOK: 'Webhook',
  JOB: 'Background job',
  UNKNOWN: 'Kind not established',
};

/**
 * Segment kinds, weakest match constraint last.
 *
 * `[[...slug]]` is classified `OPTIONAL` rather than `CATCH_ALL`: it is both,
 * and optionality is the stronger statement, because it decides whether the
 * URL matches at all rather than how much of it is captured.
 */
export const ROUTE_SEGMENT_KINDS = ['STATIC', 'DYNAMIC', 'OPTIONAL', 'CATCH_ALL'] as const;
export type RouteSegmentKind = (typeof ROUTE_SEGMENT_KINDS)[number];

export const ROUTE_SEGMENT_KIND_LABELS: Readonly<Record<RouteSegmentKind, string>> = {
  STATIC: 'Static segments',
  DYNAMIC: 'Dynamic segment',
  OPTIONAL: 'Optional segment',
  CATCH_ALL: 'Catch-all segment',
};

/**
 * The five derivation states in the words a reader can act on.
 *
 * Never runtime wording. "Is wired to" and "source indicates" are claims a
 * static analysis can support; "works" is not, and the difference is the whole
 * accuracy contract. Declared here so the table, the filter list and the
 * active-filter chip cannot end up describing the same state three ways.
 */
export const ROUTE_DERIVATION_LABELS: Readonly<Record<KnowledgeDerivationState, string>> = {
  PROVEN: 'Proven by source',
  RESOLVED: 'Resolved through imports',
  INFERRED: 'Inferred from evidence',
  UNKNOWN: 'Unknown to static reading',
  BROKEN: 'References something unresolvable',
};

export type RouteAuthenticationReading = 'REQUIRED' | 'NOT_ESTABLISHED';
export type RouteReachabilityReading = 'INBOUND_EVIDENCED' | 'NO_INBOUND_EVIDENCE';

export interface RouteSegment {
  readonly text: string;
  readonly kind: RouteSegmentKind;
}

/**
 * The App Router file conventions, named once.
 *
 * Declared here rather than beside the parser because every other module in
 * the catalogue reads these shapes, and a parser that owned them would have to
 * be imported by the type module that the parser itself imports.
 */
export const ROUTE_SPECIAL_FILES = [
  'page',
  'route',
  'layout',
  'template',
  'loading',
  'error',
  'global-error',
  'not-found',
  'default',
] as const;

export type RouteSpecialFile = (typeof ROUTE_SPECIAL_FILES)[number];

export interface RouteSourceStructure {
  /** True when the path matched the App Router convention. */
  readonly recognised: boolean;
  /** The routing convention the path follows. Only the App Router is read. */
  readonly routerConvention?: 'APP';
  /** The directory the route file sits in, verbatim. */
  readonly directory?: string;
  readonly specialFile?: RouteSpecialFile;
  /** Route groups containing this route, outermost first, with parentheses. */
  readonly routeGroups: readonly string[];
  /** Parallel route slots, with the `@`. */
  readonly parallelSlots: readonly string[];
  /** The interception marker and the segment it intercepts, where present. */
  readonly intercepting?: { readonly marker: string; readonly segment: string };
  /**
   * Every directory segment beneath the application root, in source form.
   *
   * Source form is the point: `[projectId]` is what a builder searches their
   * own repository for, and `:projectId` is a normalisation Procli applied.
   */
  readonly sourceSegments: readonly RouteSegment[];
  /** The segments that reach the URL: groups and slots removed. */
  readonly urlSegments: readonly RouteSegment[];
}


/** Where a search term was found, so a result can say why it matched. */
export const ROUTE_SEARCH_FIELDS = [
  'NAME',
  'URL',
  'SOURCE_FILE',
  'LAYOUT',
  'COMPONENT',
  'HANDLER',
  'IDENTITY',
] as const;
export type RouteSearchField = (typeof ROUTE_SEARCH_FIELDS)[number];

export const ROUTE_SEARCH_FIELD_LABELS: Readonly<Record<RouteSearchField, string>> = {
  NAME: 'name',
  URL: 'URL',
  SOURCE_FILE: 'source file',
  LAYOUT: 'layout',
  COMPONENT: 'component',
  HANDLER: 'handler',
  IDENTITY: 'canonical identity',
};

export interface RouteSearchable {
  readonly field: RouteSearchField;
  readonly value: string;
  /** The same value lowercased, so matching never rebuilds it. */
  readonly folded: string;
}

/**
 * One route, flattened for every view.
 *
 * Compact on purpose: this is the only structure in the module whose size
 * grows with the repository, so it holds strings, enums and id lists rather
 * than nested nodes, and the search haystack is built once here instead of on
 * every keystroke.
 */
export interface RouteRecord {
  readonly subjectId: string;
  readonly humanName: string;
  /** The framework's own path, verbatim. Never a capability label. */
  readonly path: string;
  /**
   * The address a person can visit, with route groups and slots removed.
   *
   * Absent where the source file did not match a convention Procli reads: a
   * URL guessed from an unrecognised layout is exactly the kind of confident
   * wrong answer this product exists not to give.
   */
  readonly urlPath?: string;
  /**
   * The other spelling, where the extractor's pattern and the source tree
   * disagree about the same route. Both are kept; neither is preferred.
   */
  readonly pathConflict?: string;
  readonly family: RouteFamily;
  readonly kind: RouteKind;
  readonly applicationId?: string;
  readonly applicationName: string;
  /** The inherited layout where one is evidenced, else the parent URL segment. */
  readonly groupingLabel: string;
  /** Containing route-group subjects, where the model carries them. */
  readonly routeGroupIds: readonly string[];
  /** Layout routes on this route's own ancestor path, outermost first. */
  readonly inheritedLayoutIds: readonly string[];
  /** Route groups read from the source tree, outermost first, e.g. `(marketing)`. */
  readonly routeGroups: readonly string[];
  readonly parallelSlots: readonly string[];
  readonly intercepting?: { readonly marker: string; readonly segment: string };
  readonly segmentKind: RouteSegmentKind;
  /** Display segments, in the framework's own form where it is readable. */
  readonly segments: readonly RouteSegment[];
  readonly source: RouteSourceStructure;
  /** The tree path this route hangs from: application, then source segments. */
  readonly branchKeys: readonly string[];
  readonly derivation: KnowledgeDerivationState;
  readonly authentication: RouteAuthenticationReading;
  readonly reachability: RouteReachabilityReading;
  readonly inboundCount: number;
  readonly unresolvedOutbound: number;
  readonly filePath?: string;
  readonly directory?: string;
  readonly limitationCodes: readonly string[];
  /** How much about this route is not established. Higher is less complete. */
  readonly incompleteness: number;
  /** Lowercased haystack: name, path, file, component, handler and labels. */
  readonly haystack: string;
  /** The same content, field by field, so a match can say where it landed. */
  readonly searchable: readonly RouteSearchable[];
}

/** One application, and what it owns. */
export interface RouteApplication {
  readonly subjectId?: string;
  readonly name: string;
  /** The application's root directory, where the model records one. */
  readonly root?: string;
  /** The framework, where something evidenced it. Never guessed from a path. */
  readonly framework?: string;
  readonly routeCount: number;
}

export interface RouteIndex {
  readonly routes: readonly RouteRecord[];
  readonly bySubjectId: ReadonlyMap<string, RouteRecord>;
  readonly outgoing: ReadonlyMap<string, readonly KnowledgeRelationshipDto[]>;
  readonly incoming: ReadonlyMap<string, readonly KnowledgeRelationshipDto[]>;
  /** Every canonical subject, by id. References, never copies. */
  readonly subjects: ReadonlyMap<string, KnowledgeSubjectDto>;
  /** Applications in a stable order, each with the routes it owns. */
  readonly applications: readonly RouteApplication[];
}

/**
 * Structural facts a reader filters by that are not a route's own kind.
 *
 * A route group is not a route, and neither is a parallel slot — they are
 * things a route sits inside. Overview counts them, so the count has to open
 * something, and "the routes inside a route group" is the honest answer to
 * "show me the route groups".
 */
export const ROUTE_STRUCTURES = ['ROUTE_GROUP', 'PARALLEL', 'INTERCEPTING'] as const;
export type RouteStructure = (typeof ROUTE_STRUCTURES)[number];

export const ROUTE_STRUCTURE_LABELS: Readonly<Record<RouteStructure, string>> = {
  ROUTE_GROUP: 'Inside a route group',
  PARALLEL: 'Fills a parallel slot',
  INTERCEPTING: 'Intercepts another address',
};

export interface RouteFilters {
  /** `undefined` means every application; an empty list means the same. */
  readonly applicationIds?: readonly string[];
  readonly families?: readonly RouteFamily[];
  readonly kinds?: readonly RouteKind[];
  readonly segmentKinds?: readonly RouteSegmentKind[];
  readonly authentication?: RouteAuthenticationReading;
  readonly reachability?: RouteReachabilityReading;
  readonly derivations?: readonly KnowledgeDerivationState[];
  /** Only routes whose source reaches for something nothing resolves. */
  readonly unresolvedOnly?: boolean;
  /** Only routes carrying one of the structural facts above. */
  readonly structures?: readonly RouteStructure[];
  /** A source directory prefix, e.g. `apps/web/src/app/(marketing)`. */
  readonly sourceDirectory?: string;
}

export type RouteSort = 'HIERARCHY' | 'PATH' | 'INCOMPLETENESS';

export interface RouteWindowRequest {
  readonly query?: string;
  readonly filters?: RouteFilters;
  readonly sort?: RouteSort;
  /** Group ids currently open. `'*'` opens everything, for search results. */
  readonly expandedGroupIds?: readonly string[];
  readonly offset?: number;
  readonly limit?: number;
  /** A route whose ancestors are opened whatever else is expanded. */
  readonly revealSubjectId?: string;
}

/* ------------------------------------------------------------- the tree */

export const ROUTE_TREE_ROW_KINDS = [
  'APPLICATION',
  'ROUTE_GROUP',
  'PARALLEL_SLOT',
  'SEGMENT',
  'ROUTE',
] as const;
export type RouteTreeRowKind = (typeof ROUTE_TREE_ROW_KINDS)[number];

/**
 * One visible row of the hierarchy.
 *
 * Carries what a tree row can usefully show and nothing more; everything else
 * belongs in the inspector. `childrenLoaded` is the load-bearing field: a
 * branch whose children are not in this window must not read as a branch with
 * no children, and those are the same empty space on screen.
 */
export interface RouteTreeRow {
  readonly kind: RouteTreeRowKind;
  readonly id: string;
  readonly depth: number;
  readonly label: string;
  /** Every ancestor label, outermost first — the full path to this row. */
  readonly ancestorLabels: readonly string[];
  /** Whether this row's label appears in the address a person visits. */
  readonly inUrl: boolean;
  readonly segmentKind?: RouteSegmentKind;
  readonly routeKind?: RouteKind;
  readonly subjectId?: string;
  readonly path?: string;
  readonly urlPath?: string;
  readonly expanded?: boolean;
  /** Routes beneath this row, whether or not they are drawn. */
  readonly routeCount?: number;
  /** Direct children beneath this row. */
  readonly childCount?: number;
  readonly childrenLoaded: boolean;
  readonly derivation?: KnowledgeDerivationState;
  readonly authentication?: RouteAuthenticationReading;
  readonly reachability?: RouteReachabilityReading;
  readonly limitationCodes?: readonly string[];
  readonly unresolvedOutbound?: number;
  readonly selected?: boolean;
  /** Layout routes inherited at this point, where the tree evidences them. */
  readonly layoutIds?: readonly string[];
}

export interface RouteTreeView {
  readonly rows: readonly RouteTreeRow[];
  readonly offset: number;
  readonly limit: number;
  /** Rows the current expansion would show in full. Counted, never collected. */
  readonly totalRows: number;
  readonly matchedRoutes: number;
  readonly truncated: boolean;
  /** Branch ids the caller should treat as open, including revealed ancestors. */
  readonly expandedIds: readonly string[];
}

/* ------------------------------------------------------------- the table */

export interface RouteTableRow {
  readonly subjectId: string;
  readonly name: string;
  readonly path: string;
  readonly urlPath?: string;
  readonly pathConflict?: string;
  readonly kind: RouteKind;
  readonly family: RouteFamily;
  readonly applicationName: string;
  readonly containerLabel: string;
  readonly authentication: RouteAuthenticationReading;
  readonly reachability: RouteReachabilityReading;
  readonly derivation: KnowledgeDerivationState;
  readonly filePath?: string;
  readonly limitationCodes: readonly string[];
  readonly unresolvedOutbound: number;
  /** Where the search terms were found, empty when nothing was searched. */
  readonly matchedFields: readonly RouteSearchable[];
}

export interface RouteTableView {
  readonly rows: readonly RouteTableRow[];
  readonly offset: number;
  readonly limit: number;
  readonly matchedRoutes: number;
  readonly truncated: boolean;
}
