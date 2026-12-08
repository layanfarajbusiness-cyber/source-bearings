/**
 * The Application Knowledge Graph contract, version 1.0.0.
 *
 * This is the one shape the Builder Only interface reads. It is a projection
 * of the canonical System Model rather than a second model: subject ids,
 * relationship ids, evidence and snapshot identity all come straight through,
 * so a route on the Routes page and the same route inside a journey are the
 * same subject, not two copies that can drift apart.
 *
 * What this contract adds is the vocabulary Builder Only needs and the System
 * Model does not carry: five derivation states in the product's own words, and
 * per-domain coverage. Coverage is the load-bearing part. Without it an
 * interface has no way to distinguish "this application has no data stores"
 * from "nothing here extracts data stores yet", and the two look identical on
 * screen — an empty list. Every count in Builder Only is read against its
 * domain's coverage before it is shown, so an unanalysed domain reports itself
 * as unavailable instead of rendering an authoritative zero.
 */
import type { EvidenceRef, SystemRelationshipType, SystemSubjectType } from '../system';

export const APPLICATION_KNOWLEDGE_GRAPH_VERSION = '1.0.0';

/**
 * How strongly a claim is established, in the product's five words.
 *
 * `UNKNOWN` means the information depends on runtime data or on syntax the
 * extractor does not support. It never means absent — an unknown route target
 * and no route target are different answers, and only one of them is a gap.
 */
export type KnowledgeDerivationState =
  | 'PROVEN'
  | 'RESOLVED'
  | 'INFERRED'
  | 'UNKNOWN'
  | 'BROKEN';

/**
 * The five states as a value, strongest first.
 *
 * Exported so a request validator can reject a state that does not exist rather
 * than dropping it — a filter the server silently ignored shows the reader more
 * rows than they asked for while the filter still reads as applied, and they will
 * take the extra rows for matches.
 *
 * The order is deliberate and load-bearing: it is how strongly established each
 * state is, so a projection sorting by it does not need a second table that could
 * disagree with this one.
 */
export const KNOWLEDGE_DERIVATION_STATES = [
  'PROVEN',
  'RESOLVED',
  'INFERRED',
  'UNKNOWN',
  'BROKEN',
] as const satisfies readonly KnowledgeDerivationState[];

export type KnowledgeDomain =
  | 'ROUTES'
  | 'PAGE_STRUCTURE'
  | 'STYLES'
  | 'ACTIONS'
  | 'STATES'
  | 'JOURNEYS'
  | 'DATA_FLOW'
  | 'RECONCILIATION'
  | 'DUPLICATION';

export const KNOWLEDGE_DOMAINS = [
  'ROUTES',
  'PAGE_STRUCTURE',
  'STYLES',
  'ACTIONS',
  'STATES',
  'JOURNEYS',
  'DATA_FLOW',
  'RECONCILIATION',
  'DUPLICATION',
] as const satisfies readonly KnowledgeDomain[];

export interface KnowledgeDomainCoverage {
  readonly domain: KnowledgeDomain;
  readonly state: 'AVAILABLE' | 'PARTIAL' | 'UNAVAILABLE';
  /** Named reasons. A domain is never degraded without saying why. */
  readonly limitationCodes: readonly string[];
}

/**
 * Facts an extractor recorded about a subject that its type alone does not
 * carry — a route's pattern and kind, an application's root directory, the
 * HTTP methods a handler answers.
 *
 * Carried through from the canonical model rather than re-derived downstream.
 * A surface that needed to know a route's kind and could not read it here
 * would have to work it out from the path, and then there would be two answers
 * to the same question with nothing keeping them equal.
 *
 * Already role-projected on the way in: the canonical visibility rules pass
 * detail through an allow-list, so a reader who may not see source does not
 * receive a source path in here either.
 */
export type KnowledgeDetail = Readonly<Record<string, string | number | boolean | null>>;

export interface KnowledgeSubjectDto {
  readonly id: string;
  readonly type: SystemSubjectType;
  readonly humanName: string;
  readonly technicalName?: string;
  readonly derivation: KnowledgeDerivationState;
  readonly evidence: readonly EvidenceRef[];
  readonly limitationCodes: readonly string[];
  readonly detail?: KnowledgeDetail;
}

export interface KnowledgeRelationshipDto {
  readonly id: string;
  readonly type: SystemRelationshipType;
  readonly sourceId: string;
  readonly targetId?: string;
  /**
   * The literal the extractor was reaching for and could not resolve.
   *
   * Carried instead of a target, never alongside one: a relationship either
   * reaches a subject or says what it was looking for.
   */
  readonly unresolvedTarget?: string;
  readonly derivation: KnowledgeDerivationState;
  readonly evidence: readonly EvidenceRef[];
  readonly limitationCodes: readonly string[];
  /**
   * What kind of relationship this is, where the type alone is too coarse.
   *
   * `ROUTES_TO` covers a link a person chooses to follow, a redirect that
   * happens to them, and a framework binding between a URL and the code that
   * answers it. Those are three different sentences to a reader, and the
   * canonical model already records which one applies.
   */
  readonly detail?: KnowledgeDetail;
}

export interface ApplicationKnowledgeGraphDto {
  readonly version: typeof APPLICATION_KNOWLEDGE_GRAPH_VERSION;
  readonly projectId: string;
  /** Absent when no snapshot has been captured. Never faked to zero-state. */
  readonly snapshotId?: string;
  readonly subjects: readonly KnowledgeSubjectDto[];
  readonly relationships: readonly KnowledgeRelationshipDto[];
  readonly coverage: readonly KnowledgeDomainCoverage[];
}

/** Limitation code for a domain no extractor produces at this model version. */
export const NOT_IMPLEMENTED_IN_MODEL_VERSION =
  'NOT_IMPLEMENTED_IN_MODEL_VERSION_1_0_0';
