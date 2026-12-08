import { describe, expect, test } from "vitest";
import { createEmptyProjectProfile } from "@procli/quality/profiler/project-profile.types";
import { createEmptyQualityReport } from "@procli/quality/quality-result";
import {
  colorForGrade,
  gradeFromScore,
  renderCompactScoreBlock,
  renderGradeExplanation,
  renderScoreBar,
  renderScoreBlock,
  renderScoreSummaryLine,
  renderSubscores,
} from "@procli/quality/renderers/render-score-block";
import type { QualitySubscores } from "@procli/quality/scoring/scoring.types";

const subscores: QualitySubscores = {
  architecture: 80,
  typeSafety: 75,
  maintainability: 45,
  testing: 65,
  uiQuality: 90,
  dataApiQuality: 88,
  performance: 92,
  configuration: 70,
};

function report() {
  const base = createEmptyQualityReport({
    version: "0.1.0",
    scannedAt: "2026-01-01T00:00:00.000Z",
    project: createEmptyProjectProfile("."),
  });

  return {
    ...base,
    summary: {
      ...base.summary,
      overallScore: 72,
      grade: "C" as const,
      warningCount: 2,
      infoCount: 1,
      totalFindings: 3,
      filesScanned: 12,
      subscores,
    },
  };
}

describe("render-score-block", () => {
  test("renders full and compact score blocks", () => {
    const full = renderScoreBlock(report(), { useColor: false });
    const compact = renderCompactScoreBlock(report(), { showCounts: true });

    expect(full).toContain("Overall Score: 72 / 100 [C");
    expect(full).toContain("Issues:");
    expect(full).toContain("Subscores:");
    expect(compact).toContain("72 / 100 [C");
    expect(compact).toContain("3 finding(s)");
  });

  test("renders score bars, summaries, and grade descriptions", () => {
    expect(renderScoreBar(50, 10)).toHaveLength(12);
    expect(renderScoreSummaryLine(report())).toContain("12 file(s) scanned");
    expect(renderGradeExplanation("A")).toContain("A -");
    expect(renderSubscores(subscores)).toContain("Architecture");
  });

  test("normalizes score boundaries and grade colors", () => {
    expect(gradeFromScore(Number.NaN)).toBe("F");
    expect(gradeFromScore(91)).toBe("A");
    expect(gradeFromScore(81)).toBe("B");
    expect(gradeFromScore(66)).toBe("C");
    expect(gradeFromScore(45)).toBe("D");
    expect(colorForGrade("A")).toBe("green");
    expect(colorForGrade("B")).toBe("cyan");
    expect(colorForGrade("C")).toBe("yellow");
    expect(colorForGrade("F")).toBe("red");
  });

  test("throws for unsupported exhaustive grade values", () => {
    const unsupportedGrade = "Z" as never;

    expect(() => colorForGrade(unsupportedGrade)).toThrow(
      "Unsupported quality grade: Z",
    );
  });
});
