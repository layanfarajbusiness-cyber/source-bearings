/**
 * Relationship (edge) taxonomy for the Assurance Graph.
 *
 * Edges are first-class facts. A displayed line must preserve enough source
 * evidence and resolver context to explain why it exists, what target it
 * resolved to, and why it is unresolved when `to` is null.
 */
import type { EvidenceLevel, Provenance } from "./provenance.types";
import type { FindingRef } from "./node.types";

export type EdgeType =
  | "contains"
  | "instance-of"
  | "renders"
  | "wraps"
  | "imports"
  | "re-exports"
  | "depends-on"
  | "triggers"
  | "handles"
  | "navigatesTo"
  | "navigates-to"
  | "submits-to"
  | "calls"
  | "invokes-server-action"
  | "redirects-to"
  | "authenticatesThrough"
  | "authenticated-by"
  | "authorizes"
  | "authorized-by"
  | "ownership-checked-by"
  | "validates"
  | "validated-by"
  | "sanitized-by"
  | "rate-limited-by"
  | "idempotency-protected-by"
  | "feature-gated-by"
  | "reads"
  | "writes"
  | "creates"
  | "updates"
  | "deletes"
  | "stores"
  | "retrieves"
  | "uploads"
  | "downloads"
  | "caches"
  | "invalidates"
  | "publishes"
  | "enqueues"
  | "consumes"
  | "subscribes"
  | "retries"
  | "dead-letters"
  | "testedBy"
  | "tested-by"
  | "implementsRequirement"
  | "implements-requirement"
  | "satisfies-criterion"
  | "affected-by-finding"
  | "supports-claim"
  | "contradictsClaim"
  | "contradicts-claim"
  | "covered-by-exception"
  | "approved-by"
  | "violatesControl";

/**
 * Connection status taxonomy. Only checks provable from static facts may set
 * `structurally-verified` or `broken`. Dynamic behavior resolves to partial,
 * ambiguous, external, or unknown instead of false red.
 */
export type ConnStatus =
  | "runtime-verified"
  | "structurally-verified"
  | "partially-resolved"
  | "ambiguous"
  | "broken"
  | "external"
  | "unknown"
  | "suppressed";

export type EdgeDirectness = "direct" | "transitive";

export type ResolutionStepStatus =
  | "candidate"
  | "resolved"
  | "partially-resolved"
  | "ambiguous"
  | "broken"
  | "external"
  | "unknown"
  | "suppressed";

export interface ResolutionStep {
  resolver: string;
  status: ResolutionStepStatus;
  reason: string;
  targetId?: string;
  evidenceId?: string;
}

export interface EdgeRegistryEntry {
  type: EdgeType;
  label: string;
  direction: "source-to-target";
  evidenceRequired: "source-range" | "source-and-target-range" | "runtime";
  hardFailureAllowed: boolean;
}

export interface GEdge {
  id: string;
  /** Graph contract version used to serialize this edge. */
  graphVersion?: string;
  /** Scan that produced this edge, stamped during graph assembly. */
  scanId?: string;
  from: string;
  /** Null when the target is unresolved, broken, external, unknown, or suppressed. */
  to: string | null;
  type: EdgeType;
  status: ConnStatus;
  evidence: EvidenceLevel;
  provenance: Provenance;
  /** Direct edge from source evidence, or transitive propagated impact edge. */
  directness?: EdgeDirectness;
  /** Alias for the declaration/source range; kept explicit for API consumers. */
  sourceRange?: Provenance | null;
  /** Resolved target range when `to` points to an in-repo node. */
  targetRange?: Provenance | null;
  /** Stable evidence ids that justify this edge. */
  evidenceIds?: string[];
  /** Plain-language explanation, required when the edge is not fully verified. */
  reason: string | null;
  /** Possible target ids when resolution is ambiguous or unresolved. */
  candidateTargetIds?: string[];
  /** Deterministic resolver trace used by hover and inspector panels. */
  resolutionPath?: ResolutionStep[];
  /** Structured relationship-specific payload; never used for core identity. */
  attributes?: Record<string, unknown>;
  findings: FindingRef[];
  /** Legacy primitive metadata kept for existing Audit/Quality integrations. */
  meta: Record<string, string | number | boolean>;
}

export const CONN_STATUS_RANK: Record<ConnStatus, number> = {
  broken: 0,
  unknown: 1,
  ambiguous: 2,
  external: 3,
  suppressed: 4,
  "partially-resolved": 5,
  "structurally-verified": 6,
  "runtime-verified": 7,
};

/** Statuses that assert a working connection. */
export function isPositiveStatus(status: ConnStatus): boolean {
  return status === "structurally-verified" || status === "runtime-verified";
}

export function isEdgeType(value: string): value is EdgeType {
  return EDGE_TYPES.includes(value as EdgeType);
}

export const EDGE_TYPES: EdgeType[] = [
  "contains",
  "instance-of",
  "renders",
  "wraps",
  "imports",
  "re-exports",
  "depends-on",
  "triggers",
  "handles",
  "navigatesTo",
  "navigates-to",
  "submits-to",
  "calls",
  "invokes-server-action",
  "redirects-to",
  "authenticatesThrough",
  "authenticated-by",
  "authorizes",
  "authorized-by",
  "ownership-checked-by",
  "validates",
  "validated-by",
  "sanitized-by",
  "rate-limited-by",
  "idempotency-protected-by",
  "feature-gated-by",
  "reads",
  "writes",
  "creates",
  "updates",
  "deletes",
  "stores",
  "retrieves",
  "uploads",
  "downloads",
  "caches",
  "invalidates",
  "publishes",
  "enqueues",
  "consumes",
  "subscribes",
  "retries",
  "dead-letters",
  "testedBy",
  "tested-by",
  "implementsRequirement",
  "implements-requirement",
  "satisfies-criterion",
  "affected-by-finding",
  "supports-claim",
  "contradictsClaim",
  "contradicts-claim",
  "covered-by-exception",
  "approved-by",
  "violatesControl",
];

export const EDGE_REGISTRY: Record<EdgeType, EdgeRegistryEntry> = Object.fromEntries(
  EDGE_TYPES.map((type): [EdgeType, EdgeRegistryEntry] => [
    type,
    {
      type,
      label: type,
      direction: "source-to-target",
      evidenceRequired: type === "testedBy" || type === "tested-by" ? "runtime" : "source-range",
      hardFailureAllowed:
        type === "calls" ||
        type === "submits-to" ||
        type === "invokes-server-action" ||
        type === "validated-by" ||
        type === "ownership-checked-by",
    },
  ]),
) as Record<EdgeType, EdgeRegistryEntry>;
