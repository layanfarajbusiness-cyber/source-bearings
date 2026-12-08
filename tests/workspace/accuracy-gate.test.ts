import { describe, expect, it } from "vitest";
import { evaluateCorpus } from "@procli/analysis/workspace/accuracy/corpus-eval";
import { GOLDEN_CORPUS } from "./accuracy/golden-corpus";

/**
 * Manifest accuracy gate (§Y). Runs the extractor + pipeline over the labeled
 * golden corpus and asserts the aggregate false-positive and false-negative
 * rates stay under 2%. A regression that fabricates or drops facts fails here.
 *
 * The gate also asserts the corpus is substantial, so the bar cannot be met
 * trivially by an empty or tiny corpus.
 */
const MAX_RATE = 0.02;

function failureDetail(): string {
  const report = evaluateCorpus(GOLDEN_CORPUS);
  return report.scenarios
    .filter((s) => s.detail.length > 0)
    .map((s) => `  [${s.id}] ${s.detail.join(" | ")}`)
    .join("\n");
}

describe("manifest accuracy gate (§Y — < 2% FP/FN)", () => {
  const report = evaluateCorpus(GOLDEN_CORPUS);

  it("evaluates a substantial labeled corpus", () => {
    expect(report.scenarios.length).toBeGreaterThanOrEqual(15);
    expect(report.totalExpected).toBeGreaterThanOrEqual(50);
    expect(report.totalAsserted).toBeGreaterThanOrEqual(50);
  });

  it("keeps the false-positive rate under 2%", () => {
    expect(
      report.falsePositiveRate,
      `false-positive rate ${(report.falsePositiveRate * 100).toFixed(2)}% ` +
        `(${report.totalFalsePositives}/${report.totalAsserted}); offenders:\n${failureDetail()}`,
    ).toBeLessThan(MAX_RATE);
  });

  it("keeps the false-negative rate under 2%", () => {
    expect(
      report.falseNegativeRate,
      `false-negative rate ${(report.falseNegativeRate * 100).toFixed(2)}% ` +
        `(${report.totalFalseNegatives}/${report.totalExpected}); offenders:\n${failureDetail()}`,
    ).toBeLessThan(MAX_RATE);
  });

  it("is deterministic across repeated evaluation", () => {
    const again = evaluateCorpus(GOLDEN_CORPUS);
    expect(again.falsePositiveRate).toBe(report.falsePositiveRate);
    expect(again.falseNegativeRate).toBe(report.falseNegativeRate);
  });
});
