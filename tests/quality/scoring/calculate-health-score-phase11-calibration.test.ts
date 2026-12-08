import { describe, expect, it } from "vitest";
import { calculateHealthScoreFromFindings } from "@procli/quality/scoring/calculate-health-score";

function finding(index: number, overrides: Record<string, unknown> = {}) {
  return {
    ruleId: "T-001",
    ruleName: "Production source file is missing test coverage",
    category: "testing",
    severity: "warning",
    confidence: "confirmed",
    filePath: `src/module-${index}.ts`,
    line: 1,
    column: 1,
    title: "Production source file is missing test coverage",
    message: "Missing test coverage.",
    problem: "Missing test coverage.",
    recommendation: "Add a focused test.",
    evidence: ["No matching test file found."],
    impactAreas: ["reliability"],
    ...overrides,
  } as any;
}

describe("Phase 11 health score calibration", () => {
  it("does not collapse to zero from repeated same-rule warning findings", () => {
    const findings = Array.from({ length: 200 }, (_, index) =>
      finding(index, {
        ruleId: "T-001",
        category: "testing",
        title: "Production source file is missing test coverage",
      }),
    );

    const score = calculateHealthScoreFromFindings(findings, {
      scannedFiles: 500,
      totalFiles: 500,
    });

    expect(score.score).toBeGreaterThan(20);
    expect(score.score).toBeLessThan(90);
  });

  it("still strongly penalizes confirmed critical grouped issues", () => {
    const findings = Array.from({ length: 20 }, (_, index) =>
      finding(index, {
        ruleId: "X-003",
        category: "architecture",
        severity: "critical",
        confidence: "confirmed",
        title: "Circular dependency detected",
      }),
    );

    const score = calculateHealthScoreFromFindings(findings, {
      scannedFiles: 200,
      totalFiles: 200,
    });

    expect(score.score).toBeLessThan(70);
  });


  it("critical findings are not softened by grouped warning dampening", () => {
    const findings = Array.from({ length: 50 }, (_, index) =>
      finding(index, {
        ruleId: "X-999",
        category: "architecture",
        severity: "critical",
        confidence: "confirmed",
        title: "Critical architecture failure",
      }),
    );

    const score = calculateHealthScoreFromFindings(findings, {
      scannedFiles: 500,
      totalFiles: 500,
    });

    expect(score.score).toBeLessThanOrEqual(20);
    expect(score.grade).toBe("F");
  });

  it("gives clean projects a perfect score", () => {
    const score = calculateHealthScoreFromFindings([], {
      scannedFiles: 50,
      totalFiles: 50,
    });

    expect(score.score).toBe(100);
    expect(score.grade).toBe("A");
  });
});
