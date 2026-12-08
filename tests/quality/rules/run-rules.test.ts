import { describe, expect, test } from "vitest";
import {
  createRuleExecutionContext,
  createRuleExecutionResult,
  createRuleExecutionSummary,
  normalizeRuleExecutionContext,
  normalizeRuleExecutionResult,
  normalizeRuleExecutionSummary,
  runRule,
  runRules,
  runRulesForFiles,
  shouldRunRule,
} from "@procli/quality/rules/core/run-rules";
import type { Finding } from "@procli/quality/findings/finding.types";
import type { FileContext } from "@procli/quality/context/file-context";

type TestRule = {
  id: string;
  name: string;
  category: string;
  defaultSeverity: "critical" | "warning" | "info";
  enabled?: boolean;
  detect: (context: unknown) => Finding[];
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

function createFileContext(overrides: Partial<FileContext> = {}): FileContext {
  return {
    filePath: overrides.filePath ?? "src/components/Hero.tsx",
    absolutePath:
      overrides.absolutePath ?? "/repo/procli/src/components/Hero.tsx",
    relativePath: overrides.relativePath ?? "src/components/Hero.tsx",
    extension: overrides.extension ?? ".tsx",
    status: overrides.status ?? "ready",
    source:
      overrides.source ??
      `
        export function Hero() {
          return <section>Hero</section>;
        }
      `,
    content:
      overrides.content ??
      `
        export function Hero() {
          return <section>Hero</section>;
        }
      `,
    classification: overrides.classification ?? {
      role: "component",
      roles: ["component"],
      layer: "components",
      runtime: "client",
      language: "typescript-react",
      reasons: ["React component"],
    },
    metrics: overrides.metrics ?? {
      sizeBytes: 100,
      lineCount: 5,
      nonEmptyLineCount: 3,
      importCount: 0,
      exportCount: 1,
      functionCount: 1,
      componentCount: 1,
      hookCount: 0,
      typeShapeCount: 0,
    },
    isIgnored: overrides.isIgnored ?? false,
    isGenerated: overrides.isGenerated ?? false,
    isTestFile: overrides.isTestFile ?? false,
    isClientFile: overrides.isClientFile ?? true,
    isServerFile: overrides.isServerFile ?? false,
    isRouteFile: overrides.isRouteFile ?? false,
    isApiFile: overrides.isApiFile ?? false,
    isConfigFile: overrides.isConfigFile ?? false,
    isEmpty: overrides.isEmpty ?? false,
    errors: overrides.errors ?? [],
    warnings: overrides.warnings ?? [],
    metadata: overrides.metadata ?? {},
    ...overrides,
  } as FileContext;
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
    detect:
      overrides.detect ??
      (() => [
        createFinding({
          ruleId: id,
          ruleName: name,
          category,
          severity: defaultSeverity,
          fingerprint: `${id}-finding`,
        }),
      ]),
  };
}

describe("run-rules", () => {
  test("runs a single rule and returns execution result", () => {
    const rule = createRule({
      id: "B-001",
      detect: () => [
        createFinding({
          ruleId: "B-001",
          fingerprint: "b001",
        }),
      ],
    });

    const result = runRule({
      rule,
      context: createRuleExecutionContext({
        files: [createFileContext()],
      }),
    });

    expect(result.ok).toBe(true);
    expect(result.ruleId).toBe("B-001");
    expect(result.findings).toHaveLength(1);
    expect(result.findings[0]?.fingerprint).toBe("b001");
    expect(result.error).toBeUndefined();
    expect(result.durationMs).toBeGreaterThanOrEqual(0);
  });

  test("runRule catches rule errors and returns failed result", () => {
    const rule = createRule({
      id: "D-007",
      name: "Broken Rule",
      category: "api",
      detect: () => {
        throw new Error("Rule exploded.");
      },
    });

    const result = runRule({
      rule,
      context: createRuleExecutionContext({
        files: [createFileContext()],
      }),
    });

    expect(result.ok).toBe(false);
    expect(result.ruleId).toBe("D-007");
    expect(result.findings).toEqual([]);
    expect(result.error).toContain("Rule exploded");
    expect(result.durationMs).toBeGreaterThanOrEqual(0);
  });

  test("runRule handles non-error throws safely", () => {
    const rule = createRule({
      id: "D-008",
      detect: () => {
        throw "string failure";
      },
    });

    const result = runRule({
      rule,
      context: createRuleExecutionContext({
        files: [createFileContext()],
      }),
    });

    expect(result.ok).toBe(false);
    expect(result.findings).toEqual([]);
    expect(result.error).toContain("string failure");
  });

  test("runRule dedupes duplicate findings from same rule", () => {
    const duplicate = createFinding({
      ruleId: "B-001",
      fingerprint: "same",
    });

    const rule = createRule({
      id: "B-001",
      detect: () => [duplicate, duplicate],
    });

    const result = runRule({
      rule,
      context: createRuleExecutionContext({
        files: [createFileContext()],
      }),
    });

    expect(result.ok).toBe(true);
    expect(result.findings).toHaveLength(1);
    expect(result.findings[0]?.fingerprint).toBe("same");
  });

  test("runs many rules and aggregates findings", () => {
    const rules = [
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
    ];

    const result = runRules({
      rules,
      context: createRuleExecutionContext({
        files: [createFileContext()],
      }),
    });

    expect(result.ok).toBe(true);
    expect(result.findings.map((finding) => finding.ruleId).sort()).toEqual([
      "B-001",
      "D-007",
    ]);
    expect(result.results).toHaveLength(2);
    expect(result.summary.executedRules).toBe(2);
    expect(result.summary.findingsProduced).toBe(2);
  });

  test("continues running rules when one rule fails", () => {
    const rules = [
      createRule({
        id: "B-001",
        detect: () => {
          throw new Error("Failed rule.");
        },
      }),
      createRule({
        id: "D-007",
        category: "api",
        detect: () => [
          createFinding({
            ruleId: "D-007",
            category: "api",
            fingerprint: "safe",
          }),
        ],
      }),
    ];

    const result = runRules({
      rules,
      context: createRuleExecutionContext({
        files: [createFileContext()],
      }),
    });

    expect(result.ok).toBe(false);
    expect(result.findings).toHaveLength(1);
    expect(result.findings[0]?.ruleId).toBe("D-007");
    expect(result.results.some((item) => item.ok === false)).toBe(true);
    expect(result.summary.erroredRules).toBe(1);
    expect(result.errors.length).toBeGreaterThan(0);
  });

  test("skips disabled rules", () => {
    const rules = [
      createRule({
        id: "B-001",
        enabled: true,
      }),
      createRule({
        id: "D-007",
        enabled: false,
      }),
    ];

    const result = runRules({
      rules,
      context: createRuleExecutionContext({
        files: [createFileContext()],
      }),
    });

    expect(result.findings.map((finding) => finding.ruleId)).toEqual(["B-001"]);
    expect(result.summary.executedRules).toBe(1);
    expect(result.summary.skippedRules).toBe(1);
  });

  test("enabledRuleIds allowlist controls executed rules", () => {
    const rules = [
      createRule({
        id: "B-001",
      }),
      createRule({
        id: "D-007",
      }),
      createRule({
        id: "M-001",
      }),
    ];

    const result = runRules({
      rules,
      context: createRuleExecutionContext({
        files: [createFileContext()],
        enabledRuleIds: ["D-007", "M-001"],
      }),
    });

    expect(result.findings.map((finding) => finding.ruleId)).toEqual([
      "D-007",
      "M-001",
    ]);
    expect(result.summary.executedRules).toBe(2);
    expect(result.summary.skippedRules).toBe(1);
  });

  test("disabledRuleIds block execution even when allowlisted", () => {
    const rules = [
      createRule({
        id: "B-001",
      }),
      createRule({
        id: "D-007",
      }),
    ];

    const result = runRules({
      rules,
      context: createRuleExecutionContext({
        files: [createFileContext()],
        enabledRuleIds: ["B-001", "D-007"],
        disabledRuleIds: ["D-007"],
      }),
    });

    expect(result.findings.map((finding) => finding.ruleId)).toEqual(["B-001"]);
    expect(result.summary.executedRules).toBe(1);
    expect(result.summary.skippedRules).toBe(1);
  });

  test("shouldRunRule respects enabled false", () => {
    expect(
      shouldRunRule(
        createRule({
          id: "B-001",
          enabled: false,
        }),
        createRuleExecutionContext({
          files: [],
        }),
      ),
    ).toBe(false);
  });

  test("shouldRunRule respects enabledRuleIds allowlist", () => {
    expect(
      shouldRunRule(
        createRule({
          id: "B-001",
        }),
        createRuleExecutionContext({
          files: [],
          enabledRuleIds: ["D-007"],
        }),
      ),
    ).toBe(false);

    expect(
      shouldRunRule(
        createRule({
          id: "D-007",
        }),
        createRuleExecutionContext({
          files: [],
          enabledRuleIds: ["D-007"],
        }),
      ),
    ).toBe(true);
  });

  test("shouldRunRule respects disabledRuleIds blocklist", () => {
    expect(
      shouldRunRule(
        createRule({
          id: "D-007",
        }),
        createRuleExecutionContext({
          files: [],
          disabledRuleIds: ["D-007"],
        }),
      ),
    ).toBe(false);
  });

  test("runs rules for files shortcut", () => {
    const files = [
      createFileContext({
        filePath: "src/components/Hero.tsx",
        relativePath: "src/components/Hero.tsx",
      }),
    ];

    const result = runRulesForFiles({
      files,
      rules: [
        createRule({
          id: "B-001",
        }),
      ],
      rootPath: "./repo",
    });

    expect(result.ok).toBe(true);
    expect(result.findings).toHaveLength(1);
    expect(result.context.rootPath).toBe("repo");
    expect(result.context.files).toEqual(files);
  });

  test("creates rule execution context", () => {
    const file = createFileContext();

    const context = createRuleExecutionContext({
      files: [file],
      rootPath: "./repo",
      enabledRuleIds: [" B-001 ", "D-007"],
      disabledRuleIds: [" M-001 "],
      includeGenerated: true,
      metadata: {
        source: "test",
      },
    });

    expect(context.files).toEqual([file]);
    expect(context.rootPath).toBe("repo");
    expect(context.enabledRuleIds).toEqual(["B-001", "D-007"]);
    expect(context.disabledRuleIds).toEqual(["M-001"]);
    expect(context.includeGenerated).toBe(true);
    expect(context.metadata).toEqual({
      source: "test",
    });
  });

  test("normalizes rule execution context", () => {
    const file = createFileContext({
      filePath: "./src\\components\\Hero.tsx",
      relativePath: "./src\\components\\Hero.tsx",
    });

    const context = normalizeRuleExecutionContext({
      files: [file],
      rootPath: "./repo",
      enabledRuleIds: [" B-001 ", "", "B-001"],
      disabledRuleIds: [" D-007 ", ""],
      includeGenerated: false,
      metadata: {
        source: "test",
      },
    });

    expect(context.files).toEqual([file]);
    expect(context.rootPath).toBe("repo");
    expect(context.enabledRuleIds).toEqual(["B-001"]);
    expect(context.disabledRuleIds).toEqual(["D-007"]);
    expect(context.includeGenerated).toBe(false);
    expect(context.metadata).toEqual({
      source: "test",
    });
  });

  test("normalizes missing rule execution context safely", () => {
    const context = normalizeRuleExecutionContext({});

    expect(context.files).toEqual([]);
    expect(context.rootPath).toBe(".");
    expect(context.enabledRuleIds).toEqual([]);
    expect(context.disabledRuleIds).toEqual([]);
    expect(context.includeGenerated).toBe(false);
    expect(context.metadata).toEqual({});
  });

  test("creates rule execution result", () => {
    const rule = createRule({
      id: "B-001",
    });

    const finding = createFinding({
      ruleId: "B-001",
      fingerprint: "b001",
    });

    const result = createRuleExecutionResult({
      ok: true,
      rule,
      findings: [finding],
      durationMs: 12,
      error: undefined,
    });

    expect(result.ok).toBe(true);
    expect(result.rule).toBe(rule);
    expect(result.ruleId).toBe("B-001");
    expect(result.ruleName).toBe("Oversized Component");
    expect(result.category).toBe("ui");
    expect(result.findings).toEqual([finding]);
    expect(result.durationMs).toBe(12);
    expect(result.error).toBeUndefined();
  });

  test("normalizes rule execution result", () => {
    const rule = createRule({
      id: " B-001 ",
      name: " Oversized Component ",
      category: " ui ",
    });

    const result = normalizeRuleExecutionResult({
      ok: true,
      rule,
      ruleId: " B-001 ",
      ruleName: " Oversized Component ",
      category: " ui ",
      findings: [
        createFinding({
          filePath: "./src\\components\\Hero.tsx",
        }),
      ],
      durationMs: -1,
      error: " ",
    });

    expect(result.ok).toBe(true);
    expect(result.rule).toBe(rule);
    expect(result.ruleId).toBe("B-001");
    expect(result.ruleName).toBe("Oversized Component");
    expect(result.category).toBe("ui");
    expect(result.findings[0]?.filePath).toBe("src/components/Hero.tsx");
    expect(result.durationMs).toBe(0);
    expect(result.error).toBeUndefined();
  });

  test("normalizes failed rule execution result", () => {
    const rule = createRule({
      id: "D-007",
    });

    const result = normalizeRuleExecutionResult({
      ok: false,
      rule,
      ruleId: "D-007",
      ruleName: "Broken Rule",
      category: "api",
      findings: [
        createFinding({
          ruleId: "D-007",
        }),
      ],
      durationMs: 5,
      error: "Failed.",
    });

    expect(result.ok).toBe(false);
    expect(result.findings).toEqual([]);
    expect(result.error).toBe("Failed.");
  });

  test("creates rule execution summary", () => {
    const summary = createRuleExecutionSummary({
      totalRules: 3,
      enabledRules: 2,
      disabledRules: 1,
      executedRules: 2,
      skippedRules: 1,
      erroredRules: 1,
      findingsProduced: 4,
      criticalFindings: 1,
      warningFindings: 2,
      infoFindings: 1,
      durationMs: 50,
    });

    expect(summary.totalRules).toBe(3);
    expect(summary.enabledRules).toBe(2);
    expect(summary.disabledRules).toBe(1);
    expect(summary.executedRules).toBe(2);
    expect(summary.skippedRules).toBe(1);
    expect(summary.erroredRules).toBe(1);
    expect(summary.findingsProduced).toBe(4);
    expect(summary.criticalFindings).toBe(1);
    expect(summary.warningFindings).toBe(2);
    expect(summary.infoFindings).toBe(1);
    expect(summary.durationMs).toBe(50);
  });

  test("normalizes weak rule execution summary values", () => {
    const summary = normalizeRuleExecutionSummary({
      totalRules: -1,
      enabledRules: -1,
      disabledRules: -1,
      executedRules: -1,
      skippedRules: -1,
      erroredRules: -1,
      findingsProduced: -1,
      criticalFindings: -1,
      warningFindings: -1,
      infoFindings: -1,
      durationMs: -1,
    });

    expect(summary.totalRules).toBe(0);
    expect(summary.enabledRules).toBe(0);
    expect(summary.disabledRules).toBe(0);
    expect(summary.executedRules).toBe(0);
    expect(summary.skippedRules).toBe(0);
    expect(summary.erroredRules).toBe(0);
    expect(summary.findingsProduced).toBe(0);
    expect(summary.criticalFindings).toBe(0);
    expect(summary.warningFindings).toBe(0);
    expect(summary.infoFindings).toBe(0);
    expect(summary.durationMs).toBe(0);
  });

  test("summary counts findings by severity", () => {
    const result = runRules({
      rules: [
        createRule({
          id: "D-007",
          defaultSeverity: "critical",
          detect: () => [
            createFinding({
              ruleId: "D-007",
              severity: "critical",
              fingerprint: "critical",
            }),
          ],
        }),
        createRule({
          id: "B-001",
          defaultSeverity: "warning",
          detect: () => [
            createFinding({
              ruleId: "B-001",
              severity: "warning",
              fingerprint: "warning",
            }),
          ],
        }),
        createRule({
          id: "A-001",
          defaultSeverity: "info",
          detect: () => [
            createFinding({
              ruleId: "A-001",
              severity: "info",
              fingerprint: "info",
            }),
          ],
        }),
      ],
      context: createRuleExecutionContext({
        files: [createFileContext()],
      }),
    });

    expect(result.summary.criticalFindings).toBe(1);
    expect(result.summary.warningFindings).toBe(1);
    expect(result.summary.infoFindings).toBe(1);
    expect(result.summary.findingsProduced).toBe(3);
  });

  test("dedupes findings across different rules only by fingerprint", () => {
    const result = runRules({
      rules: [
        createRule({
          id: "B-001",
          detect: () => [
            createFinding({
              ruleId: "B-001",
              fingerprint: "same",
            }),
          ],
        }),
        createRule({
          id: "D-007",
          detect: () => [
            createFinding({
              ruleId: "D-007",
              fingerprint: "same",
            }),
          ],
        }),
      ],
      context: createRuleExecutionContext({
        files: [createFileContext()],
      }),
    });

    expect(result.findings).toHaveLength(1);
    expect(result.summary.findingsProduced).toBe(1);
  });

  test("handles empty rule list safely", () => {
    const result = runRules({
      rules: [],
      context: createRuleExecutionContext({
        files: [createFileContext()],
      }),
    });

    expect(result.ok).toBe(true);
    expect(result.results).toEqual([]);
    expect(result.findings).toEqual([]);
    expect(result.summary.totalRules).toBe(0);
    expect(result.summary.executedRules).toBe(0);
  });

  test("handles missing context safely", () => {
    const result = runRules({
      rules: [
        createRule({
          id: "B-001",
        }),
      ],
    });

    expect(result.ok).toBe(true);
    expect(result.context.files).toEqual([]);
    expect(result.findings).toHaveLength(1);
  });

  test("handles invalid rule shape safely", () => {
    const result = runRules({
      rules: [
        {
          id: "BAD",
          name: "Bad Rule",
          category: "bad",
          defaultSeverity: "warning",
        } as TestRule,
      ],
      context: createRuleExecutionContext({
        files: [],
      }),
    });

    expect(result.ok).toBe(false);
    expect(result.errors.length).toBeGreaterThan(0);
    expect(result.summary.erroredRules).toBeGreaterThanOrEqual(1);
  });

  test("does not mutate input rules", () => {
    const rule = createRule({
      id: " B-001 ",
      category: " ui ",
    });

    const rules = [rule];

    const result = runRules({
      rules,
      context: createRuleExecutionContext({
        files: [createFileContext()],
      }),
    });

    expect(result.results).toHaveLength(1);
    expect(rule.id).toBe(" B-001 ");
    expect(rule.category).toBe(" ui ");
    expect(rules).toEqual([rule]);
  });

  test("does not mutate input context files", () => {
    const file = createFileContext({
      filePath: "src\\components\\Hero.tsx",
      relativePath: "src\\components\\Hero.tsx",
    });

    const files = [file];

    const result = runRules({
      rules: [
        createRule({
          id: "B-001",
        }),
      ],
      context: createRuleExecutionContext({
        files,
      }),
    });

    expect(result.findings).toHaveLength(1);
    expect(file.filePath).toBe("src\\components\\Hero.tsx");
    expect(file.relativePath).toBe("src\\components\\Hero.tsx");
    expect(files).toEqual([file]);
  });

  test("normalizes Windows paths in returned findings", () => {
    const result = runRules({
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
      context: createRuleExecutionContext({
        files: [createFileContext()],
      }),
    });

    expect(result.findings[0]?.filePath).toBe("src/components/Hero.tsx");
  });

  test("run results are deterministic for same inputs", () => {
    const rules = [
      createRule({
        id: "B-001",
        detect: () => [
          createFinding({
            ruleId: "B-001",
            fingerprint: "same",
          }),
        ],
      }),
    ];

    const context = createRuleExecutionContext({
      files: [createFileContext()],
    });

    const first = runRules({
      rules,
      context,
    });

    const second = runRules({
      rules,
      context,
    });

    expect(second.findings.map((finding) => finding.fingerprint)).toEqual(
      first.findings.map((finding) => finding.fingerprint),
    );
    expect(second.summary.findingsProduced).toBe(first.summary.findingsProduced);
    expect(second.summary.executedRules).toBe(first.summary.executedRules);
  });
});