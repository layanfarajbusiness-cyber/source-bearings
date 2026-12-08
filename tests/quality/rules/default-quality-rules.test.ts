import { describe, expect, test } from "vitest";
import {
  assertDefaultQualityRulesAreValid,
  getDefaultQualityRules,
} from "@procli/quality/rules/registry/default-quality-rules";

describe("default quality rules", () => {
  test("default quality rule source is populated and valid", () => {
    const rules = getDefaultQualityRules();

    expect(rules.length).toBeGreaterThan(0);
    expect(() => assertDefaultQualityRulesAreValid(rules)).not.toThrow();
  });

  test("default quality rule IDs are unique", () => {
    const rules = getDefaultQualityRules();
    const counts = new Map<string, number>();

    for (const rule of rules) {
      counts.set(rule.id, (counts.get(rule.id) ?? 0) + 1);
    }

    const duplicates = [...counts.entries()]
      .filter(([, count]) => count > 1)
      .map(([ruleId, count]) => ({ ruleId, count }));

    expect(duplicates).toEqual([]);
  });
});
