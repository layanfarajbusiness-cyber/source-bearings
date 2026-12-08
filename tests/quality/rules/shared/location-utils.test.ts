import { describe, expect, test } from "vitest";
import {
  countLines,
  findLocation,
  getLineText,
} from "@procli/quality/rules/shared/location-utils";

describe("shared location utilities", () => {
  test("counts empty source as one line", () => {
    expect(countLines("")).toBe(1);
  });

  test("counts source lines", () => {
    expect(countLines("one\ntwo\nthree")).toBe(3);
  });

  test("finds token location", () => {
    expect(findLocation("one\ntwo token\nthree", "token")).toEqual({
      line: 2,
      column: 5,
    });
  });

  test("returns safe default when token is missing", () => {
    expect(findLocation("one\ntwo", "missing")).toEqual({
      line: 1,
      column: 1,
    });
  });

  test("gets line text safely", () => {
    expect(getLineText("one\ntwo\nthree", 2)).toBe("two");
    expect(getLineText("one", 99)).toBe("");
  });
});
