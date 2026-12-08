import { describe, expect, it } from "vitest";
import { calculateHealthScoreFromFindings } from "@procli/quality/scoring/calculate-health-score";

function finding(index: number, overrides: Record<string, unknown> = {}) {
  return {
    ruleId: "E-013",
    ruleName: "Public function is missing explicit types",
    category: "typescript",
    severity: "warning",
    confidence: "confirmed",
    filePath: `src/module-${index}.ts`,
    line: 1,
    column: 1,
    title: "Public function is missing explicit types",
    message: "Missing explicit type.",
    problem: "Missing explicit type.",
    recommendation: "Add explicit types.",
    evidence: ["Exported function has inferred public contract."],
    impactAreas: ["maintainability"],
    ...overrides,
  } as any;
}

describe("grouped category subscores", () => {
  it("does not mechanically collapse a category from repeated same-rule findings", () => {
    const findings = Array.from({ length: 300 }, (_, index) =>
      finding(index, {
        ruleId: "E-013",
        category: "typescript",
        title: "Public function is missing explicit types",
      }),
    );

    const score = calculateHealthScoreFromFindings(findings, {
      scannedFiles: 500,
      totalFiles: 500,
    });

    expect(score.subscores.typeSafety).toBeGreaterThan(30);
    expect(score.subscores.typeSafety).toBeLessThan(100);
    expect(score.subscores.configuration).toBe(100);
  });

  it("maps cross-file findings into architecture subscore", () => {
    const score = calculateHealthScoreFromFindings([
      finding(1, {
        ruleId: "X-003",
        category: "crossFile",
        severity: "warning",
        confidence: "confirmed",
        title: "Circular dependency detected",
      }),
    ], {
      scannedFiles: 100,
      totalFiles: 100,
    });

    expect(score.subscores.architecture).toBeLessThan(100);
    expect(score.subscores.typeSafety).toBe(100);
  });

  it("keeps clean categories at 100", () => {
    const score = calculateHealthScoreFromFindings([
      finding(1, {
        ruleId: "T-001",
        category: "testing",
        title: "Production source file is missing test coverage",
      }),
    ], {
      scannedFiles: 100,
      totalFiles: 100,
    });

    expect(score.subscores.testing).toBeLessThan(100);
    expect(score.subscores.configuration).toBe(100);
    expect(score.subscores.uiQuality).toBe(100);
  });
});
