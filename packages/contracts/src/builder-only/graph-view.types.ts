/**
 * The bounded views of the Canonical Application Graph, version 1.0.0.
 *
 * `ApplicationKnowledgeGraphDto` is the whole graph. It is the right shape for
 * a projection and the wrong shape for a response: on a repository with two
 * thousand routes it carries ten thousand subjects and thirty thousand
 * relationships, each with its evidence, and every Builder Only screen was
 * fetching all of it to render forty rows. That is slow on a good connection,
 * fails on a bad one, and — because it arrives as one indivisible payload —
 * degrades to nothing rather than to less.
 *
 * So the read path has three bounded views instead, and one rule they all obey:
 * **every bounded response says what it left out.** A response carrying forty of
 * six hundred routes and no way to know that is worse than an error, because the
 * reader believes they have seen the application. Three numbers say it:
 *
 *  - `eligibleCount` — how many matched, before any bound was applied;
 *  - `returnedCount` — how many are in this response;
 *  - `truncated` — whether those differ.
 *
 * The counts are computed, never estimated. A reader deciding whether they have
 * seen everything is not helped by an approximation, and a count that is
 * sometimes wrong is a count nobody can use.
 */
import type { KnowledgeDerivationState, KnowledgeDomainCoverage } from './knowledge.types';
import type { SystemRelationshipType, SystemSubjectType } from '../system';

export const GRAPH_VIEW_CONTRACT_VERSION = '1.0.0';

/**
 * How much of the answer this response holds.
 *
 * Present on every bounded view, and deliberately not optional. An optional
 * bound is one a caller forgets to render, and the failure is silent.
 */
export interface GraphBound {
  /** How many items matched the request before the limit was applied. */
  readonly eligibleCount: number;
  /** How many are in this response. */
  readonly returnedCount: number;
  /** True when `returnedCount` is less than `eligibleCount`. */
  readonly truncated: boolean;
  /** The limit that was applied, so a caller can ask for the next page. */
  readonly limit: number;
  readonly offset: number;
}

/**
 * The header every graph screen shows.
 *
 * Small, and fetched with each view rather than separately, because a header
 * describing one snapshot above a table showing another is the exact confusion
 * this product exists to remove.
 */
export interface GraphHeader {
  readonly applicationName: string;
  /** Absent when no snapshot has been captured. Never faked to a zero-state. */
  readonly snapshotId?: string;
  readonly commitSha?: string;
  readonly branch?: string;
  readonly analysedAt?: string;
  /**
   * Whether a newer commit exists than the one analysed.
   *
   * `UNKNOWN` when nothing has checked. Not `FRESH`, because "we have not looked"
   * and "this is current" are different statements and only one of them is safe
   * to act on.
   */
  readonly freshness: 'FRESH' | 'STALE' | 'UNKNOWN';
  readonly coverage: readonly KnowledgeDomainCoverage[];
  /** Relationships whose destination could not be followed. */
  readonly unresolvedCount: number;
  /** Relationships whose destination is demonstrably absent. */
  readonly brokenCount: number;
  readonly subjectCount: number;
  readonly relationshipCount: number;
}

/* --------------------------------------------------------------- hierarchy */

/**
 * One row of the collapsible tree.
 *
 * Flat, with a depth, rather than nested. A nested tree has to be built whole
 * before any of it can be sent, which defeats the bound — and a flat row list is
 * what a virtualised list renders anyway.
 */
export interface GraphHierarchyRow {
  /** Stable across requests, so expansion survives a reload. */
  readonly id: string;
  /** The canonical subject, where the row stands for one. */
  readonly subjectId?: string;
  readonly kind: GraphHierarchyRowKind;
  readonly depth: number;
  readonly label: string;
  /** The framework's own path, where the row has one. Never a friendly name. */
  readonly technicalName?: string;
  readonly derivation?: KnowledgeDerivationState;
  /** How many children this row has, whether or not they are in this response. */
  readonly childCount: number;
  readonly expandable: boolean;
  readonly expanded: boolean;
  /** Unresolved and broken relationships below this row, counted for the badge. */
  readonly unresolvedBelow: number;
  readonly brokenBelow: number;
  readonly limitationCodes?: readonly string[];
}

export type GraphHierarchyRowKind =
  | 'REPOSITORY'
  | 'APPLICATION'
  | 'PACKAGE'
  | 'ROUTE_GROUP'
  | 'LAYOUT'
  | 'ROUTE'
  | 'COMPONENT_BAND'
  | 'COMPONENT'
  | 'ELEMENT_BAND'
  | 'ELEMENT'
  | 'ACTION_BAND'
  | 'ACTION'
  | 'API_BAND'
  | 'API';

export interface GraphHierarchyResponse {
  readonly version: typeof GRAPH_VIEW_CONTRACT_VERSION;
  readonly header: GraphHeader;
  readonly rows: readonly GraphHierarchyRow[];
  readonly bound: GraphBound;
}

/* ------------------------------------------------------------------- table */

export interface GraphTableRow {
  readonly subjectId: string;
  readonly humanName: string;
  readonly technicalName?: string;
  readonly type: SystemSubjectType;
  /** The owning application or package, where containment is evidenced. */
  readonly owner?: string;
  readonly relationshipCount: number;
  readonly derivation: KnowledgeDerivationState;
  readonly limitationCodes: readonly string[];
  /** Absent for a reader not entitled to see where evidence lives. */
  readonly sourcePath?: string;
  /**
   * Whether anything is evidenced as reaching this subject.
   *
   * Two values, not three. "Nothing reaches this" is a claim about the
   * application; the absence of an inbound edge is a claim about the analysis,
   * and they are not the same sentence.
   */
  readonly reachability: 'INBOUND_EVIDENCED' | 'NO_INBOUND_EVIDENCE';
}

export interface GraphTableResponse {
  readonly version: typeof GRAPH_VIEW_CONTRACT_VERSION;
  readonly header: GraphHeader;
  readonly rows: readonly GraphTableRow[];
  readonly bound: GraphBound;
  /** The filters that were applied, echoed so the UI can prove URL state. */
  readonly applied: GraphFilters;
}

/* ----------------------------------------------------------- neighbourhood */

/** One node of a focused neighbourhood. */
export interface GraphNeighbourhoodNode {
  readonly subjectId: string;
  readonly humanName: string;
  readonly type: SystemSubjectType;
  readonly derivation: KnowledgeDerivationState;
  /** 0 for the focus, 1 for its immediate neighbours, and so on. */
  readonly distance: number;
  /** True when this node has neighbours that are not in this response. */
  readonly hasMore: boolean;
}

/**
 * One edge of a focused neighbourhood.
 *
 * An edge either reaches a node or says what it was reaching for. Never both:
 * an edge carrying a target and a literal asserts that it followed the reference
 * and did not, and whichever the renderer reads first becomes the answer.
 */
export interface GraphNeighbourhoodEdge {
  readonly relationshipId: string;
  readonly type: SystemRelationshipType;
  readonly sourceId: string;
  readonly targetId?: string;
  readonly unresolvedTarget?: string;
  readonly derivation: KnowledgeDerivationState;
  readonly limitationCodes: readonly string[];
  /** Plain language for the edge label, so the map needs no legend to read. */
  readonly plainLabel: string;
}

export interface GraphNeighbourhoodResponse {
  readonly version: typeof GRAPH_VIEW_CONTRACT_VERSION;
  readonly header: GraphHeader;
  readonly focusSubjectId: string;
  readonly nodes: readonly GraphNeighbourhoodNode[];
  readonly edges: readonly GraphNeighbourhoodEdge[];
  readonly bound: GraphBound;
  /** Subjects on a cycle through the focus. Reported, never cut. */
  readonly cycleSubjectIds: readonly string[];
  /** Nodes in this neighbourhood that nothing else connects to. */
  readonly orphanSubjectIds: readonly string[];
}

/* ----------------------------------------------------------------- filters */

export interface GraphFilters {
  /** Free text, matched against name, path and technical identity. */
  readonly query?: string;
  readonly subjectTypes?: readonly SystemSubjectType[];
  readonly derivations?: readonly KnowledgeDerivationState[];
  readonly ownerIds?: readonly string[];
  /** Whether to keep only subjects with unresolved or broken relationships. */
  readonly resolution?: readonly GraphResolutionFilter[];
  readonly sort?: GraphTableSort;
}

export const GRAPH_RESOLUTION_FILTERS = ['RESOLVED', 'UNRESOLVED', 'BROKEN'] as const;
export type GraphResolutionFilter = (typeof GRAPH_RESOLUTION_FILTERS)[number];

export const GRAPH_TABLE_SORTS = [
  'NAME',
  'TYPE',
  'RELATIONSHIPS',
  'DERIVATION',
  'INCOMPLETENESS',
] as const;
export type GraphTableSort = (typeof GRAPH_TABLE_SORTS)[number];

/**
 * The default and maximum page sizes.
 *
 * The default is what an unparameterised request gets, and it is small on
 * purpose: a caller who has not thought about bounds should not be able to ask
 * for the whole graph by accident. The maximum is what a caller who asks for
 * more is given, because a limit a client can raise without bound is not a limit.
 */
export const GRAPH_DEFAULT_LIMIT = 100;
export const GRAPH_MAX_LIMIT = 500;

/** The default and maximum reach of a focused neighbourhood. */
export const GRAPH_DEFAULT_NEIGHBOURHOOD_DEPTH = 1;
export const GRAPH_MAX_NEIGHBOURHOOD_DEPTH = 3;
export const GRAPH_DEFAULT_NEIGHBOURHOOD_NODES = 60;
export const GRAPH_MAX_NEIGHBOURHOOD_NODES = 250;
