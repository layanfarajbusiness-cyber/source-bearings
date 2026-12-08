import { describe, expect, test } from "vitest";
import type { Finding } from "@procli/quality/findings/finding.types";
import {
  createDetailedRecommendation,
  createRecommendation,
  dedupeRecommendationsByTitle,
  getRecommendationAreaFromSubscore,
  getRecommendationSeverityFromPriority,
  hasRecommendationFindings,
  normalizeRecommendations,
  renumberRecommendations,
  sortRecommendations,
  uniqueFindingIds,
} from "@procli/quality/recommendations/recommendation.types";

function finding(id: string): Finding {
  return {
    id,
    ruleId: "T-001",
    ruleName: "Missing test",
    category: "testing",
    severity: "info",
    confidence: "possible",
    maturity: "stable",
    filePath: `src/quality/${id}.ts`,
    title: "Missing test",
    problem: "Missing focused test.",
    evidence: [],
    whyItMatters: "Tests reduce regression risk.",
    recommendation: "Add a behavior test.",
    impactAreas: ["testability"],
    relatedFiles: [],
    tags: ["testing"],
    dedupeKey: id,
  };
}

describe("recommendation types", () => {
  test("creates recommendations with unique sorted finding ids", () => {
    const recommendation = createRecommendation({
      title: "Add tests",
      reason: "Coverage is missing.",
      priority: 2,
      findings: [finding("b"), finding("a"), finding("a")],
    });

    expect(recommendation).toEqual({
      priority: 2,
      title: "Add tests",
      reason: "Coverage is missing.",
      relatedFindingIds: ["a", "b"],
    });
    expect(hasRecommendationFindings(recommendation)).toBe(true);
    expect(uniqueFindingIds([finding("b"), finding("a")])).toEqual(["a", "b"]);
  });

  test("sorts, dedupes, normalizes, and renumbers recommendations", () => {
    const recommendations = [
      {
        priority: 3,
        title: " Add tests ",
        reason: "One",
        relatedFindingIds: ["b"],
      },
      {
        priority: 1,
        title: "add   tests",
        reason: "Two",
        relatedFindingIds: ["a"],
      },
      {
        priority: 2,
        title: "Refactor",
        reason: "Three",
        relatedFindingIds: [],
      },
    ];

    expect(sortRecommendations({ recommendations, maxItems: 1 })[0]?.title).toBe(
      "add   tests",
    );
    expect(dedupeRecommendationsByTitle(recommendations)).toHaveLength(2);
    expect(renumberRecommendations(recommendations).map((item) => item.priority))
      .toEqual([1, 2, 3]);
    expect(normalizeRecommendations(recommendations)).toEqual([
      {
        priority: 1,
        title: " Add tests ",
        reason: "One",
        relatedFindingIds: ["a", "b"],
      },
    ]);
  });

  test("creates detailed recommendations and maps priorities", () => {
    expect(
      createDetailedRecommendation({
        priority: 1,
        title: "Refactor large files",
        reason: "Maintainability is weak.",
        relatedFindingIds: ["b", "a"],
        area: "maintainability",
        severity: "high",
        actionType: "refactor",
        expectedBenefit: "Lower review risk.",
        suggestedFirstStep: "Split one long function.",
      }).relatedFindingIds,
    ).toEqual(["a", "b"]);

    expect(getRecommendationSeverityFromPriority(1)).toBe("urgent");
    expect(getRecommendationSeverityFromPriority(3)).toBe("high");
    expect(getRecommendationSeverityFromPriority(6)).toBe("medium");
    expect(getRecommendationSeverityFromPriority(7)).toBe("low");
  });

  test("maps subscores to recommendation areas and rejects unsupported values", () => {
    expect(getRecommendationAreaFromSubscore("architecture")).toBe("architecture");
    expect(getRecommendationAreaFromSubscore("typeSafety")).toBe("type-safety");
    expect(getRecommendationAreaFromSubscore("uiQuality")).toBe("ui-quality");
    expect(getRecommendationAreaFromSubscore("dataApiQuality")).toBe(
      "data-api-quality",
    );

    const unsupportedSubscore = "security" as never;
    expect(() => getRecommendationAreaFromSubscore(unsupportedSubscore)).toThrow(
      "Unsupported recommendation subscore: security",
    );
  });
});

