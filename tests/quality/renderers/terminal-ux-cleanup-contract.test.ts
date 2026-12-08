import { describe, expect, test } from "vitest";
import { renderQualityReportContent } from "@procli/quality/renderers/render-quality-report";
import type { QualityReport } from "@procli/quality/quality-result";

function createReport(): QualityReport {
  return {
    tool: "procli-quality",
    schemaVersion: "1.0.0",
    rootPath: "/repo/app",
    generatedAt: "2026-05-30T00:00:00.000Z",
    summary: {
      overallScore: 35,
      grade: "F",
      criticalCount: 0,
      warningCount: 4,
      infoCount: 1,
      totalFindings: 5,
      filesScanned: 3,
      filesSkipped: 0,
      linesAnalyzed: 100,
      subscores: {
        architecture: 0,
        configuration: 40,
        maintainability: 20,
        performance: 50,
        testing: 10,
        typeSafety: 0,
        uiQuality: 25,
        dataApiQuality: 0,
      },
    },
    project: {
      detectedFrameworks: ["typescript", "react"],
      detectedLanguages: ["typescript"],
      packageManagers: [],
      architecture: "unknown",
      isMonorepo: false,
      hasTests: false,
      hasTypeScript: true,
      hasReact: true,
      hasNext: false,
      hasPackageJson: true,
      rootPath: "/repo/app",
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
        filePath: "src/app/page.tsx",
        startLine: 10,
        startColumn: 5,
        problem: "This code uses an explicit any type.",
        whyItMatters: "Explicit any removes useful TypeScript checks.",
        recommendation: "Replace any with a specific type or validate unknown input.",
        evidence: "value: any",
        fingerprint: "f1",
      },
      {
        id: "f2",
        ruleId: "E-001",
        ruleName: "Explicit any",
        title: "Explicit any weakens TypeScript safety",
        severity: "warning",
        confidence: "confirmed",
        maturity: "stable",
        category: "typescript",
        filePath: "src/components/Card.tsx",
        startLine: 20,
        startColumn: 9,
        problem: "This code uses an explicit any type.",
        whyItMatters: "Explicit any removes useful TypeScript checks.",
        recommendation: "Replace any with a specific type or validate unknown input.",
        evidence: "props: any",
        fingerprint: "f2",
      },
      {
        id: "f3",
        ruleId: "D-001",
        ruleName: "Fetch/axios without error handling",
        title: "API request has no visible error handling",
        severity: "warning",
        confidence: "confirmed",
        maturity: "stable",
        category: "api",
        filePath: "src/app/page.tsx",
        startLine: 30,
        startColumn: 12,
        problem: "This file makes an API request without a visible error path.",
        whyItMatters: "Failed requests can silently produce invalid UI behavior.",
        recommendation: "Wrap the request in try/catch or use a typed API client.",
        evidence: "fetch('/api/users')",
        fingerprint: "f3",
      },
      {
        id: "f4",
        ruleId: "T-001",
        ruleName: "Missing test coverage",
        title: "Production source file is missing test coverage",
        severity: "warning",
        confidence: "confirmed",
        maturity: "stable",
        category: "testing",
        filePath: "src/app/page.tsx",
        startLine: 1,
        startColumn: 1,
        problem: "Production source file does not have a matching test file.",
        whyItMatters: "Missing tests allow regressions to reach users.",
        recommendation: "Add a focused test for this source file.",
        evidence: "no matching test",
        fingerprint: "f4",
      },
      {
        id: "f5",
        ruleId: "A-001",
        ruleName: "Missing README",
        title: "Project is missing a root README",
        severity: "info",
        confidence: "confirmed",
        maturity: "stable",
        category: "structure",
        filePath: "package.json",
        startLine: 1,
        startColumn: 1,
        problem: "No root README.md file was found.",
        whyItMatters: "A README helps maintainers understand the project.",
        recommendation: "Add a README with setup, run, test, and build instructions.",
        evidence: "README.md missing",
        fingerprint: "f5",
      },
    ],
    groupedFindings: [],
    skippedFiles: [],
    recommendations: [],
    metadata: {
      durationMs: 100,
      configSource: "default",
      baselineUsed: false,
      parserErrors: 0,
      ruleErrors: 0,
      unsupportedFiles: 0,
    },
  };
}

describe("terminal UX cleanup contract", () => {
  test("default terminal report hides engine metadata but keeps problem why recommendation", () => {
    const output = renderQualityReportContent(createReport(), {
      format: "terminal",
    });

    expect(output).toContain("PROCLI QUALITY REPORT");
    expect(output).toContain("Examples:");
    expect(output).not.toContain("Findings by category");
    expect(output).not.toContain("Top repeated issues");

    expect(output).toContain("Recommended repair path");
    expect(output).not.toContain("Start with one repair area.");
    expect(output).toContain("Examples:");
    expect(output).toContain("Scope:");

    expect(output).not.toContain("5300.");
    expect(output).not.toContain("Confidence:");
    expect(output).not.toContain("Maturity:");
    expect(output).not.toContain("Rule:");
    expect(output).not.toContain("Rule name:");
    expect(output).not.toContain("Grouped findings\n- Warning");
    expect(output).not.toContain("Parser errors: 0");
    expect(output).not.toContain("Rule errors: 0");
    expect(output).not.toContain("Unsupported files: 0");
  });
});
