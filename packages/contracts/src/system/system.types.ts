/**
 * Shared types for the "How is the system built?" workspace.
 *
 * These mirror the payloads the system APIs return
 * (`GET /api/projects/:projectId/system/...`). Everything is already
 * visibility-filtered by the server, and every claim carries where it came
 * from — a reader can always tell repository-derived structure from a
 * builder's declaration or an inference.
 */

/** The thirteen child routes of the workspace, plus the parent overview. */
export type SystemRouteKey =
  | 'overview'
  | 'architecture'
  | 'journeys'
  | 'routes'
  | 'services'
  | 'server-entry-points'
  | 'data-stores'
  | 'integrations'
  | 'access'
  | 'shared-components'
  | 'dependencies'
  | 'async-work'
  | 'evidence';

/** Where a claim came from. Origins stay distinct; none overwrites another. */
export type EvidenceOrigin =
  | 'REPOSITORY'
  | 'RUNTIME'
  | 'TEST'
  | 'AUDIT'
  | 'QUALITY'
  | 'DECLARATION'
  | 'REVIEW_DECISION'
  | 'EXTERNAL'
  | 'INFERENCE'
  | 'UNKNOWN';

/** How well a claim is supported. `UNRESOLVED` and `CONTRADICTED` are results. */
export type ClaimState =
  | 'SUPPORTED'
  | 'SUPPORTED_WITH_LIMITATIONS'
  | 'DECLARED'
  | 'RUNTIME_OBSERVED'
  | 'INFERRED'
  | 'UNRESOLVED'
  | 'CONTRADICTED'
  | 'STALE'
  | 'SUPERSEDED'
  | 'RESTRICTED'
  | 'UNAVAILABLE';

export type Confidence = 'HIGH' | 'MEDIUM' | 'LOW' | 'UNKNOWN';

/** How current the extracted model is for the selected snapshot. */
export type ModelState =
  | 'CURRENT'
  | 'BUILDING'
  | 'COMPLETED_WITH_LIMITATIONS'
  | 'PARTIAL'
  | 'STALE_AFTER_CHANGE'
  | 'NEWER_COMMIT_AVAILABLE'
  | 'MIXED_EVIDENCE'
  | 'UNAVAILABLE';

/**
 * The subject and relationship vocabularies live in `./vocabulary`.
 *
 * They are re-exported from this module's barrel so every existing importer
 * keeps working, and they are declared in exactly one file so the two copies
 * that used to exist cannot drift apart again.
 */
import type { SystemRelationshipType, SystemSubjectType } from './vocabulary';

export type { SystemRelationshipType, SystemSubjectType };

/**
 * A pointer to the evidence behind a claim.
 *
 * Line ranges and excerpts are only for readers with source visibility; any
 * other payload carries the reference without the source.
 */
export interface EvidenceRef {
  id: string;
  origin: EvidenceOrigin;
  /** Human description of what this evidence is. */
  label: string;
  path?: string;
  startLine?: number;
  endLine?: number;
  symbolName?: string;
  commitSha?: string;
  snapshotId?: string;
  extractorId?: string;
  extractorVersion?: string;
  confidence?: Confidence;
  limitationCodes?: string[];
}

/** Context bar state shared by every page in the workspace. */
export interface SystemContext {
  projectId: string;
  projectName?: string;
  snapshotId?: string;
  commitSha?: string;
  branch?: string;
  repository?: string;
  latestCommitSha?: string;
  /** True when the repository has moved past the modelled snapshot. */
  newerCommitAvailable?: boolean;
  modelVersion?: string;
  modelState: ModelState;
  modelStateExplanation: string;
  /** Share of expected subjects that were extracted, 0–1, or null if unknown. */
  extractionCompleteness: number | null;
  unresolvedCount: number | null;
  roleProjection: 'BUILDER' | 'REVIEWER' | 'OBSERVER';
  lastExtractedAt?: string;
}

/** One claim about the system, with its provenance attached. */
export interface SystemClaim {
  id: string;
  /** Plain-language statement. Business purpose before technical identity. */
  statement: string;
  state: ClaimState;
  origin: EvidenceOrigin;
  confidence: Confidence;
  evidence: EvidenceRef[];
  limitations?: string[];
  /** Populated when two origins disagree; both sides are kept. */
  contradiction?: {
    summary: string;
    sides: { origin: EvidenceOrigin; statement: string; evidenceIds: string[] }[];
  };
}

/** A row in any system inventory (routes, services, data stores…). */
export interface SystemSubjectRow {
  id: string;
  subjectType: SystemSubjectType;
  /** Business name first. */
  humanName: string;
  /** Path, symbol or package identity — secondary to the human name. */
  technicalName?: string;
  purpose?: string;
  claimState: ClaimState;
  origin: EvidenceOrigin;
  confidence: Confidence;
  evidenceCount: number;
  /** Named gaps rather than silence. */
  limitations?: string[];
  /** Related subjects, for connected navigation. */
  related?: { id: string; humanName: string; subjectType: SystemSubjectType }[];
  unresolved?: boolean;
  detail?: Record<string, string | number | boolean | null>;
}

/** A grouped inventory section with its own completeness. */
export interface SystemSection {
  key: string;
  title: string;
  description?: string;
  rows: SystemSubjectRow[];
  /** Null whenever the extraction could not establish a total. */
  count: number | null;
  countState: 'KNOWN' | 'PARTIAL' | 'UNAVAILABLE';
  /** Subjects the extractor found but could not resolve. Never hidden. */
  unresolvedCount?: number;
  emptyMessage?: string;
}

/** A node in the architecture map. */
export interface ArchitectureNode {
  id: string;
  humanName: string;
  /** Path, symbol or package identity. Searchable; secondary to the name. */
  technicalName?: string;
  subjectType: SystemSubjectType;
  origin: EvidenceOrigin;
  confidence: Confidence;
  /** Overlay badges: security, critical quality. Off by default. */
  overlays?: { kind: 'SECURITY' | 'CRITICAL_QUALITY'; count: number }[];
  unresolved?: boolean;
  /**
   * The node that evidence says contains this one, as a node id.
   *
   * Only set from an evidenced containment relationship. The canvas draws a
   * boundary around a group; it never invents one from a folder name.
   */
  group?: string;
}

/** An edge in the architecture map. An unresolved target is still an edge. */
export interface ArchitectureEdge {
  id: string;
  source: string;
  target?: string;
  unresolvedTargetRef?: string;
  relationshipType: SystemRelationshipType;
  origin: EvidenceOrigin;
  confidence: Confidence;
  runtimeObserved: boolean;
  inferred: boolean;
  limitations?: string[];
}

export interface ArchitectureGraph {
  nodes: ArchitectureNode[];
  edges: ArchitectureEdge[];
  /** Nodes with no edges — shown, not dropped. */
  orphanNodeIds: string[];
  /** Cycles are reported rather than broken silently. */
  cycles: string[][];
  overlay: 'ARCHITECTURE' | 'SECURITY' | 'CRITICAL_QUALITY' | 'QUALITY_DETAILS' | 'ALL_DIAGNOSTICS';
  truncated?: boolean;
  /** Eligible nodes before the budget was applied, so truncation is countable. */
  eligibleNodeCount?: number;
  /** The subject the neighbourhood was restricted to, echoed from the request. */
  focusSubjectId?: string;
  /** How far that focus was expanded. Absent when the whole model is shown. */
  neighbourDepth?: number;
  /**
   * The lens this graph was filtered for.
   *
   * A lens narrows what is drawn. It never changes what a relationship means,
   * so a runtime graph and an architecture graph agree about every edge they
   * both contain.
   */
  lens?: 'ARCHITECTURE' | 'RUNTIME' | 'DATA' | 'ACCESS';
}

/** One step of a user journey. */
export interface JourneyStep {
  id: string;
  order: number;
  humanName: string;
  actor: string;
  routeId?: string;
  claimState: ClaimState;
  origin: EvidenceOrigin;
  confidence: Confidence;
  /** Set when the next step could not be established. */
  gapReason?: string;
  branches?: { condition: string; nextStepId?: string; unresolved?: boolean }[];
  /** Steps that complete outside the user's session. */
  asynchronous?: boolean;
}

export interface Journey {
  id: string;
  humanName: string;
  actor: string;
  outcome?: string;
  steps: JourneyStep[];
  /** Whether the journey reaches its outcome with evidence at every step. */
  completeness: 'COMPLETE' | 'PARTIAL' | 'BROKEN' | 'UNKNOWN';
  origin: EvidenceOrigin;
  confidence: Confidence;
  limitations?: string[];
}

/** Response of `GET /api/projects/:projectId/system/overview`. */
export interface SystemOverviewResponse {
  context: SystemContext;
  /** Evidence-backed brief. Every statement carries its origin. */
  brief: SystemClaim[];
  /** Counts per subject family, each with its own trust state. */
  inventory: { key: SystemRouteKey; label: string; count: number | null; countState: SystemSection['countState']; unresolvedCount?: number }[];
  /** What could not be established, stated rather than omitted. */
  unknowns: SystemClaim[];
  capabilities: SystemSubjectRow[];
}

/** Response of any of the thirteen child routes. */
export interface SystemRouteResponse {
  context: SystemContext;
  route: SystemRouteKey;
  /** One sentence stating what this page answers. */
  purpose: string;
  sections: SystemSection[];
  graph?: ArchitectureGraph;
  journeys?: Journey[];
  claims?: SystemClaim[];
  evidence?: EvidenceRef[];
}

/* ------------------------------------------------------------ subject detail */

/** One relationship as shown on a subject's detail panel. */
export interface SubjectRelationshipRow {
  id: string;
  direction: 'OUTGOING' | 'INCOMING';
  relationshipType: SystemRelationshipType;
  /** The subject at the other end, when there is one. */
  otherSubjectId?: string;
  otherSubjectName?: string;
  otherSubjectType?: SystemSubjectType;
  /**
   * The literal the extractor could not resolve. Present instead of the other
   * subject, never alongside it — a relationship either reaches something or
   * says what it was reaching for.
   */
  unresolvedTargetRef?: string;
  origin: EvidenceOrigin;
  confidence: Confidence;
  runtimeObserved: boolean;
  inferred: boolean;
  evidenceCount: number;
  limitations?: string[];
}

/** What a change to this subject would reach. */
export interface SubjectImpact {
  subjectId: string;
  /** Subjects with an evidenced dependency on this one. */
  affected: { id: string; humanName: string; subjectType: SystemSubjectType; via: SystemRelationshipType }[];
  /**
   * Subjects that might be affected but cannot be established either way,
   * because a relationship on the path is unresolved. Never silently omitted:
   * "unknown" and "unaffected" are different answers.
   */
  reviewRequired: { id: string; humanName: string; reason: string }[];
  /** Null when the model cannot bound the radius. */
  totalAffected: number | null;
}

/** Response of `GET /api/projects/:projectId/system/subjects/:subjectId`. */
export interface SystemSubjectDetailResponse {
  context: SystemContext;
  subject: SystemSubjectRow;
  /** The claim this subject represents, with its provenance. */
  claim: SystemClaim;
  relationships: SubjectRelationshipRow[];
  evidence: EvidenceRef[];
  impact: SubjectImpact;
  /** Builder declarations attached to this subject. */
  history: {
    id: string;
    kind: 'DECLARATION';
    statement: string;
    actor: string;
    at: string;
  }[];
}

/* ---------------------------------------------------------------- comparison */

export interface SystemComparisonResponse {
  context: SystemContext;
  baseSnapshotId?: string;
  compareSnapshotId?: string;
  changes: {
    subjectId: string;
    canonicalKey: string;
    subjectType: SystemSubjectType;
    humanName: string;
    kind: string;
    material: boolean;
    summary: string;
  }[];
  relationshipChanges: {
    relationshipId: string;
    kind: string;
    relationshipType: string;
    material: boolean;
    summary: string;
  }[];
  /** Claims a change reached, and claims whose exposure could not be established. */
  staleness: {
    subjectId: string;
    humanName: string;
    verdict: 'STALE' | 'IMPACT_REVIEW_REQUIRED' | 'UNAFFECTED';
    reason: string;
  }[];
  summary: {
    added: number;
    removed: number;
    changed: number;
    moved: number;
    materialChanges: number;
    unchanged: number;
  };
}

/* -------------------------------------------------------------- declarations */

/** A builder's statement about the system. Additive; it never edits extraction. */
export interface CreateSystemDeclarationRequest {
  /** The subject it is about, where it is about one. */
  subjectId?: string;
  field: string;
  statement: string;
  reason?: string;
  /** The generated statement it corrects. The original stays readable. */
  correctsStatementId?: string;
}

export interface SystemDeclarationResponse {
  id: string;
  subjectId?: string;
  field: string;
  statement: string;
  revision: number;
  declaredBy: string;
  declaredAt: string;
}

/* --------------------------------------------------------- experience model */

/**
 * The system as the person using it meets it: screens, the states they can be
 * in, the actions on them and the movements between them.
 *
 * A projection of the canonical model, not a second model. Every entry points
 * back at the subject and relationship it was built from, so a reader can go
 * from "this button submits somewhere" to the file and line that says so.
 */
export type ExperienceNavigationKind =
  | 'LINK'
  | 'REDIRECT'
  | 'FORM_SUBMIT'
  | 'SERVER_ACTION'
  | 'ROUTE_HANDLER'
  | 'UNSPECIFIED';

/**
 * The normalized state families a screen can be found in.
 *
 * Defined here because this is the older home of the experience vocabulary,
 * and re-exported by the Builder Only experience contract rather than
 * redeclared there. Two unions over the same concept would agree until one of
 * them gained a member, and the disagreement would surface as a state that
 * exists in the model and cannot be sent to a screen.
 *
 * `CUSTOM` is a state the source defines that none of the others names;
 * `UNKNOWN` is a state whose existence is evidenced but whose content depends
 * on runtime. Neither is a fallback for "nothing looked".
 */
export type ExperienceStateKind =
  | 'DEFAULT'
  | 'LOADING'
  | 'PENDING'
  | 'SUCCESS'
  | 'EMPTY'
  | 'POPULATED'
  | 'ERROR'
  | 'VALIDATION_ERROR'
  | 'PERMISSION_DENIED'
  | 'UNAUTHENTICATED'
  | 'NOT_FOUND'
  | 'MODAL_OPEN'
  | 'DRAWER_OPEN'
  | 'MENU_OPEN'
  | 'SELECTED'
  | 'UNSELECTED'
  | 'ENABLED'
  | 'DISABLED'
  | 'FEATURE_ENABLED'
  | 'FEATURE_DISABLED'
  | 'CUSTOM'
  | 'UNKNOWN';

export type ExperienceActionKind = 'SUBMIT' | 'CONTROL' | 'NAVIGATE' | 'REDIRECT';

export interface ExperienceScreenPayload {
  id: string;
  /** The canonical route subject this screen is a view of. */
  routeSubjectId: string;
  humanName: string;
  /** Present only where the reader may see the technical identity. */
  technicalName?: string;
  routePattern?: string;
  layoutSubjectId?: string;
  applicationSubjectId?: string;
  origin: EvidenceOrigin;
  confidence: Confidence;
  evidenceCount: number;
  limitations?: string[];
  dynamic: boolean;
  /** Access subjects bound to the route. Empty never means "open". */
  accessSubjectIds: string[];
  stateCount: number;
  actionCount: number;
}

export interface ExperienceStatePayload {
  id: string;
  screenId: string;
  kind: ExperienceStateKind;
  humanName: string;
  subjectId?: string;
  /** The framework convention that proves the state, e.g. `loading`. */
  convention?: string;
  origin: EvidenceOrigin;
  confidence: Confidence;
  evidenceCount: number;
  limitations?: string[];
}

export interface ExperienceActionPayload {
  id: string;
  screenId: string;
  kind: ExperienceActionKind;
  humanName: string;
  subjectId?: string;
  relationshipId?: string;
  relationshipType?: SystemRelationshipType;
  targetSubjectId?: string;
  /** What the action was reaching for when it could not be resolved. */
  unresolvedTargetRef?: string;
  navigationKind: ExperienceNavigationKind;
  /** True when the evidenced reach continues after the user leaves. */
  asynchronous: boolean;
  origin: EvidenceOrigin;
  confidence: Confidence;
  evidenceCount: number;
  limitations?: string[];
}

export interface ExperienceNavigationPayload {
  id: string;
  relationshipId: string;
  fromScreenId: string;
  toScreenId?: string;
  unresolvedTargetRef?: string;
  kind: ExperienceNavigationKind;
  origin: EvidenceOrigin;
  confidence: Confidence;
  inferred: boolean;
  evidenceCount: number;
  limitations?: string[];
}

/** Response of `GET /api/projects/:projectId/system/experience`. */
export interface SystemExperienceResponse {
  context: SystemContext;
  screens: ExperienceScreenPayload[];
  states: ExperienceStatePayload[];
  actions: ExperienceActionPayload[];
  navigation: ExperienceNavigationPayload[];
  /** What the extraction could not establish. Never implied by silence. */
  limitations: string[];
}

/* ------------------------------------------------------------------- trace */

export type SystemTraceIntent =
  | 'DOWNSTREAM'
  | 'UPSTREAM'
  | 'TO_DATA'
  | 'TO_INTEGRATION'
  | 'ASYNC_WORK'
  | 'ACCESS';

export type SystemTraceDirection = 'DOWNSTREAM' | 'UPSTREAM' | 'BOTH';

/**
 * One hop of a trace, with everything needed to explain why it exists.
 *
 * The hop names both ends, the relationship between them, and how strong that
 * claim is. An interface can then say why two things are connected instead of
 * drawing a line and leaving the reader to assume.
 */
export interface SystemTraceHop {
  relationshipId: string;
  sourceSubjectId: string;
  sourceName: string;
  targetSubjectId?: string;
  targetName?: string;
  /** What the extractor could not resolve. Present instead of a target. */
  unresolvedTargetRef?: string;
  relationshipType: SystemRelationshipType;
  origin: EvidenceOrigin;
  confidence: Confidence;
  /** True where the evidence supports this only indirectly. */
  inferred: boolean;
  runtimeObserved: boolean;
  /** Evidence entries behind this hop, for the evidence page. */
  evidenceIds: string[];
  limitations?: string[];
  depth: number;
  /** True where the hop is read against the relationship's own direction. */
  reversed: boolean;
}

/** Response of `GET /api/projects/:projectId/system/trace`. */
export interface SystemTraceResponse {
  context: SystemContext;
  startSubjectId: string;
  startName: string;
  intent: SystemTraceIntent;
  direction: SystemTraceDirection;
  /** Every subject the trace reached, including the start. */
  subjects: { id: string; humanName: string; subjectType: SystemSubjectType }[];
  hops: SystemTraceHop[];
  /** Subjects of the kind the question was looking for. */
  terminalSubjectIds: string[];
  /** Branches that ended where the extractor could not resolve a target. */
  unresolvedTerminations: {
    relationshipId: string;
    sourceSubjectId: string;
    unresolvedTargetRef?: string;
  }[];
  /** True when a depth or hop budget stopped the walk before it finished. */
  truncated: boolean;
  /** Never silent: an empty trace says no evidenced path was found. */
  limitations: string[];
}

/* ------------------------------------------------- questions and explanation */

export type SystemQuestionId =
  | 'WHAT_CALLS_THIS'
  | 'WHAT_DOES_THIS_CALL'
  | 'SCREENS_THAT_LEAD_HERE'
  | 'WHAT_THIS_SCREEN_USES'
  | 'HOW_THIS_REACHES_DATA'
  | 'WHAT_THIS_WRITES'
  | 'WHAT_DEPENDS_ON_THIS'
  | 'WHERE_ACCESS_IS_ENFORCED'
  | 'UNRESOLVED_AROUND_THIS';

/** One relationship that answers a question, with its evidence attached. */
export interface SystemQuestionRow {
  relationshipId: string;
  relationshipType: SystemRelationshipType;
  direction: 'INCOMING' | 'OUTGOING';
  otherSubjectId?: string;
  otherSubjectName?: string;
  otherSubjectType?: SystemSubjectType;
  /** What the extractor could not resolve. Present instead of a subject. */
  unresolvedTargetRef?: string;
  origin: EvidenceOrigin;
  confidence: Confidence;
  inferred: boolean;
  runtimeObserved: boolean;
  evidence: EvidenceRef[];
  limitations?: string[];
  /** The stronger claim the evidence did not support, where there was one. */
  downgradedFrom?: string;
}

/**
 * Response of `GET /api/projects/:projectId/system/questions`.
 *
 * Deterministic: the question compiles to a graph query and the answer is the
 * relationships that matched. Nothing here is generated prose, and an empty
 * answer carries the sentence saying what empty means.
 */
export interface SystemQuestionResponse {
  context: SystemContext;
  subjectId: string;
  subjectName: string;
  questionId: SystemQuestionId;
  question: string;
  rows: SystemQuestionRow[];
  /** Present when there are no rows. Never "there are none". */
  emptyAnswer?: string;
  limitations: string[];
}

/**
 * Response of `GET /api/projects/:projectId/system/explain`.
 *
 * Why Procli believes two subjects are connected, assembled from the
 * relationship's own evidence rather than described.
 */
export interface SystemExplanationResponse {
  context: SystemContext;
  relationshipId: string;
  relationshipType: SystemRelationshipType;
  sourceSubjectId: string;
  sourceName: string;
  targetSubjectId?: string;
  targetName?: string;
  unresolvedTargetRef?: string;
  origin: EvidenceOrigin;
  confidence: Confidence;
  inferred: boolean;
  runtimeObserved: boolean;
  evidence: EvidenceRef[];
  limitations: string[];
  /** Set when a stronger claim was not supported, e.g. CALLS became IMPORTS. */
  downgradedFrom?: string;
  /** True when the relationship rests on no source evidence at all. */
  evidenceless: boolean;
}

/* -------------------------------------------------------------- canvas views */

/**
 * A saved canvas view: what a person arranged, wrote and drew on top of the
 * model.
 *
 * Everything here is human-authored and labelled as such wherever it is shown.
 * A note is somebody's words; a hypothesis link is somebody's guess with their
 * name on it. None of it is evidence about the repository, and none of it can
 * become a subject or a relationship.
 */
export type CanvasSnapshotPolicy = 'PINNED' | 'FOLLOW_LATEST';
export type CanvasViewVisibility = 'PRIVATE' | 'PROJECT';

export interface CanvasNotePayload {
  id: string;
  text: string;
  x: number;
  y: number;
  width?: number;
  height?: number;
  subjectId?: string;
  relationshipId?: string;
  authorId: string;
  createdAt: string;
  updatedAt?: string;
  /** True when what this note pointed at is not in the model being read. */
  orphaned?: boolean;
  orphanReason?: string;
}

export interface CanvasManualGroupPayload {
  id: string;
  label: string;
  subjectIds: string[];
  authorId: string;
  createdAt: string;
  orphaned?: boolean;
  orphanReason?: string;
}

export interface CanvasHypothesisLinkPayload {
  id: string;
  fromSubjectId: string;
  toSubjectId: string;
  note?: string;
  authorId: string;
  createdAt: string;
  orphaned?: boolean;
  orphanReason?: string;
}

export interface CanvasViewPayload {
  id: string;
  projectId: string;
  title: string;
  description?: string;
  snapshotPolicy: CanvasSnapshotPolicy;
  snapshotId?: string;
  lens: string;
  hiddenSubjectTypes: string[];
  nodePositions: Record<string, { x: number; y: number }>;
  collapsedGroupIds: string[];
  pinnedSubjectIds: string[];
  notes: CanvasNotePayload[];
  manualGroups: CanvasManualGroupPayload[];
  hypothesisLinks: CanvasHypothesisLinkPayload[];
  visibility: CanvasViewVisibility;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
  /** The revision a save must state to be accepted. */
  revision: number;
  /** Saved positions for subjects that are no longer in the model. */
  strandedPositionSubjectIds?: string[];
  /** What resolving this view against the current model could not do. */
  limitations?: string[];
}

/** Response of `GET /api/projects/:projectId/system/views`. */
export interface CanvasViewListResponse {
  context: SystemContext;
  views: CanvasViewPayload[];
}

/** Response of `GET /api/projects/:projectId/system/views/:viewId`. */
export interface CanvasViewResponse {
  context: SystemContext;
  view: CanvasViewPayload;
}

export interface SaveCanvasViewRequest {
  id?: string;
  title: string;
  description?: string;
  snapshotPolicy: CanvasSnapshotPolicy;
  snapshotId?: string;
  lens?: string;
  hiddenSubjectTypes?: string[];
  nodePositions?: Record<string, { x: number; y: number }>;
  collapsedGroupIds?: string[];
  pinnedSubjectIds?: string[];
  notes?: Omit<CanvasNotePayload, 'authorId' | 'createdAt' | 'orphaned' | 'orphanReason'>[];
  manualGroups?: Omit<CanvasManualGroupPayload, 'authorId' | 'createdAt' | 'orphaned' | 'orphanReason'>[];
  hypothesisLinks?: Omit<
    CanvasHypothesisLinkPayload,
    'authorId' | 'createdAt' | 'orphaned' | 'orphanReason'
  >[];
  visibility?: CanvasViewVisibility;
  /**
   * The revision being edited.
   *
   * Absent for a new view. Where it does not match what is stored the write is
   * refused as a conflict rather than replacing somebody else's save.
   */
  expectedRevision?: number;
}

/* ------------------------------------------------------------------ impact */

/**
 * One dimension of what a change could reach.
 *
 * Reported separately and never combined into a score: seven kinds of exposure
 * compressed into one number is a number nobody can reconstruct, and it gets
 * quoted in decisions as though it were measured.
 */
export interface SystemImpactDimension {
  key:
    | 'SCREENS'
    | 'RUNTIME_DEPENDENTS'
    | 'DATA'
    | 'INTEGRATIONS'
    | 'ACCESS_CONTROLS'
    | 'ASYNC_WORK'
    | 'UNRESOLVED_PATHS';
  label: string;
  count: number;
  subjects: { id: string; humanName: string; subjectType: SystemSubjectType }[];
}

/**
 * Response of `GET /api/projects/:projectId/system/impact`.
 *
 * Connectedness along evidenced behaviour, never a claim that a change will
 * break something. The wording throughout is "potentially affected".
 */
export interface SystemImpactResponse {
  context: SystemContext;
  subjectId: string;
  subjectName: string;
  depth: number;
  dimensions: SystemImpactDimension[];
  /** True when a depth or hop budget stopped the walk. */
  truncated: boolean;
  limitations: string[];
}
