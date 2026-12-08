import { describe, expect, test } from "vitest";

import { renderStrictQualityTerminalReport } from "@procli/quality/renderers/terminal-renderer";
import type { QualityReport } from "@procli/quality/quality-result";

function createReport(): QualityReport {
  const findings = Array.from({ length: 250 }, (_, index) => ({
    id: `finding-${index}`,
    ruleId: index % 2 === 0 ? "M-001" : "T-001",
    ruleName: index % 2 === 0 ? "Oversized component" : "Missing test coverage",
    category: index % 2 === 0 ? "maintainability" : "testing",
    severity: index % 10 === 0 ? "critical" : "warning",
    confidence: "confirmed",
    maturity: "stable",
    filePath:
      index % 2 === 0
        ? `src/components/LargeComponent${index}.tsx`
        : `src/services/user-service-${index}.ts`,
    startLine: index + 1,
    startColumn: 1,
    line: index + 1,
    column: 1,
    fingerprint: `finding-${index}`,
    title: index % 2 === 0 ? "Component is too large" : "Important source file has no nearby test",
    message: "Quality issue.",
    problem: "Quality issue.",
    evidence: [`raw evidence ${index}`],
    whyItMatters: "This increases change risk.",
    recommendation:
      index % 2 === 0
        ? "Split the component into smaller focused pieces."
        : "Add a focused behavior test.",
    impactAreas: ["maintainability"],
    relatedFiles: [],
    tags: [],
    dedupeKey: `finding-${index}`,
    createdAt: "2026-01-01T00:00:00.000Z",
  }));

  return {
    tool: "procli-quality",
    version: "0.1.0",
    schemaVersion: "1.0.0",
    scannedAt: "2026-01-01T00:00:00.000Z",
    project: {
      rootPath: "/repo/app",
      projectName: "app",
      detectedAt: "2026-01-01T00:00:00.000Z",
      ecosystems: [],
      primaryEcosystem: "node",
      languages: ["typescript"],
      frameworks: ["next"],
      sourceRoots: ["src"],
      testRoots: ["tests"],
      configFiles: [],
      isMonorepo: false,
      monorepoPackages: [],
      architectureStyle: "feature-based",
      confidence: "confirmed",
      summary: "Test project.",
    },
    summary: {
      overallScore: 51,
      grade: "F",
      criticalCount: 25,
      warningCount: 225,
      infoCount: 0,
      totalFindings: findings.length,
      filesScanned: 250,
      filesSkipped: 0,
      linesAnalyzed: 10000,
      subscores: {
        architecture: 70,
        typeSafety: 70,
        maintainability: 45,
        testing: 40,
        uiQuality: 60,
        dataApiQuality: 70,
        performance: 70,
        configuration: 70,
      },
    },
    findings,
    groupedFindings: [],
    recommendations: [
      {
        id: "rec-1",
        title: "Add tests around high-risk code before refactoring",
        message: "Add focused tests for user services first.",
        reason: "Testing is the weakest area and protects future fixes.",
        category: "testing",
        severity: "critical",
        priority: 1,
        effort: "medium",
        impact: "high",
        filePaths: ["src/services/user-service-1.ts"],
        ruleId: "T-001",
        ruleIds: ["T-001"],
        findingFingerprints: ["finding-1"],
        relatedFindingIds: ["finding-1"],
        actions: ["Add focused tests."],
      },
    ],
    stats: {
      files: {
        discoveredFiles: 250,
        includedFiles: 250,
        skippedFiles: 0,
        includedCount: 250,
        skippedCount: 0,
        generatedFiles: 0,
        binaryFiles: 0,
        tooLargeFiles: 0,
        totalLines: 10000,
        totalNonEmptyLines: 8000,
      },
      rules: {
        totalRules: 1,
        enabledRules: 1,
        disabledRules: 0,
        rulesRun: 1,
        rulesSkipped: 0,
        ruleErrors: 0,
      },
      findings: {
        totalFindings: findings.length,
        criticalFindings: 25,
        warningFindings: 225,
        infoFindings: 0,
        confirmedFindings: findings.length,
        likelyFindings: 0,
        possibleFindings: 0,
        dedupedFindings: findings.length,
        removedDuplicateFindings: 0,
      },
      durationMs: 100,
    },
    metadata: {
      configPath: undefined,
      baselineUsed: false,
      parserErrors: 0,
      ruleErrors: 0,
      unsupportedFiles: 0,
      durationMs: 100,
    },
    warnings: [],
    errors: [],
    ok: false,
    exitCode: 1,
  } as QualityReport;
}

describe("terminal no raw dump contract", () => {
  test("default terminal report stays bounded and does not dump hundreds of raw findings", () => {
    const output = renderStrictQualityTerminalReport(createReport(), {
      ci: true,
      useColor: false,
    });

    expect(output).toContain("Score:");
    expect(output).toContain("Examples:");
    expect(output).toContain("Project health areas");
    expect(output).toContain("Full detail:");
    expect(output).toContain("--json");

    expect(output).not.toContain("Detailed findings");
    expect(output).not.toContain("Evidence:");
    expect(output).not.toContain("raw evidence 249");
    expect(output).not.toContain("src/components/LargeComponent249.tsx");
    expect(output).not.toContain("src/services/user-service-249.ts");

    const rawLocationCount = (output.match(/src\/(components|services)\//g) ?? []).length;
    expect(rawLocationCount).toBeLessThanOrEqual(12);

    expect(output.length).toBeLessThan(7000);
  });

  test("details mode can still expose raw finding-level detail when requested", () => {
    const output = renderStrictQualityTerminalReport(createReport(), {
      ci: true,
      useColor: false,
      showEvidence: true,
      maxFindings: 250,
    });

    expect(output).toContain("Detailed findings");
    expect(output).toContain("src/services/user-service-249.ts");
    expect(output).toContain("Important source file has no nearby test");
    expect(output).toContain("Problem:");
    expect(output).toContain("Why it matters:");
    expect(output).toContain("Recommendation:");
  });
});
