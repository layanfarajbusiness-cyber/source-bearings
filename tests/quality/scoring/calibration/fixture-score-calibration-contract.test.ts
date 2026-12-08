import { describe, expect, test } from "vitest";
import type { Finding } from "@procli/quality/findings/finding.types";
import {
  calibrateQualityScore,
  type FixtureScoreCalibrationInput,
} from "@procli/quality/scoring/calibration/fixture-score-calibration";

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
    line: overrides.line ?? 1,
    column: overrides.column ?? 1,
    title: overrides.title ?? "Test finding",
    message: overrides.message ?? "Test finding message.",
    problem: overrides.problem ?? "Test finding problem.",
    evidence: overrides.evidence ?? ["Evidence exists."],
    recommendation: overrides.recommendation ?? "Review and fix the issue.",
    fingerprint: overrides.fingerprint ?? `${overrides.ruleId ?? "Q-999"}-fingerprint`,
    createdAt: overrides.createdAt ?? "2026-01-01T00:00:00.000Z",
    tags: overrides.tags ?? [],
    relatedFiles: overrides.relatedFiles ?? [],
    ...overrides,
  } as Finding;
}

function input(overrides: Partial<FixtureScoreCalibrationInput> = {}): FixtureScoreCalibrationInput {
  return {
    fixtureName: overrides.fixtureName ?? "custom-fixture",
    rawScore: overrides.rawScore ?? 85,
    findings: overrides.findings ?? [],
    filesScanned: overrides.filesScanned ?? 20,
    parserErrorCount: overrides.parserErrorCount ?? 0,
    partialParseCount: overrides.partialParseCount ?? 0,
    categorySubscores: overrides.categorySubscores ?? {
      architecture: 85,
      typeSafety: 85,
      maintainability: 85,
      testing: 85,
      uiQuality: 85,
      dataApiQuality: 85,
      performance: 85,
      configuration: 85,
    },
  };
}

describe("fixture score calibration contract", () => {
  test("clean app stays in the strong range", () => {
    const result = calibrateQualityScore(
      input({
        fixtureName: "clean-next-app",
        rawScore: 96,
        findings: [],
        filesScanned: 35,
      }),
    );

    expect(result.score).toBeGreaterThanOrEqual(90);
    expect(result.score).toBeLessThanOrEqual(100);
    expect(result.status).toBe("strong");
    expect(result.confidence).toBe("high");
  });

  test("no-tests app is penalized but not destroyed", () => {
    const result = calibrateQualityScore(
      input({
        fixtureName: "no-tests-app",
        rawScore: 88,
        filesScanned: 28,
        findings: [
          finding({
            ruleId: "T-001",
            ruleName: "Missing test coverage",
            category: "testing",
            severity: "warning",
            confidence: "confirmed",
            title: "Project has no meaningful tests",
            filePath: "package.json",
            tags: ["testing"],
          }),
        ],
        categorySubscores: {
          architecture: 86,
          typeSafety: 84,
          maintainability: 82,
          testing: 35,
          uiQuality: 82,
          dataApiQuality: 80,
          performance: 84,
          configuration: 86,
        },
      }),
    );

    expect(result.score).toBeGreaterThanOrEqual(70);
    expect(result.score).toBeLessThanOrEqual(85);
    expect(result.status).toBe("acceptable");
    expect(result.weakCategories).toContain("testing");
  });

  test("messy app lands in a lower range with multiple weak categories", () => {
    const result = calibrateQualityScore(
      input({
        fixtureName: "messy-next-app",
        rawScore: 72,
        filesScanned: 40,
        findings: [
          finding({
            ruleId: "M-001",
            category: "maintainability",
            severity: "warning",
            confidence: "confirmed",
            filePath: "src/app/page.tsx",
            tags: ["maintainability"],
          }),
          finding({
            ruleId: "B-001",
            category: "ui",
            severity: "warning",
            confidence: "confirmed",
            filePath: "src/components/Hero.tsx",
            tags: ["ui"],
          }),
          finding({
            ruleId: "D-007",
            category: "api",
            severity: "critical",
            confidence: "confirmed",
            filePath: "src/app/api/users/route.ts",
            tags: ["api"],
          }),
        ],
        categorySubscores: {
          architecture: 55,
          typeSafety: 70,
          maintainability: 48,
          testing: 50,
          uiQuality: 52,
          dataApiQuality: 45,
          performance: 62,
          configuration: 72,
        },
      }),
    );

    expect(result.score).toBeGreaterThanOrEqual(35);
    expect(result.score).toBeLessThanOrEqual(65);
    expect(result.status).toBe("needs-improvement");
    expect(result.weakCategories.length).toBeGreaterThanOrEqual(3);
  });

  test("broken or partially parsed projects reduce scoring confidence", () => {
    const result = calibrateQualityScore(
      input({
        fixtureName: "broken-syntax-repo",
        rawScore: 78,
        filesScanned: 20,
        parserErrorCount: 5,
        partialParseCount: 4,
        findings: [
          finding({
            ruleId: "PARSER001",
            category: "configuration",
            severity: "warning",
            confidence: "confirmed",
            title: "Some files could not be parsed",
            filePath: "src/broken.ts",
          }),
        ],
      }),
    );

    expect(result.score).toBeGreaterThanOrEqual(45);
    expect(result.score).toBeLessThanOrEqual(75);
    expect(result.confidence).toBe("reduced");
    expect(result.explanations.join(" ")).toMatch(/parse|confidence|partial/i);
  });

  test("confirmed critical findings in high-blast-radius files reduce the score more than isolated warnings", () => {
    const isolatedWarning = calibrateQualityScore(
      input({
        fixtureName: "isolated-warning",
        rawScore: 90,
        findings: [
          finding({
            ruleId: "M-001",
            category: "maintainability",
            severity: "warning",
            confidence: "likely",
            filePath: "src/components/TinyBadge.tsx",
            tags: ["low-blast-radius"],
          }),
        ],
      }),
    );

    const centralCritical = calibrateQualityScore(
      input({
        fixtureName: "central-critical",
        rawScore: 90,
        findings: [
          finding({
            ruleId: "D-007",
            category: "api",
            severity: "critical",
            confidence: "confirmed",
            filePath: "src/app/api/users/route.ts",
            relatedFiles: [
              "src/features/users/service.ts",
              "src/lib/db.ts",
              "src/lib/auth.ts",
            ],
            tags: ["api", "high-blast-radius"],
          }),
        ],
      }),
    );

    expect(centralCritical.score).toBeLessThan(isolatedWarning.score);
    expect(centralCritical.explanations.join(" ")).toMatch(/critical|blast|api|confirmed/i);
  });
});
