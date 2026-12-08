import type { FindingVisibility } from "../findings/finding.types";
import type { ExternalClassificationAliasResult, FindingImpact } from "./finding-risk.types";

const EXTERNAL_IMPACT_ALIASES: Record<string, FindingImpact> = {
  blocker: "critical",
  fatal: "critical",
  critical: "critical",
  high: "high",
  error: "high",
  medium: "medium",
  warning: "medium",
  warn: "medium",
  low: "low",
  info: "low",
  notice: "low",
};

export function classifyExternalSeverityAlias(value: unknown): ExternalClassificationAliasResult {
  const raw = String(value ?? "").trim();
  const normalized = raw.toLowerCase();
  const impact = EXTERNAL_IMPACT_ALIASES[normalized];

  if (impact) {
    return {
      impact,
      confidence: "likely",
      evidenceStrength: "medium",
      scope: "local",
      visibility: "visible",
      source: "external-alias",
      reasons: [`External severity "${raw || "unknown"}" mapped to ${impact} impact.`],
      warnings: [],
    };
  }

  const visibility: FindingVisibility = "shadow";

  return {
    impact: "medium",
    confidence: "possible",
    evidenceStrength: "weak",
    scope: "local",
    visibility,
    source: "external-alias",
    reasons: [`Unrecognized external severity: ${raw || "<empty>"}.`],
    warnings: [`Unrecognized external severity: ${raw || "<empty>"}.`],
  };
}
