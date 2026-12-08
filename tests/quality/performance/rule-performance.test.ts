import { describe, expect, test } from "vitest";
import {
  createRulePerformanceProfile,
  createRulePerformanceProfiles,
  rateRulePerformance,
  summarizeRulePerformance,
} from "@procli/quality/performance/rule-performance";

describe("rule performance profiling", () => {
  test("rates rule duration using stable budget thresholds", () => {
    expect(rateRulePerformance(0)).toBe("fast");
    expect(rateRulePerformance(24)).toBe("fast");
    expect(rateRulePerformance(25)).toBe("moderate");
    expect(rateRulePerformance(100)).toBe("slow");
    expect(rateRulePerformance(250)).toBe("critical");
  });

  test("creates a normalized profile from a rule execution result", () => {
    const profile = createRulePerformanceProfile({
      ok: true,
      ruleId: "A-001",
      ruleName: "Example rule",
      category: "api",
      findings: [{ id: "one" }, { id: "two" }],
      durationMs: 101.4,
    });

    expect(profile).toEqual({
      ruleId: "A-001",
      ruleName: "Example rule",
      category: "api",
      durationMs: 101,
      findingCount: 2,
      ok: true,
      error: undefined,
      rating: "slow",
    });
  });

  test("summarizes slowest rules deterministically", () => {
    const profiles = createRulePerformanceProfiles([
      {
        ok: true,
        ruleId: "B-001",
        ruleName: "Slow rule",
        category: "ui",
        findings: [],
        durationMs: 200,
      },
      {
        ok: true,
        ruleId: "A-001",
        ruleName: "Fast rule",
        category: "api",
        findings: [{}],
        durationMs: 5,
      },
      {
        ok: false,
        ruleId: "C-001",
        ruleName: "Critical rule",
        category: "state",
        findings: [],
        error: "Boom",
        durationMs: 300,
      },
    ]);

    const summary = summarizeRulePerformance(profiles, {
      moderateMs: 25,
      slowMs: 100,
      criticalMs: 250,
      maxSlowestRules: 2,
    });

    expect(summary.profiledRules).toBe(3);
    expect(summary.slowRules).toBe(1);
    expect(summary.criticalRules).toBe(1);
    expect(summary.totalDurationMs).toBe(505);
    expect(summary.slowestRules.map((profile) => profile.ruleId)).toEqual([
      "C-001",
      "B-001",
    ]);
  });
});
