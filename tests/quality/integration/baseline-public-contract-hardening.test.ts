import { describe, expect, test } from "vitest";
import { renderJsonReport } from "@procli/quality/renderers/json-renderer";
import { renderStrictQualityTerminalReport } from "@procli/quality/renderers/terminal-renderer";

const report: any = {
  version: "0.1.0",
  scannedAt: "2026-01-01T00:00:00.000Z",
  project: {
    projectName: "procli",
    rootPath: "/repo/procli",
  },
  summary: {
    overallScore: 71,
    grade: "C",
    criticalCount: 0,
    warningCount: 2,
    infoCount: 0,
    totalFindings: 2,
    filesScanned: 5,
    filesSkipped: 0,
    linesAnalyzed: 300,
    subscores: {
      architecture: 70,
      configuration: 70,
      maintainability: 70,
      performance: 70,
      testing: 70,
      typeSafety: 70,
      uiQuality: 70,
      dataApiQuality: 70,
    },
  },
  findings: [
    {
      ruleId: "D-001",
      ruleName: "Fetch without error handling",
      category: "api",
      severity: "warning",
      confidence: "likely",
      filePath: "src/app/api/route.ts",
      startLine: 10,
      startColumn: 5,
      title: "API request has no visible error handling",
      problem: "fetch() has no visible error handling.",
      whyItMatters: "Users can receive silent failures.",
      recommendation: "Add error handling to API requests.",
      evidence: "fetch('/api/data')",
      fingerprint: "new-api-warning",
      _debug: "must not leak",
      internalTrace: "must not leak",
    },
  ],
  groupedFindings: [],
  recommendations: [],
  metadata: {
    durationMs: 25,
    baselineUsed: true,
    baselinePath: ".procli/quality/baseline.json",
    generatedAt: "2026-01-01T00:00:00.000Z",
    internalTrace: "must not leak",
  },
  baseline: {
    baselineFound: true,
    baselinePath: ".procli/quality/baseline.json",
    previousFindingCount: 2,
    currentFindingCount: 2,
    newFindings: [
      {
        fingerprint: "new-api-warning",
        ruleId: "D-001",
        severity: "warning",
        filePath: "src/app/api/route.ts",
        title: "API request has no visible error handling",
        internalScore: 999,
      },
    ],
    existingFindings: [
      {
        fingerprint: "existing-ts-warning",
        ruleId: "E-001",
        severity: "warning",
        filePath: "src/app/page.tsx",
        title: "Explicit any weakens TypeScript safety",
      },
    ],
    resolvedFindings: [
      {
        fingerprint: "resolved-test-warning",
        ruleId: "T-001",
        severity: "warning",
        filePath: "src/lib/service.ts",
        title: "Production source file is missing test coverage",
      },
    ],
    summary: {
      newFindings: 1,
      existingFindings: 1,
      resolvedFindings: 1,
      hasRegression: true,
    },
  },
};

describe("baseline public contract hardening", () => {
  test("terminal output exposes compact baseline comparison", () => {
    const output = renderStrictQualityTerminalReport(report, {
      ci: true,
      useColor: false,
    });

    expect(output).toContain("Baseline comparison");
    expect(output).toContain("New findings:");
    expect(output).toContain("Existing findings:");
    expect(output).toContain("Resolved findings:");
    expect(output).toContain("Baseline was used.");

    expect(output).not.toContain("internalTrace");
    expect(output).not.toContain("_debug");
    expect(output).not.toContain("internalScore");
  });

  test("json output preserves stable baseline keys", () => {
    const result = renderJsonReport(report, {
      pretty: true,
    });

    expect(result.ok).toBe(true);

    const parsed = JSON.parse(result.rendered);

    expect(parsed.metadata.baselineUsed).toBe(true);
    expect(parsed.metadata.baselinePath).toBe(".procli/quality/baseline.json");

    expect(parsed.baseline).toBeDefined();
    expect(Object.keys(parsed.baseline).sort()).toEqual([
      "baselineFound",
      "baselinePath",
      "currentFindingCount",
      "existingFindings",
      "newFindings",
      "previousFindingCount",
      "resolvedFindings",
      "summary",
    ]);

    expect(Array.isArray(parsed.baseline.newFindings)).toBe(true);
    expect(Array.isArray(parsed.baseline.existingFindings)).toBe(true);
    expect(Array.isArray(parsed.baseline.resolvedFindings)).toBe(true);

    expect(parsed.baseline.summary.newFindings).toBe(1);
    expect(parsed.baseline.summary.existingFindings).toBe(1);
    expect(parsed.baseline.summary.resolvedFindings).toBe(1);
  });

  test("json baseline output does not leak internal fields", () => {
    const result = renderJsonReport(report, {
      pretty: true,
    });

    const text = result.rendered;

    expect(text).not.toContain("_debug");
    expect(text).not.toContain("internalTrace");
    expect(text).not.toContain("internalScore");
  });

  test("baseline output is deterministic for same input", () => {
    const first = renderJsonReport(report, {
      pretty: true,
    }).rendered;

    const second = renderJsonReport(report, {
      pretty: true,
    }).rendered;

    expect(first).toBe(second);
  });
});
