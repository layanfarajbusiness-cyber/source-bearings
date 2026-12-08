import { describe, expect, test } from "vitest";
import { pathOf, sourceOf } from "@procli/quality/rules/shared/source-utils";

describe("shared source utilities", () => {
  test("reads source before content", () => {
    expect(sourceOf({ source: "source", content: "content" })).toBe("source");
  });

  test("falls back to content", () => {
    expect(sourceOf({ content: "content" })).toBe("content");
  });

  test("returns empty source safely", () => {
    expect(sourceOf(undefined)).toBe("");
  });

  test("prefers relativePath for path", () => {
    expect(pathOf({ filePath: "/repo/src/app.ts", relativePath: "src/app.ts" })).toBe("src/app.ts");
  });

  test("falls back through filePath and path", () => {
    expect(pathOf({ filePath: "src/file.ts" })).toBe("src/file.ts");
    expect(pathOf({ path: "src/path.ts" })).toBe("src/path.ts");
  });

  test("normalizes Windows paths", () => {
    expect(pathOf({ filePath: "src\\app\\page.tsx" })).toBe("src/app/page.tsx");
  });

  test("returns empty path safely", () => {
    expect(pathOf(undefined)).toBe("");
  });
});
