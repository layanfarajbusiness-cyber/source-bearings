/**
 * Projection outputs (§13). One graph, two views.
 */
import type { AssuranceGraph } from "../substrate/graph.types";
import type { ReconciliationRow } from "../engines/reconciliation.types";
import type { JourneyRollup, JourneyStatus } from "../engines/rollup";
import type { EdgeType, ConnStatus } from "../substrate/edge.types";
import type { EdgeDirectness } from "../substrate/edge.types";
import type { ElementConfidence, EvidenceLevel } from "../substrate/provenance.types";
import type { NodeType, NodeFamily } from "../substrate/node.types";
import type { FindingSeverity, FindingLocation } from "../substrate/finding.types";

/** Internal Engineering Map — everything, for the engineering role. */
export interface InternalMap {
  scan: AssuranceGraph["scan"];
  graph: AssuranceGraph;
  reconciliation: ReconciliationRow[];
  journeys: JourneyRollup[];
}

export type ClientCellStatus =
  | "connected"
  | "missing"
  | "none"
  | "verified"
  | "partial"
  | "not-assessed"
  | "high-issue";

/** One capability row in the client assurance map. */
export interface ClientCapabilityRow {
  capability: string;
  frontend: ClientCellStatus;
  backend: ClientCellStatus;
  data: ClientCellStatus;
  security: ClientCellStatus;
  tests: ClientCellStatus;
  status: JourneyStatus;
}

/**
 * Client Assurance Map — a redacted projection keyed to capabilities. NO source,
 * NO line numbers, NO vulnerability specifics. This is the ONLY shape a
 * client-role endpoint may serialize.
 */
export interface ClientMap {
  repo: string;
  branch: string;
  commit: string;
  verificationDate: string | null;
  capabilities: ClientCapabilityRow[];
}

export type VerificationStatus =
  | "runtime-verified"
  | "verified"
  | "partial"
  | "missing"
  | "not-assessed";

export interface FindingCountSummary {
  total: number;
  critical: number;
  high: number;
  medium: number;
  low: number;
  info: number;
}

export interface HoverSourceRange {
  repositoryId: string;
  branch: string;
  commitSha: string;
  filePath: string;
  symbol: string;
  startLine: number;
  endLine: number;
  startColumn?: number;
  endColumn?: number;
  fileContentHash: string;
  producer: string;
  producerVersion: string;
  reason: string;
}

export interface RelatedFileSummary {
  filePath: string;
  startLine?: number;
  endLine?: number;
  relationship: EdgeType;
  direction: "incoming" | "outgoing";
  depth: number;
  status: ConnStatus;
  confidence: ElementConfidence;
  reason: string;
}

/**
 * One finding on a shape, with the exact source location that produced it, so a
 * click can jump straight to the offending line. `bucket` tells the two overlay
 * buttons whether it is a critical-quality or a security issue.
 */
export interface ShapeFinding {
  findingId: string;
  producer: "audit" | "quality";
  ruleId: string;
  title: string;
  severity: FindingSeverity;
  bucket: "critical-quality" | "security" | "other";
  location: FindingLocation | null;
}

export interface ShapeHoverSummary {
  blockId: string;
  label: string;
  technicalName?: string;
  kind: NodeType;
  /** frontend / backend / data / product / assurance. */
  family: NodeFamily;
  status: "active" | "inferred" | "external" | "unresolved";
  confidence: ElementConfidence;
  evidenceTier: EvidenceLevel;
  primarySource: HoverSourceRange | null;
  additionalSources: HoverSourceRange[];
  relatedSummary: {
    directCount: number;
    transitiveCount: number;
    byRelationship: Record<string, number>;
  };
  topRelatedFiles: RelatedFileSummary[];
  securitySummary: FindingCountSummary;
  qualitySummary: FindingCountSummary;
  /** Each issue on this shape with its exact file + line range. */
  findings: ShapeFinding[];
  testStatus: VerificationStatus;
  runtimeStatus: VerificationStatus;
  limitations: string[];
}

export interface EdgeHoverSummary {
  edgeId: string;
  relationship: EdgeType;
  directness: EdgeDirectness;
  source: {
    blockId: string;
    label: string;
    kind: NodeType;
    source: HoverSourceRange;
  } | null;
  target: {
    blockId: string;
    label: string;
    kind: NodeType;
    source: HoverSourceRange;
  } | null;
  unresolvedTarget: string | null;
  declaredAt: HoverSourceRange;
  status: ConnStatus;
  confidence: ElementConfidence;
  evidenceTier: EvidenceLevel;
  evidenceIds: string[];
  reason: string;
  candidateTargetIds: string[];
  resolverSteps: string[];
  relatedFiles: RelatedFileSummary[];
  securitySummary: FindingCountSummary;
  qualitySummary: FindingCountSummary;
  /** Each issue on this relationship with its exact file + line range. */
  findings: ShapeFinding[];
  limitations: string[];
}
