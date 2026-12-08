import { describe, expect, test } from "vitest";
import {
  calculateHealthScore,
  calculateHealthScoreFromFindings,
  createHealthScore,
  createHealthScoreBreakdown,
  createHealthScoreGrade,
  getHealthScoreSummary,
  normalizeHealthScore,
  normalizeHealthScoreBreakdown,
  normalizeHealthScoreInput,
  shouldPassHealthScoreGate,
} from "@procli/quality/scoring/calculate-health-score";
import type { Finding } from "@procli/quality/findings/finding.types";

function createFinding(overrides: Partial<Finding> = {}): Finding {
  return {
    id: overrides.id ?? "B-001:src/components/Hero.tsx:12:5:abc123",
    ruleId: overrides.ruleId ?? "B-001",
    ruleName: overrides.ruleName ?? "Oversized Component",
    category: overrides.category ?? "ui",
    severity: overrides.severity ?? "warning",
    confidence: overrides.confidence ?? "confirmed",
    filePath: overrides.filePath ?? "src/components/Hero.tsx",
    line: overrides.line ?? 12,
    column: overrides.column ?? 5,
    title: overrides.title ?? "Oversized component",
    message: overrides.message ?? "Component is too large.",
    evidence: overrides.evidence ?? [],
    recommendation:
      overrides.recommendation ?? "Split the component into smaller focused components.",
    fingerprint: overrides.fingerprint ?? "fingerprint-1",
    createdAt: overrides.createdAt ?? "2026-01-01T00:00:00.000Z",
    ...overrides,
  } as Finding;
}

describe("calculate-health-score", () => {
  test("returns perfect health score when there are no findings", () => {
    const score = calculateHealthScoreFromFindings([]);

    expect(score.score).toBe(100);
    expect(score.grade).toBe("A");
    expect(score.summary).toContain("No");
    expect(score.breakdown.totalFindings).toBe(0);
    expect(score.breakdown.criticalFindings).toBe(0);
    expect(score.breakdown.warningFindings).toBe(0);
    expect(score.breakdown.infoFindings).toBe(0);
  });

  test("critical findings reduce health score strongly", () => {
    const score = calculateHealthScoreFromFindings([
      createFinding({
        severity: "critical",
        confidence: "confirmed",
        category: "api",
        fingerprint: "critical-1",
      }),
    ]);

    expect(score.score).toBeLessThan(100);
    expect(score.grade).not.toBe("A");
    expect(score.breakdown.criticalFindings).toBe(1);
    expect(score.breakdown.totalPenalty).toBeGreaterThan(0);
  });

  test("warning findings reduce health score less than critical findings", () => {
    const criticalScore = calculateHealthScoreFromFindings([
      createFinding({
        severity: "critical",
        confidence: "confirmed",
        fingerprint: "critical-1",
      }),
    ]);

    const warningScore = calculateHealthScoreFromFindings([
      createFinding({
        severity: "warning",
        confidence: "confirmed",
        fingerprint: "warning-1",
      }),
    ]);

    expect(warningScore.score).toBeGreaterThan(criticalScore.score);
    expect(warningScore.breakdown.warningFindings).toBe(1);
    expect(criticalScore.breakdown.criticalFindings).toBe(1);
  });

  test("info findings have light penalty", () => {
    const score = calculateHealthScoreFromFindings([
      createFinding({
        severity: "info",
        confidence: "confirmed",
        fingerprint: "info-1",
      }),
    ]);

    expect(score.score).toBeGreaterThanOrEqual(90);
    expect(score.breakdown.infoFindings).toBe(1);
  });

  test("confirmed findings have stronger penalty than possible findings", () => {
    const confirmed = calculateHealthScoreFromFindings([
      createFinding({
        severity: "warning",
        confidence: "confirmed",
        fingerprint: "confirmed-1",
      }),
    ]);

    const possible = calculateHealthScoreFromFindings([
      createFinding({
        severity: "warning",
        confidence: "possible",
        fingerprint: "possible-1",
      }),
    ]);

    expect(possible.score).toBeGreaterThanOrEqual(confirmed.score);
    expect(confirmed.breakdown.confirmedFindings).toBe(1);
    expect(possible.breakdown.possibleFindings).toBe(1);
  });

  test("multiple findings accumulate penalty", () => {
    const one = calculateHealthScoreFromFindings([
      createFinding({
        severity: "warning",
        fingerprint: "one",
      }),
    ]);

    const many = calculateHealthScoreFromFindings([
      createFinding({
        severity: "warning",
        fingerprint: "one",
      }),
      createFinding({
        severity: "warning",
        fingerprint: "two",
      }),
      createFinding({
        severity: "info",
        fingerprint: "three",
      }),
    ]);

    expect(many.score).toBeLessThan(one.score);
    expect(many.breakdown.totalFindings).toBe(3);
  });

  test("dedupes findings by fingerprint before scoring", () => {
    const duplicate = createFinding({
      severity: "critical",
      fingerprint: "same",
    });

    const score = calculateHealthScoreFromFindings([duplicate, duplicate]);

    expect(score.breakdown.totalFindings).toBe(1);
    expect(score.breakdown.removedDuplicateFindings).toBe(1);
  });

  test("calculates score from full input object", () => {
    const score = calculateHealthScore({
      findings: [
        createFinding({
          severity: "critical",
          category: "api",
          fingerprint: "critical-api",
        }),
        createFinding({
          severity: "warning",
          category: "ui",
          fingerprint: "warning-ui",
        }),
      ],
      totalFiles: 10,
      scannedFiles: 8,
      erroredFiles: 1,
    });

    expect(score.score).toBeGreaterThanOrEqual(0);
    expect(score.score).toBeLessThan(100);
    expect(score.breakdown.totalFiles).toBe(10);
    expect(score.breakdown.scannedFiles).toBe(8);
    expect(score.breakdown.erroredFiles).toBe(1);
    expect(score.breakdown.byCategory.api).toBe(1);
    expect(score.breakdown.byCategory.ui).toBe(1);
  });

  test("file parse errors reduce score", () => {
    const clean = calculateHealthScore({
      findings: [],
      totalFiles: 10,
      scannedFiles: 10,
      erroredFiles: 0,
    });

    const withErrors = calculateHealthScore({
      findings: [],
      totalFiles: 10,
      scannedFiles: 8,
      erroredFiles: 2,
    });

    expect(withErrors.score).toBeLessThan(clean.score);
    expect(withErrors.breakdown.erroredFiles).toBe(2);
  });

  test("creates health score object", () => {
    const score = createHealthScore({
      score: 82,
      grade: "B",
      summary: "Good project health with some warnings.",
      breakdown: createHealthScoreBreakdown({
        totalFindings: 2,
        warningFindings: 2,
        totalPenalty: 18,
      }),
    });

    expect(score.score).toBe(82);
    expect(score.grade).toBe("B");
    expect(score.summary).toBe("Good project health with some warnings.");
    expect(score.breakdown.totalFindings).toBe(2);
    expect(score.breakdown.warningFindings).toBe(2);
    expect(score.breakdown.totalPenalty).toBe(18);
  });

  test("normalizes health score safely", () => {
    const score = normalizeHealthScore({
      score: 999,
      grade: "Z",
      summary: " ",
      breakdown: createHealthScoreBreakdown({
        totalFindings: -1,
        totalPenalty: -1,
      }),
    });

    expect(score.score).toBe(100);
    expect(score.grade).toBe("A");
    expect(score.summary.length).toBeGreaterThan(0);
    expect(score.breakdown.totalFindings).toBe(0);
    expect(score.breakdown.totalPenalty).toBe(0);
  });

  test("caps score at zero", () => {
    const score = normalizeHealthScore({
      score: -50,
      grade: "F",
      summary: "Bad health.",
      breakdown: createHealthScoreBreakdown({
        totalPenalty: 150,
      }),
    });

    expect(score.score).toBe(0);
    expect(score.grade).toBe("F");
  });

  test("creates health score breakdown", () => {
    const breakdown = createHealthScoreBreakdown({
      totalFiles: 20,
      scannedFiles: 18,
      erroredFiles: 2,
      totalFindings: 6,
      criticalFindings: 1,
      warningFindings: 3,
      infoFindings: 2,
      confirmedFindings: 4,
      likelyFindings: 1,
      possibleFindings: 1,
      removedDuplicateFindings: 2,
      totalPenalty: 35,
      byCategory: {
        api: 2,
        ui: 3,
        structure: 1,
      },
    });

    expect(breakdown.totalFiles).toBe(20);
    expect(breakdown.scannedFiles).toBe(18);
    expect(breakdown.erroredFiles).toBe(2);
    expect(breakdown.totalFindings).toBe(6);
    expect(breakdown.criticalFindings).toBe(1);
    expect(breakdown.warningFindings).toBe(3);
    expect(breakdown.infoFindings).toBe(2);
    expect(breakdown.confirmedFindings).toBe(4);
    expect(breakdown.likelyFindings).toBe(1);
    expect(breakdown.possibleFindings).toBe(1);
    expect(breakdown.removedDuplicateFindings).toBe(2);
    expect(breakdown.totalPenalty).toBe(35);
    expect(breakdown.byCategory.api).toBe(2);
  });

  test("normalizes weak breakdown values", () => {
    const breakdown = normalizeHealthScoreBreakdown({
      totalFiles: -1,
      scannedFiles: -1,
      erroredFiles: -1,
      totalFindings: -1,
      criticalFindings: -1,
      warningFindings: -1,
      infoFindings: -1,
      confirmedFindings: -1,
      likelyFindings: -1,
      possibleFindings: -1,
      removedDuplicateFindings: -1,
      totalPenalty: -1,
      byCategory: {
        api: -1,
        ui: 2,
      },
    });

    expect(breakdown.totalFiles).toBe(0);
    expect(breakdown.scannedFiles).toBe(0);
    expect(breakdown.erroredFiles).toBe(0);
    expect(breakdown.totalFindings).toBe(0);
    expect(breakdown.criticalFindings).toBe(0);
    expect(breakdown.warningFindings).toBe(0);
    expect(breakdown.infoFindings).toBe(0);
    expect(breakdown.confirmedFindings).toBe(0);
    expect(breakdown.likelyFindings).toBe(0);
    expect(breakdown.possibleFindings).toBe(0);
    expect(breakdown.removedDuplicateFindings).toBe(0);
    expect(breakdown.totalPenalty).toBe(0);
    expect(breakdown.byCategory.api).toBe(0);
    expect(breakdown.byCategory.ui).toBe(2);
  });

  test("creates score grade from numeric score", () => {
    expect(createHealthScoreGrade(100)).toBe("A");
    expect(createHealthScoreGrade(90)).toBe("A");
    expect(createHealthScoreGrade(80)).toBe("B");
    expect(createHealthScoreGrade(70)).toBe("C");
    expect(createHealthScoreGrade(60)).toBe("D");
    expect(createHealthScoreGrade(40)).toBe("F");
    expect(createHealthScoreGrade(-1)).toBe("F");
    expect(createHealthScoreGrade(999)).toBe("A");
  });

  test("normalizes health score input", () => {
    const finding = createFinding({
      filePath: "./src\\components\\Hero.tsx",
    });

    const input = normalizeHealthScoreInput({
      findings: [finding],
      totalFiles: -1,
      scannedFiles: -1,
      erroredFiles: -1,
      penaltyWeights: {
        critical: -1,
        warning: -1,
        info: -1,
      },
    });

    expect(input.findings).toHaveLength(1);
    expect(input.findings[0]?.filePath).toBe("src/components/Hero.tsx");
    expect(input.totalFiles).toBe(0);
    expect(input.scannedFiles).toBe(0);
    expect(input.erroredFiles).toBe(0);
    expect(input.penaltyWeights.critical).toBeGreaterThan(0);
    expect(input.penaltyWeights.warning).toBeGreaterThan(0);
    expect(input.penaltyWeights.info).toBeGreaterThan(0);
  });

  test("custom penalty weights affect score", () => {
    const findings = [
      createFinding({
        severity: "warning",
        confidence: "confirmed",
        fingerprint: "warning-1",
      }),
    ];

    const defaultScore = calculateHealthScore({
      findings,
    });

    const strictScore = calculateHealthScore({
      findings,
      penaltyWeights: {
        critical: 50,
        warning: 30,
        info: 5,
      },
    });

    expect(strictScore.score).toBeLessThan(defaultScore.score);
  });

  test("category multipliers can increase penalty for important categories", () => {
    const findings = [
      createFinding({
        severity: "warning",
        category: "api",
        fingerprint: "api-warning",
      }),
    ];

    const normal = calculateHealthScore({
      findings,
    });

    const strictApi = calculateHealthScore({
      findings,
      categoryMultipliers: {
        api: 2,
      },
    });

    expect(strictApi.score).toBeLessThan(normal.score);
  });

  test("unknown severity is treated safely", () => {
    const score = calculateHealthScoreFromFindings([
      createFinding({
        severity: "high" as Finding["severity"],
        fingerprint: "unknown-severity",
      }),
    ]);

    expect(score.score).toBeGreaterThanOrEqual(0);
    expect(score.score).toBeLessThanOrEqual(100);
    expect(score.grade).toMatch(/A|B|C|D|F/);
  });

  test("unknown confidence is treated safely", () => {
    const score = calculateHealthScoreFromFindings([
      createFinding({
        severity: "warning",
        confidence: "certain" as Finding["confidence"],
        fingerprint: "unknown-confidence",
      }),
    ]);

    expect(score.score).toBeGreaterThanOrEqual(0);
    expect(score.score).toBeLessThanOrEqual(100);
    expect(score.breakdown.totalFindings).toBe(1);
  });

  test("gets health score summary", () => {
    const score = calculateHealthScoreFromFindings([
      createFinding({
        severity: "critical",
        category: "api",
        confidence: "confirmed",
        fingerprint: "critical",
      }),
      createFinding({
        severity: "warning",
        category: "ui",
        confidence: "likely",
        fingerprint: "warning",
      }),
    ]);

    const summary = getHealthScoreSummary(score);

    expect(summary.score).toBe(score.score);
    expect(summary.grade).toBe(score.grade);
    expect(summary.totalFindings).toBe(2);
    expect(summary.criticalFindings).toBe(1);
    expect(summary.warningFindings).toBe(1);
    expect(summary.hasCriticalFindings).toBe(true);
    expect(summary.hasBlockingHealthIssues).toBe(true);
  });

  test("summary handles perfect health score", () => {
    const score = calculateHealthScoreFromFindings([]);
    const summary = getHealthScoreSummary(score);

    expect(summary.score).toBe(100);
    expect(summary.grade).toBe("A");
    expect(summary.totalFindings).toBe(0);
    expect(summary.hasCriticalFindings).toBe(false);
    expect(summary.hasBlockingHealthIssues).toBe(false);
  });

  test("health score gate passes above threshold", () => {
    const score = createHealthScore({
      score: 92,
      grade: "A",
      summary: "Healthy.",
      breakdown: createHealthScoreBreakdown({}),
    });

    expect(shouldPassHealthScoreGate(score, 80)).toBe(true);
  });

  test("health score gate fails below threshold", () => {
    const score = createHealthScore({
      score: 72,
      grade: "C",
      summary: "Needs improvement.",
      breakdown: createHealthScoreBreakdown({}),
    });

    expect(shouldPassHealthScoreGate(score, 80)).toBe(false);
  });

  test("health score gate normalizes invalid threshold", () => {
    const score = createHealthScore({
      score: 100,
      grade: "A",
      summary: "Healthy.",
      breakdown: createHealthScoreBreakdown({}),
    });

    expect(shouldPassHealthScoreGate(score, -1)).toBe(true);
    expect(shouldPassHealthScoreGate(score, 999)).toBe(true);
  });

  test("score never goes below zero with many critical findings", () => {
    const findings = Array.from({ length: 50 }, (_, index) =>
      createFinding({
        severity: "critical",
        confidence: "confirmed",
        fingerprint: `critical-${index}`,
      }),
    );

    const score = calculateHealthScoreFromFindings(findings);

    expect(score.score).toBeGreaterThanOrEqual(0);
    expect(score.score).toBeLessThan(35);
    expect(score.grade).toBe("F");
    expect(score.breakdown.totalFindings).toBe(50);
  });

  test("score output is deterministic for same findings", () => {
    const findings = [
      createFinding({
        severity: "critical",
        fingerprint: "critical",
      }),
      createFinding({
        severity: "warning",
        fingerprint: "warning",
      }),
    ];

    const first = calculateHealthScoreFromFindings(findings);
    const second = calculateHealthScoreFromFindings(findings);

    expect(second).toEqual(first);
  });

  test("does not mutate input findings", () => {
    const finding = createFinding({
      filePath: "./src\\components\\Hero.tsx",
      severity: "warning",
    });

    const findings = [finding];

    const score = calculateHealthScoreFromFindings(findings);

    expect(score.breakdown.totalFindings).toBe(1);
    expect(finding.filePath).toBe("./src\\components\\Hero.tsx");
    expect(findings).toEqual([finding]);
  });

  test("handles empty input object safely", () => {
    const score = calculateHealthScore({});

    expect(score.score).toBe(100);
    expect(score.grade).toBe("A");
    expect(score.breakdown.totalFindings).toBe(0);
  });

  test("handles Windows paths in findings", () => {
    const score = calculateHealthScoreFromFindings([
      createFinding({
        filePath: "src\\components\\Hero.tsx",
        fingerprint: "windows-path",
      }),
    ]);

    expect(score.breakdown.totalFindings).toBe(1);
    expect(score.findings[0]?.filePath).toBe("src/components/Hero.tsx");
  });
});