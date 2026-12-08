import { describe, expect, it } from "vitest";
import { renderQualityReport } from "@procli/quality/renderers/render-quality-report";
import type { QualityReport } from "@procli/quality/quality-result";

function baseReport(): QualityReport {
  return {
    tool: "procli-quality",
    version: "0.1.0",
    schemaVersion: "1.0.0",
    scannedAt: "2026-01-01T00:00:00.000Z",
    project: {
      rootPath: "/repo",
      packageManager: "npm",
      frameworks: [],
      languages: ["typescript"],
    },
    summary: {
      overallScore: 88,
      grade: "B",
      criticalCount: 0,
      warningCount: 1,
      infoCount: 0,
      totalFindings: 1,
      filesScanned: 1,
      filesSkipped: 0,
      linesAnalyzed: 200,
      subscores: {
        architecture: 100,
        configuration: 100,
        maintainability: 88,
        performance: 100,
        testing: 100,
        typeSafety: 100,
        uiQuality: 100,
        dataApiQuality: 100,
      },
    },
    findings: [],
    groupedFindings: [
      {
        key: "maintainability::M-001::Source file is too large",
        title: "Source file is too large (M-001)",
        severity: "warning",
        category: "maintainability",
        count: 1,
        affectedFiles: ["src/large.ts"],
        relatedFindingIds: ["finding-1"],
        publicExplanation: {
          problem: "One source file is large enough to increase review and regression risk.",
          evidence: ["src/large.ts crossed the configured maintainability size threshold."],
          whyItMatters:
            "Large files usually combine multiple responsibilities, which makes changes harder to review, test, and safely refactor.",
          recommendedFix:
            "Split the file by responsibility, starting with pure helpers, constants, type definitions, parsing logic, rendering logic, or orchestration code.",
          safeFixOrder: [
            "Extract constants, types, and pure helper functions first.",
            "Run the closest targeted tests after each extraction.",
          ],
          doNotDo: ["Do not rewrite behavior while splitting the file."],
          confidence: "high",
          falsePositiveGuidance:
            "Treat this as a false positive only when the file is generated, vendored, or intentionally centralized.",
          expectedResult:
            "The finding should disappear or downgrade after the file drops below the configured size threshold.",
        },
      },
    ],
    groups: [],
    skippedFiles: [],
    recommendations: [],
    baseline: undefined,
    manifest: undefined,
    parsedFiles: [],
    errors: [],
    warnings: [],
    stats: {
      files: {
        discoveredFiles: 1,
        includedFiles: 1,
        skippedFiles: 0,
        generatedFiles: 0,
      },
      rules: {
        totalRules: 1,
        enabledRules: 1,
        disabledRules: 0,
      },
      durationMs: 1,
    },
    metadata: {
      baselineUsed: false,
      parserErrors: 0,
      ruleErrors: 0,
      partialParseCount: 0,
      scanMode: "default",
    },
  } as unknown as QualityReport;
}

describe("terminal public explanation contract", () => {
  it("uses publicExplanation for grouped terminal repair guidance", () => {
    const rendered = renderQualityReport(baseReport(), {
      format: "terminal",
      showEvidence: true,
      color: false,
    });

    const output = rendered.content;

    expect(output).toContain("Problem: One source file is large enough to increase review and regression risk.");
    expect(output).toContain("Why it matters: Large files usually combine multiple responsibilities");
    expect(output).toContain("Fix order:");
    expect(output).not.toContain("Safe fix order:");
    expect(output).toContain("Avoid:");
    expect(output).not.toContain("False positive check:");
    expect(output).not.toContain("Expected result:");

    expect(output).not.toContain("scanner found a repeated quality risk");
    expect(output).not.toContain("Fix the shown examples first");
  });
});
