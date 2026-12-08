import { describe, expect, it } from "vitest";
import { renderQualityReportContent } from "@procli/quality/renderers/render-quality-report";

describe("terminal human counts contract", () => {
  it("hides rule ids and softens scary repeated-finding counts in default terminal output", () => {
    const report = {
      tool: "procli-quality",
      version: "0.1.0",
      schemaVersion: "1.0.0",
      scannedAt: "2026-01-01T00:00:00.000Z",
      project: {
        rootPath: "/repo",
        framework: "unknown",
        frameworks: [],
        packageManager: "npm",
        packageManagers: [],
        architectureStyle: "unknown",
        runtime: "unknown",
        languages: ["typescript"],
        sourceRoots: ["src"],
        hasTypeScript: true,
        hasTests: true,
        metrics: {},
        summary: "Test project",
      },
      summary: {
        overallScore: 45,
        grade: "F",
        criticalCount: 0,
        warningCount: 878,
        infoCount: 0,
        totalFindings: 878,
        filesScanned: 100,
        filesSkipped: 0,
        linesAnalyzed: 1000,
        subscores: {
          architecture: 70,
          configuration: 70,
          maintainability: 70,
          performance: 70,
          testing: 70,
          typeSafety: 20,
          uiQuality: 70,
          dataApiQuality: 70,
        },
      },
      findings: [],
      groupedFindings: [],
      recommendations: [
        {
          id: "rec-1",
          title: "Public function is missing explicit types (E-013)",
          message: "Several related findings point to the same underlying quality problem.",
          reason: "Several related findings point to the same underlying quality problem.",
          category: "typescript",
          severity: "warning",
          priority: 1,
          effort: "medium",
          impact: "high",
          filePaths: ["src/a.ts", "src/b.ts"],
          ruleId: "E-013",
          ruleIds: ["E-013"],
          findingFingerprints: [],
          relatedFindingIds: Array.from({ length: 878 }, (_, index) => `f-${index}`),
          actions: [],
        },
      ],
      skippedFiles: [],
      errors: [],
      warnings: [],
      metadata: {
        durationMs: 10,
        baselineUsed: false,
        parserErrors: 0,
        ruleErrors: 0,
        unsupportedFiles: 0,
      },
    };

    const output = renderQualityReportContent(report as any, {
      format: "terminal",
      color: false,
    });

    expect(output).toContain("Public function is missing explicit types");
    expect(output).not.toContain("(E-013)");
    expect(output).not.toContain("This affects: 878 related finding(s)");
    expect(output).toMatch(/Scope: \d+ signals across \d+ files?/);
    expect(output).toContain("Examples:");
    expect(output).toContain("src/a.ts");
  });
});
