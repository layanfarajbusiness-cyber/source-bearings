/**
 * Procli Assurance Graph (the "manifest" fact layer).
 *
 * A deterministic, AI-free fact layer: same repo + same structured inputs =>
 * identical graph and identical verdicts. This barrel is the public entry point
 * for the backend and server layers.
 *
 * See docs/workspace/backend-design.md for the full design.
 */

// Substrate (§1)
export type {
  Provenance,
  EvidenceLevel,
  ElementConfidence,
} from "./substrate/provenance.types";
export {
  EVIDENCE_RANK,
  strongerEvidence,
  isValidProvenance,
  rangeContains,
  rangeOverlaps,
  rangeSize,
} from "./substrate/provenance.types";
export type {
  GNode,
  NodeFamily,
  NodeType,
  FindingRef,
} from "./substrate/node.types";
export { nodeFamilyForType, isNodeType } from "./substrate/node.types";
export type { GEdge, EdgeType, ConnStatus } from "./substrate/edge.types";
export {
  CONN_STATUS_RANK,
  EDGE_TYPES,
  isEdgeType,
  isPositiveStatus,
} from "./substrate/edge.types";
export type {
  Finding,
  FindingProducer,
  FindingSeverity,
  FindingLocation,
} from "./substrate/finding.types";
export {
  FINDING_SEVERITY_RANK,
  isBlockingSeverity,
  worseSeverity,
} from "./substrate/finding.types";
export type { AssuranceGraph, ScanMeta } from "./substrate/graph.types";
export { createEmptyGraph } from "./substrate/graph.types";
export {
  buildGraph,
  getNode,
  outgoingEdges,
  incomingEdges,
  nodesOfFamily,
  nodesOfType,
  reachableFrom,
} from "./substrate/graph";
export {
  buildNodeId,
  buildEdgeId,
  buildFindingId,
  buildJourneyId,
  normalizePath,
  provenanceKey,
} from "./substrate/ids";

// Engines (§5-§12, §18)
export { verifyConnection } from "./engines/connection-verification";
export type {
  ConnectionCandidate,
  ConnectionVerdict,
  AssuranceFlag,
  HttpMethod,
} from "./engines/connection-verification.types";
export {
  integrateFindings,
  findingsOnNode,
  isCriticalQualityFinding,
  isSecurityRiskFinding,
  withJourneyImpacts,
  projectOverlayView,
} from "./engines/overlay-integration";
export type {
  WorkspaceAssuranceSeverity,
  WorkspaceFindingAttachment,
  WorkspaceOverlayBucketSummary,
  WorkspaceOverlayConfidence,
  WorkspaceOverlayIndexes,
  WorkspaceOverlayMode,
  WorkspaceOverlaySummary,
  OverlayResult,
  OverlayView,
  OverlayViewFinding,
  PathRisk,
} from "./engines/overlay-integration";
export { ingestRuntimeEvidence } from "./engines/runtime-evidence";
export type {
  RuntimeReport,
  CoveredRegion,
  CoveredEndpoint,
  CoverageKind,
  RuntimeEvidenceValidity,
  RuntimeIngestResult,
} from "./engines/runtime-evidence";
export { reconcile } from "./engines/reconciliation";
export type {
  ReconciliationResult,
  ReconciliationRow,
  ReconciliationState,
} from "./engines/reconciliation.types";
export { verifyClaims } from "./engines/claim-verification";
export type {
  ClaimVerdict,
  ClaimEvaluation,
  ClaimVerificationResult,
} from "./engines/claim-verification";
export { CLAIM_TEMPLATES, findTemplateById, inferTemplate } from "./engines/claim-templates";
export { groupJourneys } from "./engines/grouping";
export type { Journey, GroupingResult } from "./engines/grouping";
export { rollup } from "./engines/rollup";
export type { RollupResult, JourneyRollup, JourneyStatus } from "./engines/rollup";
export { detectFlags, verdictFlags } from "./engines/flag-catalog";
export type { MapFlag, FlagCode, DetectFlagsOptions } from "./engines/flag-catalog";
export { diffScans } from "./engines/diff";
export type {
  WorkspaceDiff,
  EdgeStatusChange,
  JourneyStatusChange,
} from "./engines/diff";
export { buildFindingInvestigation } from "./engines/finding-investigation";
export type {
  FindingControlSummary,
  FindingPathStep,
  FindingRelatedFile,
  FindingVerificationSummary,
  WorkspaceFindingInvestigation,
} from "./engines/finding-investigation";
export { crossCheckOracles } from "./engines/oracles";
export { synthesizeAssuranceControls } from "./engines/assurance-synthesis";
export type { AssuranceSynthesisResult } from "./engines/assurance-synthesis";
export { resolveHandler } from "./engines/handler-resolution";
export { buildRouteCatalog, selectRoute } from "./engines/route-catalog";
export type {
  RouteCatalog,
  RouteSummary,
  RouteKind,
  RouteHealth,
  RouteFindingCounts,
  RouteCatalogTotals,
} from "./engines/route-catalog";
export { buildRouteChart, stylesForNode } from "./engines/route-chart";
export type {
  RouteChart,
  RouteChartOverlay,
  RouteChartSummary,
  ChartNode,
  ChartNodeStyles,
  ChartEdge,
  ChartFinding,
  ChartLane,
} from "./engines/route-chart";
export {
  buildRouteJourney,
  buildRouteJourneyFromCatalog,
  buildAppFlowChart,
  buildRouteOwnershipIndex,
  liftCrossRouteTransitions,
} from "./engines/route-journey";
export type {
  RouteJourney,
  RouteJourneySummary,
  JourneyStop,
  JourneyTransition,
  JourneyTransitionKind,
  JourneyPath,
  JourneyRole,
  JourneyOptions,
  AppFlowChart,
  FlowCluster,
} from "./engines/route-journey";
export { buildStyleIndex, emptyStyleIndex } from "./substrate/style.types";
export type {
  StyleIndex,
  StyleRule,
  StyleBinding,
  StyleBindingKind,
  StyleDeclaration,
  StyleDialect,
  StylesheetSummary,
} from "./substrate/style.types";
export type {
  OracleInputs,
  OracleDiscrepancy,
  OracleKind,
} from "./engines/oracles";
export type {
  HandlerResolutionInput,
  HandlerResolutionKind,
  HandlerResolutionResult,
} from "./engines/handler-resolution";
export {
  evaluateWorkspaceAccuracy,
  runManifestAccuracyFixture,
} from "./accuracy/accuracy-lab";
export { evaluateCorpus, evaluateScenario } from "./accuracy/corpus-eval";
export type {
  CorpusScenario,
  CorpusExpectation,
  CorpusReport,
  ScenarioScore,
} from "./accuracy/corpus-eval";
export type {
  AccuracyBucket,
  BlockExpectation,
  ConfidenceCalibrationBucket,
  EdgeExpectation,
  ManifestAccuracyReport,
  WorkspaceTruthFixture,
  NodeRef,
  SourceRangeAccuracy,
  SourceRangeExpectation,
} from "./accuracy/accuracy-lab";

// Persistence (§15) + content-addressed input hashing (§AA)
export {
  serializeWorkspace,
  deserializeGraph,
} from "./persistence/serialize";
export {
  computeInputsHash,
  hashRequirementSet,
  hashClaimSet,
  hashObject,
  canonicalJson,
} from "./persistence/input-hash";
export type {
  PersistedWorkspace,
  NodeRow,
  EdgeRow,
  FindingRow,
} from "./persistence/serialize";

// Projection & redaction (§13)
export {
  projectInternalMap,
  projectClientMap,
  projectShapeHoverSummary,
  projectEdgeHoverSummary,
  assertClientSafe,
} from "./projection/projection";
export type {
  InternalMap,
  ClientMap,
  ClientCapabilityRow,
  ClientCellStatus,
  ShapeHoverSummary,
  ShapeFinding,
  EdgeHoverSummary,
  RelatedFileSummary,
  HoverSourceRange,
  FindingCountSummary,
  VerificationStatus,
} from "./projection/projection.types";

// Invariants (§17)
export {
  checkInvariants,
  assertInvariants,
  checkReconciliationBindings,
  InvariantError,
} from "./invariants";
export type { InvariantViolation } from "./invariants";

// Structured inputs (§9, §10)
export type {
  Requirement,
  RequirementSet,
  RequirementExpectations,
  RequiredTestKind,
} from "./requirement.types";
export type { AgentClaim, ClaimSet } from "./claim.types";

// Extractors (§3-§4)
export {
  extractNextApp,
  extractNodeBackend,
  extractUniversal,
  extractWorkspaceInput,
  detectStack,
} from "./extract";
export type { SourceFile, DetectedStack } from "./extract";

// Pipeline (§2)
export { runWorkspacePipeline } from "./pipeline";
export type {
  WorkspaceInput,
  WorkspaceResult,
  WorkspaceRuntimeAssessment,
  RawConnection,
} from "./pipeline.types";

export type {
  ContractCheck,
  ContractCheckResult,
  ContractShape,
  ContractShapeField,
  ContractShapeKind,
  ContractTargetKind,
  HeaderContract,
  WorkspaceEndpointContract,
  WorkspaceProtocol,
  WorkspaceRequestContract,
} from "./contracts/path-contracts";
export {
  compareRequestToEndpoint,
  expressionShape,
  unknownShape,
} from "./contracts/path-contracts";
