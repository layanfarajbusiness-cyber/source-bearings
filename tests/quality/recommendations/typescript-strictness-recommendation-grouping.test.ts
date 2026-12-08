import { describe, expect, it } from "vitest";

import {
  buildRecommendations,
  type QualityRecommendation,
} from "@procli/quality/recommendations/build-recommendations";

function finding(ruleId: string, title: string) {
  return {
    id: `${ruleId}:tsconfig.json:1:1`,
    ruleId,
    ruleName: title,
    category: ruleId === "G-001" ? "configuration" : "typescript",
    severity: "warning",
    confidence: "confirmed",
    maturity: "stable",
    filePath: "tsconfig.json",
    line: 1,
    column: 1,
    startLine: 1,
    startColumn: 1,
    title,
    message: title,
    problem: title,
    evidence: [title],
    whyItMatters: "TypeScript strictness prevents runtime defects.",
    recommendation: "Enable strict TypeScript settings.",
    impactAreas: ["type-safety"],
    relatedFiles: [],
    tags: ["typescript", "strictness"],
    fingerprint: `${ruleId}:fingerprint`,
    dedupeKey: `${ruleId}:dedupe`,
    createdAt: "2026-01-01T00:00:00.000Z",
  } as any;
}

describe("TypeScript strictness recommendation grouping", () => {
  it("creates one senior recommendation for overlapping strictness findings", () => {
    const result = buildRecommendations({
      findings: [
        finding("E-006", "TypeScript strict mode is disabled or incomplete"),
        finding("G-001", "TypeScript strict mode is loose"),
        finding("E-007", "TypeScript noImplicitAny is disabled or not guaranteed"),
        finding("E-008", "TypeScript strictNullChecks is disabled or not guaranteed"),
      ],
      maxRecommendations: 20,
    });

    const strictnessRecommendations = result.recommendations.filter(
      (recommendation: QualityRecommendation) =>
        recommendation.title === "Enable strict TypeScript settings",
    );

    expect(strictnessRecommendations).toHaveLength(1);
    expect(strictnessRecommendations[0]?.ruleIds.sort()).toEqual([
      "E-006",
      "E-007",
      "E-008",
      "G-001",
    ]);
    expect(strictnessRecommendations[0]?.relatedFindingIds).toHaveLength(4);
  });
});
