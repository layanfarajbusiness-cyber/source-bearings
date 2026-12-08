import { describe, expect, it } from "vitest";
import {
  createRuleAccuracyAuditEntry,
  createRuleAccuracyAuditReport,
  inferBetaReadiness,
  inferFalsePositiveRisk,
} from "@procli/quality/rules/audit/rule-accuracy-audit";
import type { QualityRule } from "@procli/quality/rules/core/rule.types";

function rule(overrides: Partial<QualityRule> = {}): QualityRule {
  return {
    id: "T-001",
    name: "Test rule",
    category: "maintainability",
    defaultSeverity: "warning",
    defaultConfidence: "likely",
    maturity: "stable",
    appliesTo: {
      languages: ["typescript"],
    },
    requiresAst: true,
    supportsSingleFile: true,
    supportsCrossFile: false,
    detect: () => [],
    docs: {
      whyItMatters: "It matters.",
      goodPattern: "Good.",
      badPattern: "Bad.",
    },
    ...overrides,
  };
}

describe("rule accuracy audit", () => {
  it("marks stable likely AST-backed rules as beta ready", () => {
    const entry = createRuleAccuracyAuditEntry(rule());

    expect(entry.falsePositiveRisk).toBe("low");
    expect(entry.betaReadiness).toBe("ready");
    expect(entry.betaEnabled).toBe(true);
  });

  it("excludes experimental rules from beta", () => {
    const entry = createRuleAccuracyAuditEntry(
      rule({
        maturity: "experimental",
      }),
    );

    expect(entry.falsePositiveRisk).toBe("high");
    expect(entry.betaReadiness).toBe("exclude-from-beta");
    expect(entry.betaEnabled).toBe(false);
  });

  it("excludes possible-confidence rules from beta", () => {
    const entry = createRuleAccuracyAuditEntry(
      rule({
        defaultConfidence: "possible",
      }),
    );

    expect(entry.falsePositiveRisk).toBe("high");
    expect(entry.betaReadiness).toBe("exclude-from-beta");
  });

  it("marks heuristic rules as needing calibration", () => {
    const entry = createRuleAccuracyAuditEntry(
      rule({
        maturity: "heuristic",
      }),
    );

    expect(entry.falsePositiveRisk).toBe("medium");
    expect(entry.betaReadiness).toBe("needs-calibration");
  });

  it("treats critical text-only rules as high false-positive risk", () => {
    const entry = createRuleAccuracyAuditEntry(
      rule({
        defaultSeverity: "critical",
        requiresAst: false,
      }),
    );

    expect(entry.falsePositiveRisk).toBe("high");
    expect(entry.betaReadiness).toBe("exclude-from-beta");
  });

  it("creates a deterministic report summary", () => {
    const report = createRuleAccuracyAuditReport([
      rule({ id: "A-001" }),
      rule({ id: "B-001", maturity: "heuristic" }),
      rule({ id: "C-001", maturity: "experimental" }),
    ]);

    expect(report.schemaVersion).toBe("1.0.0");
    expect(report.generatedAt).toBe("1970-01-01T00:00:00.000Z");
    expect(report.summary.totalRules).toBe(3);
    expect(report.summary.betaReadyRules).toBe(1);
    expect(report.summary.needsCalibrationRules).toBe(1);
    expect(report.summary.excludedFromBetaRules).toBe(1);
  });

  it("has stable inference helpers", () => {
    expect(inferFalsePositiveRisk(rule())).toBe("low");
    expect(inferBetaReadiness(rule())).toBe("ready");
  });
});
