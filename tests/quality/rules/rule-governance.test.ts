import { describe, expect, test } from "vitest";
import {
  createRuleGovernanceReport,
  createRuleGovernanceSignal,
  detectDuplicateRuleIds,
  detectRuleCoverageGaps,
  detectRuleSeverityDrift,
  getRuleGovernanceSummary,
  normalizeRuleGovernanceReport,
  normalizeRuleGovernanceSignal,
  validateRuleGovernance,
} from "@procli/quality/rules/registry/rule-governance";

type TestRule = {
  id: string;
  name: string;
  category: string;
  defaultSeverity: "critical" | "warning" | "info";
  enabled?: boolean;
  detect?: (...args: never[]) => unknown[];
  description?: string;
  recommendation?: string;
};

function createRule(overrides: Partial<TestRule> = {}): TestRule {
  return {
    id: overrides.id ?? "B-001",
    name: overrides.name ?? "Oversized Component",
    category: overrides.category ?? "ui",
    defaultSeverity: overrides.defaultSeverity ?? "warning",
    enabled: overrides.enabled ?? true,
    detect: overrides.detect ?? (() => []),
    description: overrides.description ?? "Detects an oversized component.",
    recommendation:
      overrides.recommendation ?? "Split the component into smaller focused parts.",
    ...overrides,
  };
}

describe("rule-governance", () => {
  test("validates a healthy rule catalog", () => {
    const report = validateRuleGovernance({
      rules: [
        createRule({
          id: "B-001",
          category: "ui",
          defaultSeverity: "warning",
        }),
        createRule({
          id: "D-007",
          name: "Missing API Validation",
          category: "api",
          defaultSeverity: "critical",
        }),
        createRule({
          id: "M-001",
          name: "Large File",
          category: "maintainability",
          defaultSeverity: "warning",
        }),
      ],
      requiredCategories: ["ui", "api", "maintainability"],
    });

    expect(report.ok).toBe(true);
    expect(report.signals).toEqual([]);
    expect(report.summary.totalRules).toBe(3);
    expect(report.summary.categories).toEqual(
      expect.arrayContaining(["ui", "api", "maintainability"]),
    );
  });

  test("detects duplicate rule ids", () => {
    const signals = detectDuplicateRuleIds([
      createRule({
        id: "B-001",
        name: "First Rule",
      }),
      createRule({
        id: "B-001",
        name: "Duplicate Rule",
      }),
      createRule({
        id: "D-007",
        name: "API Rule",
      }),
    ]);

    expect(signals.length).toBeGreaterThan(0);
    expect(
      signals.some((signal) =>
        /duplicate|B-001/i.test(`${signal.kind} ${signal.message} ${signal.evidence}`),
      ),
    ).toBe(true);
  });

  test("does not report duplicate ids when ids are unique", () => {
    const signals = detectDuplicateRuleIds([
      createRule({
        id: "B-001",
      }),
      createRule({
        id: "D-007",
      }),
      createRule({
        id: "M-001",
      }),
    ]);

    expect(signals).toEqual([]);
  });

  test("detects invalid rule id format", () => {
    const report = validateRuleGovernance({
      rules: [
        createRule({
          id: "bad-id",
        }),
      ],
    });

    expect(report.ok).toBe(false);
    expect(
      report.signals.some((signal) =>
        /id|format|bad-id/i.test(`${signal.kind} ${signal.message} ${signal.evidence}`),
      ),
    ).toBe(true);
  });

  test("detects missing rule name", () => {
    const report = validateRuleGovernance({
      rules: [
        createRule({
          id: "B-001",
          name: "",
        }),
      ],
    });

    expect(report.ok).toBe(false);
    expect(
      report.signals.some((signal) =>
        /name|required|missing/i.test(`${signal.kind} ${signal.message}`),
      ),
    ).toBe(true);
  });

  test("detects missing category", () => {
    const report = validateRuleGovernance({
      rules: [
        createRule({
          id: "B-001",
          category: "",
        }),
      ],
    });

    expect(report.ok).toBe(false);
    expect(
      report.signals.some((signal) =>
        /category|required|missing/i.test(`${signal.kind} ${signal.message}`),
      ),
    ).toBe(true);
  });

  test("detects invalid default severity", () => {
    const report = validateRuleGovernance({
      rules: [
        createRule({
          id: "B-001",
          defaultSeverity: "high" as TestRule["defaultSeverity"],
        }),
      ],
    });

    expect(report.ok).toBe(false);
    expect(
      report.signals.some((signal) =>
        /severity|critical|warning|info/i.test(`${signal.kind} ${signal.message}`),
      ),
    ).toBe(true);
  });

  test("detects missing detect function", () => {
    const rule = createRule({
      id: "B-001",
    });

    delete rule.detect;

    const report = validateRuleGovernance({
      rules: [rule],
    });

    expect(report.ok).toBe(false);
    expect(
      report.signals.some((signal) =>
        /detect|function|required/i.test(`${signal.kind} ${signal.message}`),
      ),
    ).toBe(true);
  });

  test("detects missing description and recommendation when required", () => {
    const report = validateRuleGovernance({
      rules: [
        createRule({
          id: "B-001",
          description: "",
          recommendation: "",
        }),
      ],
      requireDescription: true,
      requireRecommendation: true,
    });

    expect(report.ok).toBe(false);
    expect(
      report.signals.some((signal) => /description/i.test(signal.message)),
    ).toBe(true);
    expect(
      report.signals.some((signal) => /recommendation/i.test(signal.message)),
    ).toBe(true);
  });

  test("detects rule coverage gaps for required categories", () => {
    const signals = detectRuleCoverageGaps({
      rules: [
        createRule({
          id: "B-001",
          category: "ui",
        }),
      ],
      requiredCategories: ["ui", "api", "performance"],
    });

    expect(signals.length).toBeGreaterThan(0);
    expect(
      signals.some((signal) =>
        /api|performance|coverage|missing/i.test(
          `${signal.kind} ${signal.message} ${signal.evidence}`,
        ),
      ),
    ).toBe(true);
  });

  test("does not report coverage gaps when required categories exist", () => {
    const signals = detectRuleCoverageGaps({
      rules: [
        createRule({
          id: "B-001",
          category: "ui",
        }),
        createRule({
          id: "D-007",
          category: "api",
        }),
      ],
      requiredCategories: ["ui", "api"],
    });

    expect(signals).toEqual([]);
  });

  test("detects severity drift for critical rule categories", () => {
    const signals = detectRuleSeverityDrift({
      rules: [
        createRule({
          id: "D-007",
          category: "api",
          defaultSeverity: "info",
        }),
      ],
      criticalCategories: ["api"],
    });

    expect(signals.length).toBeGreaterThan(0);
    expect(
      signals.some((signal) =>
        /severity|api|critical|drift/i.test(
          `${signal.kind} ${signal.message} ${signal.evidence}`,
        ),
      ),
    ).toBe(true);
  });

  test("does not report severity drift for critical category with critical severity", () => {
    const signals = detectRuleSeverityDrift({
      rules: [
        createRule({
          id: "D-007",
          category: "api",
          defaultSeverity: "critical",
        }),
      ],
      criticalCategories: ["api"],
    });

    expect(signals).toEqual([]);
  });

  test("creates rule governance signal", () => {
    const signal = createRuleGovernanceSignal({
      kind: "duplicate-rule-id",
      severity: "critical",
      ruleId: "B-001",
      category: "ui",
      message: "Duplicate rule id found.",
      evidence: "B-001 appears twice.",
      recommendation: "Make every rule id unique.",
    });

    expect(signal.kind).toBe("duplicate-rule-id");
    expect(signal.severity).toBe("critical");
    expect(signal.ruleId).toBe("B-001");
    expect(signal.category).toBe("ui");
    expect(signal.message).toBe("Duplicate rule id found.");
    expect(signal.evidence).toBe("B-001 appears twice.");
    expect(signal.recommendation).toBe("Make every rule id unique.");
  });

  test("normalizes rule governance signal", () => {
    const signal = normalizeRuleGovernanceSignal({
      kind: " duplicate-rule-id ",
      severity: "high",
      ruleId: " B-001 ",
      category: " ui ",
      message: " duplicate found ",
      evidence: " evidence ",
      recommendation: " fix it ",
    });

    expect(signal.kind).toBe("duplicate-rule-id");
    expect(signal.severity).toBe("warning");
    expect(signal.ruleId).toBe("B-001");
    expect(signal.category).toBe("ui");
    expect(signal.message).toBe("duplicate found");
    expect(signal.evidence).toBe("evidence");
    expect(signal.recommendation).toBe("fix it");
  });

  test("normalizes blank rule governance signal safely", () => {
    const signal = normalizeRuleGovernanceSignal({
      kind: "",
      severity: "bad-value",
      ruleId: "",
      category: "",
      message: "",
      evidence: "",
      recommendation: "",
    });

    expect(signal.kind).toBe("general");
    expect(signal.severity).toBe("warning");
    expect(signal.ruleId).toBeUndefined();
    expect(signal.category).toBeUndefined();
    expect(signal.message).toBe("Review rule governance issue.");
    expect(signal.evidence).toBeUndefined();
    expect(signal.recommendation).toBeUndefined();
  });

  test("creates rule governance report", () => {
    const signal = createRuleGovernanceSignal({
      kind: "missing-category",
      severity: "warning",
      category: "api",
      message: "API category has no rules.",
    });

    const report = createRuleGovernanceReport({
      ok: false,
      rules: [
        createRule({
          id: "B-001",
          category: "ui",
        }),
      ],
      signals: [signal],
    });

    expect(report.ok).toBe(false);
    expect(report.rules).toHaveLength(1);
    expect(report.signals).toEqual([signal]);
    expect(report.summary.totalRules).toBe(1);
    expect(report.summary.totalSignals).toBe(1);
    expect(report.summary.warningSignals).toBe(1);
  });

  test("normalizes rule governance report", () => {
    const report = normalizeRuleGovernanceReport({
      ok: true,
      rules: [
        createRule({
          id: " B-001 ",
          category: " ui ",
        }),
      ],
      signals: [
        createRuleGovernanceSignal({
          kind: "missing-category",
          severity: "warning",
          message: "Missing category.",
        }),
      ],
      summary: {
        totalRules: -1,
        totalSignals: -1,
        criticalSignals: -1,
        warningSignals: -1,
        infoSignals: -1,
        categories: [" ui ", "api", "ui"],
        ruleIds: [" B-001 ", "B-001"],
        hasBlockingSignals: true,
      },
    });

    expect(report.ok).toBe(true);
    expect(report.rules).toHaveLength(1);
    expect(report.signals).toHaveLength(1);
    expect(report.summary.totalRules).toBe(0);
    expect(report.summary.totalSignals).toBe(0);
    expect(report.summary.categories).toEqual(["ui", "api"]);
    expect(report.summary.ruleIds).toEqual(["B-001"]);
  });

  test("gets rule governance summary", () => {
    const summary = getRuleGovernanceSummary({
      rules: [
        createRule({
          id: "B-001",
          category: "ui",
          defaultSeverity: "warning",
        }),
        createRule({
          id: "D-007",
          category: "api",
          defaultSeverity: "critical",
        }),
      ],
      signals: [
        createRuleGovernanceSignal({
          kind: "missing-category",
          severity: "warning",
          category: "performance",
          message: "Performance rules are missing.",
        }),
        createRuleGovernanceSignal({
          kind: "duplicate-rule-id",
          severity: "critical",
          ruleId: "B-001",
          message: "Duplicate rule id.",
        }),
      ],
    });

    expect(summary.totalRules).toBe(2);
    expect(summary.totalSignals).toBe(2);
    expect(summary.criticalSignals).toBe(1);
    expect(summary.warningSignals).toBe(1);
    expect(summary.infoSignals).toBe(0);
    expect(summary.categories).toEqual(expect.arrayContaining(["ui", "api"]));
    expect(summary.ruleIds).toEqual(expect.arrayContaining(["B-001", "D-007"]));
    expect(summary.hasBlockingSignals).toBe(true);
  });

  test("summary handles empty rules and signals", () => {
    const summary = getRuleGovernanceSummary({
      rules: [],
      signals: [],
    });

    expect(summary.totalRules).toBe(0);
    expect(summary.totalSignals).toBe(0);
    expect(summary.criticalSignals).toBe(0);
    expect(summary.warningSignals).toBe(0);
    expect(summary.infoSignals).toBe(0);
    expect(summary.categories).toEqual([]);
    expect(summary.ruleIds).toEqual([]);
    expect(summary.hasBlockingSignals).toBe(false);
  });

  test("validateRuleGovernance creates warning for unknown configured category", () => {
    const report = validateRuleGovernance({
      rules: [
        createRule({
          id: "B-001",
          category: "ui",
        }),
      ],
      requiredCategories: ["ui"],
      criticalCategories: ["api"],
    });

    expect(report.signals.some((signal) => /api/i.test(signal.message))).toBe(true);
  });

  test("validateRuleGovernance can treat warnings as non-blocking", () => {
    const report = validateRuleGovernance({
      rules: [
        createRule({
          id: "B-001",
          category: "ui",
          description: "",
        }),
      ],
      requireDescription: true,
      failOnWarning: false,
    });

    expect(report.signals.length).toBeGreaterThan(0);
    expect(report.signals.every((signal) => signal.severity !== "critical")).toBe(
      true,
    );
    expect(report.ok).toBe(true);
  });

  test("validateRuleGovernance can fail on warnings", () => {
    const report = validateRuleGovernance({
      rules: [
        createRule({
          id: "B-001",
          category: "ui",
          description: "",
        }),
      ],
      requireDescription: true,
      failOnWarning: true,
    });

    expect(report.signals.length).toBeGreaterThan(0);
    expect(report.ok).toBe(false);
  });

  test("handles empty rule list safely", () => {
    const report = validateRuleGovernance({
      rules: [],
      requiredCategories: ["api"],
    });

    expect(report.ok).toBe(false);
    expect(report.rules).toEqual([]);
    expect(report.signals.length).toBeGreaterThan(0);
    expect(report.summary.totalRules).toBe(0);
  });

  test("does not mutate input rules", () => {
    const rule = createRule({
      id: " B-001 ",
      category: " ui ",
    });

    const rules = [rule];

    const report = validateRuleGovernance({
      rules,
    });

    expect(report.rules).toHaveLength(1);
    expect(rule.id).toBe(" B-001 ");
    expect(rule.category).toBe(" ui ");
    expect(rules).toEqual([rule]);
  });

  test("dedupes governance signals for same kind and evidence", () => {
    const report = createRuleGovernanceReport({
      ok: false,
      rules: [],
      signals: [
        createRuleGovernanceSignal({
          kind: "missing-category",
          severity: "warning",
          category: "api",
          message: "API category is missing.",
          evidence: "api",
        }),
        createRuleGovernanceSignal({
          kind: "missing-category",
          severity: "warning",
          category: "api",
          message: "API category is missing.",
          evidence: "api",
        }),
      ],
    });

    expect(report.signals).toHaveLength(1);
  });

  test("governance report is deterministic for same rule catalog", () => {
    const rules = [
      createRule({
        id: "B-001",
        category: "ui",
      }),
      createRule({
        id: "D-007",
        category: "api",
      }),
    ];

    const first = validateRuleGovernance({
      rules,
      requiredCategories: ["ui", "api", "performance"],
    });

    const second = validateRuleGovernance({
      rules,
      requiredCategories: ["ui", "api", "performance"],
    });

    expect(second.signals.map((signal) => signal.kind)).toEqual(
      first.signals.map((signal) => signal.kind),
    );
    expect(second.summary).toEqual(first.summary);
  });
});