import type { Recommendation } from "../recommendations/recommendation.types";
import type { PublicFindingExplanation } from "./public-finding-explanation";
import { extractRuleId, getPublicRuleGuidance } from "./public-rule-guidance-catalog";
import {
  assertValidPublicFindingExplanation,
  createPublicFindingExplanation,
} from "./public-finding-explanation";

type ExplainedRecommendation = Recommendation & {
  publicExplanation?: PublicFindingExplanation;
};

type RecommendationRecord = Recommendation & {
  publicExplanation?: PublicFindingExplanation;
  severity?: string;
  category?: string;
  action?: string;
  recommendation?: string;
  findingCount?: number;
};

export function addPublicExplanationsToRecommendations(
  recommendations: Recommendation[],
): ExplainedRecommendation[] {
  return recommendations.map((recommendation): ExplainedRecommendation => {
    const record: RecommendationRecord = recommendation;

    if (record.publicExplanation) {
      return record;
    }

    return {
      ...recommendation,
      publicExplanation: buildRecommendationPublicExplanation(record),
    };
  });
}

function buildRecommendationPublicExplanation(
  recommendation: RecommendationRecord,
): PublicFindingExplanation {
  const title = cleanText(recommendation.title) || "Quality recommendation";
  const category = cleanText(recommendation.category) || "quality";
  const ruleId = extractRuleId(title);
  const count = Math.max(1, Number(recommendation.findingCount) || 1);

  const guidance = getPublicRuleGuidance({
    ruleId,
    title,
    category,
  });

  const explanation = createPublicFindingExplanation({
    problem: guidance.problem,
    evidence: buildRecommendationEvidence({
      title,
      ruleId,
      count,
    }),
    whyItMatters: guidance.whyItMatters,
    recommendedFix: guidance.recommendedFix,
    safeFixOrder: guidance.safeFixOrder,
    doNotDo: guidance.doNotDo,
    confidence: guidance.confidence,
    falsePositiveGuidance: guidance.falsePositiveGuidance,
    expectedResult: guidance.expectedResult,
  });

  assertValidPublicFindingExplanation(explanation);
  return explanation;
}

function cleanText(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function buildRecommendationEvidence(input: {
  title: string;
  ruleId: string;
  count: number;
}): string[] {
  const isFileSizeFinding =
    input.ruleId === "M-001" ||
    input.title.toLowerCase().includes("source file is too large") ||
    input.title.toLowerCase().includes("approaching risky size");

  return [
    isFileSizeFinding
      ? `${input.count} file-size recommendation signal${input.count === 1 ? "" : "s"} were found.`
      : `${input.count} recommendation signal${input.count === 1 ? "" : "s"} were found for ${input.title}.`,
  ];
}
