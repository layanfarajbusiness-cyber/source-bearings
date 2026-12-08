import { describe, expect, it } from "vitest";
import { addPublicExplanationsToRecommendations } from "@procli/quality/reporting/recommendation-public-explanations";
import type { Recommendation } from "@procli/quality/recommendations/recommendation.types";

describe("recommendation public explanations", () => {
  it("adds rule-specific public explanation data to M-001 recommendations", () => {
    const recommendations = [
      {
        title: "Source file is too large",
        ruleId: "M-001",
        category: "maintainability",
        severity: "warning",
        count: 17,
      },
    ] as unknown as Recommendation[];

    const [recommendation] = addPublicExplanationsToRecommendations(recommendations);
    const record = recommendation as unknown as Record<string, unknown>;
    const explanation = record.publicExplanation as Record<string, unknown>;

    expect(explanation.problem).toContain("large enough");
    expect(explanation.whyItMatters).toContain("multiple responsibilities");
    expect(explanation.recommendedFix).toContain("Split the file by responsibility");
    expect(explanation.confidence).toBe("high");
  });

  it("does not replace an existing public explanation", () => {
    const existing = {
      problem: "Existing explanation",
    };

    const recommendations = [
      {
        title: "Some finding",
        publicExplanation: existing,
      },
    ] as unknown as Recommendation[];

    const [recommendation] = addPublicExplanationsToRecommendations(recommendations);
    const record = recommendation as unknown as Record<string, unknown>;

    expect(record.publicExplanation).toBe(existing);
  });
});
