import type { FindingSeverity } from "../findings/finding.types";
import type { FindingImpact, FindingPriority, FindingScope } from "./finding-risk.types";

export const FINDING_IMPACTS = ["critical", "high", "medium", "low"] as const;

export const FINDING_PRIORITIES = ["P0", "P1", "P2", "P3"] as const;

export const FINDING_SCOPES = ["local", "component", "cross-file", "project"] as const;

export const IMPACT_RANK: Record<FindingImpact, number> = {
  critical: 0,
  high: 1,
  medium: 2,
  low: 3,
};

export const PRIORITY_RANK: Record<FindingPriority, number> = {
  P0: 0,
  P1: 1,
  P2: 2,
  P3: 3,
};

export const SCOPE_RANK: Record<FindingScope, number> = {
  project: 0,
  "cross-file": 1,
  component: 2,
  local: 3,
};

export const IMPACT_WEIGHT: Record<FindingImpact, number> = {
  critical: 10,
  high: 5,
  medium: 2,
  low: 0.5,
};

export function isFindingImpact(value: unknown): value is FindingImpact {
  return typeof value === "string" && FINDING_IMPACTS.includes(value as FindingImpact);
}

export function assertFindingImpact(value: unknown): asserts value is FindingImpact {
  if (!isFindingImpact(value)) {
    throw new Error(`Invalid finding impact: ${String(value)}`);
  }
}

export function isFindingScope(value: unknown): value is FindingScope {
  return typeof value === "string" && FINDING_SCOPES.includes(value as FindingScope);
}

export function assertFindingScope(value: unknown): asserts value is FindingScope {
  if (!isFindingScope(value)) {
    throw new Error(`Invalid finding scope: ${String(value)}`);
  }
}

export function toLegacySeverity(impact: FindingImpact): FindingSeverity {
  switch (impact) {
    case "critical":
      return "critical";
    case "high":
    case "medium":
      return "warning";
    case "low":
      return "info";
    default:
      return assertNeverImpact(impact);
  }
}

export function fromLegacySeverity(severity: FindingSeverity): FindingImpact {
  switch (severity) {
    case "critical":
      return "critical";
    case "warning":
      return "medium";
    case "info":
      return "low";
    default:
      throw new Error(`Invalid legacy finding severity: ${String(severity)}`);
  }
}

function assertNeverImpact(value: never): never {
  throw new Error(`Unsupported finding impact: ${String(value)}`);
}
