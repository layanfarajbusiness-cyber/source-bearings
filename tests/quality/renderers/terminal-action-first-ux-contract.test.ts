import { describe, expect, test } from "vitest";

import { renderStrictQualityTerminalReport } from "@procli/quality/renderers/terminal-renderer";
import type { QualityReport } from "@procli/quality/quality-result";

function createReport(): QualityReport {
  const findings = Array.from({ length: 80 }, (_, index) => ({
    id: `finding-${index}`,
    ruleId: index % 3 === 0 ? "X-006" : index % 3 === 1 ? "M-001" : "T-001",
    ruleName:
      index % 3 === 0
        ? "Client imports server-only code through barrel"
        : index % 3 === 1
          ? "Oversized component"
          : "Missing test coverage",
    category: index % 3 === 0 ? "crossFile" : index % 3 === 1 ? "maintainability" : "testing",
    severity: index % 5 === 0 ? "critical" : "warning",
    confidence: "confirmed",
    maturity: "stable",
    filePath:
      index % 3 === 0
        ? "src/features/users/components/UsersClient.tsx"
        : index % 3 === 1
          ? `src/components/MarketingBlock${index}.tsx`
          : `src/services/users/user-service-${index}.ts`,
    startLine: 10 + index,
    startColumn: 1,
    line: 10 + index,
    column: 1,
    fingerprint: `fingerprint-${index}`,
    title:
      index % 3 === 0
        ? "Client component imports server-only module through barrel"
        : index % 3 === 1
          ? "Component is too large"
          : "Important source file has no nearby test",
    message:
      index % 3 === 0
        ? "Client code imports a barrel that exposes server-only code."
        : index % 3 === 1
          ? "This component is larger than the maintainability threshold."
          : "This service has no focused test coverage.",
    problem:
      index % 3 === 0
        ? "Client code imports a barrel that exposes server-only code."
        : index % 3 === 1
          ? "This component is larger than the maintainability threshold."
          : "This service has no focused test coverage.",
    evidence: [`Evidence line ${index}`, `Internal raw detail ${index}`],
    whyItMatters:
      index % 3 === 0
        ? "This can break client/server runtime boundaries."
        : "This makes future changes harder.",
    recommendation:
      index % 3 === 0
        ? "Split client-safe exports from server-only exports."
        : index % 3 === 1
          ? "Split the component into smaller focused pieces."
          : "Add a focused behavior test.",
    impactAreas: ["maintainability"],
    relatedFiles: [],
    tags: [],
    dedupeKey: `finding-${index}`,
    createdAt: "2026-01-01T00:00:00.000Z",
  }));

  return {
    version: "1.0.0",
    schemaVersion: "1.0.0",
    status: "completed",
    rootPath: "/repo",
    command: "quality",
    generatedAt: "2026-01-01T00:00:00.000Z",
    summary: {
      overallScore: 58,
      grade: "F",
      totalFindings: findings.length,
      criticalFindings: 16,
      warningFindings: 64,
      infoFindings: 0,
      filesScanned: 120,
      filesSkipped: 0,
    },
    score: {
      overall: 58,
      grade: "F",
      subscores: [],
    },
    findings,
    groupedFindings: [],
    recommendations: [
      {
        id: "rec-users-boundary",
        priority: 1,
        ruleId: "X-006",
        ruleIds: ["X-006", "X-011", "X-012"],
        category: "crossFile",
        severity: "warning",
        impact: "high",
        effort: "medium",
        title: "Fix the users feature boundary",
        message:
          "Split client-safe code, server-only code, API access, and shared DTO/contracts inside the users area.",
        reason:
          "Do this first because it groups 3 related findings across X-006, X-011, X-012 and fixes the shared users boundary.",
        filePaths: [
          "src/features/users/components/UsersClient.tsx",
          "src/features/users/index.ts",
          "src/app/api/users/route.ts",
        ],
        findingFingerprints: ["x006", "x011", "x012"],
        relatedFindingIds: ["finding-0", "finding-3", "finding-6"],
        actions: [
          "Split client-safe exports from server-only exports.",
          "Move shared contracts into one module.",
          "Re-run procli quality after the boundary fix.",
        ],
      },
    ],
    stats: {
      files: {
        discoveredFiles: 120,
        includedFiles: 120,
        skippedFiles: 0,
        generatedFiles: 0,
        binaryFiles: 0,
        tooLargeFiles: 0,
        totalLines: 10000,
        totalNonEmptyLines: 8000,
      },
      findings: {
        totalFindings: findings.length,
        criticalFindings: 16,
        warningFindings: 64,
        infoFindings: 0,
        confirmedFindings: findings.length,
        likelyFindings: 0,
        possibleFindings: 0,
        dedupedFindings: findings.length,
        removedDuplicateFindings: 0,
      },
      rules: {
        totalRules: 80,
        enabledRules: 80,
        disabledRules: 0,
        executedRules: 80,
        skippedRules: 0,
        failedRules: 0,
      },
    },
    metadata: {},
  } as QualityReport;
}

describe("terminal action-first UX contract", () => {
  test("default terminal report stays calm, bounded, and action-first", () => {
    const output = renderStrictQualityTerminalReport(createReport(), {
      ci: false,
      useColor: false,
    });

    expect(output).toContain("Score");
    expect(output).toContain("Examples:");
    expect(output).toMatch(/Problem:|Examples:|Fix order:/i);
    expect(output).toMatch(/Scope:|Examples:|Fix order:/i);

    expect(output).toContain("Fix the users feature boundary");
    expect(output).toContain("src/features/users/components/UsersClient.tsx");

    expect(output).not.toContain("Evidence:");
    expect(output).not.toContain("Internal raw detail 79");
    expect(output).not.toContain("Findings by category");

    const rawFindingTitleCount = (output.match(/Component is too large/g) ?? []).length;
    expect(rawFindingTitleCount).toBeLessThan(10);

    expect(output.length).toBeLessThan(9000);
  });
  it("does not say shown first when the visible repair backlog is fully shown", () => {
    const report = createReport({
      summary: {
        overallScore: 91,
        grade: "A",
        totalFindings: 2,
        filesScanned: 2,
      },
      groupedFindings: [
        {
          ruleId: "M-001",
          title: "Source file is too large",
          count: 1,
          affectedFiles: ["src/large-a.ts"],
          examples: [{ filePath: "src/large-a.ts", line: 1, column: 1 }],
          recommendation: "Split this file by responsibility.",
          publicExplanation: {
            problem: "A source file is large enough to make review and change harder.",
            evidence: ["1 file is reported under this pattern."],
            whyItMatters: "Large files increase review and regression risk.",
            recommendedFix: "Split the file by responsibility.",
            safeFixOrder: ["Extract pure helpers first."],
            doNotDo: ["Do not rewrite behavior while splitting."],
            confidence: "high",
          },
        },
        {
          ruleId: "T-001",
          title: "Production source file is missing test coverage",
          count: 1,
          affectedFiles: ["src/untested.ts"],
          examples: [{ filePath: "src/untested.ts", line: 1, column: 1 }],
          recommendation: "Add a focused test.",
          publicExplanation: {
            problem: "A production source file does not have a matching test.",
            evidence: ["1 source file is missing matching test coverage."],
            whyItMatters: "Missing tests allow regressions to reach users.",
            recommendedFix: "Add a focused test for important behavior.",
            safeFixOrder: ["Start with the highest-risk source file."],
            doNotDo: ["Do not add placeholder tests."],
            confidence: "high",
          },
        },
      ],
      findings: [],
      recommendations: [],
    });

    const output = renderStrictQualityTerminalReport(report);

    expect(output).toContain("Main repair areas: 3");
    expect(output).not.toContain("shown first");
    expect(output).not.toContain("of 3 shown");
  });

});
