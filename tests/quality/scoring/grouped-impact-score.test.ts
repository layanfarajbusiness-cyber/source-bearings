import { describe, expect, it } from "vitest";
import {
  blendScores,
  calculateCategoryScoreFromPenalty,
  calculateGroupedImpactPenalty,
  getAffectedFileWeight,
  getRelatedFindingWeight,
  scoreFromPenalty,
} from "@procli/quality/scoring/grouped-impact-score";

describe("grouped impact score", () => {
  it("uses diminishing returns for affected files", () => {
    expect(getAffectedFileWeight(1)).toBe(1);
    expect(getAffectedFileWeight(4)).toBe(3);
    expect(getAffectedFileWeight(16)).toBe(5);
  });

  it("uses diminishing returns for repeated related findings", () => {
    expect(getRelatedFindingWeight(1)).toBe(1);
    expect(getRelatedFindingWeight(8)).toBe(4);
    expect(getRelatedFindingWeight(64)).toBe(7);
  });

  it("does not linearly punish repeated findings", () => {
    const small = calculateGroupedImpactPenalty({
      severity: "warning",
      confidence: "confirmed",
      affectedFileCount: 1,
      relatedFindingCount: 1,
    });

    const repeated = calculateGroupedImpactPenalty({
      severity: "warning",
      confidence: "confirmed",
      affectedFileCount: 1,
      relatedFindingCount: 100,
    });

    expect(repeated).toBeGreaterThan(small);
    expect(repeated).toBeLessThan(small * 20);
  });

  it("keeps score bounded between 0 and 100", () => {
    expect(scoreFromPenalty(-100)).toBe(100);
    expect(scoreFromPenalty(0)).toBe(100);
    expect(scoreFromPenalty(35)).toBe(65);
    expect(scoreFromPenalty(500)).toBe(0);
  });

  it("caps per-category penalty so one category cannot destroy the whole score", () => {
    expect(calculateCategoryScoreFromPenalty(0)).toBe(100);
    expect(calculateCategoryScoreFromPenalty(25)).toBe(90);
    expect(calculateCategoryScoreFromPenalty(100)).toBe(80);
    expect(calculateCategoryScoreFromPenalty(1000)).toBe(37);
  });

  it("blends old density score and grouped score conservatively", () => {
    expect(blendScores({ densityScore: 10, groupedScore: 70 })).toBe(55);
    expect(blendScores({ densityScore: 50, groupedScore: 70 })).toBe(65);
    expect(blendScores({ densityScore: 100, groupedScore: 100 })).toBe(100);
  });
});
