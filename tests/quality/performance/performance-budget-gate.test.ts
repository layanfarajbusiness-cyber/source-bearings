import { describe, expect, test } from "vitest";
import { checkPerformanceBudget } from "@procli/quality/performance/performance-budget-gate";
import type { RulePerformanceSummary } from "@procli/quality/performance/rule-performance.types";

function createSummary(
  overrides: Partial<RulePerformanceSummary> = {},
): RulePerformanceSummary {
  return {
    totalDurationMs: 100,
    profiledRules: 2,
    slowRules: 0,
    criticalRules: 0,
    slowestRules: [],
    ...overrides,
  };
}

describe("performance budget gate", () => {
  test("passes when rule performance stays within budget", () => {
    const result = checkPerformanceBudget({
      summary: createSummary(),
      maxTotalDurationMs: 500,
      maxSlowRules: 2,
      maxCriticalRules: 1,
      maxSingleRuleDurationMs: 250,
    });

    expect(result.ok).toBe(true);
    expect(result.violations).toEqual([]);
  });

  test("fails when total rule duration exceeds budget", () => {
    const result = checkPerformanceBudget({
      summary: createSummary({
        totalDurationMs: 1_500,
      }),
      maxTotalDurationMs: 1_000,
    });

    expect(result.ok).toBe(false);
    expect(result.violations.some((item) => item.code === "TOTAL_DURATION_EXCEEDED")).toBe(true);
  });

  test("fails when too many rules are slow or critical", () => {
    const result = checkPerformanceBudget({
      summary: createSummary({
        slowRules: 5,
        criticalRules: 3,
      }),
      maxSlowRules: 4,
      maxCriticalRules: 2,
    });

    expect(result.ok).toBe(false);
    expect(result.violations.map((item) => item.code).sort()).toEqual([
      "CRITICAL_RULE_COUNT_EXCEEDED",
      "SLOW_RULE_COUNT_EXCEEDED",
    ]);
  });

  test("fails when a single rule exceeds the single-rule budget", () => {
    const result = checkPerformanceBudget({
      summary: createSummary({
        slowestRules: [
          {
            ruleId: "E-013",
            ruleName: "Public function missing types",
            category: "typescript",
            durationMs: 1_200,
            findingCount: 10,
            ok: true,
            rating: "critical",
          },
        ],
      }),
      maxSingleRuleDurationMs: 1_000,
    });

    expect(result.ok).toBe(false);
    expect(result.violations[0]?.code).toBe("SINGLE_RULE_DURATION_EXCEEDED");
    expect(result.violations[0]?.rule?.ruleId).toBe("E-013");
  });

  test("normalizes invalid budget values safely", () => {
    const result = checkPerformanceBudget({
      summary: createSummary(),
      maxTotalDurationMs: Number.NaN,
      maxSlowRules: -1,
      maxCriticalRules: -1,
      maxSingleRuleDurationMs: Number.POSITIVE_INFINITY,
    });

    expect(result.ok).toBe(true);
  });
});
