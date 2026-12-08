import { describe, expect, test } from "vitest";
import { shouldFailQualityCommand } from "@procli/quality/command/quality-command-options";
import { renderQualityReport } from "@procli/quality/renderers/render-quality-report";
import { renderStrictQualityTerminalReport } from "@procli/quality/renderers/terminal-renderer";

const baseReport: any = {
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
    warningCount: 1,
    infoCount: 0,
    totalFindings: 1,
    filesScanned: 4,
    filesSkipped: 0,
    linesAnalyzed: 200,
    subscores: {
      architecture: 70,
      configuration: 60,
      maintainability: 55,
      performance: 65,
      testing: 40,
      typeSafety: 58,
      uiQuality: 66,
      dataApiQuality: 50,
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
      fingerprint: "d001-api-route",
    },
  ],
  groupedFindings: [],
  recommendations: [],
  metadata: {
    durationMs: 10,
    baselineUsed: false,
  },
};

describe("CI public contract hardening", () => {
  test("ci terminal output is color-free and deterministic", () => {
    const first = renderStrictQualityTerminalReport(baseReport, {
      ci: true,
      useColor: false,
    });

    const second = renderStrictQualityTerminalReport(baseReport, {
      ci: true,
      useColor: false,
    });

    expect(first).toBe(second);
    expect(first).not.toMatch(/\u001b\[/);
    expect(first).toContain("PROCLI QUALITY REPORT");
    expect(first).toContain("Full detail:");
  });

  test("ci json output remains parseable JSON only", () => {
    const result = renderQualityReport(baseReport, {
      format: "json",
      ci: true,
      color: false,
    } as any);

    const parsed = JSON.parse(result.content);

    expect(result.format).toBe("json");
    expect(result.contentType).toBe("application/json");
    expect(parsed.schemaVersion).toBe("1.0.0");
    expect(Array.isArray(parsed.topRecommendations)).toBe(true);
    expect(Array.isArray(parsed.healthAreas)).toBe(true);
    expect(Array.isArray(parsed.groups)).toBe(true);
    expect(parsed.format).toBeUndefined();
    expect(parsed.findings).toBeUndefined();
    expect(result.content).not.toContain("PROCLI QUALITY REPORT");
  });

  test("fail-on none never fails", () => {
    expect(
      shouldFailQualityCommand({
        report: baseReport,
        failOn: "none",
      } as any),
    ).toBe(false);
  });

  test("fail-on warning fails when warnings exist", () => {
    expect(
      shouldFailQualityCommand({
        report: baseReport,
        failOn: "warning",
      } as any),
    ).toBe(true);
  });

  test("fail-on critical does not fail on warning-only report", () => {
    expect(
      shouldFailQualityCommand({
        report: baseReport,
        failOn: "critical",
      } as any),
    ).toBe(false);
  });

  test("min-score fails when score is below threshold", () => {
    expect(
      shouldFailQualityCommand({
        report: baseReport,
        minScore: 80,
      } as any),
    ).toBe(true);
  });

  test("min-score passes when score meets threshold", () => {
    expect(
      shouldFailQualityCommand({
        report: baseReport,
        minScore: 60,
      } as any),
    ).toBe(false);
  });
});
