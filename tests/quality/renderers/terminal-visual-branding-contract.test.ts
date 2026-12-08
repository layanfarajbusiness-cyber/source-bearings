import { describe, expect, it } from "vitest";
import { renderQualityReportContent } from "@procli/quality/renderers/render-quality-report";

function createReport() {
  return {
    tool: "procli-quality",
    version: "0.1.0",
    schemaVersion: "1.0.0",
    scannedAt: "2026-01-01T00:00:00.000Z",
    project: {
      rootPath: "/repo/app",
      framework: "unknown",
      frameworks: [],
      packageManager: "npm",
      language: "typescript",
      languages: ["typescript"],
      isMonorepo: false,
    },
    summary: {
      overallScore: 44,
      grade: "F",
      criticalCount: 0,
      warningCount: 1,
      infoCount: 0,
      totalFindings: 1,
      filesScanned: 3,
      filesSkipped: 0,
      linesAnalyzed: 100,
      subscores: {
        architecture: 50,
        configuration: 50,
        maintainability: 50,
        performance: 50,
        testing: 50,
        typeSafety: 50,
        uiQuality: 50,
        dataApiQuality: 50,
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
        problem: "This code uses an explicit any type.",
        whyItMatters: "Explicit any removes useful TypeScript checks.",
        recommendation: "Replace any with a specific type.",
        evidence: "value: any",
        fingerprint: "f1",
      },
    ],
    groupedFindings: [],
    skippedFiles: [],
    recommendations: [],
    metadata: {
      durationMs: 10,
      configSource: "default",
      baselineUsed: false,
      parserErrors: 0,
      ruleErrors: 0,
      unsupportedFiles: 0,
    },
  };
}

describe("terminal visual branding contract", () => {
  it("keeps plain terminal output readable with standard separators", () => {
    const output = renderQualityReportContent(createReport() as any, {
      format: "terminal",
      color: false,
    } as any);

    expect(output).toContain("PROCLI QUALITY REPORT");
    expect(output).toContain("────────────────────────────────────────");
    expect(output).toContain("Recommended repair path");
    expect(output).toContain("Score:");
    expect(output).not.toContain("\u001b[");
  });

  it("uses ANSI color only when terminal color is enabled", () => {
    const output = renderQualityReportContent(createReport() as any, {
      format: "terminal",
      color: true,
      ci: false,
    } as any);

    expect(output).toContain("\u001b[");
    expect(output).toContain("PROCLI QUALITY REPORT");
    expect(output).toContain("44/100");
    expect(output).toContain("Recommended repair path");
  });
});
