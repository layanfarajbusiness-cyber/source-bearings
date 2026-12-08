import { describe, expect, it } from "vitest";
import { getPublicRuleGuidance } from "@procli/quality/reporting/public-rule-guidance-catalog";

const visibleRules = [
  "T-001",
  "G-009",
  "A-001",
  "A-002",
  "E-013",
  "T-012",
  "X-004",
  "A-005",
  "E-001",
  "C-010",
  "B-015",
  "D-015",
  "P-001",
  "U-014",
  "E-006",
  "E-007",
];

const forbiddenFragments = [
  "use the finding title",
  "listed file examples",
  "make one minimal targeted change",
  "scanner found a repeated quality risk",
  "fix the shown examples first",
  "review and fix",
  "quality issue",
  "improve maintainability",
  "reduces future debugging",
];

describe("public rule guidance catalog", () => {
  it("covers currently visible public grouped rules with specific guidance", () => {
    for (const ruleId of visibleRules) {
      const guidance = getPublicRuleGuidance({ ruleId });

      expect(guidance.problem.length).toBeGreaterThan(30);
      expect(guidance.whyItMatters.length).toBeGreaterThan(30);
      expect(guidance.recommendedFix.length).toBeGreaterThan(40);
      expect(guidance.safeFixOrder.length).toBeGreaterThanOrEqual(2);
      expect(guidance.doNotDo.length).toBeGreaterThanOrEqual(1);
      expect(guidance.falsePositiveGuidance.length).toBeGreaterThan(40);
      expect(guidance.expectedResult.length).toBeGreaterThan(30);

      const text = JSON.stringify(guidance).toLowerCase();

      for (const fragment of forbiddenFragments) {
        expect(text).not.toContain(fragment);
      }
    }
  });

  it("infers large-file guidance from title when no rule id is available", () => {
    const guidance = getPublicRuleGuidance({
      title: "Source file is too large",
    });

    expect(guidance.problem).toContain("large enough");
    expect(guidance.recommendedFix).toContain("Split the file by responsibility");
  });
});
