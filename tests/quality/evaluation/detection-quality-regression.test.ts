import { describe, expect, test } from "vitest";
import { shouldFailQualityCommand } from "@procli/quality/command/quality-command-options";
import { renderQualityReportContent } from "@procli/quality/renderers/render-quality-report";
import {
  collectRegressionMetrics,
  evaluateQualityFixture,
  evaluateMigratedRuleFixtures,
  migratedRuleFixtures,
  realisticMessyFixture,
  summarizeRuleDetectionQuality,
  type EvaluationFixture,
  type MigratedRuleId,
} from "./quality-regression-evaluator";

const MIGRATED_RULE_IDS: MigratedRuleId[] = [
  "D-001",
  "D-002",
  "B-001",
  "B-002",
  "E-001",
  "E-015",
  "M-001",
  "C-006",
  "T-001",
  "M-004",
];

function isVisibleFindingExpected(fixture: EvaluationFixture): boolean {
  return (
    fixture.expectation === "true-positive" ||
    fixture.expectation === "false-negative-regression"
  );
}

function findingText(value: unknown): string {
  return JSON.stringify(value).toLowerCase();
}

describe("quality detection regression evaluator", () => {
  test("produces stable before/after-style regression snapshots for migrated rules", async () => {
    const results = evaluateMigratedRuleFixtures(migratedRuleFixtures());

    for (const { fixture, visibleFindings, shadowFindings } of results) {
      const visibleForRule = visibleFindings.filter((finding) => finding.ruleId === fixture.ruleId);
      const shadowForRule = shadowFindings.filter((finding) => finding.ruleId === fixture.ruleId);

      if (isVisibleFindingExpected(fixture)) {
        expect(visibleForRule.length, fixture.name).toBeGreaterThan(0);
      }

      if (fixture.expectation === "true-negative") {
        expect(visibleForRule.length, fixture.name).toBe(0);
        expect(shadowForRule.length, fixture.name).toBe(0);
      }

      if (fixture.expectation === "false-positive-regression") {
        expect(visibleForRule.length, fixture.name).toBeLessThanOrEqual(1);
        if (visibleForRule.length > 0) {
          expect(visibleForRule[0]?.severity, fixture.name).toBe("info");
          expect(visibleForRule[0]?.confidence, fixture.name).not.toBe("confirmed");
        }
      }
    }

    const compact = results.map(({ fixture, visibleFindings, shadowFindings }) => ({
      fixture: fixture.name,
      ruleId: fixture.ruleId,
      expectation: fixture.expectation,
      visibleForRule: visibleFindings.filter((finding) => finding.ruleId === fixture.ruleId).length,
      shadowForRule: shadowFindings.filter((finding) => finding.ruleId === fixture.ruleId).length,
      warnings: visibleFindings.filter((finding) => finding.severity === "warning").length,
      info: visibleFindings.filter((finding) => finding.severity === "info").length,
      averageScore: Math.round(
        [...visibleFindings, ...shadowFindings].reduce((sum, finding) => sum + (finding.detectionScore ?? 0), 0) /
          Math.max(1, visibleFindings.length + shadowFindings.length),
      ),
    }));

    expect(compact).toMatchInlineSnapshot(`
      [
        {
          "averageScore": 95,
          "expectation": "true-positive",
          "fixture": "d001-bad-fetch",
          "info": 0,
          "ruleId": "D-001",
          "shadowForRule": 0,
          "visibleForRule": 1,
          "warnings": 1,
        },
        {
          "averageScore": 0,
          "expectation": "true-negative",
          "fixture": "d001-good-catch",
          "info": 0,
          "ruleId": "D-001",
          "shadowForRule": 0,
          "visibleForRule": 0,
          "warnings": 0,
        },
        {
          "averageScore": 45,
          "expectation": "false-positive-regression",
          "fixture": "d001-safe-wrapper-shadow",
          "info": 0,
          "ruleId": "D-001",
          "shadowForRule": 1,
          "visibleForRule": 0,
          "warnings": 0,
        },
        {
          "averageScore": 100,
          "expectation": "true-positive",
          "fixture": "d002-bad-status",
          "info": 0,
          "ruleId": "D-002",
          "shadowForRule": 0,
          "visibleForRule": 1,
          "warnings": 1,
        },
        {
          "averageScore": 0,
          "expectation": "true-negative",
          "fixture": "d002-good-status",
          "info": 0,
          "ruleId": "D-002",
          "shadowForRule": 0,
          "visibleForRule": 0,
          "warnings": 0,
        },
        {
          "averageScore": 100,
          "expectation": "true-positive",
          "fixture": "b001-large-component",
          "info": 0,
          "ruleId": "B-001",
          "shadowForRule": 0,
          "visibleForRule": 3,
          "warnings": 3,
        },
        {
          "averageScore": 0,
          "expectation": "false-positive-regression",
          "fixture": "b001-layout-composition",
          "info": 0,
          "ruleId": "B-001",
          "shadowForRule": 0,
          "visibleForRule": 0,
          "warnings": 0,
        },
        {
          "averageScore": 85,
          "expectation": "true-positive",
          "fixture": "b002-direct-api-call",
          "info": 0,
          "ruleId": "B-002",
          "shadowForRule": 0,
          "visibleForRule": 3,
          "warnings": 3,
        },
        {
          "averageScore": 0,
          "expectation": "true-negative",
          "fixture": "b002-data-hook",
          "info": 0,
          "ruleId": "B-002",
          "shadowForRule": 0,
          "visibleForRule": 0,
          "warnings": 0,
        },
        {
          "averageScore": 100,
          "expectation": "true-positive",
          "fixture": "e001-explicit-any",
          "info": 0,
          "ruleId": "E-001",
          "shadowForRule": 0,
          "visibleForRule": 2,
          "warnings": 2,
        },
        {
          "averageScore": 0,
          "expectation": "true-negative",
          "fixture": "e001-unknown",
          "info": 0,
          "ruleId": "E-001",
          "shadowForRule": 0,
          "visibleForRule": 0,
          "warnings": 0,
        },
        {
          "averageScore": 100,
          "expectation": "true-positive",
          "fixture": "e015-ts-ignore",
          "info": 0,
          "ruleId": "E-015",
          "shadowForRule": 0,
          "visibleForRule": 1,
          "warnings": 1,
        },
        {
          "averageScore": 0,
          "expectation": "true-negative",
          "fixture": "e015-expect-error",
          "info": 0,
          "ruleId": "E-015",
          "shadowForRule": 0,
          "visibleForRule": 0,
          "warnings": 0,
        },
        {
          "averageScore": 100,
          "expectation": "true-positive",
          "fixture": "m001-large-file",
          "info": 0,
          "ruleId": "M-001",
          "shadowForRule": 0,
          "visibleForRule": 1,
          "warnings": 1,
        },
        {
          "averageScore": 0,
          "expectation": "false-positive-regression",
          "fixture": "m001-schema-file",
          "info": 0,
          "ruleId": "M-001",
          "shadowForRule": 0,
          "visibleForRule": 0,
          "warnings": 0,
        },
        {
          "averageScore": 80,
          "expectation": "true-positive",
          "fixture": "c006-long-function",
          "info": 0,
          "ruleId": "C-006",
          "shadowForRule": 0,
          "visibleForRule": 1,
          "warnings": 1,
        },
        {
          "averageScore": 0,
          "expectation": "false-positive-regression",
          "fixture": "c006-generated-fixture",
          "info": 0,
          "ruleId": "C-006",
          "shadowForRule": 0,
          "visibleForRule": 0,
          "warnings": 0,
        },
        {
          "averageScore": 90,
          "expectation": "true-positive",
          "fixture": "t001-missing-test",
          "info": 1,
          "ruleId": "T-001",
          "shadowForRule": 0,
          "visibleForRule": 1,
          "warnings": 0,
        },
        {
          "averageScore": 0,
          "expectation": "true-negative",
          "fixture": "t001-with-test",
          "info": 0,
          "ruleId": "T-001",
          "shadowForRule": 0,
          "visibleForRule": 0,
          "warnings": 0,
        },
        {
          "averageScore": 100,
          "expectation": "true-positive",
          "fixture": "m004-mixed-component",
          "info": 0,
          "ruleId": "M-004",
          "shadowForRule": 0,
          "visibleForRule": 1,
          "warnings": 1,
        },
        {
          "averageScore": 0,
          "expectation": "true-negative",
          "fixture": "m004-presentational",
          "info": 0,
          "ruleId": "M-004",
          "shadowForRule": 0,
          "visibleForRule": 0,
          "warnings": 0,
        },
      ]
    `);
  }, 120_000);

  test("produces detection quality metrics for each migrated rule", async () => {
    const results = evaluateMigratedRuleFixtures(migratedRuleFixtures());
    const summary = summarizeRuleDetectionQuality(results);

    expect(summary.map((item) => item.ruleId)).toEqual([...MIGRATED_RULE_IDS].sort());
    for (const item of summary) {
      expect(item.truePositiveFixtureCount + item.falseNegativeRegressionFixtureCount).toBeGreaterThan(0);
      expect(item.visibleFindingsProduced).toBeGreaterThan(0);
      expect(item.averageConfidence).toBeGreaterThan(0);
      expect(item.averageDetectionScore).toBeGreaterThan(0);
    }

    expect(summary).toMatchInlineSnapshot(`
      [
        {
          "averageConfidence": 3,
          "averageDetectionScore": 100,
          "falseNegativeRegressionFixtureCount": 0,
          "falsePositiveRegressionFixtureCount": 1,
          "ruleId": "B-001",
          "shadowFindingsProduced": 0,
          "trueNegativeFixtureCount": 0,
          "truePositiveFixtureCount": 1,
          "visibleFindingsProduced": 3,
        },
        {
          "averageConfidence": 3,
          "averageDetectionScore": 85,
          "falseNegativeRegressionFixtureCount": 0,
          "falsePositiveRegressionFixtureCount": 0,
          "ruleId": "B-002",
          "shadowFindingsProduced": 0,
          "trueNegativeFixtureCount": 1,
          "truePositiveFixtureCount": 1,
          "visibleFindingsProduced": 3,
        },
        {
          "averageConfidence": 3,
          "averageDetectionScore": 80,
          "falseNegativeRegressionFixtureCount": 0,
          "falsePositiveRegressionFixtureCount": 1,
          "ruleId": "C-006",
          "shadowFindingsProduced": 0,
          "trueNegativeFixtureCount": 0,
          "truePositiveFixtureCount": 1,
          "visibleFindingsProduced": 1,
        },
        {
          "averageConfidence": 2,
          "averageDetectionScore": 70,
          "falseNegativeRegressionFixtureCount": 0,
          "falsePositiveRegressionFixtureCount": 1,
          "ruleId": "D-001",
          "shadowFindingsProduced": 1,
          "trueNegativeFixtureCount": 1,
          "truePositiveFixtureCount": 1,
          "visibleFindingsProduced": 1,
        },
        {
          "averageConfidence": 3,
          "averageDetectionScore": 100,
          "falseNegativeRegressionFixtureCount": 0,
          "falsePositiveRegressionFixtureCount": 0,
          "ruleId": "D-002",
          "shadowFindingsProduced": 0,
          "trueNegativeFixtureCount": 1,
          "truePositiveFixtureCount": 1,
          "visibleFindingsProduced": 1,
        },
        {
          "averageConfidence": 3,
          "averageDetectionScore": 100,
          "falseNegativeRegressionFixtureCount": 0,
          "falsePositiveRegressionFixtureCount": 0,
          "ruleId": "E-001",
          "shadowFindingsProduced": 0,
          "trueNegativeFixtureCount": 1,
          "truePositiveFixtureCount": 1,
          "visibleFindingsProduced": 2,
        },
        {
          "averageConfidence": 3,
          "averageDetectionScore": 100,
          "falseNegativeRegressionFixtureCount": 0,
          "falsePositiveRegressionFixtureCount": 0,
          "ruleId": "E-015",
          "shadowFindingsProduced": 0,
          "trueNegativeFixtureCount": 1,
          "truePositiveFixtureCount": 1,
          "visibleFindingsProduced": 1,
        },
        {
          "averageConfidence": 3,
          "averageDetectionScore": 100,
          "falseNegativeRegressionFixtureCount": 0,
          "falsePositiveRegressionFixtureCount": 1,
          "ruleId": "M-001",
          "shadowFindingsProduced": 0,
          "trueNegativeFixtureCount": 0,
          "truePositiveFixtureCount": 1,
          "visibleFindingsProduced": 1,
        },
        {
          "averageConfidence": 3,
          "averageDetectionScore": 100,
          "falseNegativeRegressionFixtureCount": 0,
          "falsePositiveRegressionFixtureCount": 0,
          "ruleId": "M-004",
          "shadowFindingsProduced": 0,
          "trueNegativeFixtureCount": 1,
          "truePositiveFixtureCount": 1,
          "visibleFindingsProduced": 1,
        },
        {
          "averageConfidence": 1,
          "averageDetectionScore": 90,
          "falseNegativeRegressionFixtureCount": 0,
          "falsePositiveRegressionFixtureCount": 0,
          "ruleId": "T-001",
          "shadowFindingsProduced": 0,
          "trueNegativeFixtureCount": 1,
          "truePositiveFixtureCount": 1,
          "visibleFindingsProduced": 1,
        },
      ]
    `);
  }, 120_000);

  test("visible findings from migrated rules have actionable explanation quality", async () => {
    const results = evaluateMigratedRuleFixtures(migratedRuleFixtures());
    const visibleFindings = results.flatMap((result) =>
      result.visibleFindings.filter((finding) => MIGRATED_RULE_IDS.includes(finding.ruleId as MigratedRuleId)),
    );

    expect(visibleFindings.length).toBeGreaterThan(0);

    for (const finding of visibleFindings) {
      expect(finding.title.length, finding.ruleId).toBeGreaterThan(10);
      expect(finding.problem.length, finding.ruleId).toBeGreaterThan(20);
      expect(finding.problem.toLowerCase(), finding.ruleId).not.toBe("quality finding");
      expect(finding.evidence.length, finding.ruleId).toBeGreaterThan(0);
      expect(finding.whyItMatters.length, finding.ruleId).toBeGreaterThan(20);
      expect(finding.recommendation.length, finding.ruleId).toBeGreaterThan(20);
      expect(["possible", "likely", "confirmed"]).toContain(finding.confidence);
      if (finding.evidenceStrength === "strong") {
        expect(["warning", "info"]).toContain(finding.severity);
      }
      if (finding.confidence === "possible") {
        expect(finding.severity).toBe("info");
      }
    }

    const shadowFindings = results.flatMap((result) => result.shadowFindings ?? []);
    for (const finding of shadowFindings) {
      const evidence = Array.isArray(finding.evidence) ? finding.evidence : [];
      expect(finding.visibility).toBe("shadow");
      expect(evidence.some((item) => /negative signal|detection score|evidence strength/i.test(findingText(item))), finding.ruleId).toBe(true);
    }
  }, 120_000);

  test("realistic messy smoke fixture groups related issues without top-level warning explosion", async () => {
    const directResults = realisticMessyFixture().enabledRules?.map((ruleId) =>
      evaluateMigratedRuleFixtures([{ ...realisticMessyFixture(), ruleId, enabledRules: [ruleId] }])[0],
    ) ?? [];
    const { report, metrics } = await evaluateQualityFixture(realisticMessyFixture());
    const directVisibleRuleIds = new Set(directResults.flatMap((result) =>
      result.visibleFindings.map((finding) => finding.ruleId),
    ));
    const migratedWarningCount = report.findings.filter((finding) =>
      MIGRATED_RULE_IDS.includes(finding.ruleId as MigratedRuleId) &&
      finding.severity === "warning"
    ).length;

    expect(metrics.visibleFindingsCount).toBeGreaterThanOrEqual(5);
    expect(metrics.groupedFindingsCount).toBeGreaterThan(0);
    expect(metrics.groupedFindingsCount).toBeLessThanOrEqual(metrics.visibleFindingsCount);
    expect(migratedWarningCount).toBeLessThanOrEqual(15);
    expect(report.recommendations.length).toBeGreaterThan(0);

    for (const ruleId of ["D-001", "D-002", "B-001", "B-002", "E-001", "E-015", "T-001"]) {
      expect(directVisibleRuleIds.has(ruleId), ruleId).toBe(true);
    }

    expect(metrics.topRepairAreas.length).toBeGreaterThan(0);
    expect(metrics.topRepairAreas.length).toBeLessThanOrEqual(5);
  }, 90_000);

  test("shadow findings stay isolated from score, CI, fail-on, JSON, and terminal output", async () => {
    const shadowEvaluation = evaluateMigratedRuleFixtures([{
      name: "shadow-only-project",
      ruleId: "D-001",
      expectation: "false-positive-regression",
      files: {
        "src/services/users.ts": `
          export async function loadUsers() {
            return safeFetch(fetch("/api/users"));
          }
        `,
      },
    }])[0];
    const shadowFindings = shadowEvaluation.shadowFindings;
    const report = {
      findings: [],
      groupedFindings: [],
      recommendations: [],
      shadowFindings,
      summary: {
        totalFindings: 0,
        criticalCount: 0,
        warningCount: 0,
        infoCount: 0,
        overallScore: 100,
        grade: "A",
        filesScanned: 1,
        filesSkipped: 0,
        linesAnalyzed: 5,
        subscores: {
          architecture: 100,
          typeSafety: 100,
          maintainability: 100,
          testing: 100,
          uiQuality: 100,
          dataApiQuality: 100,
          performance: 100,
          configuration: 100,
        },
      },
      project: {
        rootPath: ".",
        packageManager: "npm",
        languages: ["typescript"],
        frameworks: [],
        sourceFiles: 1,
        testFiles: 0,
        configFiles: 0,
        totalFiles: 1,
      },
      skippedFiles: [],
      tool: "procli-quality",
      version: "0.1.0",
      schemaVersion: "1.0.0",
      scannedAt: new Date("2026-06-15T00:00:00.000Z").toISOString(),
      metadata: {
        durationMs: 1,
        baselineUsed: false,
        shadowFindingsIncluded: true,
      },
    } as any;

    expect(report.findings).toHaveLength(0);
    expect(report.shadowFindings?.length ?? 0).toBeGreaterThan(0);
    expect(report.summary.totalFindings).toBe(0);
    expect(report.summary.warningCount).toBe(0);
    expect(report.summary.infoCount).toBe(0);
    expect(report.summary.overallScore).toBe(100);

    expect(shouldFailQualityCommand({ report, failOn: "critical" })).toBe(false);
    expect(shouldFailQualityCommand({ report, failOn: "warning" })).toBe(false);
    expect(shouldFailQualityCommand({ report, minScore: 100 })).toBe(false);

    const terminal = renderQualityReportContent(report, { format: "terminal" });
    expect(terminal).not.toContain("shadow");
    expect(terminal).not.toContain("API request has no visible error handling");

    const defaultJson = JSON.parse(renderQualityReportContent(report, { json: true, ci: true }));
    expect(defaultJson.shadowFindings).toBeUndefined();
    expect(defaultJson.metadata.shadowFindingsIncluded).toBe(false);

    const explicitJson = JSON.parse(renderQualityReportContent(report, {
      json: true,
      ci: true,
      includeShadowFindings: true,
    }));
    expect(Array.isArray(explicitJson.shadowFindings)).toBe(true);
    expect(explicitJson.shadowFindings.length).toBeGreaterThan(0);
    expect(explicitJson.metadata.shadowFindingsIncluded).toBe(true);
  }, 60_000);

  test("evaluation helper exposes report-level regression metrics", async () => {
    const { report } = await evaluateQualityFixture(realisticMessyFixture());
    const metrics = collectRegressionMetrics(report);

    expect(metrics).toMatchObject({
      visibleFindingsCount: expect.any(Number),
      warningCount: expect.any(Number),
      infoCount: expect.any(Number),
      shadowFindingsCount: expect.any(Number),
      groupedFindingsCount: expect.any(Number),
      score: expect.any(Number),
      findingsByRuleId: expect.any(Object),
      confidenceDistribution: expect.any(Object),
      shadowReasonDistribution: expect.any(Object),
    });
    expect(metrics.topRepairAreas.length).toBeGreaterThan(0);
  }, 90_000);
});
