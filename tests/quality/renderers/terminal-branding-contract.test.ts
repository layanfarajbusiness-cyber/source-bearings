import { describe, expect, it } from "vitest";
import { renderQualityReportContent } from "@procli/quality/renderers/render-quality-report";

function createReport(): any {
  return {
    tool: "procli-quality",
    version: "0.1.0",
    schemaVersion: "1.0.0",
    scannedAt: "2026-01-01T00:00:00.000Z",
    project: {
      rootPath: "/repo/procli",
      framework: "unknown",
      frameworks: [],
      packageManager: "npm",
      isMonorepo: false,
    },
    summary: {
      overallScore: 44,
      grade: "F",
      criticalCount: 0,
      warningCount: 1,
      infoCount: 0,
      totalFindings: 1,
      filesScanned: 10,
      filesSkipped: 0,
      linesAnalyzed: 100,
      subscores: {
        architecture: 80,
        configuration: 80,
        maintainability: 70,
        performance: 90,
        testing: 40,
        typeSafety: 30,
        uiQuality: 80,
        dataApiQuality: 80,
      },
    },
    findings: [
      {
        id: "f1",
        ruleId: "E-001",
        ruleName: "Explicit any",
        title: "Explicit any weakens TypeScript safety",
        severity: "warning",
        confidence: "confirmed",
        maturity: "stable",
        category: "typescript",
        filePath: "src/index.ts",
        startLine: 1,
        startColumn: 1,
        problem: "This code uses any.",
        whyItMatters: "It weakens type checking.",
        recommendation: "Replace any with a safer type.",
        evidence: "value: any",
        fingerprint: "f1",
      },
    ],
    groupedFindings: [],
    recommendations: [],
    skippedFiles: [],
    metadata: {
      durationMs: 10,
      baselineUsed: false,
      parserErrors: 0,
      ruleErrors: 0,
      unsupportedFiles: 0,
    },
  };
}

describe("terminal branding contract", () => {
  it("plain output keeps standardized separators without ANSI codes", () => {
    const output = renderQualityReportContent(createReport(), {
      format: "terminal",
      ci: true,
      useColor: false,
    } as any);

    expect(output).toContain("PROCLI QUALITY REPORT");
    expect(output).toContain("────────────────────────────────────────");
    expect(output).toContain("Recommended repair path");
    expect(output).not.toContain("\u001b[");
  });

  it("color output uses ANSI styling when explicitly enabled", () => {
    const output = renderQualityReportContent(createReport(), {
      format: "terminal",
      ci: false,
      useColor: true,
    } as any);

    expect(output).toContain("\u001b[");
    expect(output).toContain("PROCLI QUALITY REPORT");
    expect(output).toContain("Recommended repair path");
  });
});
