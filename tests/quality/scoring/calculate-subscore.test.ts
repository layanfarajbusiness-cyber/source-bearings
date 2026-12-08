import { describe, expect, test } from "vitest";
import {
  calculateCategorySubscore,
  calculateSubscore,
  calculateSubscores,
  createSubscore,
  createSubscoreBreakdown,
  createSubscoreGrade,
  getSubscoreSummary,
  normalizeSubscore,
  normalizeSubscoreBreakdown,
  normalizeSubscoreInput,
  shouldPassSubscoreGate,
} from "@procli/quality/scoring/calculate-subscore";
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

describe("calculate-subscore", () => {
  test("returns perfect subscore when category has no findings", () => {
    const subscore = calculateCategorySubscore({
      category: "api",
      findings: [],
    });

    expect(subscore.category).toBe("api");
    expect(subscore.score).toBe(100);
    expect(subscore.grade).toBe("A");
    expect(subscore.breakdown.totalFindings).toBe(0);
    expect(subscore.breakdown.totalPenalty).toBe(0);
  });

  test("calculates category subscore from matching findings only", () => {
    const subscore = calculateCategorySubscore({
      category: "api",
      findings: [
        createFinding({
          category: "api",
          severity: "critical",
          fingerprint: "api-critical",
        }),
        createFinding({
          category: "ui",
          severity: "critical",
          fingerprint: "ui-critical",
        }),
      ],
    });

    expect(subscore.category).toBe("api");
    expect(subscore.breakdown.totalFindings).toBe(1);
    expect(subscore.breakdown.criticalFindings).toBe(1);
    expect(subscore.score).toBeLessThan(100);
  });

  test("critical findings reduce subscore more than warnings", () => {
    const critical = calculateCategorySubscore({
      category: "api",
      findings: [
        createFinding({
          category: "api",
          severity: "critical",
          confidence: "confirmed",
          fingerprint: "critical",
        }),
      ],
    });

    const warning = calculateCategorySubscore({
      category: "api",
      findings: [
        createFinding({
          category: "api",
          severity: "warning",
          confidence: "confirmed",
          fingerprint: "warning",
        }),
      ],
    });

    expect(warning.score).toBeGreaterThan(critical.score);
    expect(critical.breakdown.criticalFindings).toBe(1);
    expect(warning.breakdown.warningFindings).toBe(1);
  });

  test("info findings apply light subscore penalty", () => {
    const subscore = calculateCategorySubscore({
      category: "structure",
      findings: [
        createFinding({
          category: "structure",
          severity: "info",
          confidence: "confirmed",
          fingerprint: "info",
        }),
      ],
    });

    expect(subscore.score).toBeGreaterThanOrEqual(90);
    expect(subscore.breakdown.infoFindings).toBe(1);
  });

  test("confirmed findings penalize more than possible findings", () => {
    const confirmed = calculateCategorySubscore({
      category: "ui",
      findings: [
        createFinding({
          category: "ui",
          severity: "warning",
          confidence: "confirmed",
          fingerprint: "confirmed",
        }),
      ],
    });

    const possible = calculateCategorySubscore({
      category: "ui",
      findings: [
        createFinding({
          category: "ui",
          severity: "warning",
          confidence: "possible",
          fingerprint: "possible",
        }),
      ],
    });

    expect(possible.score).toBeGreaterThanOrEqual(confirmed.score);
    expect(confirmed.breakdown.confirmedFindings).toBe(1);
    expect(possible.breakdown.possibleFindings).toBe(1);
  });

  test("calculateSubscore supports explicit findings input", () => {
    const subscore = calculateSubscore({
      name: "API Quality",
      category: "api",
      findings: [
        createFinding({
          category: "api",
          severity: "critical",
          fingerprint: "api-critical",
        }),
      ],
      totalFiles: 5,
      scannedFiles: 4,
      erroredFiles: 1,
    });

    expect(subscore.name).toBe("API Quality");
    expect(subscore.category).toBe("api");
    expect(subscore.breakdown.totalFiles).toBe(5);
    expect(subscore.breakdown.scannedFiles).toBe(4);
    expect(subscore.breakdown.erroredFiles).toBe(1);
    expect(subscore.score).toBeLessThan(100);
  });

  test("file errors reduce subscore", () => {
    const clean = calculateSubscore({
      name: "TypeScript",
      category: "typescript",
      findings: [],
      totalFiles: 10,
      scannedFiles: 10,
      erroredFiles: 0,
    });

    const withErrors = calculateSubscore({
      name: "TypeScript",
      category: "typescript",
      findings: [],
      totalFiles: 10,
      scannedFiles: 8,
      erroredFiles: 2,
    });

    expect(withErrors.score).toBeLessThan(clean.score);
    expect(withErrors.breakdown.erroredFiles).toBe(2);
  });

  test("calculateSubscores creates one subscore per requested category", () => {
    const subscores = calculateSubscores({
      categories: ["api", "ui", "typescript"],
      findings: [
        createFinding({
          category: "api",
          severity: "critical",
          fingerprint: "api-critical",
        }),
        createFinding({
          category: "ui",
          severity: "warning",
          fingerprint: "ui-warning",
        }),
      ],
    });

    expect(subscores.map((subscore) => subscore.category)).toEqual([
      "api",
      "ui",
      "typescript",
    ]);
    expect(subscores.find((subscore) => subscore.category === "api")?.score).toBeLessThan(
      100,
    );
    expect(subscores.find((subscore) => subscore.category === "ui")?.score).toBeLessThan(
      100,
    );
    expect(subscores.find((subscore) => subscore.category === "typescript")?.score).toBe(
      100,
    );
  });

  test("calculateSubscores can infer categories from findings", () => {
    const subscores = calculateSubscores({
      findings: [
        createFinding({
          category: "api",
          fingerprint: "api",
        }),
        createFinding({
          category: "ui",
          fingerprint: "ui",
        }),
      ],
    });

    expect(subscores.map((subscore) => subscore.category).sort()).toEqual([
      "api",
      "ui",
    ]);
  });

  test("dedupes duplicate findings before subscore calculation", () => {
    const duplicate = createFinding({
      category: "api",
      severity: "critical",
      fingerprint: "same",
    });

    const subscore = calculateCategorySubscore({
      category: "api",
      findings: [duplicate, duplicate],
    });

    expect(subscore.breakdown.totalFindings).toBe(1);
    expect(subscore.breakdown.removedDuplicateFindings).toBe(1);
  });

  test("creates subscore object", () => {
    const subscore = createSubscore({
      name: "API Quality",
      category: "api",
      score: 82,
      grade: "B",
      summary: "API quality is good with some warnings.",
      breakdown: createSubscoreBreakdown({
        totalFindings: 2,
        warningFindings: 2,
        totalPenalty: 18,
      }),
    });

    expect(subscore.name).toBe("API Quality");
    expect(subscore.category).toBe("api");
    expect(subscore.score).toBe(82);
    expect(subscore.grade).toBe("B");
    expect(subscore.summary).toBe("API quality is good with some warnings.");
    expect(subscore.breakdown.totalFindings).toBe(2);
  });

  test("normalizes subscore safely", () => {
    const subscore = normalizeSubscore({
      name: " ",
      category: " ",
      score: 999,
      grade: "Z",
      summary: " ",
      breakdown: createSubscoreBreakdown({
        totalFindings: -1,
        totalPenalty: -1,
      }),
    });

    expect(subscore.name).toBe("Quality");
    expect(subscore.category).toBe("general");
    expect(subscore.score).toBe(100);
    expect(subscore.grade).toBe("A");
    expect(subscore.summary.length).toBeGreaterThan(0);
    expect(subscore.breakdown.totalFindings).toBe(0);
  });

  test("caps subscore at zero", () => {
    const subscore = normalizeSubscore({
      name: "API",
      category: "api",
      score: -25,
      grade: "F",
      summary: "Needs work.",
      breakdown: createSubscoreBreakdown({
        totalPenalty: 125,
      }),
    });

    expect(subscore.score).toBe(0);
    expect(subscore.grade).toBe("F");
  });

  test("creates subscore breakdown", () => {
    const breakdown = createSubscoreBreakdown({
      totalFiles: 12,
      scannedFiles: 10,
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
    });

    expect(breakdown.totalFiles).toBe(12);
    expect(breakdown.scannedFiles).toBe(10);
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
  });

  test("normalizes weak subscore breakdown values", () => {
    const breakdown = normalizeSubscoreBreakdown({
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
  });

  test("creates subscore grade from numeric score", () => {
    expect(createSubscoreGrade(100)).toBe("A");
    expect(createSubscoreGrade(90)).toBe("A");
    expect(createSubscoreGrade(80)).toBe("B");
    expect(createSubscoreGrade(70)).toBe("C");
    expect(createSubscoreGrade(60)).toBe("D");
    expect(createSubscoreGrade(40)).toBe("F");
    expect(createSubscoreGrade(-1)).toBe("F");
    expect(createSubscoreGrade(999)).toBe("A");
  });

  test("normalizes subscore input", () => {
    const finding = createFinding({
      category: " api ",
      filePath: "./src\\app\\api\\users\\route.ts",
    });

    const input = normalizeSubscoreInput({
      name: " API Quality ",
      category: " api ",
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

    expect(input.name).toBe("API Quality");
    expect(input.category).toBe("api");
    expect(input.findings).toHaveLength(1);
    expect(input.findings[0]?.filePath).toBe("src/app/api/users/route.ts");
    expect(input.totalFiles).toBe(0);
    expect(input.scannedFiles).toBe(0);
    expect(input.erroredFiles).toBe(0);
    expect(input.penaltyWeights.critical).toBeGreaterThan(0);
    expect(input.penaltyWeights.warning).toBeGreaterThan(0);
    expect(input.penaltyWeights.info).toBeGreaterThan(0);
  });

  test("custom penalty weights affect subscore", () => {
    const findings = [
      createFinding({
        category: "ui",
        severity: "warning",
        confidence: "confirmed",
        fingerprint: "warning",
      }),
    ];

    const normal = calculateCategorySubscore({
      category: "ui",
      findings,
    });

    const strict = calculateCategorySubscore({
      category: "ui",
      findings,
      penaltyWeights: {
        critical: 50,
        warning: 30,
        info: 5,
      },
    });

    expect(strict.score).toBeLessThan(normal.score);
  });

  test("unknown severity is treated safely", () => {
    const subscore = calculateCategorySubscore({
      category: "api",
      findings: [
        createFinding({
          category: "api",
          severity: "high" as Finding["severity"],
          fingerprint: "unknown-severity",
        }),
      ],
    });

    expect(subscore.score).toBeGreaterThanOrEqual(0);
    expect(subscore.score).toBeLessThanOrEqual(100);
    expect(subscore.grade).toMatch(/A|B|C|D|F/);
  });

  test("unknown confidence is treated safely", () => {
    const subscore = calculateCategorySubscore({
      category: "api",
      findings: [
        createFinding({
          category: "api",
          severity: "warning",
          confidence: "certain" as Finding["confidence"],
          fingerprint: "unknown-confidence",
        }),
      ],
    });

    expect(subscore.score).toBeGreaterThanOrEqual(0);
    expect(subscore.score).toBeLessThanOrEqual(100);
    expect(subscore.breakdown.totalFindings).toBe(1);
  });

  test("gets subscore summary", () => {
    const subscore = calculateCategorySubscore({
      category: "api",
      findings: [
        createFinding({
          category: "api",
          severity: "critical",
          confidence: "confirmed",
          fingerprint: "critical",
        }),
        createFinding({
          category: "api",
          severity: "warning",
          confidence: "likely",
          fingerprint: "warning",
        }),
      ],
    });

    const summary = getSubscoreSummary(subscore);

    expect(summary.name).toBe(subscore.name);
    expect(summary.category).toBe("api");
    expect(summary.score).toBe(subscore.score);
    expect(summary.grade).toBe(subscore.grade);
    expect(summary.totalFindings).toBe(2);
    expect(summary.criticalFindings).toBe(1);
    expect(summary.warningFindings).toBe(1);
    expect(summary.hasCriticalFindings).toBe(true);
    expect(summary.hasBlockingIssues).toBe(true);
  });

  test("summary handles perfect subscore", () => {
    const subscore = calculateCategorySubscore({
      category: "api",
      findings: [],
    });

    const summary = getSubscoreSummary(subscore);

    expect(summary.score).toBe(100);
    expect(summary.grade).toBe("A");
    expect(summary.totalFindings).toBe(0);
    expect(summary.hasCriticalFindings).toBe(false);
    expect(summary.hasBlockingIssues).toBe(false);
  });

  test("subscore gate passes above threshold", () => {
    const subscore = createSubscore({
      name: "API",
      category: "api",
      score: 92,
      grade: "A",
      summary: "Healthy.",
      breakdown: createSubscoreBreakdown({}),
    });

    expect(shouldPassSubscoreGate(subscore, 80)).toBe(true);
  });

  test("subscore gate fails below threshold", () => {
    const subscore = createSubscore({
      name: "API",
      category: "api",
      score: 72,
      grade: "C",
      summary: "Needs improvement.",
      breakdown: createSubscoreBreakdown({}),
    });

    expect(shouldPassSubscoreGate(subscore, 80)).toBe(false);
  });

  test("subscore gate normalizes invalid threshold", () => {
    const subscore = createSubscore({
      name: "API",
      category: "api",
      score: 100,
      grade: "A",
      summary: "Healthy.",
      breakdown: createSubscoreBreakdown({}),
    });

    expect(shouldPassSubscoreGate(subscore, -1)).toBe(true);
    expect(shouldPassSubscoreGate(subscore, 999)).toBe(true);
  });

  test("subscore never goes below zero with many critical findings", () => {
    const findings = Array.from({ length: 50 }, (_, index) =>
      createFinding({
        category: "api",
        severity: "critical",
        confidence: "confirmed",
        fingerprint: `critical-${index}`,
      }),
    );

    const subscore = calculateCategorySubscore({
      category: "api",
      findings,
    });

    expect(subscore.score).toBe(0);
    expect(subscore.grade).toBe("F");
    expect(subscore.breakdown.totalFindings).toBe(50);
  });

  test("subscore output is deterministic for same findings", () => {
    const findings = [
      createFinding({
        category: "api",
        severity: "critical",
        fingerprint: "critical",
      }),
      createFinding({
        category: "api",
        severity: "warning",
        fingerprint: "warning",
      }),
    ];

    const first = calculateCategorySubscore({
      category: "api",
      findings,
    });

    const second = calculateCategorySubscore({
      category: "api",
      findings,
    });

    expect(second).toEqual(first);
  });

  test("does not mutate input findings", () => {
    const finding = createFinding({
      category: "api",
      filePath: "./src\\app\\api\\users\\route.ts",
      severity: "warning",
    });

    const findings = [finding];

    const subscore = calculateCategorySubscore({
      category: "api",
      findings,
    });

    expect(subscore.breakdown.totalFindings).toBe(1);
    expect(finding.filePath).toBe("./src\\app\\api\\users\\route.ts");
    expect(findings).toEqual([finding]);
  });

  test("handles empty input safely", () => {
    const subscore = calculateSubscore({});

    expect(subscore.name).toBe("Quality");
    expect(subscore.category).toBe("general");
    expect(subscore.score).toBe(100);
    expect(subscore.grade).toBe("A");
    expect(subscore.breakdown.totalFindings).toBe(0);
  });

  test("handles Windows paths in findings", () => {
    const subscore = calculateCategorySubscore({
      category: "ui",
      findings: [
        createFinding({
          category: "ui",
          filePath: "src\\components\\Hero.tsx",
          fingerprint: "windows-path",
        }),
      ],
    });

    expect(subscore.breakdown.totalFindings).toBe(1);
    expect(subscore.findings[0]?.filePath).toBe("src/components/Hero.tsx");
  });
});