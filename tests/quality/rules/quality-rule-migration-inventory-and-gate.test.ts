import { describe, expect, test } from "vitest";
import { createFinding } from "@procli/quality/findings/create-finding";
import { renderQualityReportContent } from "@procli/quality/renderers/render-quality-report";
import { shouldFailQualityCommand } from "@procli/quality/command/quality-command-options";
import { runRules } from "@procli/quality/rules/core/run-rules";
import { codeQualityRules } from "@procli/quality/rules/code-quality";
import { maintainabilityRules } from "@procli/quality/rules/maintainability";
import { typescriptRules } from "@procli/quality/rules/typescript";
import {
  applyFindingQualityGate,
  HIGH_RISK_SHADOW_RULE_IDS,
  WAVE2_ENHANCED_RULE_IDS,
} from "@procli/quality/rules/shared/finding-quality-gate";
import {
  createQualityRuleMigrationInventory,
  renderQualityRuleMigrationInventoryMarkdown,
} from "@procli/quality/rules/inventory/quality-rule-migration-inventory";

const WAVE2_RULE_IDS = [
  "E-002",
  "E-003",
  "E-004",
  "E-006",
  "E-007",
  "E-008",
  "E-010",
  "E-013",
  "E-014",
  "E-017",
  "E-018",
  "C-002",
  "C-003",
  "C-004",
  "C-007",
  "C-012",
  "C-013",
  "M-006",
  "M-007",
  "M-009",
];

describe("quality rule migration inventory and gate", () => {
  test("generates migration inventory for every implemented rule", () => {
    const inventory = createQualityRuleMigrationInventory({ repoRoot: process.cwd() });

    expect(inventory.summary.totalImplementedRules).toBeGreaterThan(100);
    expect(inventory.entries).toHaveLength(inventory.summary.totalImplementedRules);
    expect(inventory.summary.enhancedRules).toBeGreaterThanOrEqual(WAVE2_RULE_IDS.length);
    expect(inventory.summary.wrappedRules).toBeGreaterThan(0);
    expect(inventory.summary.pendingRules).toBe(0);
    expect(inventory.summary.deprecatedRules).toBe(0);

    for (const entry of inventory.entries) {
      expect(entry.ruleId).toMatch(/^[A-Z]-\d{3}$/);
      expect(entry.ruleName.length).toBeGreaterThan(0);
      expect(entry.category.length).toBeGreaterThan(0);
      expect(["enhanced", "wrapped", "pending", "deprecated"]).toContain(entry.migrationStatus);
      expect(["low", "medium", "high"]).toContain(entry.migrationRisk);
    }

    for (const ruleId of WAVE2_RULE_IDS) {
      expect(inventory.entries.find((entry) => entry.ruleId === ruleId)?.migrationStatus, ruleId).toBe("enhanced");
    }

    const markdown = renderQualityRuleMigrationInventoryMarkdown(inventory);
    expect(markdown).toContain("Total implemented rules");
    expect(markdown).toContain("| Rule | Name | Category | File |");
  }, 180_000);

  test("quality gate downgrades weak legacy findings without explicit evidence", () => {
    const weak = createFinding({
      ruleId: "Z-999",
      ruleName: "Weak test rule",
      category: "maintainability",
      severity: "warning",
      confidence: "possible",
      maturity: "heuristic",
      filePath: "src/example.ts",
      title: "Weak finding",
      problem: "",
      evidence: [],
      whyItMatters: "Weak findings should not reach users.",
      recommendation: "Add evidence before reporting this finding.",
      impactAreas: ["maintainability"],
      relatedFiles: [],
      tags: [],
    });

    const result = applyFindingQualityGate(weak);
    expect(result.action).toBe("shadow");
    expect(result.finding?.visibility).toBe("shadow");
    expect(result.finding?.severity).toBe("info");
    expect(result.finding?.evidence.some((item) => JSON.stringify(item).includes("Legacy evidence synthesized"))).toBe(true);
  });

  test("quality gate keeps high-risk subjective rules shadow/info", () => {
    const subjective = createFinding({
      ruleId: "B-014",
      ruleName: "Repeated JSX blocks",
      category: "ui",
      severity: "warning",
      confidence: "likely",
      maturity: "heuristic",
      filePath: "src/components/List.tsx",
      title: "Repeated JSX blocks",
      problem: "Several JSX blocks look similar.",
      evidence: ["Repeated JSX-like block found twice."],
      whyItMatters: "Subjective duplication rules need stronger proof before default output.",
      recommendation: "Extract a component only after confirming the repeated blocks share behavior.",
      impactAreas: ["maintainability"],
      relatedFiles: [],
      tags: ["ui"],
    });

    const result = applyFindingQualityGate(subjective);

    expect(HIGH_RISK_SHADOW_RULE_IDS.has("B-014")).toBe(true);
    expect(result.action).toBe("keep");
    expect(result.finding?.visibility).toBe("visible");
    expect(result.finding?.severity).toBe("info");
    expect(result.finding?.confidence).toBe("possible");
  });

  test("Wave 2 rules produce gated score, evidence strength, and visibility metadata", () => {
    const rules = [
      ...typescriptRules,
      ...codeQualityRules,
      ...maintainabilityRules,
    ].filter((rule) => WAVE2_ENHANCED_RULE_IDS.has(rule.id));
    const result = runRules({
      rules,
      files: [fixtureFile("src/services/wave2.ts", wave2Source()), fixtureFile("tsconfig.json", badTsConfig())],
      parsedFiles: [parsedFile("src/services/wave2.ts", wave2Source()), parsedFile("tsconfig.json", badTsConfig(), "json")],
      options: {
        includeHeuristic: true,
        includeExperimental: true,
      },
    });
    const findingsByRule = new Map(result.findings.map((finding) => [finding.ruleId, finding]));

    for (const ruleId of WAVE2_RULE_IDS) {
      expect(findingsByRule.has(ruleId), ruleId).toBe(true);
    }

    for (const finding of result.findings.filter((item) => WAVE2_RULE_IDS.includes(item.ruleId))) {
      expect(typeof finding.detectionScore, finding.ruleId).toBe("number");
      expect(["weak", "medium", "strong"]).toContain(finding.evidenceStrength);
      expect(["visible", "shadow"]).toContain(finding.visibility);
      expect(finding.evidence.length, finding.ruleId).toBeGreaterThan(0);
    }
  });

  test("shadow findings remain isolated from score, terminal, JSON default, and fail conditions", () => {
    const shadowFinding = applyFindingQualityGate(createFinding({
      ruleId: "B-014",
      ruleName: "Repeated JSX blocks",
      category: "ui",
      severity: "warning",
      confidence: "likely",
      maturity: "heuristic",
      filePath: "src/components/List.tsx",
      title: "Repeated JSX blocks",
      problem: "Several JSX blocks look similar.",
      evidence: ["Repeated JSX-like block found twice."],
      whyItMatters: "Subjective duplication rules need stronger proof before default output.",
      recommendation: "Extract a component only after confirming the repeated blocks share behavior.",
      impactAreas: ["maintainability"],
      relatedFiles: [],
      tags: ["ui"],
      visibility: "shadow",
    })).finding!;
    const report = createShadowOnlyReport(shadowFinding);

    expect(shouldFailQualityCommand({ report, failOn: "warning" })).toBe(false);
    expect(shouldFailQualityCommand({ report, minScore: 100 })).toBe(false);
    expect(renderQualityReportContent(report, { format: "terminal" })).not.toContain("Repeated JSX blocks");

    const defaultJson = JSON.parse(renderQualityReportContent(report, { json: true }));
    expect(defaultJson.shadowFindings).toBeUndefined();

    const explicitJson = JSON.parse(renderQualityReportContent(report, {
      json: true,
      includeShadowFindings: true,
    }));
    expect(explicitJson.shadowFindings).toHaveLength(1);
  });
});

function wave2Source(): string {
  return `
    export type ApiPayload = Promise<any>;
    export const requiredKey = process.env.API_KEY!;







    type ApiState = { loading: boolean; error: boolean; data?: string };
    type Bag = Record<string, any>;
    type Weak = { status: string; pending?: boolean; failed?: boolean };

    export function readUnknown(input: unknown) {
      return input.name;
    }

    export async function loadUser() {
      const response = await fetch("/api/user");
      const parsed = JSON.parse("{}") as User;
      const data = await response.json();
      const fromClient = await apiClient.get("/api/user");
      return data;
    }

    export function publicThing(value) {
      return value!.name;
    }

    // @ts-expect-error
    export const suppressed = publicThing({});

    // const stale = publicThing({ name: "old" });
    console.log("debug message");
    debugger;

    export function nested(value: number) {
      if (value > 1) {
        if (value > 2) {
          if (value > 3) {
            if (value > 4) {
              return "too deep";
            }
          }
        }
      }
      return "ok";
    }

    export function manyParams(a: string, b: string, c: string, d: string, e: string, f: string) {
      return [a, b, c, d, e, f].join("same-literal-value");
    }

    export function flag(shouldUseCache: boolean) {
      return shouldUseCache ? 42 : 1000;
    }

    export const one = "same-literal-value";
    export const two = "same-literal-value";
    export const three = "same-literal-value";
  `;
}

function badTsConfig(): string {
  return JSON.stringify({
    compilerOptions: {
      strict: false,
      noImplicitAny: false,
      strictNullChecks: false,
    },
  });
}

function fixtureFile(filePath: string, source: string): any {
  return {
    filePath,
    relativePath: filePath,
    absolutePath: `/${filePath}`,
    source,
    content: source,
    extension: filePath.endsWith(".json") ? ".json" : ".ts",
    status: "ready",
    metrics: {
      lineCount: source.split(/\r?\n/).length,
      sizeBytes: Buffer.byteLength(source),
    },
    isIgnored: false,
    isGenerated: false,
  };
}

function parsedFile(filePath: string, source: string, language = "typescript"): any {
  return {
    ok: true,
    filePath,
    path: filePath,
    source,
    content: source,
    language,
    roles: filePath.endsWith(".json") ? ["configuration"] : ["utility"],
    lineCount: source.split(/\r?\n/).length,
  };
}

function createShadowOnlyReport(finding: any): any {
  return {
    tool: "procli-quality",
    version: "0.1.0",
    schemaVersion: "1.0.0",
    scannedAt: "2026-06-15T00:00:00.000Z",
    project: {
      rootPath: ".",
      packageManager: "npm",
      languages: ["typescript"],
      frameworks: [],
      sourceFiles: 1,
      testFiles: 0,
      configFiles: 0,
      totalFiles: 1,
    },
    summary: {
      totalFindings: 0,
      criticalCount: 0,
      warningCount: 0,
      infoCount: 0,
      overallScore: 100,
      grade: "A",
      filesScanned: 1,
      filesSkipped: 0,
      linesAnalyzed: 1,
      subscores: {
        architecture: 100,
        typeSafety: 100,
        maintainability: 100,
        testing: 100,
        uiQuality: 100,
        dataApiQuality: 100,
        performance: 100,
        configuration: 100,
      },
    },
    findings: [],
    shadowFindings: [finding],
    groupedFindings: [],
    skippedFiles: [],
    recommendations: [],
    metadata: {
      durationMs: 1,
      baselineUsed: false,
    },
  };
}
