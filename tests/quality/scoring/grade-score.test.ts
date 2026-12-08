import { describe, expect, test } from "vitest";
import {
  compareGrades,
  createGradeResult,
  getGradeBand,
  getGradeDescription,
  getGradeRank,
  gradeScore,
  isPassingGrade,
  normalizeGradeInput,
  normalizeGradeResult,
  sortGrades,
} from "@procli/quality/scoring/grade-score";

describe("grade-score", () => {
  test("grades excellent scores as A", () => {
    expect(gradeScore(100).grade).toBe("A");
    expect(gradeScore(95).grade).toBe("A");
    expect(gradeScore(90).grade).toBe("A");
  });

  test("grades good scores as B", () => {
    expect(gradeScore(89).grade).toBe("B");
    expect(gradeScore(85).grade).toBe("B");
    expect(gradeScore(80).grade).toBe("B");
  });

  test("grades acceptable scores as C", () => {
    expect(gradeScore(79).grade).toBe("C");
    expect(gradeScore(75).grade).toBe("C");
    expect(gradeScore(70).grade).toBe("C");
  });

  test("grades weak scores as D", () => {
    expect(gradeScore(69).grade).toBe("D");
    expect(gradeScore(65).grade).toBe("D");
    expect(gradeScore(60).grade).toBe("D");
  });

  test("grades failing scores as F", () => {
    expect(gradeScore(59).grade).toBe("F");
    expect(gradeScore(40).grade).toBe("F");
    expect(gradeScore(0).grade).toBe("F");
  });

  test("normalizes score above 100", () => {
    const result = gradeScore(999);

    expect(result.score).toBe(100);
    expect(result.grade).toBe("A");
  });

  test("normalizes score below 0", () => {
    const result = gradeScore(-50);

    expect(result.score).toBe(0);
    expect(result.grade).toBe("F");
  });

  test("normalizes decimal scores", () => {
    expect(gradeScore(89.9).grade).toBe("B");
    expect(gradeScore(90.1).grade).toBe("A");
    expect(gradeScore(79.5).grade).toBe("C");
  });

  test("handles NaN and infinity safely", () => {
    expect(gradeScore(Number.NaN).score).toBe(0);
    expect(gradeScore(Number.NaN).grade).toBe("F");

    expect(gradeScore(Number.POSITIVE_INFINITY).score).toBe(100);
    expect(gradeScore(Number.POSITIVE_INFINITY).grade).toBe("A");

    expect(gradeScore(Number.NEGATIVE_INFINITY).score).toBe(0);
    expect(gradeScore(Number.NEGATIVE_INFINITY).grade).toBe("F");
  });

  test("creates grade result", () => {
    const result = createGradeResult({
      score: 82,
      grade: "B",
      band: "good",
      description: "Good quality with some improvements needed.",
      passing: true,
    });

    expect(result.score).toBe(82);
    expect(result.grade).toBe("B");
    expect(result.band).toBe("good");
    expect(result.description).toBe("Good quality with some improvements needed.");
    expect(result.passing).toBe(true);
  });

  test("normalizes grade result", () => {
    const result = normalizeGradeResult({
      score: 999,
      grade: "Z",
      band: " ",
      description: " ",
      passing: undefined,
    });

    expect(result.score).toBe(100);
    expect(result.grade).toBe("A");
    expect(result.band).toBe("excellent");
    expect(result.description.length).toBeGreaterThan(0);
    expect(result.passing).toBe(true);
  });

  test("normalizes failing grade result", () => {
    const result = normalizeGradeResult({
      score: -10,
      grade: "bad",
      band: "bad",
      description: "",
      passing: true,
    });

    expect(result.score).toBe(0);
    expect(result.grade).toBe("F");
    expect(result.band).toBe("failing");
    expect(result.passing).toBe(false);
  });

  test("normalizes grade input", () => {
    expect(normalizeGradeInput(100)).toBe(100);
    expect(normalizeGradeInput(55)).toBe(55);
    expect(normalizeGradeInput(-1)).toBe(0);
    expect(normalizeGradeInput(101)).toBe(100);
    expect(normalizeGradeInput(Number.NaN)).toBe(0);
  });

  test("gets grade bands", () => {
    expect(getGradeBand("A")).toBe("excellent");
    expect(getGradeBand("B")).toBe("good");
    expect(getGradeBand("C")).toBe("acceptable");
    expect(getGradeBand("D")).toBe("weak");
    expect(getGradeBand("F")).toBe("failing");
  });

  test("unknown grade band defaults safely", () => {
    expect(getGradeBand("Z")).toBe("failing");
    expect(getGradeBand("")).toBe("failing");
  });

  test("gets grade descriptions", () => {
    expect(getGradeDescription("A").length).toBeGreaterThan(0);
    expect(getGradeDescription("B").length).toBeGreaterThan(0);
    expect(getGradeDescription("C").length).toBeGreaterThan(0);
    expect(getGradeDescription("D").length).toBeGreaterThan(0);
    expect(getGradeDescription("F").length).toBeGreaterThan(0);
  });

  test("unknown grade description defaults safely", () => {
    expect(getGradeDescription("Z")).toBe(getGradeDescription("F"));
    expect(getGradeDescription("")).toBe(getGradeDescription("F"));
  });

  test("checks passing grades with default threshold", () => {
    expect(isPassingGrade("A")).toBe(true);
    expect(isPassingGrade("B")).toBe(true);
    expect(isPassingGrade("C")).toBe(true);
    expect(isPassingGrade("D")).toBe(false);
    expect(isPassingGrade("F")).toBe(false);
  });

  test("checks passing grades with custom minimum grade", () => {
    expect(isPassingGrade("A", "B")).toBe(true);
    expect(isPassingGrade("B", "B")).toBe(true);
    expect(isPassingGrade("C", "B")).toBe(false);
    expect(isPassingGrade("D", "B")).toBe(false);
  });

  test("unknown grade is not passing", () => {
    expect(isPassingGrade("Z")).toBe(false);
    expect(isPassingGrade("")).toBe(false);
  });

  test("gets grade rank", () => {
    expect(getGradeRank("A")).toBeGreaterThan(getGradeRank("B"));
    expect(getGradeRank("B")).toBeGreaterThan(getGradeRank("C"));
    expect(getGradeRank("C")).toBeGreaterThan(getGradeRank("D"));
    expect(getGradeRank("D")).toBeGreaterThan(getGradeRank("F"));
    expect(getGradeRank("Z")).toBe(getGradeRank("F"));
  });

  test("compares grades", () => {
    expect(compareGrades("A", "B")).toBeGreaterThan(0);
    expect(compareGrades("B", "A")).toBeLessThan(0);
    expect(compareGrades("C", "C")).toBe(0);
    expect(compareGrades("F", "D")).toBeLessThan(0);
  });

  test("sorts grades from best to worst by default", () => {
    expect(sortGrades(["C", "A", "F", "B", "D"])).toEqual([
      "A",
      "B",
      "C",
      "D",
      "F",
    ]);
  });

  test("sorts grades from worst to best when requested", () => {
    expect(sortGrades(["C", "A", "F", "B", "D"], "asc")).toEqual([
      "F",
      "D",
      "C",
      "B",
      "A",
    ]);
  });

  test("grade result includes consistent band and passing flag", () => {
    const excellent = gradeScore(92);
    const good = gradeScore(82);
    const acceptable = gradeScore(72);
    const weak = gradeScore(62);
    const failing = gradeScore(42);

    expect(excellent.band).toBe("excellent");
    expect(excellent.passing).toBe(true);

    expect(good.band).toBe("good");
    expect(good.passing).toBe(true);

    expect(acceptable.band).toBe("acceptable");
    expect(acceptable.passing).toBe(true);

    expect(weak.band).toBe("weak");
    expect(weak.passing).toBe(false);

    expect(failing.band).toBe("failing");
    expect(failing.passing).toBe(false);
  });

  test("gradeScore supports custom passing grade", () => {
    expect(
      gradeScore(75, {
        minimumPassingGrade: "B",
      }).passing,
    ).toBe(false);

    expect(
      gradeScore(85, {
        minimumPassingGrade: "B",
      }).passing,
    ).toBe(true);
  });

  test("gradeScore supports custom thresholds", () => {
    const result = gradeScore(85, {
      thresholds: {
        A: 95,
        B: 85,
        C: 75,
        D: 65,
      },
    });

    expect(result.grade).toBe("B");
    expect(result.band).toBe("good");

    const strictResult = gradeScore(90, {
      thresholds: {
        A: 95,
        B: 88,
        C: 80,
        D: 70,
      },
    });

    expect(strictResult.grade).toBe("B");
  });

  test("custom thresholds are normalized safely", () => {
    const result = gradeScore(90, {
      thresholds: {
        A: 200,
        B: -1,
        C: Number.NaN,
        D: 60,
      },
    });

    expect(result.score).toBe(90);
    expect(result.grade).toMatch(/A|B|C|D|F/);
  });

  test("gradeScore can include custom descriptions", () => {
    const result = gradeScore(95, {
      descriptions: {
        A: "Launch-ready quality.",
      },
    });

    expect(result.grade).toBe("A");
    expect(result.description).toBe("Launch-ready quality.");
  });

  test("missing custom description falls back to default", () => {
    const result = gradeScore(85, {
      descriptions: {
        A: "Excellent only.",
      },
    });

    expect(result.grade).toBe("B");
    expect(result.description).toBe(getGradeDescription("B"));
  });

  test("result is deterministic for same input", () => {
    const first = gradeScore(84, {
      minimumPassingGrade: "C",
    });

    const second = gradeScore(84, {
      minimumPassingGrade: "C",
    });

    expect(second).toEqual(first);
  });
});