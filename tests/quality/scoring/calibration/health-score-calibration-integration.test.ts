import { describe, expect, test } from "vitest";
import type { Finding } from "@procli/quality/findings/finding.types";
import { calculateHealthScore } from "@procli/quality/scoring/calculate-health-score";
import { calibrateQualityScore } from "@procli/quality/scoring/calibration/fixture-score-calibration";

function finding(overrides: Partial<Finding> = {}): Finding {
  return {
    id: overrides.id ?? `${overrides.ruleId ?? "Q-999"}:${overrides.filePath ?? "src/app/page.tsx"}:1:1`,
    ruleId: overrides.ruleId ?? "Q-999",
    ruleName: overrides.ruleName ?? "Test rule",
    category: overrides.category ?? "maintainability",
    severity: overrides.severity ?? "warning",
    confidence: overrides.confidence ?? "likely",
    maturity: overrides.maturity ?? "stable",
    filePath: overrides.filePath ?? "src/app/page.tsx",
    startLine: overrides.startLine ?? 1,
    startColumn: overrides.startColumn ?? 1,
    title: overrides.title ?? "Test finding",
    problem: overrides.problem ?? "Test problem.",
    evidence: overrides.evidence ?? ["Evidence exists."],
    recommendation: overrides.recommendation ?? "Fix the issue.",
    relatedFiles: overrides.relatedFiles ?? [],
    impactAreas: overrides.impactAreas ?? ["maintainability"],
    tags: overrides.tags ?? [],
    dedupeKey: overrides.dedupeKey ?? "test-finding",
    ...overrides,
  } as Finding;
}

function baseSubscores(score: number) {
  return {
    architecture: score,
    typeSafety: score,
    maintainability: score,
    testing: score,
    uiQuality: score,
    dataApiQuality: score,
    performance: score,
    configuration: score,
  };
}

describe("health score calibration integration", () => {
  test("calibrates a clean fixture into the strong range", () => {
    const raw = calculateHealthScore({
      findings: [],
      groupedFindings: [],
      context: {
        rootPath: "/repo",
        files: Array.from({ length: 12 }, (_, index) => ({
          filePath: `src/file-${index}.ts`,
          relativePath: `src/file-${index}.ts`,
          source: "export const ok = true;",
        })),
        includeGenerated: false,
        failOnSeverity: "critical",
        enabledRuleIds: [],
        disabledRuleIds: [],
        metadata: {},
      },
    });

    const calibrated = calibrateQualityScore({
      fixtureName: "clean-next-app",
      rawScore: raw.overallScore,
      findings: [],
      filesScanned: 12,
      parserErrorCount: 0,
      partialParseCount: 0,
      categorySubscores: raw.subscores,
    });

    expect(calibrated.score).toBeGreaterThanOrEqual(90);
    expect(calibrated.status).toBe("strong");
    expect(calibrated.confidence).toBe("high");
  });

  test("calibrates a no-tests fixture as acceptable, not destroyed", () => {
    const findings = [
      finding({
        ruleId: "T-001",
        ruleName: "Missing test coverage",
        category: "testing",
        severity: "warning",
        confidence: "confirmed",
        filePath: "src/app/page.tsx",
        title: "No tests found",
        tags: ["testing"],
      }),
    ];

    const raw = calculateHealthScore({
      findings,
      groupedFindings: [],
      context: {
        rootPath: "/repo",
        files: Array.from({ length: 10 }, (_, index) => ({
          filePath: `src/file-${index}.ts`,
          relativePath: `src/file-${index}.ts`,
          source: "export const ok = true;",
        })),
        includeGenerated: false,
        failOnSeverity: "critical",
        enabledRuleIds: [],
        disabledRuleIds: [],
        metadata: {},
      },
    });

    const calibrated = calibrateQualityScore({
      fixtureName: "no-tests-app",
      rawScore: raw.overallScore,
      findings,
      filesScanned: 10,
      parserErrorCount: 0,
      partialParseCount: 0,
      categorySubscores: {
        ...raw.subscores,
        testing: 45,
      },
    });

    expect(calibrated.score).toBeGreaterThanOrEqual(70);
    expect(calibrated.score).toBeLessThanOrEqual(85);
    expect(calibrated.status).toBe("acceptable");
    expect(calibrated.weakCategories).toContain("testing");
  });

  test("calibrates a messy fixture into needs-improvement range", () => {
    const findings = [
      finding({
        ruleId: "D-007",
        category: "api",
        severity: "critical",
        confidence: "confirmed",
        filePath: "src/app/api/users/route.ts",
        tags: ["high-blast-radius"],
      }),
      finding({
        ruleId: "X-003",
        category: "architecture",
        severity: "warning",
        confidence: "confirmed",
        filePath: "src/features/a.ts",
        relatedFiles: ["src/features/b.ts", "src/features/c.ts"],
      }),
      finding({
        ruleId: "TS001",
        category: "typescript",
        severity: "warning",
        confidence: "likely",
        filePath: "src/lib/unsafe.ts",
      }),
    ];

    const raw = calculateHealthScore({
      findings,
      groupedFindings: [],
      context: {
        rootPath: "/repo",
        files: Array.from({ length: 20 }, (_, index) => ({
          filePath: `src/file-${index}.ts`,
          relativePath: `src/file-${index}.ts`,
          source: "export const ok = true;",
        })),
        includeGenerated: false,
        failOnSeverity: "critical",
        enabledRuleIds: [],
        disabledRuleIds: [],
        metadata: {},
      },
    });

    const calibrated = calibrateQualityScore({
      fixtureName: "messy-next-app",
      rawScore: raw.overallScore,
      findings,
      filesScanned: 20,
      parserErrorCount: 0,
      partialParseCount: 0,
      categorySubscores: {
        ...baseSubscores(55),
        architecture: 45,
        typeSafety: 50,
        dataApiQuality: 40,
        testing: 60,
      },
    });

    expect(calibrated.score).toBeGreaterThanOrEqual(35);
    expect(calibrated.score).toBeLessThanOrEqual(65);
    expect(calibrated.status).toBe("needs-improvement");
    expect(calibrated.weakCategories.length).toBeGreaterThanOrEqual(3);
  });
});
