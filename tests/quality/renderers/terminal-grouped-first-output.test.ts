import { describe, expect, it } from "vitest";
import { renderQualityReportContent } from "@procli/quality/renderers/render-quality-report";
import type { QualityReport } from "@procli/quality/quality-result";

describe("terminal grouped-first output", () => {
  it("uses summary and grouped findings even when raw findings are hidden", () => {
    const report = {
      tool: "procli-quality",
      version: "0.1.0",
      schemaVersion: "1.0.0",
      scannedAt: "2026-01-01T00:00:00.000Z",
      project: {
        rootPath: "/repo",
        packageName: "repo",
        framework: "unknown",
        language: "typescript",
        packageManager: "npm",
        isMonorepo: false,
        riskLevel: "medium",
        summary: "Test project",
      },
      summary: {
        overallScore: 43,
        grade: "F",
        criticalCount: 0,
        warningCount: 10,
        infoCount: 2,
        totalFindings: 12,
        filesScanned: 20,
        filesSkipped: 0,
        linesAnalyzed: 1000,
        subscores: {
          architecture: 60,
          configuration: 100,
          maintainability: 55,
          performance: 80,
          testing: 70,
          typeSafety: 50,
          uiQuality: 100,
          dataApiQuality: 90,
        },
      },
      findings: [],
      groupedFindings: [
        {
          key: "typescript::E-013::Public function is missing explicit types",
          title: "Public function is missing explicit types",
          severity: "warning",
          category: "typescript",
          count: 8,
          affectedFiles: ["src/a.ts", "src/b.ts", "src/c.ts"],
          relatedFindingIds: ["1", "2", "3"],
        },
      ],
      recommendations: [
        {
          id: "rec-1",
          title: "Public function is missing explicit types",
          priority: 1,
          category: "typescript",
          severity: "warning",
          summary: "Add explicit public types.",
          action: "Add return and parameter types to exported functions.",
          relatedFindingIds: ["1", "2", "3"],
          exampleFiles: ["src/a.ts", "src/b.ts", "src/c.ts"],
        },
      ],
      skippedFiles: [],
      errors: [],
      warnings: [],
      metadata: {
        durationMs: 10,
        configPath: undefined,
        baselineUsed: false,
        baselinePath: undefined,
        parserErrors: 0,
        ruleErrors: 0,
        unsupportedFiles: 0,
      },
    } as unknown as QualityReport;

    const rendered = renderQualityReportContent(report, {
      format: "terminal",
      color: false,
      showEvidence: false,
    } as never);

    expect(rendered).toContain("Main repair areas:");
    expect(rendered).not.toContain("Quality signals: 0");
    expect(rendered).not.toContain("Quality signals: 12");
    expect(rendered).not.toContain("No findings.");
    expect(rendered).toContain("Public function is missing explicit types");
  });
});
