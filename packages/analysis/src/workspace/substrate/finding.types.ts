/**
 * The finding contract (§7.1). Existing Audit (security) and Quality scanners
 * are *not* rebuilt — they become evidence producers on the shared graph by
 * emitting findings that satisfy this contract. Any scanner that emits
 * `{location, severity, ruleId, title}` attaches with zero graph-side changes.
 */

export type FindingProducer = "audit" | "quality";

export type FindingSeverity =
  | "critical"
  | "high"
  | "medium"
  | "low"
  | "info";

export interface FindingLocation {
  file: string;
  startLine: number;
  endLine: number;
}

export interface Finding {
  /** Stable id; if absent the overlay engine derives one deterministically. */
  id?: string;
  producer: FindingProducer;
  ruleId: string;
  severity: FindingSeverity;
  title: string;
  location: FindingLocation;
  meta?: Record<string, unknown>;
}

export const FINDING_SEVERITY_RANK: Record<FindingSeverity, number> = {
  info: 0,
  low: 1,
  medium: 2,
  high: 3,
  critical: 4,
};

export function isBlockingSeverity(severity: FindingSeverity): boolean {
  return severity === "critical" || severity === "high";
}

export function worseSeverity(
  left: FindingSeverity,
  right: FindingSeverity,
): FindingSeverity {
  return FINDING_SEVERITY_RANK[right] > FINDING_SEVERITY_RANK[left]
    ? right
    : left;
}
