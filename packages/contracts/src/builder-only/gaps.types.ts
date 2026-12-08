/**
 * The Builder Only diagnostic contract, version 1.0.0.
 *
 * One shape for everything the Gaps destination shows: broken references,
 * reachability, broken experiences, frontend/backend reconciliation,
 * backend-only observations, missing states and duplication candidates. They
 * are one contract rather than six because they are one question — "what
 * should I look at first?" — and six contracts would be six places for the
 * same finding to be counted twice.
 *
 * Four rules run through every type here. Each exists because the opposite is
 * the natural thing to build and reads as a fact about the application rather
 * than about the analysis.
 *
 * - **An unknown is never a defect.** The classification is carried on every
 *   finding and there are four of them, not two. "The source references a
 *   route that does not exist" and "the destination is computed at run time"
 *   are different sentences, and only the first is somebody's bug.
 * - **One cause is one finding.** A missing server action that breaks a
 *   button, stops a journey, strands a data flow and affects four routes is
 *   one finding with four impacts. The root-cause fingerprint is what holds
 *   that together across snapshots and across analyzers.
 * - **Nothing is matched by name.** A frontend requirement and a backend
 *   capability are reconciled through a resolved call path, a binding, a
 *   method and normalized path, or a declared schema identity. Two things
 *   called `email` are not evidence of anything.
 * - **Coverage gates the claim.** Every finding names the coverage it needed
 *   in order to be made, so a claim resting on a domain that was only
 *   partially analysed cannot be read as if the analysis were complete.
 */
import type { EvidenceRef } from '../system';
import type {
  KnowledgeDerivationState,
  KnowledgeDomain,
  KnowledgeDomainCoverage,
} from './knowledge.types';

export const GAPS_MODEL_VERSION = '1.0.0';

/* --------------------------------------------------------- classification */

/**
 * What kind of claim a finding is, in the four words the product uses.
 *
 * The order is deliberate and load-bearing: it is how much a reader should
 * worry, and it is what the catalogue's priority grouping reads. It is not a
 * severity scale — severity is derived from evidenced impact, which is a
 * different question from how well established the claim is.
 */
export type GapClassification =
  /** Evidence proves a reference, contract or structure is wrong. */
  | 'CONFIRMED_DEFECT'
  /** Evidence suggests a problem; static analysis cannot prove the intent. */
  | 'PROBABLE_CONCERN'
  /** A useful fact that may well be intentional. Never a defect by default. */
  | 'INFORMATIONAL'
  /** Procli could not complete the analysis. Not a property of the application. */
  | 'ANALYSIS_LIMITATION';

export const GAP_CLASSIFICATIONS = [
  'CONFIRMED_DEFECT',
  'PROBABLE_CONCERN',
  'INFORMATIONAL',
  'ANALYSIS_LIMITATION',
] as const satisfies readonly GapClassification[];

/** The families a finding belongs to. One per finding, never a list. */
export type GapCategory =
  | 'BROKEN_REFERENCE'
  | 'REACHABILITY'
  | 'BROKEN_EXPERIENCE'
  | 'FRONTEND_EXPECTATION'
  | 'BACKEND_OBSERVATION'
  | 'CONTRACT_MISMATCH'
  | 'MISSING_STATE'
  | 'DUPLICATION'
  | 'ANALYSIS_LIMITATION';

export const GAP_CATEGORIES = [
  'BROKEN_REFERENCE',
  'REACHABILITY',
  'BROKEN_EXPERIENCE',
  'FRONTEND_EXPECTATION',
  'BACKEND_OBSERVATION',
  'CONTRACT_MISMATCH',
  'MISSING_STATE',
  'DUPLICATION',
  'ANALYSIS_LIMITATION',
] as const satisfies readonly GapCategory[];

/**
 * The specific thing found, inside its category.
 *
 * A closed union rather than free text, because the subcategory is what the
 * plain-language wording is composed from and what the accuracy corpus asserts
 * against. A free-text subcategory would let two analyzers describe the same
 * finding in two ways, and then the corpus could only check that *something*
 * was found.
 */
export type GapSubcategory =
  /* BROKEN_REFERENCE */
  | 'LINK_TO_MISSING_ROUTE'
  | 'REDIRECT_TO_MISSING_ROUTE'
  | 'MISSING_IMPORT_TARGET'
  | 'FORM_ACTION_TARGET_MISSING'
  | 'SERVER_ACTION_MISSING'
  | 'ROUTE_HANDLER_MISSING'
  | 'INTERNAL_API_TARGET_MISSING'
  | 'JOURNEY_TRANSITION_TARGET_MISSING'
  | 'DATA_FLOW_SUBJECT_MISSING'
  | 'REMOVED_SUBJECT_STILL_REFERENCED'
  | 'CONTRADICTORY_RELATIONSHIP'
  | 'DUPLICATE_ROUTE_OWNERSHIP'
  /* REACHABILITY */
  | 'PROVEN_UNREACHABLE_ROUTE'
  | 'NO_INBOUND_PATH_ESTABLISHED'
  | 'REACHED_ONLY_BY_DECLARATION'
  | 'REACHED_ONLY_THROUGH_UNRESOLVED_TRANSITION'
  | 'REACHABILITY_UNAVAILABLE'
  /* BROKEN_EXPERIENCE */
  | 'ACTION_WITH_BROKEN_TARGET'
  | 'JOURNEY_ENDS_AT_BROKEN_TRANSITION'
  | 'CONTROL_HANDLER_UNRESOLVABLE'
  | 'FORM_WITHOUT_SUBMISSION_PATH'
  | 'STATE_WITHOUT_EXIT'
  | 'REDIRECT_LOOP'
  | 'NAVIGATION_CYCLE_BLOCKS_DESTINATION'
  | 'RETRY_WITH_BROKEN_TARGET'
  | 'SUCCESS_SCREEN_UNREACHABLE'
  | 'DISPLAYED_RESULT_WITH_BROKEN_FLOW'
  /* FRONTEND_EXPECTATION */
  | 'ACTION_WITHOUT_BACKEND_TARGET'
  | 'FIELD_NOT_ACCEPTED_BY_BACKEND'
  | 'REQUIRED_BACKEND_FIELD_ABSENT'
  | 'RESPONSE_FIELD_NOT_RETURNED'
  | 'OUTCOME_NOT_REPRESENTED_BY_BACKEND'
  | 'UNSUPPORTED_METHOD_OR_PATH'
  | 'SYNCHRONOUS_EXPECTATION_OF_ASYNC_WORK'
  | 'AUTHENTICATED_CALL_WITHOUT_ACCESS_TRANSITION'
  /* BACKEND_OBSERVATION */
  | 'NO_EVIDENCED_FRONTEND_CALLER'
  /* CONTRACT_MISMATCH */
  | 'METHOD_MISMATCH'
  | 'PATH_MISMATCH'
  | 'FIELD_NAME_MISMATCH'
  | 'FIELD_TYPE_MISMATCH'
  | 'FIELD_REQUIREDNESS_MISMATCH'
  | 'ENUM_VALUE_MISMATCH'
  | 'VALIDATION_CONSTRAINT_MISMATCH'
  | 'REQUEST_ENCODING_MISMATCH'
  | 'RESPONSE_FIELD_MISMATCH'
  | 'STATUS_MISMATCH'
  | 'SYNCHRONY_MISMATCH'
  | 'ACCESS_EXPECTATION_MISMATCH'
  /* MISSING_STATE */
  | 'ERROR_RESPONSE_WITHOUT_PRESENTATION'
  | 'VALIDATION_REJECTION_WITHOUT_MESSAGE'
  | 'ASYNC_SUBMISSION_WITHOUT_PENDING_STATE'
  | 'EMPTY_BRANCH_WITHOUT_CONTENT'
  | 'RETRY_WITHOUT_TARGET'
  | 'PERMISSION_DENIAL_WITHOUT_STATE'
  /* DUPLICATION */
  | 'EXACT_DUPLICATE'
  | 'STRONG_DUPLICATE_CANDIDATE'
  | 'SIMILAR_PATTERN'
  /* ANALYSIS_LIMITATION */
  | 'DOMAIN_NOT_ANALYSED'
  | 'DOMAIN_PARTIALLY_ANALYSED'
  | 'COMPARISON_NOT_POSSIBLE';

/**
 * How a finding's lifecycle stands against the previous snapshot.
 *
 * `UNAVAILABLE_FOR_COMPARISON` is the one that earns its length. A finding
 * that vanished because the newer snapshot analysed less is not resolved, and
 * calling it resolved is the most expensive mistake this model can make: it
 * tells somebody a bug is fixed on the strength of Procli having looked less
 * hard.
 */
export type GapLifecycleState =
  | 'NEW'
  | 'CONTINUING'
  | 'CHANGED'
  | 'RESOLVED'
  | 'UNAVAILABLE_FOR_COMPARISON';

export const GAP_LIFECYCLE_STATES = [
  'NEW',
  'CONTINUING',
  'CHANGED',
  'RESOLVED',
  'UNAVAILABLE_FOR_COMPARISON',
] as const satisfies readonly GapLifecycleState[];

/**
 * How the default view is grouped.
 *
 * Priority rather than severity. Severity implies a scale somebody could argue
 * with; these are four different *actions* — fix it, look at it, know about
 * it, and give Procli more to work with — plus the one group that is about the
 * previous snapshot rather than this one.
 */
export type GapPriorityGroup =
  | 'NEEDS_ATTENTION'
  | 'WORTH_REVIEWING'
  | 'INFORMATIONAL'
  | 'NEEDS_MORE_EVIDENCE'
  | 'RESOLVED_SINCE_PREVIOUS';

export const GAP_PRIORITY_GROUPS = [
  'NEEDS_ATTENTION',
  'WORTH_REVIEWING',
  'INFORMATIONAL',
  'NEEDS_MORE_EVIDENCE',
  'RESOLVED_SINCE_PREVIOUS',
] as const satisfies readonly GapPriorityGroup[];

/* ------------------------------------------------------------ the subjects */

/** What a finding is about, by canonical identity. Never a second identity. */
export interface GapSubjectRefDto {
  /** The canonical subject id, where the finding is about a subject. */
  readonly subjectId?: string;
  /** The canonical relationship id, where it is about an edge. */
  readonly relationshipId?: string;
  /** What kind of thing this is, in the product's words. */
  readonly kind: string;
  readonly humanName: string;
  /** The literal the source wrote, where nothing resolved. */
  readonly unresolvedTarget?: string;
}

/**
 * One experience a finding reaches.
 *
 * Carried as a list on the finding rather than as separate findings, because
 * a root cause with nine impacts is one problem — and the reader has to be
 * able to expand from the cause into every route, journey, element and flow it
 * touches without the count of problems changing.
 */
export interface GapImpactDto {
  readonly kind: 'ROUTE' | 'PAGE_ELEMENT' | 'JOURNEY' | 'DATA_FLOW' | 'BACKEND_SUBJECT';
  /** The canonical id: a route subject, a page node, a screen, a flow. */
  readonly id: string;
  readonly humanName: string;
  /** The route pattern, where the impact is or sits inside a route. */
  readonly routePattern?: string;
  /** The route subject, so every impact can link back to one page. */
  readonly routeSubjectId?: string;
  /** True when this impact sits on an evidenced entry path into the app. */
  readonly onEntryPath?: boolean;
}

/* -------------------------------------------------------------- annotation */

/** What a builder can say about a finding. Never changes the finding. */
export type GapAnnotationStatus =
  | 'ACKNOWLEDGED'
  | 'INTENTIONAL'
  | 'FALSE_POSITIVE'
  | 'NEEDS_INVESTIGATION'
  | 'RESOLVED_EXTERNALLY';

export const GAP_ANNOTATION_STATUSES = [
  'ACKNOWLEDGED',
  'INTENTIONAL',
  'FALSE_POSITIVE',
  'NEEDS_INVESTIGATION',
  'RESOLVED_EXTERNALLY',
] as const satisfies readonly GapAnnotationStatus[];

/**
 * A reader's own note, carried beside the finding and never inside it.
 *
 * `orphaned` is the honest state for a note whose finding no longer exists
 * under that fingerprint. Reattaching it to the nearest similar finding would
 * move somebody's "this is intentional" onto a different problem, which is
 * worse than losing the link.
 */
export interface GapAnnotationDto {
  readonly findingFingerprint: string;
  readonly status: GapAnnotationStatus;
  readonly note?: string;
  readonly reason?: string;
  readonly authorUserId: string;
  readonly updatedAt: string;
  /** True when no finding in this snapshot carries the fingerprint. */
  readonly orphaned: boolean;
}

/* ------------------------------------------------------- reconciliation */

/** How well one frontend requirement and one backend capability agree. */
export type ReconciliationStatus =
  | 'MATCHED'
  | 'PARTIALLY_MATCHED'
  | 'FRONTEND_REQUIREMENT_UNMATCHED'
  | 'BACKEND_CAPABILITY_UNUSED'
  | 'CONFLICTING_CONTRACT'
  | 'AMBIGUOUS'
  | 'UNAVAILABLE';

export const RECONCILIATION_STATUSES = [
  'MATCHED',
  'PARTIALLY_MATCHED',
  'FRONTEND_REQUIREMENT_UNMATCHED',
  'BACKEND_CAPABILITY_UNUSED',
  'CONFLICTING_CONTRACT',
  'AMBIGUOUS',
  'UNAVAILABLE',
] as const satisfies readonly ReconciliationStatus[];

/**
 * Why a frontend requirement and a backend capability were paired.
 *
 * Every one of these is a path the extractor followed. None of them is a name
 * that looked similar, and the absence of a `SIMILAR_NAME` member here is the
 * contract this model makes with its reader: a shown match can be checked.
 */
export type ReconciliationMatchBasis =
  /** A canonical CALLS/INVOKES/SUBMITS relationship reached the capability. */
  | 'CALL_RELATIONSHIP'
  /** A route literal resolved to the route the capability answers. */
  | 'RESOLVED_ROUTE_TARGET'
  /** A form or control is bound to the server action by the framework. */
  | 'SERVER_ACTION_BINDING'
  /** The method and normalized path agree, and a call path reaches it. */
  | 'METHOD_AND_PATH'
  /** Both sides read the same declared schema subject. */
  | 'SCHEMA_IDENTITY'
  /** A traced flow carries the field from one side to the other. */
  | 'FIELD_LINEAGE'
  /** Somebody wrote the binding down. */
  | 'DECLARED';

export const RECONCILIATION_MATCH_BASES = [
  'CALL_RELATIONSHIP',
  'RESOLVED_ROUTE_TARGET',
  'SERVER_ACTION_BINDING',
  'METHOD_AND_PATH',
  'SCHEMA_IDENTITY',
  'FIELD_LINEAGE',
  'DECLARED',
] as const satisfies readonly ReconciliationMatchBasis[];

/** One field, as one side states it. */
export interface ReconciliationFieldDto {
  readonly name: string;
  readonly type?: string;
  readonly required?: boolean;
  /** Enum members, where the source states a closed set. */
  readonly enumValues?: readonly string[];
  /** Constraints as the source states them: `min 1`, `max 280`, `email`. */
  readonly constraints: readonly string[];
  readonly evidence: readonly EvidenceRef[];
}

/** How one row of the two-sided comparison stands. */
export type ReconciliationFieldStatus =
  | 'MATCHED'
  | 'MISSING_ON_BACKEND'
  | 'MISSING_ON_FRONTEND'
  | 'RENAMED'
  | 'TYPE_CONFLICT'
  | 'CONSTRAINT_CONFLICT'
  | 'UNRESOLVED'
  | 'UNAVAILABLE';

export interface ReconciliationFieldRowDto {
  readonly id: string;
  readonly status: ReconciliationFieldStatus;
  readonly frontend?: ReconciliationFieldDto;
  readonly backend?: ReconciliationFieldDto;
  /** Why these two were paired. Absent when the row has only one side. */
  readonly basis?: ReconciliationMatchBasis;
  /** The exact difference, in words, where there is one. */
  readonly difference?: string;
  /**
   * What a `CONSTRAINT_CONFLICT` is about.
   *
   * Carried as a value because the finding that follows has a different
   * subcategory for each, and reading the kind back out of the sentence would
   * make a change of wording a change of classification.
   */
  readonly conflictKind?: 'REQUIREDNESS' | 'ACCEPTED_VALUES' | 'BOUND';
  /** A traced flow that carries this field, for "follow it into Data Flow". */
  readonly dataFlowId?: string;
  readonly dataFlowStepId?: string;
  readonly limitationCodes: readonly string[];
}

/** What a frontend path expects of a backend. */
export interface FrontendRequirementDto {
  readonly id: string;
  /** The canonical subject that makes the request. */
  readonly subjectId?: string;
  readonly humanName: string;
  readonly routeSubjectId?: string;
  readonly routePattern?: string;
  /** The page element, where the requirement is a control. */
  readonly pageNodeId?: string;
  readonly method?: string;
  /** Normalized: `/api/orders/[id]`, never the literal with a value in it. */
  readonly path?: string;
  /** The target the frontend was reaching for, unresolved. */
  readonly unresolvedTarget?: string;
  readonly requestFields: readonly ReconciliationFieldDto[];
  readonly expectedResponseFields: readonly ReconciliationFieldDto[];
  readonly expectedOutcomes: readonly string[];
  readonly expectsSynchronousCompletion: boolean;
  readonly requiresAuthentication: boolean;
  readonly derivation: KnowledgeDerivationState;
  readonly evidence: readonly EvidenceRef[];
  readonly limitationCodes: readonly string[];
}

/** What a backend actually offers. */
export interface BackendCapabilityDto {
  readonly id: string;
  readonly subjectId?: string;
  readonly humanName: string;
  readonly kind:
    | 'ROUTE_HANDLER'
    | 'SERVER_ACTION'
    | 'API_ENDPOINT'
    | 'SERVICE'
    | 'DATA_OPERATION'
    | 'BACKGROUND_JOB'
    | 'WEBHOOK'
    | 'EXTERNAL_INTEGRATION';
  readonly method?: string;
  readonly path?: string;
  readonly acceptedFields: readonly ReconciliationFieldDto[];
  readonly responseFields: readonly ReconciliationFieldDto[];
  /** The declared validation subject, where one was resolved. */
  readonly validationSubjectId?: string;
  readonly errorOutcomes: readonly string[];
  readonly successStatuses: readonly string[];
  readonly asynchronous: boolean;
  readonly requiresAuthentication: boolean;
  /** True where a declaration states this is reached from outside the repo. */
  readonly declaredExternalEntryPoint: boolean;
  readonly derivation: KnowledgeDerivationState;
  readonly evidence: readonly EvidenceRef[];
  readonly limitationCodes: readonly string[];
}

export interface ReconciliationRecordDto {
  readonly id: string;
  readonly status: ReconciliationStatus;
  readonly frontend?: FrontendRequirementDto;
  readonly backend?: BackendCapabilityDto;
  /**
   * Every capability a requirement could have meant, when more than one did.
   *
   * Preserved rather than narrowed to a best guess. Picking one would present
   * a coin toss with the same confidence as a resolved binding.
   */
  readonly candidateBackendIds: readonly string[];
  readonly basis: readonly ReconciliationMatchBasis[];
  /** Why these two are paired, in words a reader can check against source. */
  readonly matchExplanation: string;
  readonly fields: readonly ReconciliationFieldRowDto[];
  readonly derivation: KnowledgeDerivationState;
  readonly limitationCodes: readonly string[];
}

/* ---------------------------------------------------------- duplication */

/** What was compared. Blocking happens per category; nothing crosses one. */
export type DuplicationCategory =
  | 'ROUTE_PATTERN'
  | 'COMPONENT'
  | 'PAGE_STRUCTURE'
  | 'VISIBLE_ELEMENT_STRUCTURE'
  | 'VALIDATION_SCHEMA'
  | 'HANDLER'
  | 'SERVICE'
  | 'TRANSFORMATION'
  | 'DATA_MAPPING'
  | 'ERROR_MESSAGE'
  | 'ACCESS_RULE'
  | 'API_CONTRACT'
  | 'BUSINESS_RULE';

export const DUPLICATION_CATEGORIES = [
  'ROUTE_PATTERN',
  'COMPONENT',
  'PAGE_STRUCTURE',
  'VISIBLE_ELEMENT_STRUCTURE',
  'VALIDATION_SCHEMA',
  'HANDLER',
  'SERVICE',
  'TRANSFORMATION',
  'DATA_MAPPING',
  'ERROR_MESSAGE',
  'ACCESS_RULE',
  'API_CONTRACT',
  'BUSINESS_RULE',
] as const satisfies readonly DuplicationCategory[];

/**
 * How alike two things are, and how much that is worth acting on.
 *
 * `INTENTIONAL_REUSE` is in the same union on purpose. Two references to one
 * canonical component are the *good* outcome, and a model that could only say
 * "duplicate" or "not compared" would have to report reuse as a problem or
 * drop it silently — and a reader who sees the same component twice deserves
 * to be told it is the same component.
 */
export type DuplicationClassification =
  | 'EXACT_DUPLICATE'
  | 'STRONG_DUPLICATE_CANDIDATE'
  | 'SIMILAR_PATTERN'
  | 'INTENTIONAL_REUSE'
  | 'UNAVAILABLE';

export const DUPLICATION_CLASSIFICATIONS = [
  'EXACT_DUPLICATE',
  'STRONG_DUPLICATE_CANDIDATE',
  'SIMILAR_PATTERN',
  'INTENTIONAL_REUSE',
  'UNAVAILABLE',
] as const satisfies readonly DuplicationClassification[];

/** One side of a comparison. */
export interface DuplicationMemberDto {
  readonly subjectId?: string;
  readonly humanName: string;
  /** The normalized structure, as a readable outline. Never raw source. */
  readonly normalizedOutline: readonly string[];
  /** The operations this member performs, in order. */
  readonly operations: readonly string[];
  readonly routeSubjectIds: readonly string[];
  readonly evidence: readonly EvidenceRef[];
}

export interface DuplicationCandidateDto {
  readonly id: string;
  readonly category: DuplicationCategory;
  readonly classification: DuplicationClassification;
  /** The normalized fingerprint both members share. */
  readonly fingerprint: string;
  readonly members: readonly DuplicationMemberDto[];
  /** What was found to be the same, dimension by dimension. */
  readonly sharedDimensions: readonly string[];
  /** What differs, stated rather than implied by its absence. */
  readonly differences: readonly string[];
  readonly sharedOperations: readonly string[];
  readonly differentOperations: readonly string[];
  /** Where consolidating might help, and where it plainly would not. */
  readonly consolidationNote: string;
  readonly confidence: number;
  readonly limitationCodes: readonly string[];
}

/* ------------------------------------------------------------- the finding */

/**
 * One diagnostic claim.
 *
 * `fingerprint` is the identity that survives a re-analysis: it is built from
 * the category, subcategory and the canonical subjects involved, never from
 * the title. A title-based key would report a finding as resolved and a new
 * one as appeared the first time somebody reworded a sentence.
 */
export interface GapFindingDto {
  readonly id: string;
  /** Stable across snapshots for the same underlying problem. */
  readonly fingerprint: string;
  /**
   * The cause several findings share, where they share one.
   *
   * Equal to `fingerprint` for a finding that is its own cause. Two findings
   * with the same `rootCauseFingerprint` are one problem with two impacts, and
   * the catalogue collapses them by default.
   */
  readonly rootCauseFingerprint: string;
  readonly category: GapCategory;
  readonly subcategory: GapSubcategory;
  readonly classification: GapClassification;
  readonly derivation: KnowledgeDerivationState;
  /** 0 to 1. Reported beside the classification, never instead of it. */
  readonly confidence: number;
  readonly primarySubject: GapSubjectRefDto;
  readonly relatedSubjects: readonly GapSubjectRefDto[];
  readonly impacts: readonly GapImpactDto[];
  readonly evidence: readonly EvidenceRef[];
  /** One line a non-coder can read. Never contains a file path. */
  readonly title: string;
  /** What was found, in plain language. Composed, never free text. */
  readonly explanation: string;
  /**
   * The same two sentences with nothing quoted from the source.
   *
   * Carried beside `title` and `explanation` for the same reason a data-flow
   * step carries `plainLabel` beside `label`. The useful version of a broken
   * reference names what the source was reaching for — “this points at
   * `./missing-actions`” — and that literal is source text: an internal host,
   * a private path, a feature flag. The projection swaps one pair for the
   * other rather than editing prose to remove identifiers, because editing
   * prose is a rule nobody can verify and the one that got it wrong would
   * leak a module path into a reader's copy.
   *
   * Composed by the analysis even where the two pairs are identical, so a
   * reader without source entitlement is never served the source-quoting one
   * by a fallback.
   */
  readonly plainTitle: string;
  readonly plainExplanation: string;
  /** The same thing for somebody who reads code. May name symbols. */
  readonly technicalExplanation: string;
  /** What it means for the people using the application. */
  readonly impactExplanation: string;
  readonly limitationCodes: readonly string[];
  readonly firstSeenSnapshotId?: string;
  readonly lastSeenSnapshotId?: string;
  readonly lifecycle: GapLifecycleState;
  readonly analyzerId: string;
  readonly analyzerVersion: string;
  /** What to look at. Never an instruction to change code. */
  readonly recommendation?: string;
  /** The domains that had to be covered for this claim to be made. */
  readonly requiredCoverage: readonly KnowledgeDomain[];
  /** The reconciliation record behind a reconciliation finding. */
  readonly reconciliationId?: string;
  /** The duplication candidate behind a duplication finding. */
  readonly duplicationId?: string;
}

/**
 * A root cause with every impact it reaches.
 *
 * The catalogue's row. `findings` holds the primary first and then the
 * corroborating ones, so a reader who never expands the group still reads the
 * cause rather than one of its symptoms.
 */
export interface GapFindingGroupDto {
  readonly rootCauseFingerprint: string;
  readonly primary: GapFindingDto;
  readonly supporting: readonly GapFindingDto[];
  readonly priorityGroup: GapPriorityGroup;
  /** De-duplicated across the whole group. */
  readonly affectedRouteIds: readonly string[];
  readonly affectedJourneyIds: readonly string[];
  readonly affectedDataFlowIds: readonly string[];
  readonly affectedPageElementIds: readonly string[];
  readonly evidenceCount: number;
  readonly limitationCodes: readonly string[];
  /** The reader's own note, where they left one. */
  readonly annotation?: GapAnnotationDto;
}

/* ------------------------------------------------------------- the summary */

/** A count that knows whether it is allowed to be a number. */
export interface GapCountDto {
  readonly label: string;
  readonly value?: number;
  /** Set when the count could not be established. Never rendered as zero. */
  readonly unavailableReason?: string;
}

export interface GapsSummaryDto {
  readonly confirmedDefects: GapCountDto;
  readonly probableConcerns: GapCountDto;
  readonly informational: GapCountDto;
  readonly analysisLimitations: GapCountDto;
  readonly newFindings: GapCountDto;
  readonly continuingFindings: GapCountDto;
  readonly resolvedFindings: GapCountDto;
  readonly affectedRoutes: GapCountDto;
  readonly affectedJourneys: GapCountDto;
  readonly affectedDataFlows: GapCountDto;
  /** Why comparison against the previous snapshot could not be made. */
  readonly comparisonLimitationCodes: readonly string[];
  /** The snapshot this was compared against, where there was one. */
  readonly comparedToSnapshotId?: string;
}

export interface GapsFacetsDto {
  readonly categories: readonly { readonly value: GapCategory; readonly count: number }[];
  readonly classifications: readonly {
    readonly value: GapClassification;
    readonly count: number;
  }[];
  readonly lifecycles: readonly { readonly value: GapLifecycleState; readonly count: number }[];
  readonly derivations: readonly {
    readonly value: KnowledgeDerivationState;
    readonly count: number;
  }[];
  readonly applications: readonly {
    readonly subjectId: string;
    readonly humanName: string;
    readonly count: number;
  }[];
}

export interface GapsCatalogueResponse {
  readonly version: typeof GAPS_MODEL_VERSION;
  readonly projectId: string;
  readonly snapshotId?: string;
  readonly commitSha?: string;
  readonly summary: GapsSummaryDto;
  /** A bounded window of root-cause groups. */
  readonly groups: readonly GapFindingGroupDto[];
  readonly facets: GapsFacetsDto;
  readonly total: number;
  readonly offset: number;
  readonly limit: number;
  /** True when the analyzers stopped early and the set is not the whole set. */
  readonly truncated: boolean;
  readonly coverage: readonly KnowledgeDomainCoverage[];
  readonly limitationCodes: readonly string[];
}

/** One finding with everything its detail view needs. */
export interface GapFindingView {
  readonly version: typeof GAPS_MODEL_VERSION;
  readonly projectId: string;
  readonly snapshotId?: string;
  readonly group: GapFindingGroupDto;
  readonly reconciliation?: ReconciliationRecordDto;
  readonly duplication?: DuplicationCandidateDto;
  readonly limitationCodes: readonly string[];
}

/** The reconciliation destination's own bounded list. */
export interface ReconciliationResponse {
  readonly version: typeof GAPS_MODEL_VERSION;
  readonly projectId: string;
  readonly snapshotId?: string;
  readonly records: readonly ReconciliationRecordDto[];
  readonly total: number;
  readonly offset: number;
  readonly limit: number;
  readonly coverage: readonly KnowledgeDomainCoverage[];
  readonly limitationCodes: readonly string[];
}

/** The duplication destination's own bounded list. */
export interface DuplicationResponse {
  readonly version: typeof GAPS_MODEL_VERSION;
  readonly projectId: string;
  readonly snapshotId?: string;
  readonly candidates: readonly DuplicationCandidateDto[];
  /**
   * What each route on this page is called.
   *
   * Sent with the comparison because a candidate holds route ids and the page
   * has nowhere else to look them up: reuse is shown and never filed, so its
   * routes appear in no finding. Without this the interface printed a subject
   * id where a reader expects the name of one of their own pages.
   */
  readonly routeNames: Readonly<Record<string, string>>;
  readonly total: number;
  readonly offset: number;
  readonly limit: number;
  readonly coverage: readonly KnowledgeDomainCoverage[];
  readonly limitationCodes: readonly string[];
}

/** Said when a finding vanished because the newer snapshot analysed less. */
export const COVERAGE_REGRESSED_LIMITATION = 'COVERAGE_REGRESSED_SINCE_PREVIOUS_SNAPSHOT';

/** Said when the two snapshots were produced by incompatible extractors. */
export const EXTRACTOR_INCOMPATIBLE_LIMITATION = 'EXTRACTOR_VERSION_CHANGED_BETWEEN_SNAPSHOTS';

/** Said when reachability rests on a graph that is not known to be complete. */
export const REACHABILITY_COVERAGE_LIMITATION = 'REACHABILITY_LIMITED_BY_NAVIGATION_COVERAGE';

/** Said when a backend capability's callers could not be established. */
export const CALLER_COVERAGE_LIMITATION = 'FRONTEND_CALLERS_NOT_FULLY_ANALYSED';

/** Said when duplication comparison was bounded before every pair was seen. */
export const DUPLICATION_TRUNCATED_LIMITATION = 'DUPLICATION_COMPARISON_BOUNDED';
