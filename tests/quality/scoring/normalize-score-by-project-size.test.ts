import { describe, expect, test } from "vitest";
import {
  calculateProjectSizeFactor,
  createProjectSizeProfile,
  getProjectSizeBand,
  normalizePenaltyByProjectSize,
  normalizeScoreByProjectSize,
  normalizeProjectSizeInput,
  normalizeProjectSizeProfile,
  shouldApplyProjectSizeNormalization,
} from "@procli/quality/scoring/normalize-score-by-project-size";

describe("normalize-score-by-project-size", () => {
  test("does not change score when project size normalization is disabled", () => {
    const result = normalizeScoreByProjectSize({
      score: 80,
      totalFiles: 100,
      totalLines: 10000,
      enabled: false,
    });

    expect(result.score).toBe(80);
    expect(result.adjustedScore).toBe(80);
    expect(result.applied).toBe(false);
  });

  test("keeps perfect score unchanged", () => {
    const result = normalizeScoreByProjectSize({
      score: 100,
      totalFiles: 500,
      totalLines: 50000,
    });

    expect(result.score).toBe(100);
    expect(result.adjustedScore).toBe(100);
    expect(result.applied).toBe(true);
  });

  test("keeps zero score unchanged", () => {
    const result = normalizeScoreByProjectSize({
      score: 0,
      totalFiles: 500,
      totalLines: 50000,
    });

    expect(result.score).toBe(0);
    expect(result.adjustedScore).toBe(0);
    expect(result.applied).toBe(true);
  });

  test("applies lighter penalty for larger projects", () => {
    const small = normalizeScoreByProjectSize({
      score: 80,
      totalFiles: 10,
      totalLines: 500,
    });

    const large = normalizeScoreByProjectSize({
      score: 80,
      totalFiles: 1000,
      totalLines: 100000,
    });

    expect(large.adjustedScore).toBeGreaterThanOrEqual(small.adjustedScore);
    expect(large.profile.sizeBand).toMatch(/large|enterprise/);
  });

  test("does not inflate score above 100", () => {
    const result = normalizeScoreByProjectSize({
      score: 99,
      totalFiles: 2000,
      totalLines: 200000,
      maxAdjustment: 20,
    });

    expect(result.adjustedScore).toBeLessThanOrEqual(100);
  });

  test("does not reduce score below 0", () => {
    const result = normalizeScoreByProjectSize({
      score: -10,
      totalFiles: 1,
      totalLines: 1,
    });

    expect(result.score).toBe(0);
    expect(result.adjustedScore).toBeGreaterThanOrEqual(0);
  });

  test("normalizes score above 100 before adjustment", () => {
    const result = normalizeScoreByProjectSize({
      score: 150,
      totalFiles: 20,
      totalLines: 1000,
    });

    expect(result.score).toBe(100);
    expect(result.adjustedScore).toBe(100);
  });

  test("normalizes NaN score safely", () => {
    const result = normalizeScoreByProjectSize({
      score: Number.NaN,
      totalFiles: 20,
      totalLines: 1000,
    });

    expect(result.score).toBe(0);
    expect(result.adjustedScore).toBe(0);
  });

  test("creates project size profile for tiny project", () => {
    const profile = createProjectSizeProfile({
      totalFiles: 3,
      totalLines: 120,
      totalBytes: 5000,
    });

    expect(profile.totalFiles).toBe(3);
    expect(profile.totalLines).toBe(120);
    expect(profile.totalBytes).toBe(5000);
    expect(profile.sizeBand).toBe("tiny");
    expect(profile.sizeFactor).toBeGreaterThan(0);
  });

  test("creates project size profile for small project", () => {
    const profile = createProjectSizeProfile({
      totalFiles: 25,
      totalLines: 1500,
    });

    expect(profile.sizeBand).toBe("small");
    expect(profile.sizeFactor).toBeGreaterThan(0);
  });

  test("creates project size profile for medium project", () => {
    const profile = createProjectSizeProfile({
      totalFiles: 120,
      totalLines: 10000,
    });

    expect(profile.sizeBand).toBe("medium");
    expect(profile.sizeFactor).toBeGreaterThan(0);
  });

  test("creates project size profile for large project", () => {
    const profile = createProjectSizeProfile({
      totalFiles: 700,
      totalLines: 60000,
    });

    expect(profile.sizeBand).toBe("large");
    expect(profile.sizeFactor).toBeGreaterThan(0);
  });

  test("creates project size profile for enterprise project", () => {
    const profile = createProjectSizeProfile({
      totalFiles: 2500,
      totalLines: 250000,
    });

    expect(profile.sizeBand).toBe("enterprise");
    expect(profile.sizeFactor).toBeGreaterThan(0);
  });

  test("gets project size bands from file and line counts", () => {
    expect(getProjectSizeBand({ totalFiles: 3, totalLines: 100 })).toBe("tiny");
    expect(getProjectSizeBand({ totalFiles: 25, totalLines: 1000 })).toBe("small");
    expect(getProjectSizeBand({ totalFiles: 150, totalLines: 10000 })).toBe("medium");
    expect(getProjectSizeBand({ totalFiles: 700, totalLines: 50000 })).toBe("large");
    expect(getProjectSizeBand({ totalFiles: 2000, totalLines: 200000 })).toBe(
      "enterprise",
    );
  });

  test("line count can move project into larger band", () => {
    expect(getProjectSizeBand({ totalFiles: 10, totalLines: 100000 })).toMatch(
      /large|enterprise/,
    );
  });

  test("file count can move project into larger band", () => {
    expect(getProjectSizeBand({ totalFiles: 1000, totalLines: 1000 })).toMatch(
      /large|enterprise/,
    );
  });

  test("calculates project size factor", () => {
    const tiny = calculateProjectSizeFactor({
      totalFiles: 3,
      totalLines: 100,
    });

    const medium = calculateProjectSizeFactor({
      totalFiles: 150,
      totalLines: 10000,
    });

    const enterprise = calculateProjectSizeFactor({
      totalFiles: 2000,
      totalLines: 200000,
    });

    expect(tiny).toBeGreaterThan(0);
    expect(medium).toBeGreaterThanOrEqual(tiny);
    expect(enterprise).toBeGreaterThanOrEqual(medium);
  });

  test("normalizes penalty down for larger projects", () => {
    const smallPenalty = normalizePenaltyByProjectSize({
      penalty: 20,
      totalFiles: 10,
      totalLines: 500,
    });

    const largePenalty = normalizePenaltyByProjectSize({
      penalty: 20,
      totalFiles: 1000,
      totalLines: 100000,
    });

    expect(largePenalty.adjustedPenalty).toBeLessThanOrEqual(
      smallPenalty.adjustedPenalty,
    );
    expect(largePenalty.originalPenalty).toBe(20);
  });

  test("does not make adjusted penalty negative", () => {
    const result = normalizePenaltyByProjectSize({
      penalty: -10,
      totalFiles: 100,
      totalLines: 10000,
    });

    expect(result.originalPenalty).toBe(0);
    expect(result.adjustedPenalty).toBe(0);
  });

  test("normalizes penalty above 100 safely", () => {
    const result = normalizePenaltyByProjectSize({
      penalty: 150,
      totalFiles: 100,
      totalLines: 10000,
    });

    expect(result.originalPenalty).toBe(100);
    expect(result.adjustedPenalty).toBeLessThanOrEqual(100);
  });

  test("respects minimum penalty floor", () => {
    const result = normalizePenaltyByProjectSize({
      penalty: 50,
      totalFiles: 5000,
      totalLines: 500000,
      minimumPenaltyRatio: 0.5,
    });

    expect(result.adjustedPenalty).toBeGreaterThanOrEqual(25);
  });

  test("respects maximum adjustment", () => {
    const result = normalizeScoreByProjectSize({
      score: 50,
      totalFiles: 5000,
      totalLines: 500000,
      maxAdjustment: 5,
    });

    expect(result.adjustedScore - result.score).toBeLessThanOrEqual(5);
  });

  test("normalizes project size input", () => {
    const input = normalizeProjectSizeInput({
      score: 85,
      totalFiles: -1,
      scannedFiles: -1,
      totalLines: -1,
      totalBytes: -1,
      enabled: true,
      maxAdjustment: -1,
      minimumPenaltyRatio: -1,
    });

    expect(input.score).toBe(85);
    expect(input.totalFiles).toBe(0);
    expect(input.scannedFiles).toBe(0);
    expect(input.totalLines).toBe(0);
    expect(input.totalBytes).toBe(0);
    expect(input.enabled).toBe(true);
    expect(input.maxAdjustment).toBeGreaterThanOrEqual(0);
    expect(input.minimumPenaltyRatio).toBeGreaterThanOrEqual(0);
  });

  test("normalizes invalid project size input safely", () => {
    const input = normalizeProjectSizeInput({
      score: Number.NaN,
      totalFiles: Number.NaN,
      scannedFiles: Number.NaN,
      totalLines: Number.NaN,
      totalBytes: Number.NaN,
      enabled: undefined,
    });

    expect(input.score).toBe(0);
    expect(input.totalFiles).toBe(0);
    expect(input.scannedFiles).toBe(0);
    expect(input.totalLines).toBe(0);
    expect(input.totalBytes).toBe(0);
    expect(input.enabled).toBe(true);
  });

  test("normalizes project size profile", () => {
    const profile = normalizeProjectSizeProfile({
      totalFiles: -1,
      scannedFiles: -1,
      totalLines: -1,
      totalBytes: -1,
      sizeBand: "bad-band",
      sizeFactor: -1,
    });

    expect(profile.totalFiles).toBe(0);
    expect(profile.scannedFiles).toBe(0);
    expect(profile.totalLines).toBe(0);
    expect(profile.totalBytes).toBe(0);
    expect(profile.sizeBand).toBe("tiny");
    expect(profile.sizeFactor).toBeGreaterThan(0);
  });

  test("normalizes profile with valid band", () => {
    const profile = normalizeProjectSizeProfile({
      totalFiles: 100,
      scannedFiles: 80,
      totalLines: 10000,
      totalBytes: 200000,
      sizeBand: "medium",
      sizeFactor: 1.2,
    });

    expect(profile.totalFiles).toBe(100);
    expect(profile.scannedFiles).toBe(80);
    expect(profile.totalLines).toBe(10000);
    expect(profile.totalBytes).toBe(200000);
    expect(profile.sizeBand).toBe("medium");
    expect(profile.sizeFactor).toBe(1.2);
  });

  test("should apply normalization when enabled and project has measurable size", () => {
    expect(
      shouldApplyProjectSizeNormalization({
        enabled: true,
        totalFiles: 10,
        totalLines: 500,
      }),
    ).toBe(true);
  });

  test("should not apply normalization when disabled", () => {
    expect(
      shouldApplyProjectSizeNormalization({
        enabled: false,
        totalFiles: 10,
        totalLines: 500,
      }),
    ).toBe(false);
  });

  test("should not apply normalization when project has no measurable size", () => {
    expect(
      shouldApplyProjectSizeNormalization({
        enabled: true,
        totalFiles: 0,
        totalLines: 0,
      }),
    ).toBe(false);
  });

  test("uses scanned files when total files is missing", () => {
    const profile = createProjectSizeProfile({
      totalFiles: 0,
      scannedFiles: 50,
      totalLines: 3000,
    });

    expect(profile.totalFiles).toBe(0);
    expect(profile.scannedFiles).toBe(50);
    expect(profile.sizeBand).toMatch(/small|medium/);
  });

  test("normalization output includes explanation", () => {
    const result = normalizeScoreByProjectSize({
      score: 80,
      totalFiles: 1000,
      totalLines: 100000,
    });

    expect(result.reason.length).toBeGreaterThan(0);
    expect(result.profile.sizeBand.length).toBeGreaterThan(0);
  });

  test("normalization output is deterministic for same input", () => {
    const first = normalizeScoreByProjectSize({
      score: 80,
      totalFiles: 500,
      totalLines: 50000,
      totalBytes: 1000000,
    });

    const second = normalizeScoreByProjectSize({
      score: 80,
      totalFiles: 500,
      totalLines: 50000,
      totalBytes: 1000000,
    });

    expect(second).toEqual(first);
  });

  test("does not mutate input object", () => {
    const input = {
      score: 80,
      totalFiles: 100,
      scannedFiles: 90,
      totalLines: 10000,
      totalBytes: 250000,
    };

    const result = normalizeScoreByProjectSize(input);

    expect(result.adjustedScore).toBeGreaterThanOrEqual(0);
    expect(input).toEqual({
      score: 80,
      totalFiles: 100,
      scannedFiles: 90,
      totalLines: 10000,
      totalBytes: 250000,
    });
  });
});