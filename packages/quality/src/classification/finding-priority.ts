import type { FindingConfidence } from "../findings/finding.types";
import type { FindingImpact, FindingPriority, FindingScope, PriorityInput } from "./finding-risk.types";

const BASE_PRIORITY: Record<FindingImpact, Record<FindingConfidence, FindingPriority>> = {
  critical: {
    confirmed: "P0",
    likely: "P1",
    possible: "P2",
  },
  high: {
    confirmed: "P1",
    likely: "P2",
    possible: "P3",
  },
  medium: {
    confirmed: "P2",
    likely: "P2",
    possible: "P3",
  },
  low: {
    confirmed: "P3",
    likely: "P3",
    possible: "P3",
  },
};

export function deriveFindingPriority(input: PriorityInput): FindingPriority {
  const base = BASE_PRIORITY[input.impact][input.confidence];
  return promotePriorityForScope({
    priority: base,
    impact: input.impact,
    confidence: input.confidence,
    scope: input.scope,
  });
}

function promotePriorityForScope(input: {
  priority: FindingPriority;
  impact: FindingImpact;
  confidence: FindingConfidence;
  scope: FindingScope;
}): FindingPriority {
  if (input.scope !== "project" && input.scope !== "cross-file") {
    return input.priority;
  }

  if (input.priority === "P0") return "P0";
  if (input.priority === "P3") return "P2";
  if (input.priority === "P2") return "P1";

  if (input.priority === "P1") {
    return input.impact === "critical" && input.confidence === "confirmed"
      ? "P0"
      : "P1";
  }

  return input.priority;
}
