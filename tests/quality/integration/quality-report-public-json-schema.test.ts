import { describe, expect, test } from "vitest";
import { renderQualityReportContent } from "@procli/quality/renderers/render-quality-report";

describe("QualityReport public JSON schema", () => {
  function report(): any {
    return {
      tool: "procli-quality",
      version: "0.1.0",
      schemaVersion: "1.0.0",
      scannedAt: "2026-01-01T00:00:00.000Z",
      project: {
        rootPath: "/repo",
        name: "repo",
      },
      summary: {
        overallScore: 62,
        grade: "D",
        totalFindings: 1,
        criticalCount: 0,
        warningCount: 1,
        infoCount: 0,
        filesScanned: 4,
        filesSkipped: 0,
        linesAnalyzed: 120,
        subscores: {
          api: 55,
          testing: 70,
        },
      },
      findings: [
        {
          id: "finding-1",
          ruleId: "D-001",
          ruleName: "Fetch without error handling",
          category: "api",
          severity: "warning",
          confidence: "high",
          maturity: "stable",
          filePath: "src/components/Dashboard.tsx",
          startLine: 42,
          endLine: 42,
          title: "API request has no error handling",
          problem: "fetch() has no visible error handling.",
          evidence: [
            {
              kind: "call-expression",
              message: "fetch() call found without catch handler",
              filePath: "src/components/Dashboard.tsx",
              line: 42,
              column: 3,
            },
          ],
          whyItMatters: "The UI may silently fail.",
          recommendation: "Add loading and error states.",
          impactAreas: ["runtime"],
          dedupeKey: "D-001:src/components/Dashboard.tsx",
          tags: ["api"],
        },
      ],
      groupedFindings: [
        {
          key: "api-error-handling",
          title: "API request has no error handling",
          severity: "warning",
          count: 1,
          relatedFindingIds: ["finding-1"],
          exampleFiles: ["src/components/Dashboard.tsx"],
          findings: [],
        },
      ],
      recommendations: [
        {
          title: "API request has no error handling",
          severity: "warning",
          priority: 9000,
          findingCount: 1,
          relatedFindingIds: ["finding-1"],
          exampleFiles: ["src/components/Dashboard.tsx"],
          action: "Add loading and error states.",
        },
      ],
      skippedFiles: [],
      errors: [],
      warnings: [],
      metadata: {
        rulePerformance: {
          totalDurationMs: 12,
          profiledRules: 1,
          slowRules: 0,
          criticalRules: 0,
          slowestRules: [
            {
              ruleId: "D-001",
              ruleName: "Fetch without error handling",
              category: "api",
              durationMs: 12,
              findingCount: 1,
              rating: "fast",
            },
          ],
        },
      },
    };
  }

  test("public JSON report keeps exact stable layered top-level keys", () => {
    const rendered = renderQualityReportContent(report(), {
      json: true,
      ci: true,
    });

    const parsed = JSON.parse(rendered);

    expect(Object.keys(parsed).sort()).toEqual([
      "errors",
      "groups",
      "healthAreas",
      "metadata",
      "project",
      "scannedAt",
      "schemaVersion",
      "skippedFiles",
      "summary",
      "tool",
      "topRecommendations",
      "version",
      "warnings",
    ]);

    expect(parsed.schemaVersion).toBe("1.0.0");
    expect(parsed.findings).toBeUndefined();
    expect(parsed.rawFindings).toBeUndefined();
    expect(Array.isArray(parsed.groups)).toBe(true);
    expect(Array.isArray(parsed.healthAreas)).toBe(true);
    expect(Array.isArray(parsed.topRecommendations)).toBe(true);
  });

  test("public JSON summary keeps exact stable keys", () => {
    const parsed = JSON.parse(
      renderQualityReportContent(report(), {
        json: true,
        ci: true,
      }),
    );

    expect(Object.keys(parsed.summary).sort()).toEqual([
      "criticalCount",
      "filesScanned",
      "filesSkipped",
      "grade",
      "infoCount",
      "linesAnalyzed",
      "overallScore",
      "score",
      "subscores",
      "totalFindings",
      "warningCount",
    ]);
  });

  test("public JSON rawFindings keep exact stable UX keys when explicitly requested", () => {
    const parsed = JSON.parse(
      renderQualityReportContent(report(), {
        json: true,
        ci: true,
        includeRawFindings: true,
      }),
    );

    expect(parsed.findings).toBeUndefined();
    expect(Array.isArray(parsed.rawFindings)).toBe(true);
    expect(parsed.rawFindings.length).toBeGreaterThan(0);

    expect(Object.keys(parsed.rawFindings[0]).sort()).toEqual([
      "category",
      "confidence",
      "dedupeKey",
      "endLine",
      "evidence",
      "filePath",
      "id",
      "impactAreas",
      "maturity",
      "problem",
      "recommendation",
      "ruleId",
      "ruleName",
      "severity",
      "startLine",
      "tags",
      "title",
      "whyItMatters",
    ]);

    expect(parsed.rawFindings[0]).toEqual(
      expect.objectContaining({
        problem: "fetch() has no visible error handling.",
        evidence: expect.any(Array),
        whyItMatters: "The UI may silently fail.",
        recommendation: "Add loading and error states.",
      }),
    );
  });

  test("public JSON metadata exposes compact scan performance profile without rule internals", () => {
    const parsed = JSON.parse(
      renderQualityReportContent(report(), {
        json: true,
        ci: true,
      }),
    );

    expect(parsed.metadata.rulePerformance).toBeDefined();

    const performance = parsed.metadata.rulePerformance;

    expect(Object.keys(performance).sort()).toEqual([
      "criticalRules",
      "profiledRules",
      "slowRules",
      "totalDurationMs",
    ]);

    expect(performance.totalDurationMs).toBeGreaterThanOrEqual(0);
    expect(performance.profiledRules).toBeGreaterThanOrEqual(0);
    expect(performance.slowRules).toBeGreaterThanOrEqual(0);
    expect(performance.criticalRules).toBeGreaterThanOrEqual(0);
    expect(performance).not.toHaveProperty("slowestRules");
  });

});
