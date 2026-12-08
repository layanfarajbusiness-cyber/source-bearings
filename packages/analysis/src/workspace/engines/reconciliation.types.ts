/**
 * Intended-vs-Actual reconciliation outputs (§9.2).
 */

export type ReconciliationState =
  | "intended-and-implemented"
  | "implemented-and-verified"
  | "intended-but-absent"
  | "implemented-but-disconnected"
  | "implemented-but-untested"
  | "present-but-not-intended"
  | "contradictory"
  | "unknown";

export interface ReconciliationRow {
  requirementId: string | null;
  capability: string;
  state: ReconciliationState;
  /** Graph node ids the requirement bound to (empty if absent). */
  boundNodeIds: string[];
  /** How the binding was made — deterministic vs heuristic. */
  boundBy: "anchor" | "route-name" | "capability-name" | "scope-drift" | "none";
  /** Node/edge ids that constitute the evidence for this state. */
  evidenceRefs: string[];
  /** Human-readable explanation of the state. */
  reason: string;
}

export interface ReconciliationResult {
  rows: ReconciliationRow[];
}
