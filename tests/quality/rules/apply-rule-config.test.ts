import { describe, expect, test } from "vitest";
import {
  applyRuleConfig,
  applyRuleConfigToFindings,
  applyRuleConfigToRules,
  createAppliedRuleConfig,
  createRuleConfigOverride,
  getAppliedRuleConfigSummary,
  getRuleConfigForRule,
  isRuleEnabledByConfig,
  normalizeAppliedRuleConfig,
  normalizeRuleConfig,
  normalizeRuleConfigOverride,
  shouldIncludeFindingByRuleConfig,
} from "@procli/quality/rules/core/apply-rule-config";
import type { Finding } from "@procli/quality/findings/finding.types";

type TestRule = {
  id: string;
  name: string;
  category: string;
  defaultSeverity: "critical" | "warning" | "info";
  enabled?: boolean;
  detect?: (...args: never[]) => Finding[];
};

function createRule(overrides: Partial<TestRule> = {}): TestRule {
  return {
    id: overrides.id ?? "B-001",
    name: overrides.name ?? "Oversized Component",
    category: overrides.category ?? "ui",
    defaultSeverity: overrides.defaultSeverity ?? "warning",
    enabled: overrides.enabled ?? true,
    detect: overrides.detect ?? (() => []),
  };
}

function createFinding(overrides: Partial<Finding> = {}): Finding {
  return {
    id: overrides.id ?? "B-001:src/components/Hero.tsx:12:5:abc123",
    ruleId: overrides.ruleId ?? "B-001",
    ruleName: overrides.ruleName ?? "Oversized Component",
    category: overrides.category ?? "ui",
    severity: overrides.severity ?? "warning",
    confidence: overrides.confidence ?? "confirmed",
    filePath: overrides.filePath ?? "src/components/Hero.tsx",
    line: overrides.line ?? 12,
    column: overrides.column ?? 5,
    title: overrides.title ?? "Oversized component",
    message: overrides.message ?? "Component is too large.",
    evidence: overrides.evidence ?? [],
    recommendation:
      overrides.recommendation ?? "Split the component into smaller focused components.",
    fingerprint: overrides.fingerprint ?? "fingerprint-1",
    createdAt: overrides.createdAt ?? "2026-01-01T00:00:00.000Z",
    ...overrides,
  } as Finding;
}

describe("apply-rule-config", () => {
  test("applies enabled and disabled rule ids to rules", () => {
    const rules = [
      createRule({
        id: "B-001",
      }),
      createRule({
        id: "D-007",
        category: "api",
        defaultSeverity: "critical",
      }),
      createRule({
        id: "E-006",
        category: "typescript",
      }),
    ];

    const applied = applyRuleConfigToRules({
      rules,
      config: {
        enabledRuleIds: ["B-001", "D-007"],
        disabledRuleIds: ["D-007"],
      },
    });

    expect(applied.map((rule) => rule.id)).toEqual(["B-001"]);
  });

  test("disabled rule ids win over enabled rule ids", () => {
    expect(
      isRuleEnabledByConfig("D-007", {
        enabledRuleIds: ["D-007"],
        disabledRuleIds: ["D-007"],
      }),
    ).toBe(false);
  });

  test("keeps all rules enabled when config has no allowlist", () => {
    const rules = [
      createRule({
        id: "B-001",
      }),
      createRule({
        id: "D-007",
      }),
    ];

    const applied = applyRuleConfigToRules({
      rules,
      config: {},
    });

    expect(applied.map((rule) => rule.id)).toEqual(["B-001", "D-007"]);
  });

  test("filters disabled rules when no allowlist is provided", () => {
    const rules = [
      createRule({
        id: "B-001",
      }),
      createRule({
        id: "D-007",
      }),
    ];

    const applied = applyRuleConfigToRules({
      rules,
      config: {
        disabledRuleIds: ["B-001"],
      },
    });

    expect(applied.map((rule) => rule.id)).toEqual(["D-007"]);
  });

  test("applies category allowlist to rules", () => {
    const rules = [
      createRule({
        id: "B-001",
        category: "ui",
      }),
      createRule({
        id: "D-007",
        category: "api",
      }),
      createRule({
        id: "E-006",
        category: "typescript",
      }),
    ];

    const applied = applyRuleConfigToRules({
      rules,
      config: {
        enabledCategories: ["api", "typescript"],
      },
    });

    expect(applied.map((rule) => rule.id)).toEqual(["D-007", "E-006"]);
  });

  test("applies category blocklist to rules", () => {
    const rules = [
      createRule({
        id: "B-001",
        category: "ui",
      }),
      createRule({
        id: "D-007",
        category: "api",
      }),
      createRule({
        id: "E-006",
        category: "typescript",
      }),
    ];

    const applied = applyRuleConfigToRules({
      rules,
      config: {
        disabledCategories: ["ui"],
      },
    });

    expect(applied.map((rule) => rule.id)).toEqual(["D-007", "E-006"]);
  });

  test("rule id allowlist is still blocked by disabled category", () => {
    const rules = [
      createRule({
        id: "D-007",
        category: "api",
      }),
    ];

    const applied = applyRuleConfigToRules({
      rules,
      config: {
        enabledRuleIds: ["D-007"],
        disabledCategories: ["api"],
      },
    });

    expect(applied).toEqual([]);
  });

  test("applies severity override to findings", () => {
    const findings = [
      createFinding({
        ruleId: "B-001",
        severity: "warning",
      }),
    ];

    const applied = applyRuleConfigToFindings({
      findings,
      config: {
        rules: {
          "B-001": {
            severity: "critical",
          },
        },
      },
    });

    expect(applied).toHaveLength(1);
    expect(applied[0]?.severity).toBe("critical");
    expect(applied[0]?.ruleId).toBe("B-001");
  });

  test("applies confidence override to findings", () => {
    const findings = [
      createFinding({
        ruleId: "B-001",
        confidence: "possible",
      }),
    ];

    const applied = applyRuleConfigToFindings({
      findings,
      config: {
        rules: {
          "B-001": {
            confidence: "confirmed",
          },
        },
      },
    });

    expect(applied[0]?.confidence).toBe("confirmed");
  });

  test("filters findings for disabled rules", () => {
    const findings = [
      createFinding({
        ruleId: "B-001",
        fingerprint: "one",
      }),
      createFinding({
        ruleId: "D-007",
        fingerprint: "two",
      }),
    ];

    const applied = applyRuleConfigToFindings({
      findings,
      config: {
        disabledRuleIds: ["B-001"],
      },
    });

    expect(applied.map((finding) => finding.ruleId)).toEqual(["D-007"]);
  });

  test("filters findings for disabled categories", () => {
    const findings = [
      createFinding({
        ruleId: "B-001",
        category: "ui",
      }),
      createFinding({
        ruleId: "D-007",
        category: "api",
      }),
    ];

    const applied = applyRuleConfigToFindings({
      findings,
      config: {
        disabledCategories: ["ui"],
      },
    });

    expect(applied.map((finding) => finding.ruleId)).toEqual(["D-007"]);
  });

  test("enabled rule ids filter findings as allowlist", () => {
    const findings = [
      createFinding({
        ruleId: "B-001",
      }),
      createFinding({
        ruleId: "D-007",
      }),
      createFinding({
        ruleId: "E-006",
      }),
    ];

    const applied = applyRuleConfigToFindings({
      findings,
      config: {
        enabledRuleIds: ["D-007", "E-006"],
      },
    });

    expect(applied.map((finding) => finding.ruleId)).toEqual(["D-007", "E-006"]);
  });

  test("enabled categories filter findings as allowlist", () => {
    const findings = [
      createFinding({
        ruleId: "B-001",
        category: "ui",
      }),
      createFinding({
        ruleId: "D-007",
        category: "api",
      }),
    ];

    const applied = applyRuleConfigToFindings({
      findings,
      config: {
        enabledCategories: ["api"],
      },
    });

    expect(applied.map((finding) => finding.ruleId)).toEqual(["D-007"]);
  });

  test("shouldIncludeFindingByRuleConfig respects disabled rule", () => {
    expect(
      shouldIncludeFindingByRuleConfig(
        createFinding({
          ruleId: "B-001",
        }),
        {
          disabledRuleIds: ["B-001"],
        },
      ),
    ).toBe(false);
  });

  test("shouldIncludeFindingByRuleConfig respects enabled allowlist", () => {
    expect(
      shouldIncludeFindingByRuleConfig(
        createFinding({
          ruleId: "B-001",
        }),
        {
          enabledRuleIds: ["D-007"],
        },
      ),
    ).toBe(false);

    expect(
      shouldIncludeFindingByRuleConfig(
        createFinding({
          ruleId: "D-007",
        }),
        {
          enabledRuleIds: ["D-007"],
        },
      ),
    ).toBe(true);
  });

  test("gets rule-specific config", () => {
    const config = {
      rules: {
        "B-001": {
          enabled: false,
          severity: "info" as const,
          confidence: "likely" as const,
        },
      },
    };

    expect(getRuleConfigForRule("B-001", config)).toEqual({
      enabled: false,
      severity: "info",
      confidence: "likely",
    });

    expect(getRuleConfigForRule("D-007", config)).toBeUndefined();
  });

  test("creates rule config override", () => {
    const override = createRuleConfigOverride({
      enabled: false,
      severity: "critical",
      confidence: "confirmed",
      reason: "Promote this rule for CI.",
    });

    expect(override.enabled).toBe(false);
    expect(override.severity).toBe("critical");
    expect(override.confidence).toBe("confirmed");
    expect(override.reason).toBe("Promote this rule for CI.");
  });

  test("normalizes rule config override", () => {
    const override = normalizeRuleConfigOverride({
      enabled: true,
      severity: "high",
      confidence: "certain",
      reason: " ",
    });

    expect(override.enabled).toBe(true);
    expect(override.severity).toBeUndefined();
    expect(override.confidence).toBeUndefined();
    expect(override.reason).toBeUndefined();
  });

  test("normalizes rule config", () => {
    const config = normalizeRuleConfig({
      enabledRuleIds: [" B-001 ", "", "B-001", "D-007"],
      disabledRuleIds: [" E-006 ", ""],
      enabledCategories: [" api ", "ui", "api"],
      disabledCategories: [" generated ", ""],
      rules: {
        "B-001": {
          enabled: true,
          severity: "critical",
          confidence: "confirmed",
          reason: "Promote B-001.",
        },
        "D-007": {
          enabled: false,
          severity: "bad-value",
          confidence: "certain",
        },
      },
    });

    expect(config.enabledRuleIds).toEqual(["B-001", "D-007"]);
    expect(config.disabledRuleIds).toEqual(["E-006"]);
    expect(config.enabledCategories).toEqual(["api", "ui"]);
    expect(config.disabledCategories).toEqual(["generated"]);
    expect(config.rules["B-001"]).toEqual({
      enabled: true,
      severity: "critical",
      confidence: "confirmed",
      reason: "Promote B-001.",
    });
    expect(config.rules["D-007"]).toEqual({
      enabled: false,
    });
  });

  test("createAppliedRuleConfig returns normalized object", () => {
    const applied = createAppliedRuleConfig({
      config: {
        enabledRuleIds: ["B-001"],
      },
      enabledRuleIds: ["B-001"],
      disabledRuleIds: [],
      enabledCategories: [],
      disabledCategories: [],
      overriddenRuleIds: ["B-001"],
      warnings: [" warning "],
    });

    expect(applied.config.enabledRuleIds).toEqual(["B-001"]);
    expect(applied.enabledRuleIds).toEqual(["B-001"]);
    expect(applied.disabledRuleIds).toEqual([]);
    expect(applied.overriddenRuleIds).toEqual(["B-001"]);
    expect(applied.warnings).toEqual(["warning"]);
  });

  test("normalizes applied rule config", () => {
    const applied = normalizeAppliedRuleConfig({
      config: {
        enabledRuleIds: [" B-001 "],
      },
      enabledRuleIds: [" B-001 ", ""],
      disabledRuleIds: [" D-007 "],
      enabledCategories: [" api "],
      disabledCategories: [" ui "],
      overriddenRuleIds: [" B-001 "],
      warnings: [" warning ", ""],
      summary: {
        enabledRuleCount: -1,
        disabledRuleCount: -1,
        enabledCategoryCount: -1,
        disabledCategoryCount: -1,
        overriddenRuleCount: -1,
        warningCount: -1,
      },
    });

    expect(applied.enabledRuleIds).toEqual(["B-001"]);
    expect(applied.disabledRuleIds).toEqual(["D-007"]);
    expect(applied.enabledCategories).toEqual(["api"]);
    expect(applied.disabledCategories).toEqual(["ui"]);
    expect(applied.overriddenRuleIds).toEqual(["B-001"]);
    expect(applied.warnings).toEqual(["warning"]);
    expect(applied.summary.enabledRuleCount).toBe(0);
  });

  test("gets applied rule config summary", () => {
    const summary = getAppliedRuleConfigSummary({
      enabledRuleIds: ["B-001", "D-007"],
      disabledRuleIds: ["E-006"],
      enabledCategories: ["api"],
      disabledCategories: ["ui"],
      overriddenRuleIds: ["B-001"],
      warnings: ["Unknown rule id ignored."],
    });

    expect(summary.enabledRuleCount).toBe(2);
    expect(summary.disabledRuleCount).toBe(1);
    expect(summary.enabledCategoryCount).toBe(1);
    expect(summary.disabledCategoryCount).toBe(1);
    expect(summary.overriddenRuleCount).toBe(1);
    expect(summary.warningCount).toBe(1);
  });

  test("applyRuleConfig returns rules, findings, and applied config", () => {
    const rules = [
      createRule({
        id: "B-001",
        category: "ui",
      }),
      createRule({
        id: "D-007",
        category: "api",
        defaultSeverity: "critical",
      }),
    ];

    const findings = [
      createFinding({
        ruleId: "B-001",
        category: "ui",
      }),
      createFinding({
        ruleId: "D-007",
        category: "api",
      }),
    ];

    const result = applyRuleConfig({
      rules,
      findings,
      config: {
        enabledCategories: ["api"],
      },
    });

    expect(result.rules.map((rule) => rule.id)).toEqual(["D-007"]);
    expect(result.findings.map((finding) => finding.ruleId)).toEqual(["D-007"]);
    expect(result.appliedConfig.enabledCategories).toEqual(["api"]);
    expect(result.summary.enabledCategoryCount).toBe(1);
  });

  test("rule override enabled false disables rule and finding", () => {
    const result = applyRuleConfig({
      rules: [
        createRule({
          id: "B-001",
        }),
      ],
      findings: [
        createFinding({
          ruleId: "B-001",
        }),
      ],
      config: {
        rules: {
          "B-001": {
            enabled: false,
          },
        },
      },
    });

    expect(result.rules).toEqual([]);
    expect(result.findings).toEqual([]);
    expect(result.appliedConfig.overriddenRuleIds).toEqual(["B-001"]);
  });

  test("rule override enabled true enables rule when allowlist includes it", () => {
    const result = applyRuleConfig({
      rules: [
        createRule({
          id: "B-001",
        }),
        createRule({
          id: "D-007",
        }),
      ],
      findings: [
        createFinding({
          ruleId: "B-001",
        }),
        createFinding({
          ruleId: "D-007",
        }),
      ],
      config: {
        enabledRuleIds: ["B-001"],
        rules: {
          "B-001": {
            enabled: true,
          },
        },
      },
    });

    expect(result.rules.map((rule) => rule.id)).toEqual(["B-001"]);
    expect(result.findings.map((finding) => finding.ruleId)).toEqual(["B-001"]);
  });

  test("unknown configured rule ids produce warnings", () => {
    const result = applyRuleConfig({
      rules: [
        createRule({
          id: "B-001",
        }),
      ],
      findings: [],
      config: {
        enabledRuleIds: ["B-001", "MISSING"],
        disabledRuleIds: ["UNKNOWN"],
        rules: {
          ALSO_MISSING: {
            severity: "critical",
          },
        },
      },
    });

    expect(result.appliedConfig.warnings.length).toBeGreaterThan(0);
    expect(
      result.appliedConfig.warnings.some((warning) =>
        /missing|unknown|not found/i.test(warning),
      ),
    ).toBe(true);
  });

  test("unknown configured categories produce warnings", () => {
    const result = applyRuleConfig({
      rules: [
        createRule({
          id: "B-001",
          category: "ui",
        }),
      ],
      findings: [],
      config: {
        enabledCategories: ["api"],
        disabledCategories: ["missing-category"],
      },
    });

    expect(result.appliedConfig.warnings.length).toBeGreaterThan(0);
  });

  test("severity override does not mutate original finding", () => {
    const finding = createFinding({
      ruleId: "B-001",
      severity: "warning",
    });

    const applied = applyRuleConfigToFindings({
      findings: [finding],
      config: {
        rules: {
          "B-001": {
            severity: "critical",
          },
        },
      },
    });

    expect(applied[0]?.severity).toBe("critical");
    expect(finding.severity).toBe("warning");
  });

  test("applyRuleConfigToRules does not mutate input rules", () => {
    const rules = [
      createRule({
        id: "B-001",
      }),
      createRule({
        id: "D-007",
      }),
    ];

    const applied = applyRuleConfigToRules({
      rules,
      config: {
        disabledRuleIds: ["B-001"],
      },
    });

    expect(applied.map((rule) => rule.id)).toEqual(["D-007"]);
    expect(rules.map((rule) => rule.id)).toEqual(["B-001", "D-007"]);
  });

  test("handles empty rules and findings safely", () => {
    const result = applyRuleConfig({
      rules: [],
      findings: [],
      config: {
        enabledRuleIds: ["B-001"],
      },
    });

    expect(result.rules).toEqual([]);
    expect(result.findings).toEqual([]);
    expect(result.summary.enabledRuleCount).toBe(1);
    expect(result.appliedConfig.warnings.length).toBeGreaterThan(0);
  });

  test("handles missing config safely", () => {
    const rules = [
      createRule({
        id: "B-001",
      }),
    ];

    const findings = [
      createFinding({
        ruleId: "B-001",
      }),
    ];

    const result = applyRuleConfig({
      rules,
      findings,
    });

    expect(result.rules.map((rule) => rule.id)).toEqual(["B-001"]);
    expect(result.findings.map((finding) => finding.ruleId)).toEqual(["B-001"]);
    expect(result.appliedConfig.enabledRuleIds).toEqual([]);
  });

  test("handles Windows paths in findings without changing original", () => {
    const finding = createFinding({
      filePath: "src\\components\\Hero.tsx",
      ruleId: "B-001",
    });

    const applied = applyRuleConfigToFindings({
      findings: [finding],
      config: {
        rules: {
          "B-001": {
            severity: "critical",
          },
        },
      },
    });

    expect(applied[0]?.filePath).toBe("src/components/Hero.tsx");
    expect(finding.filePath).toBe("src\\components\\Hero.tsx");
  });
});