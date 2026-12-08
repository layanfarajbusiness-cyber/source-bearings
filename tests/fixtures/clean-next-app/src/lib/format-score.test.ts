import { describe, expect, test } from "vitest";
import { formatScore } from "./format-score";

describe("formatScore", () => {
  test("formats and clamps scores", () => {
    expect(formatScore(92.4)).toBe("92/100");
    expect(formatScore(150)).toBe("100/100");
    expect(formatScore(-10)).toBe("0/100");
  });
});
