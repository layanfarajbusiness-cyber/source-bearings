import { describe, expect, test } from "vitest";
import {
  countMatches,
  escapeRegExp,
  hasAnyPattern,
  uniqueStrings,
} from "@procli/quality/rules/shared/text-match-utils";

describe("shared text match utilities", () => {
  test("counts regex matches safely", () => {
    expect(countMatches("a b a", /a/g)).toBe(2);
  });

  test("escapes regex special characters", () => {
    expect(new RegExp(escapeRegExp("a+b?")).test("a+b?")).toBe(true);
  });

  test("detects any pattern", () => {
    expect(hasAnyPattern("hello world", [/missing/, /world/])).toBe(true);
    expect(hasAnyPattern("hello world", [/missing/])).toBe(false);
  });

  test("dedupes strings while preserving order", () => {
    expect(uniqueStrings(["A", "B", "A", "", " B "])).toEqual(["A", "B"]);
  });
});
