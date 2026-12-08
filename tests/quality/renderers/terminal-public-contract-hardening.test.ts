import { describe, expect, test } from "vitest";
import {
  renderStrictQualityTerminalReport,
} from "@procli/quality/renderers/terminal-renderer";

const report: any = {
  version: "0.1.0",
  scannedAt: "2026-01-01T00:00:00.000Z",
  project: {
    projectName: "procli",
    rootPath: "/repo/procli",
  },
  summary: {
    overallScore: 62,
    grade: "D",
    criticalCount: 0,
    warningCount: 3,
    infoCount: 0,
    totalFindings: 3,
    filesScanned: 4,
    filesSkipped: 0,
    linesAnalyzed: 200,
    subscores: {
      architecture: 70,
      configuration: 60,
      maintainability: 55,
      performance: 65,
      testing: 40,
      typeSafety: 50,
      uiQuality: 60,
      dataApiQuality: 45,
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
      whyItMatters: "Users can receive broken or silent failures.",
      recommendation: "Add error handling to API requests.",
      evidence: "fetch('/api/data')",
      fingerprint: "api-finding-1",
      _debug: "must not leak",
      internalTrace: "must not leak",
    },
    {
      ruleId: "E-001",
      ruleName: "Explicit any",
      category: "typescript",
      severity: "warning",
      confidence: "likely",
      filePath: "src/app/page.tsx",
      startLine: 20,
      startColumn: 8,
      title: "Explicit any weakens TypeScript safety",
      problem: "any hides real data shape.",
      whyItMatters: "Runtime mistakes become easier.",
      recommendation: "Replace any with a safer type.",
      evidence: "const value: any = input",
      fingerprint: "ts-finding-1",
    },
    {
      ruleId: "T-001",
      ruleName: "Missing test coverage",
      category: "testing",
      severity: "warning",
      confidence: "likely",
      filePath: "src/lib/service.ts",
      startLine: 1,
      startColumn: 1,
      title: "Production source file is missing test coverage",
      problem: "The behavior is not protected by tests.",
      whyItMatters: "Changes can break behavior silently.",
      recommendation: "Add focused tests for this file.",
      evidence: "No matching test file found.",
      fingerprint: "test-finding-1",
    },
  ],
  groupedFindings: [],
  recommendations: [],
  metadata: {
    durationMs: 123,
    baselineUsed: false,
    parserErrors: 0,
    ruleErrors: 0,
    unsupportedFiles: 0,
    _privateDebug: "must not leak",
    internalTrace: "must not leak",
  },
  errors: [],
};

describe("terminal public contract hardening", () => {
  test("default terminal output is human-first and hides raw internals", () => {
    const output = renderStrictQualityTerminalReport(report, {
      ci: true,
      useColor: false,
    });

    expect(output).toContain("PROCLI QUALITY REPORT");
    expect(output).toContain("Project");
    expect(output).toContain("Score");
    expect(output).toContain("Examples:");
    expect(output).toContain("Project health areas");
    expect(output).toContain("Recommended repair path");
    expect(output).toContain("Full detail:");

    expect(output).not.toContain("Evidence:");
    expect(output).not.toContain("fingerprint");
    expect(output).not.toContain("_debug");
    expect(output).not.toContain("_privateDebug");
    expect(output).not.toContain("internalTrace");
    expect(output).not.toContain("D-001");
    expect(output).not.toContain("E-001");
    expect(output).not.toContain("T-001");
  });

  test("detailed terminal output exposes useful finding details only when requested", () => {
    const output = renderStrictQualityTerminalReport(report, {
      ci: true,
      useColor: false,
      showEvidence: true,
      maxFindings: 2,
    });

    expect(output).toContain("Detailed findings");
    expect(output).toContain("Problem:");
    expect(output).toContain("Why it matters:");
    expect(output).toContain("Recommendation:");
    expect(output).toContain("Evidence:");
    expect(output).toContain("Add error handling to API requests.");
    expect(output).toContain("Replace any with a safer type.");
    expect(output).toContain("... 1 more raw finding(s).");

    expect(output).not.toContain("_debug");
    expect(output).not.toContain("_privateDebug");
    expect(output).not.toContain("internalTrace");
    expect(output).not.toContain("fingerprint");
  });

  test("ci terminal output is deterministic and color-free", () => {
    const first = renderStrictQualityTerminalReport(report, {
      ci: true,
      useColor: false,
    });

    const second = renderStrictQualityTerminalReport(report, {
      ci: true,
      useColor: false,
    });

    expect(first).toBe(second);
    expect(first).not.toMatch(/\x1b\[[0-9;]*m/);
    expect(first).not.toContain("123ms");
    expect(first).not.toContain("2026-01-01T00:00:00.000Z");
  });

  test("quiet terminal output remains compact", () => {
    const output = renderStrictQualityTerminalReport(report, {
      ci: true,
      useColor: false,
      quiet: true,
    });

    expect(output.length).toBeLessThan(500);
    expect(output).not.toContain("Evidence:");
    expect(output).not.toContain("Detailed findings");
    expect(output).not.toContain("fingerprint");
  });

  test("summarizes high-volume review findings outside the main repair path", () => {
    const reviewFindings = Array.from({ length: 40 }, (_, index) => ({
      ...report.findings[2],
      id: `review-${index}`,
      ruleId: "E-013",
      ruleName: "Public function missing types",
      title: "Public function is missing explicit types",
      confidence: "confirmed",
      filePath: `src/review-${index}.ts`,
      startLine: 1,
      fingerprint: `review-${index}`,
    }));
    const actionableFinding = {
      ...report.findings[0],
      id: "actionable-1",
      ruleId: "D-002",
      ruleName: "Unchecked API response",
      title: "API response is used without checking request status",
      confidence: "likely",
      filePath: "src/api.ts",
      fingerprint: "actionable-1",
    };
    const output = renderStrictQualityTerminalReport(
      {
        ...report,
        summary: {
          ...report.summary,
          totalFindings: reviewFindings.length + 1,
          warningCount: reviewFindings.length + 1,
        },
        findings: [actionableFinding, ...reviewFindings],
        groupedFindings: [],
        recommendations: [],
      },
      {
        ci: true,
        useColor: false,
      },
    );

    const repairPath = output.slice(
      output.indexOf("Recommended repair path"),
      output.indexOf("Review queue"),
    );

    expect(output).toContain("Review queue");
    expect(output).toContain("40 lower-confidence or convention signals");
    expect(repairPath).toContain("API response is used without checking request status");
    expect(repairPath).not.toContain("Public function is missing explicit types");
  });
});
