import { describe, expect, test } from "vitest";
import {
  checkScanPerformanceBudget,
  classifyScanSize,
  createScanPerformanceProfile,
  getScanPerformanceBudget,
} from "@procli/quality/performance/scan-performance-budget";
import type { RulePerformanceSummary } from "@procli/quality/performance/rule-performance.types";

function createRuleSummary(
  overrides: Partial<RulePerformanceSummary> = {},
): RulePerformanceSummary {
  return {
    totalDurationMs: 100,
    profiledRules: 10,
    slowRules: 0,
    criticalRules: 0,
    slowestRules: [],
    ...overrides,
  };
}

describe("scan performance budget", () => {
  test("classifies scan size by files and lines", () => {
    expect(classifyScanSize({ scannedFiles: 50, totalLines: 5_000 })).toBe("small");
    expect(classifyScanSize({ scannedFiles: 300, totalLines: 50_000 })).toBe("medium");
    expect(classifyScanSize({ scannedFiles: 1_000, totalLines: 300_000 })).toBe("large");
    expect(classifyScanSize({ scannedFiles: 2_000, totalLines: 500_000 })).toBe("extra-large");
  });

  test("creates a scan performance profile with the right budget", () => {
    const profile = createScanPerformanceProfile({
      durationMs: 49_000,
      scannedFiles: 1_050,
      totalLines: 349_000,
      rulePerformance: createRuleSummary(),
    });

    expect(profile.sizeClass).toBe("large");
    expect(profile.budgetMs).toBe(getScanPerformanceBudget("large").maxDurationMs);
    expect(profile.budgetStatus).toBe("within-budget");
    expect(profile.scannedFiles).toBe(1_050);
    expect(profile.totalLines).toBe(349_000);
  });

  test("fails when scan duration exceeds the repo-size budget", () => {
    const result = checkScanPerformanceBudget({
      durationMs: 70_000,
      scannedFiles: 1_050,
      totalLines: 349_000,
      rulePerformance: createRuleSummary(),
    });

    expect(result.ok).toBe(false);
    expect(result.violations.some((violation) => violation.code === "SCAN_DURATION_EXCEEDED")).toBe(true);
  });

  test("fails when too many rules are slow for the repo size", () => {
    const result = checkScanPerformanceBudget({
      durationMs: 4_000,
      scannedFiles: 50,
      totalLines: 5_000,
      rulePerformance: createRuleSummary({
        slowRules: 8,
      }),
    });

    expect(result.ok).toBe(false);
    expect(result.violations.map((violation) => violation.code)).toContain("SLOW_RULE_COUNT_EXCEEDED");
  });

  test("fails when a single rule exceeds the repo-size single-rule budget", () => {
    const result = checkScanPerformanceBudget({
      durationMs: 4_000,
      scannedFiles: 50,
      totalLines: 5_000,
      rulePerformance: createRuleSummary({
        slowestRules: [
          {
            ruleId: "X-004",
            ruleName: "Orphan source file",
            category: "cross-file",
            durationMs: 1_000,
            findingCount: 2,
            ok: true,
            rating: "critical",
          },
        ],
      }),
    });

    expect(result.ok).toBe(false);
    expect(result.violations[0]?.code).toBe("SINGLE_RULE_DURATION_EXCEEDED");
    expect(result.violations[0]?.rule?.ruleId).toBe("X-004");
  });

  test("normalizes invalid scan counts safely", () => {
    const profile = createScanPerformanceProfile({
      durationMs: Number.NaN,
      scannedFiles: Number.POSITIVE_INFINITY,
      totalLines: -1,
    });

    expect(profile.sizeClass).toBe("small");
    expect(profile.durationMs).toBe(0);
    expect(profile.scannedFiles).toBe(0);
    expect(profile.totalLines).toBe(0);
  });
});
