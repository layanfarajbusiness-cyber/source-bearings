import {
  CONFIDENCE_WEIGHT,
  IMPACT_WEIGHT,
  SCOPE_WEIGHT,
  fromLegacySeverity,
  isFindingImpact,
  isFindingScope,
} from "../classification";

const RULE_SCORE_0_25 = 0.25;
const RULE_SCORE_0_4 = 0.4;
const RULE_SCORE_0_55 = 0.55;
const RULE_SCORE_0_65 = 0.65;
const RULE_SCORE_0_75 = 0.75;
const RULE_SCORE_1_25 = 1.25;
const RULE_SCORE_74 = 74;

const MAX_SCORE = 100;
export type GroupedImpactSeverity = "critical" | "warning" | "info" | string;
export type GroupedImpactConfidence =
  | "confirmed"
  | "high"
  | "likely"
  | "medium"
  | "possible"
  | "low"
  | string;

export type GroupedImpactInput = {
  impact?: string;
  severity?: GroupedImpactSeverity;
  confidence?: GroupedImpactConfidence;
  scope?: string;
  affectedFileCount?: number;
  relatedFindingCount?: number;
};

export function getSeverityWeight(severity: GroupedImpactSeverity = "info"): number {
  if (isFindingImpact(severity)) return IMPACT_WEIGHT[severity];
  return IMPACT_WEIGHT[fromLegacySeverity(normalizeLegacySeverity(severity))];
}

export function getConfidenceWeight(
  confidence: GroupedImpactConfidence = "likely",
): number {
  switch (confidence) {
    case "confirmed":
    case "high":
      return CONFIDENCE_WEIGHT.confirmed;
    case "likely":
    case "medium":
      return CONFIDENCE_WEIGHT.likely;
    case "possible":
      return CONFIDENCE_WEIGHT.possible;
    case "low":
      return RULE_SCORE_0_4;
    default:
      return RULE_SCORE_0_65;
  }
}

export function getAffectedFileWeight(affectedFileCount = 1): number {
  const safeCount = Math.max(1, Math.floor(affectedFileCount));

  // Diminishing returns: wider blast radius matters, but not linearly.
  return 1 + Math.log2(safeCount);
}

export function getRelatedFindingWeight(relatedFindingCount = 1): number {
  const safeCount = Math.max(1, Math.floor(relatedFindingCount));

  // Diminishing returns for repeated instances of the same root cause.
  return 1 + Math.log2(safeCount);
}

export function calculateGroupedImpactPenalty(input: GroupedImpactInput): number {
  const severityWeight = getSeverityWeight(input.impact ?? input.severity);
  const confidenceWeight = getConfidenceWeight(input.confidence);
  const scopeWeight = isFindingScope(input.scope) ? SCOPE_WEIGHT[input.scope] : 1;
  const affectedFileWeight = getAffectedFileWeight(input.affectedFileCount);
  const relatedFindingWeight = getRelatedFindingWeight(input.relatedFindingCount);

  return severityWeight * confidenceWeight * scopeWeight * affectedFileWeight * relatedFindingWeight;
}

export function capPenalty(penalty: number, cap: number): number {
  if (!Number.isFinite(penalty)) return 0;
  return Math.max(0, Math.min(cap, penalty));
}

export function scoreFromPenalty(penalty: number, cap = MAX_SCORE): number {
  const cappedPenalty = capPenalty(penalty, cap);
  return Math.max(0, Math.min(MAX_SCORE, Math.round(MAX_SCORE - cappedPenalty)));
}

export function calculateCategoryScoreFromPenalty(penalty: number): number {
  if (!Number.isFinite(penalty) || penalty <= 0) {
    return MAX_SCORE;
  }

  // Category aggregation needs one more damping layer.
  // Individual repeated findings already use logarithmic weighting.
  // Without this square-root dampener, one repeated grouped issue can still
  // saturate the whole category to the 32 floor.
  const dampenedPenalty = Math.sqrt(penalty) * 2;

  // A single category can be very weak, but it should not alone
  // collapse the whole project score to zero.
  return scoreFromPenalty(dampenedPenalty, RULE_SCORE_74);
}

export function blendScores(input: {
  densityScore: number;
  groupedScore: number;
}): number {
  const densityScore = normalizeScore(input.densityScore);
  const groupedScore = normalizeScore(input.groupedScore);

  // Grouped scoring is the primary signal. Density still matters,
  // but raw finding volume must not dominate after repeated noise is grouped.
  const blended = densityScore * RULE_SCORE_0_25 + groupedScore * RULE_SCORE_0_75;

  return normalizeScore(Math.round(blended));
}

function normalizeScore(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.max(0, Math.min(MAX_SCORE, Math.round(value)));
}

function normalizeLegacySeverity(value: unknown): "critical" | "warning" | "info" {
  if (value === "critical" || value === "warning" || value === "info") {
    return value;
  }

  return "warning";
}
