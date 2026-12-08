import { describe, expect, it } from "vitest";
import {
  getBetaQualityRules,
  getFullQualityRules,
  selectQualityRules,
  shouldSelectRuleForMode,
} from "@procli/quality/rules/selection/beta-rule-selection";
import { createRuleAccuracyAuditEntry } from "@procli/quality/rules/audit/rule-accuracy-audit";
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

describe("beta rule selection", () => {
  it("selects ready and needs-calibration rules in beta mode", () => {
    const ready = rule({ id: "A-001" });
    const heuristic = rule({ id: "B-001", maturity: "heuristic" });
    const experimental = rule({ id: "C-001", maturity: "experimental" });

    const result = selectQualityRules([ready, heuristic, experimental], {
      mode: "beta",
    });

    expect(result.selected.map((item) => item.id)).toEqual(["A-001", "B-001"]);
    expect(result.excluded.map((item) => item.rule.id)).toEqual(["C-001"]);
    expect(result.summary.selectedRules).toBe(2);
    expect(result.summary.excludedRules).toBe(1);
  });

  it("selects every rule in full mode", () => {
    const ready = rule({ id: "A-001" });
    const heuristic = rule({ id: "B-001", maturity: "heuristic" });
    const experimental = rule({ id: "C-001", maturity: "experimental" });

    const result = selectQualityRules([ready, heuristic, experimental], {
      mode: "full",
    });

    expect(result.selected.map((item) => item.id)).toEqual(["A-001", "B-001", "C-001"]);
    expect(result.excluded).toEqual([]);
  });

  it("can exclude needs-calibration rules in beta mode when explicitly requested", () => {
    const ready = rule({ id: "A-001" });
    const heuristic = rule({ id: "B-001", maturity: "heuristic" });

    const result = selectQualityRules([ready, heuristic], {
      mode: "beta",
      includeNeedsCalibration: false,
    });

    expect(result.selected.map((item) => item.id)).toEqual(["A-001"]);
    expect(result.excluded.map((item) => item.rule.id)).toEqual(["B-001"]);
  });

  it("can include excluded-from-beta rules only when explicitly requested", () => {
    const experimental = rule({ id: "C-001", maturity: "experimental" });

    const result = selectQualityRules([experimental], {
      mode: "beta",
      includeExcludedFromBeta: true,
    });

    expect(result.selected.map((item) => item.id)).toEqual(["C-001"]);
  });

  it("has stable direct helper behavior", () => {
    const readyAudit = createRuleAccuracyAuditEntry(rule());
    const heuristicAudit = createRuleAccuracyAuditEntry(
      rule({ maturity: "heuristic" }),
    );

    expect(shouldSelectRuleForMode(readyAudit, "beta")).toBe(true);
    expect(shouldSelectRuleForMode(heuristicAudit, "beta")).toBe(true);
    expect(
      shouldSelectRuleForMode(heuristicAudit, "beta", {
        includeNeedsCalibration: false,
      }),
    ).toBe(false);
    expect(shouldSelectRuleForMode(heuristicAudit, "full")).toBe(true);
  });

  it("provides beta and full convenience helpers", () => {
    const rules = [
      rule({ id: "A-001" }),
      rule({ id: "B-001", maturity: "heuristic" }),
    ];

    expect(getBetaQualityRules(rules).map((item) => item.id)).toEqual(["A-001", "B-001"]);
    expect(getFullQualityRules(rules).map((item) => item.id)).toEqual(["A-001", "B-001"]);
  });
});

describe("real beta registry selection", () => {
  it("excludes only high-risk beta-excluded rules from the real default registry", () => {
    const result = selectQualityRules(undefined, { mode: "beta" });

    expect(result.summary.totalRules).toBeGreaterThan(100);
    expect(result.summary.selectedRules).toBe(
      result.summary.totalRules - result.summary.excludedRules,
    );
    expect(result.summary.excludedRules).toBe(9);

    expect(result.excluded.map((item) => item.rule.id).sort()).toEqual([
      "B-012",
      "B-013",
      "E-009",
      "E-018",
      "M-005",
      "M-006",
      "M-008",
      "M-009",
      "R-016",
    ]);
  });
});
