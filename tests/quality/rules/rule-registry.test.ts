import { describe, expect, test } from "vitest";
import {
  createRuleRegistry,
  createRuleRegistryEntry,
  getAllRules,
  getEnabledRules,
  getRuleById,
  getRulesByCategory,
  hasRule,
  normalizeRuleRegistry,
  normalizeRuleRegistryEntry,
  registerRule,
  registerRules,
  runRegisteredRules,
  unregisterRule,
  validateRuleRegistry,
} from "@procli/quality/rules/registry/rule-registry";
import type { Finding } from "@procli/quality/findings/finding.types";

type TestRuleContext = {
  source?: string;
  filePath?: string;
};

type TestRule = {
  id: string;
  name: string;
  category: string;
  defaultSeverity: "critical" | "warning" | "info";
  enabled?: boolean;
  description?: string;
  recommendation?: string;
  detect: (context: TestRuleContext) => Finding[];
};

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

function createRule(overrides: Partial<TestRule> = {}): TestRule {
  const id = overrides.id ?? "B-001";
  const name = overrides.name ?? "Oversized Component";
  const category = overrides.category ?? "ui";
  const defaultSeverity = overrides.defaultSeverity ?? "warning";

  return {
    id,
    name,
    category,
    defaultSeverity,
    enabled: overrides.enabled ?? true,
    description: overrides.description ?? "Detects an oversized component.",
    recommendation:
      overrides.recommendation ?? "Split the component into smaller focused parts.",
    detect:
      overrides.detect ??
      (() => [
        createFinding({
          ruleId: id,
          ruleName: name,
          category,
          severity: defaultSeverity,
        }),
      ]),
  };
}

describe("rule-registry", () => {
  test("creates an empty rule registry", () => {
    const registry = createRuleRegistry();

    expect(registry.rules).toEqual([]);
    expect(registry.byId.size).toBe(0);
    expect(registry.byCategory.size).toBe(0);
    expect(registry.summary.totalRules).toBe(0);
    expect(registry.summary.enabledRules).toBe(0);
    expect(registry.summary.disabledRules).toBe(0);
  });

  test("creates registry from initial rules", () => {
    const registry = createRuleRegistry({
      rules: [
        createRule({
          id: "B-001",
          category: "ui",
        }),
        createRule({
          id: "D-007",
          name: "Missing API Validation",
          category: "api",
          defaultSeverity: "critical",
        }),
      ],
    });

    expect(registry.rules).toHaveLength(2);
    expect(registry.byId.get("B-001")?.id).toBe("B-001");
    expect(registry.byId.get("D-007")?.category).toBe("api");
    expect(registry.byCategory.get("ui")?.map((rule) => rule.id)).toEqual(["B-001"]);
    expect(registry.byCategory.get("api")?.map((rule) => rule.id)).toEqual(["D-007"]);
    expect(registry.summary.totalRules).toBe(2);
    expect(registry.summary.criticalRules).toBe(1);
    expect(registry.summary.warningRules).toBe(1);
  });

  test("creates rule registry entry", () => {
    const rule = createRule({
      id: "D-007",
      name: "Missing API Validation",
      category: "api",
      defaultSeverity: "critical",
    });

    const entry = createRuleRegistryEntry({
      rule,
      source: "api-rules",
      enabled: true,
      tags: ["api", "validation"],
    });

    expect(entry.rule).toBe(rule);
    expect(entry.id).toBe("D-007");
    expect(entry.name).toBe("Missing API Validation");
    expect(entry.category).toBe("api");
    expect(entry.defaultSeverity).toBe("critical");
    expect(entry.enabled).toBe(true);
    expect(entry.source).toBe("api-rules");
    expect(entry.tags).toEqual(["api", "validation"]);
  });

  test("normalizes rule registry entry", () => {
    const rule = createRule({
      id: " D-007 ",
      name: " Missing API Validation ",
      category: " api ",
      defaultSeverity: "critical",
    });

    const entry = normalizeRuleRegistryEntry({
      rule,
      id: " D-007 ",
      name: " Missing API Validation ",
      category: " api ",
      defaultSeverity: "high",
      enabled: true,
      source: " api-rules ",
      tags: [" api ", "", "validation", "api"],
    });

    expect(entry.id).toBe("D-007");
    expect(entry.name).toBe("Missing API Validation");
    expect(entry.category).toBe("api");
    expect(entry.defaultSeverity).toBe("warning");
    expect(entry.enabled).toBe(true);
    expect(entry.source).toBe("api-rules");
    expect(entry.tags).toEqual(["api", "validation"]);
  });

  test("normalizes blank registry entry safely", () => {
    const entry = normalizeRuleRegistryEntry({
      rule: createRule({
        id: "",
        name: "",
        category: "",
      }),
      id: "",
      name: "",
      category: "",
      defaultSeverity: "bad-value",
      enabled: undefined,
      source: "",
      tags: [],
    });

    expect(entry.id).toBe("unknown");
    expect(entry.name).toBe("Unnamed rule");
    expect(entry.category).toBe("general");
    expect(entry.defaultSeverity).toBe("warning");
    expect(entry.enabled).toBe(true);
    expect(entry.source).toBeUndefined();
    expect(entry.tags).toEqual([]);
  });

  test("registers a single rule", () => {
    const registry = createRuleRegistry();
    const rule = createRule({
      id: "B-001",
    });

    const next = registerRule(registry, rule);

    expect(next).not.toBe(registry);
    expect(next.rules).toHaveLength(1);
    expect(next.byId.get("B-001")).toBe(rule);
    expect(next.summary.totalRules).toBe(1);
  });

  test("registers many rules", () => {
    const registry = createRuleRegistry();

    const next = registerRules(registry, [
      createRule({
        id: "B-001",
        category: "ui",
      }),
      createRule({
        id: "D-007",
        category: "api",
        defaultSeverity: "critical",
      }),
    ]);

    expect(next.rules.map((rule) => rule.id)).toEqual(["B-001", "D-007"]);
    expect(next.byCategory.get("ui")?.map((rule) => rule.id)).toEqual(["B-001"]);
    expect(next.byCategory.get("api")?.map((rule) => rule.id)).toEqual(["D-007"]);
  });

  test("registerRule replaces existing rule with same id", () => {
    const registry = createRuleRegistry({
      rules: [
        createRule({
          id: "B-001",
          name: "Old Name",
        }),
      ],
    });

    const next = registerRule(
      registry,
      createRule({
        id: "B-001",
        name: "New Name",
        category: "ui",
      }),
    );

    expect(next.rules).toHaveLength(1);
    expect(next.byId.get("B-001")?.name).toBe("New Name");
  });

  test("unregisters a rule by id", () => {
    const registry = createRuleRegistry({
      rules: [
        createRule({
          id: "B-001",
        }),
        createRule({
          id: "D-007",
          category: "api",
        }),
      ],
    });

    const next = unregisterRule(registry, "B-001");

    expect(next.rules.map((rule) => rule.id)).toEqual(["D-007"]);
    expect(next.byId.has("B-001")).toBe(false);
    expect(next.byId.has("D-007")).toBe(true);
  });

  test("unregister missing rule leaves registry unchanged by value", () => {
    const registry = createRuleRegistry({
      rules: [
        createRule({
          id: "B-001",
        }),
      ],
    });

    const next = unregisterRule(registry, "MISSING");

    expect(next.rules.map((rule) => rule.id)).toEqual(["B-001"]);
    expect(next.summary).toEqual(registry.summary);
  });

  test("gets all rules", () => {
    const registry = createRuleRegistry({
      rules: [
        createRule({
          id: "B-001",
        }),
        createRule({
          id: "D-007",
        }),
      ],
    });

    expect(getAllRules(registry).map((rule) => rule.id)).toEqual(["B-001", "D-007"]);
  });

  test("gets enabled rules only", () => {
    const registry = createRuleRegistry({
      rules: [
        createRule({
          id: "B-001",
          enabled: true,
        }),
        createRule({
          id: "D-007",
          enabled: false,
        }),
      ],
    });

    expect(getEnabledRules(registry).map((rule) => rule.id)).toEqual(["B-001"]);
  });

  test("gets rule by id", () => {
    const registry = createRuleRegistry({
      rules: [
        createRule({
          id: "D-007",
          category: "api",
        }),
      ],
    });

    expect(getRuleById(registry, "D-007")?.id).toBe("D-007");
    expect(getRuleById(registry, "MISSING")).toBeUndefined();
  });

  test("checks whether registry has a rule", () => {
    const registry = createRuleRegistry({
      rules: [
        createRule({
          id: "D-007",
        }),
      ],
    });

    expect(hasRule(registry, "D-007")).toBe(true);
    expect(hasRule(registry, "MISSING")).toBe(false);
  });

  test("gets rules by category", () => {
    const registry = createRuleRegistry({
      rules: [
        createRule({
          id: "B-001",
          category: "ui",
        }),
        createRule({
          id: "D-007",
          category: "api",
        }),
        createRule({
          id: "D-008",
          category: "api",
        }),
      ],
    });

    expect(getRulesByCategory(registry, "api").map((rule) => rule.id)).toEqual([
      "D-007",
      "D-008",
    ]);
    expect(getRulesByCategory(registry, "missing")).toEqual([]);
  });

  test("runs all enabled registered rules", () => {
    const registry = createRuleRegistry({
      rules: [
        createRule({
          id: "B-001",
          category: "ui",
          detect: () => [
            createFinding({
              ruleId: "B-001",
              category: "ui",
              fingerprint: "b001",
            }),
          ],
        }),
        createRule({
          id: "D-007",
          category: "api",
          defaultSeverity: "critical",
          detect: () => [
            createFinding({
              ruleId: "D-007",
              category: "api",
              severity: "critical",
              fingerprint: "d007",
            }),
          ],
        }),
      ],
    });

    const findings = runRegisteredRules(registry, {
      source: "test",
    });

    expect(findings.map((finding) => finding.ruleId).sort()).toEqual([
      "B-001",
      "D-007",
    ]);
  });

  test("does not run disabled rules", () => {
    const registry = createRuleRegistry({
      rules: [
        createRule({
          id: "B-001",
          enabled: true,
          detect: () => [
            createFinding({
              ruleId: "B-001",
              fingerprint: "enabled",
            }),
          ],
        }),
        createRule({
          id: "D-007",
          enabled: false,
          detect: () => [
            createFinding({
              ruleId: "D-007",
              fingerprint: "disabled",
            }),
          ],
        }),
      ],
    });

    const findings = runRegisteredRules(registry, {});

    expect(findings.map((finding) => finding.ruleId)).toEqual(["B-001"]);
  });

  test("can run only selected rule ids", () => {
    const registry = createRuleRegistry({
      rules: [
        createRule({
          id: "B-001",
          detect: () => [
            createFinding({
              ruleId: "B-001",
            }),
          ],
        }),
        createRule({
          id: "D-007",
          detect: () => [
            createFinding({
              ruleId: "D-007",
            }),
          ],
        }),
      ],
    });

    const findings = runRegisteredRules(registry, {}, {
      enabledRuleIds: ["D-007"],
    });

    expect(findings.map((finding) => finding.ruleId)).toEqual(["D-007"]);
  });

  test("can skip disabled rule ids during execution", () => {
    const registry = createRuleRegistry({
      rules: [
        createRule({
          id: "B-001",
          detect: () => [
            createFinding({
              ruleId: "B-001",
            }),
          ],
        }),
        createRule({
          id: "D-007",
          detect: () => [
            createFinding({
              ruleId: "D-007",
            }),
          ],
        }),
      ],
    });

    const findings = runRegisteredRules(registry, {}, {
      disabledRuleIds: ["B-001"],
    });

    expect(findings.map((finding) => finding.ruleId)).toEqual(["D-007"]);
  });

  test("continues when one registered rule throws", () => {
    const registry = createRuleRegistry({
      rules: [
        createRule({
          id: "B-001",
          detect: () => {
            throw new Error("Rule failed.");
          },
        }),
        createRule({
          id: "D-007",
          detect: () => [
            createFinding({
              ruleId: "D-007",
              fingerprint: "safe",
            }),
          ],
        }),
      ],
    });

    const findings = runRegisteredRules(registry, {});

    expect(findings.some((finding) => finding.ruleId === "D-007")).toBe(true);
  });

  test("dedupes findings returned by registered rules", () => {
    const duplicate = createFinding({
      ruleId: "B-001",
      fingerprint: "same",
    });

    const registry = createRuleRegistry({
      rules: [
        createRule({
          id: "B-001",
          detect: () => [duplicate, duplicate],
        }),
      ],
    });

    const findings = runRegisteredRules(registry, {});

    expect(findings).toHaveLength(1);
    expect(findings[0]?.fingerprint).toBe("same");
  });

  test("normalizes registry", () => {
    const registry = normalizeRuleRegistry({
      rules: [
        createRule({
          id: " B-001 ",
          category: " ui ",
        }),
      ],
      byId: new Map(),
      byCategory: new Map(),
      summary: {
        totalRules: -1,
        enabledRules: -1,
        disabledRules: -1,
        criticalRules: -1,
        warningRules: -1,
        infoRules: -1,
        categories: [" ui ", "api", "ui"],
        byCategory: {
          ui: -1,
        },
      },
    });

    expect(registry.rules).toHaveLength(1);
    expect(registry.byId.has("B-001")).toBe(true);
    expect(registry.byCategory.has("ui")).toBe(true);
    expect(registry.summary.totalRules).toBe(1);
    expect(registry.summary.categories).toEqual(["api", "ui"]);
  });

  test("validates healthy registry", () => {
    const registry = createRuleRegistry({
      rules: [
        createRule({
          id: "B-001",
        }),
        createRule({
          id: "D-007",
          category: "api",
          defaultSeverity: "critical",
        }),
      ],
    });

    const validation = validateRuleRegistry(registry);

    expect(validation.ok).toBe(true);
    expect(validation.errors).toEqual([]);
  });

  test("validation rejects duplicate rule ids", () => {
    const registry = normalizeRuleRegistry({
      rules: [
        createRule({
          id: "B-001",
          name: "First",
        }),
        createRule({
          id: "B-001",
          name: "Second",
        }),
      ],
    });

    const validation = validateRuleRegistry(registry);

    expect(validation.ok).toBe(false);
    expect(validation.errors.some((error) => /duplicate|B-001/i.test(error))).toBe(
      true,
    );
  });

  test("validation rejects invalid rule id", () => {
    const registry = normalizeRuleRegistry({
      rules: [
        createRule({
          id: "bad-id",
        }),
      ],
    });

    const validation = validateRuleRegistry(registry);

    expect(validation.ok).toBe(false);
    expect(validation.errors.some((error) => /id|format|bad-id/i.test(error))).toBe(
      true,
    );
  });

  test("validation rejects missing detect function", () => {
    const rule = createRule({
      id: "B-001",
    });

    delete (rule as Partial<TestRule>).detect;

    const registry = normalizeRuleRegistry({
      rules: [rule],
    });

    const validation = validateRuleRegistry(registry);

    expect(validation.ok).toBe(false);
    expect(validation.errors.some((error) => /detect|function/i.test(error))).toBe(
      true,
    );
  });

  test("registry creation dedupes duplicate rules by id", () => {
    const registry = createRuleRegistry({
      rules: [
        createRule({
          id: "B-001",
          name: "First",
        }),
        createRule({
          id: "B-001",
          name: "Second",
        }),
      ],
    });

    expect(registry.rules).toHaveLength(1);
    expect(registry.byId.get("B-001")?.name).toBe("Second");
  });

  test("registry keeps deterministic rule order", () => {
    const registry = createRuleRegistry({
      rules: [
        createRule({
          id: "M-001",
          category: "maintainability",
        }),
        createRule({
          id: "D-007",
          category: "api",
        }),
        createRule({
          id: "B-001",
          category: "ui",
        }),
      ],
    });

    expect(registry.rules.map((rule) => rule.id)).toEqual(["D-007", "M-001", "B-001"]);
  });

  test("handles empty registry execution safely", () => {
    const registry = createRuleRegistry();

    expect(runRegisteredRules(registry, {})).toEqual([]);
  });

  test("handles missing registry safely during validation", () => {
    const validation = validateRuleRegistry(undefined);

    expect(validation.ok).toBe(false);
    expect(validation.errors.length).toBeGreaterThan(0);
  });

  test("does not mutate input registry when registering", () => {
    const registry = createRuleRegistry({
      rules: [
        createRule({
          id: "B-001",
        }),
      ],
    });

    const next = registerRule(
      registry,
      createRule({
        id: "D-007",
        category: "api",
      }),
    );

    expect(next.rules.map((rule) => rule.id)).toEqual(["D-007", "B-001"]);
    expect(registry.rules.map((rule) => rule.id)).toEqual(["B-001"]);
  });

  test("does not mutate input rule when normalizing registry", () => {
    const rule = createRule({
      id: " B-001 ",
      category: " ui ",
    });

    const registry = createRuleRegistry({
      rules: [rule],
    });

    expect(registry.rules[0]?.id).toBe("B-001");
    expect(rule.id).toBe(" B-001 ");
    expect(rule.category).toBe(" ui ");
  });

  test("handles Windows paths in finding output from registered rules", () => {
    const registry = createRuleRegistry({
      rules: [
        createRule({
          id: "B-001",
          detect: () => [
            createFinding({
              filePath: "src\\components\\Hero.tsx",
              fingerprint: "windows-path",
            }),
          ],
        }),
      ],
    });

    const findings = runRegisteredRules(registry, {});

    expect(findings[0]?.filePath).toBe("src/components/Hero.tsx");
  });
});