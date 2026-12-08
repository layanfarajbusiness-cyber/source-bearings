import { describe, expect, test } from "vitest";
import {
  createIgnoreMatcher,
  createIgnoreMatcherFromPatterns,
  createIgnorePattern,
  createIgnoreResult,
  getIgnoreMatcherSummary,
  hasIgnoreMatch,
  isIgnoredPath,
  normalizeIgnoreMatcherInput,
  normalizeIgnorePattern,
  normalizeIgnorePath,
} from "@procli/quality/ignore/create-ignore-matcher";

describe("create-ignore-matcher", () => {
  test("matches exact file pattern", () => {
    const matcher = createIgnoreMatcher({
      patterns: ["README.md"],
    });

    expect(matcher.isIgnored("README.md")).toBe(true);
    expect(matcher.isIgnored("./README.md")).toBe(true);
    expect(matcher.isIgnored("src/README.md")).toBe(false);
  });

  test("matches glob directory pattern", () => {
    const matcher = createIgnoreMatcher({
      patterns: ["node_modules/**", "dist/**"],
    });

    expect(matcher.isIgnored("node_modules/react/index.js")).toBe(true);
    expect(matcher.isIgnored("dist/index.js")).toBe(true);
    expect(matcher.isIgnored("src/index.ts")).toBe(false);
  });

  test("matches nested glob pattern", () => {
    const matcher = createIgnoreMatcher({
      patterns: ["**/*.generated.ts", "**/*.min.js"],
    });

    expect(matcher.isIgnored("src/types/user.generated.ts")).toBe(true);
    expect(matcher.isIgnored("public/app.min.js")).toBe(true);
    expect(matcher.isIgnored("src/types/user.ts")).toBe(false);
  });

  test("matches basename pattern anywhere when configured", () => {
    const matcher = createIgnoreMatcher({
      patterns: ["*.log"],
    });

    expect(matcher.isIgnored("debug.log")).toBe(true);
    expect(matcher.isIgnored("logs/debug.log")).toBe(true);
    expect(matcher.isIgnored("src/app.ts")).toBe(false);
  });

  test("supports negated patterns", () => {
    const matcher = createIgnoreMatcher({
      patterns: ["src/**", "!src/app/page.tsx"],
    });

    expect(matcher.isIgnored("src/components/Hero.tsx")).toBe(true);
    expect(matcher.isIgnored("src/app/page.tsx")).toBe(false);
  });

  test("later patterns override earlier patterns", () => {
    const matcher = createIgnoreMatcher({
      patterns: ["src/**", "!src/app/**", "src/app/generated/**"],
    });

    expect(matcher.isIgnored("src/components/Hero.tsx")).toBe(true);
    expect(matcher.isIgnored("src/app/page.tsx")).toBe(false);
    expect(matcher.isIgnored("src/app/generated/types.ts")).toBe(true);
  });

  test("returns detailed match result", () => {
    const matcher = createIgnoreMatcher({
      patterns: ["dist/**"],
    });

    const result = matcher.match("dist/index.js");

    expect(result.ignored).toBe(true);
    expect(result.path).toBe("dist/index.js");
    expect(result.matchedPattern?.pattern).toBe("dist/**");
    expect(result.reason).toContain("dist/**");
  });

  test("returns non-ignored result when nothing matches", () => {
    const matcher = createIgnoreMatcher({
      patterns: ["dist/**"],
    });

    const result = matcher.match("src/index.ts");

    expect(result.ignored).toBe(false);
    expect(result.path).toBe("src/index.ts");
    expect(result.matchedPattern).toBeUndefined();
    expect(result.reason).toContain("not ignored");
  });

  test("createIgnoreMatcherFromPatterns creates working matcher", () => {
    const matcher = createIgnoreMatcherFromPatterns(["coverage/**", "*.log"]);

    expect(matcher.isIgnored("coverage/lcov.info")).toBe(true);
    expect(matcher.isIgnored("debug.log")).toBe(true);
    expect(matcher.isIgnored("src/app.ts")).toBe(false);
  });

  test("isIgnoredPath helper works with pattern list", () => {
    expect(
      isIgnoredPath("coverage/lcov.info", ["coverage/**"]),
    ).toBe(true);

    expect(
      isIgnoredPath("src/app.ts", ["coverage/**"]),
    ).toBe(false);
  });

  test("hasIgnoreMatch returns true only when ignored", () => {
    const matcher = createIgnoreMatcher({
      patterns: ["dist/**"],
    });

    expect(hasIgnoreMatch(matcher.match("dist/index.js"))).toBe(true);
    expect(hasIgnoreMatch(matcher.match("src/index.ts"))).toBe(false);
  });

  test("normalizes ignore path", () => {
    expect(normalizeIgnorePath("./src\\components\\Hero.tsx")).toBe(
      "src/components/Hero.tsx",
    );

    expect(normalizeIgnorePath("///src//app//page.tsx")).toBe(
      "src/app/page.tsx",
    );

    expect(normalizeIgnorePath("")).toBe("");
  });

  test("normalizes ignore pattern", () => {
    const pattern = normalizeIgnorePattern(" !src\\app\\page.tsx ");

    expect(pattern.pattern).toBe("src/app/page.tsx");
    expect(pattern.rawPattern).toBe("!src\\app\\page.tsx");
    expect(pattern.negated).toBe(true);
    expect(pattern.enabled).toBe(true);
  });

  test("normalizes disabled blank ignore pattern", () => {
    const pattern = normalizeIgnorePattern("   ");

    expect(pattern.pattern).toBe("");
    expect(pattern.rawPattern).toBe("");
    expect(pattern.enabled).toBe(false);
    expect(pattern.negated).toBe(false);
  });

  test("normalizes comment ignore pattern as disabled", () => {
    const pattern = normalizeIgnorePattern("# ignore build output");

    expect(pattern.pattern).toBe("# ignore build output");
    expect(pattern.enabled).toBe(false);
  });

  test("creates ignore pattern", () => {
    const pattern = createIgnorePattern({
      pattern: "dist/**",
      source: "config",
      negated: false,
      enabled: true,
    });

    expect(pattern.pattern).toBe("dist/**");
    expect(pattern.source).toBe("config");
    expect(pattern.negated).toBe(false);
    expect(pattern.enabled).toBe(true);
  });

  test("creates ignore result", () => {
    const pattern = createIgnorePattern({
      pattern: "dist/**",
      source: "config",
    });

    const result = createIgnoreResult({
      path: "./dist/index.js",
      ignored: true,
      matchedPattern: pattern,
      reason: "Matched dist output.",
    });

    expect(result.path).toBe("dist/index.js");
    expect(result.ignored).toBe(true);
    expect(result.matchedPattern).toBe(pattern);
    expect(result.reason).toBe("Matched dist output.");
  });

  test("normalizes matcher input", () => {
    const input = normalizeIgnoreMatcherInput({
      rootPath: "./repo",
      patterns: [" dist/** ", "", "# comment", "!dist/keep.js"],
      caseSensitive: false,
    });

    expect(input.rootPath).toBe("repo");
    expect(input.caseSensitive).toBe(false);
    expect(input.patterns.map((pattern) => pattern.pattern)).toEqual([
      "dist/**",
      "",
      "# comment",
      "dist/keep.js",
    ]);
    expect(input.patterns[3]?.negated).toBe(true);
  });

  test("filters disabled patterns while matching", () => {
    const matcher = createIgnoreMatcher({
      patterns: ["# comment", "", "dist/**"],
    });

    expect(matcher.patterns.filter((pattern) => pattern.enabled)).toHaveLength(1);
    expect(matcher.isIgnored("dist/index.js")).toBe(true);
  });

  test("supports case-insensitive matching", () => {
    const matcher = createIgnoreMatcher({
      patterns: ["dist/**"],
      caseSensitive: false,
    });

    expect(matcher.isIgnored("DIST/index.js")).toBe(true);
  });

  test("supports case-sensitive matching", () => {
    const matcher = createIgnoreMatcher({
      patterns: ["dist/**"],
      caseSensitive: true,
    });

    expect(matcher.isIgnored("DIST/index.js")).toBe(false);
    expect(matcher.isIgnored("dist/index.js")).toBe(true);
  });

  test("handles Windows paths while matching", () => {
    const matcher = createIgnoreMatcher({
      patterns: ["src/generated/**"],
    });

    expect(matcher.isIgnored("src\\generated\\types.ts")).toBe(true);
    expect(matcher.match("src\\generated\\types.ts").path).toBe(
      "src/generated/types.ts",
    );
  });

  test("supports root-relative slash patterns", () => {
    const matcher = createIgnoreMatcher({
      patterns: ["/dist/**"],
    });

    expect(matcher.isIgnored("dist/index.js")).toBe(true);
    expect(matcher.isIgnored("src/dist/index.js")).toBe(false);
  });

  test("supports directory shorthand patterns", () => {
    const matcher = createIgnoreMatcher({
      patterns: ["dist/"],
    });

    expect(matcher.isIgnored("dist/index.js")).toBe(true);
    expect(matcher.isIgnored("dist/assets/app.js")).toBe(true);
    expect(matcher.isIgnored("src/dist/index.js")).toBe(false);
  });

  test("supports double-star recursive patterns", () => {
    const matcher = createIgnoreMatcher({
      patterns: ["**/generated/**"],
    });

    expect(matcher.isIgnored("src/generated/types.ts")).toBe(true);
    expect(matcher.isIgnored("packages/web/src/generated/types.ts")).toBe(true);
    expect(matcher.isIgnored("src/components/Hero.tsx")).toBe(false);
  });

  test("supports extension glob patterns", () => {
    const matcher = createIgnoreMatcher({
      patterns: ["**/*.{test,spec}.ts"],
    });

    expect(matcher.isIgnored("src/app.test.ts")).toBe(true);
    expect(matcher.isIgnored("src/app.spec.ts")).toBe(true);
    expect(matcher.isIgnored("src/app.ts")).toBe(false);
  });

  test("supports multiple match checks", () => {
    const matcher = createIgnoreMatcher({
      patterns: ["dist/**", "coverage/**", "*.log"],
    });

    const results = matcher.matchMany([
      "dist/index.js",
      "coverage/lcov.info",
      "debug.log",
      "src/app.ts",
    ]);

    expect(results.map((result) => result.ignored)).toEqual([
      true,
      true,
      true,
      false,
    ]);
  });

  test("summary counts patterns and matches", () => {
    const matcher = createIgnoreMatcher({
      patterns: ["dist/**", "# comment", "", "!dist/keep.js"],
    });

    const results = matcher.matchMany([
      "dist/index.js",
      "dist/keep.js",
      "src/app.ts",
    ]);

    const summary = getIgnoreMatcherSummary(matcher, results);

    expect(summary.totalPatterns).toBe(4);
    expect(summary.enabledPatterns).toBe(2);
    expect(summary.disabledPatterns).toBe(2);
    expect(summary.negatedPatterns).toBe(1);
    expect(summary.checkedPaths).toBe(3);
    expect(summary.ignoredPaths).toBe(1);
    expect(summary.notIgnoredPaths).toBe(2);
  });

  test("empty matcher ignores nothing", () => {
    const matcher = createIgnoreMatcher({
      patterns: [],
    });

    expect(matcher.patterns).toEqual([]);
    expect(matcher.isIgnored("src/app.ts")).toBe(false);
    expect(matcher.match("src/app.ts").ignored).toBe(false);
  });

  test("does not mutate original pattern array", () => {
    const patterns = [" dist/** ", "!dist/keep.js"];

    const matcher = createIgnoreMatcher({
      patterns,
    });

    expect(patterns).toEqual([" dist/** ", "!dist/keep.js"]);
    expect(matcher.patterns.map((pattern) => pattern.pattern)).toEqual([
      "dist/**",
      "dist/keep.js",
    ]);
  });

  test("match result exposes all matching patterns", () => {
    const matcher = createIgnoreMatcher({
      patterns: ["dist/**", "**/*.js", "!dist/keep.js"],
    });

    const result = matcher.match("dist/index.js");

    expect(result.ignored).toBe(true);
    expect(result.matchedPatterns.map((pattern) => pattern.pattern)).toEqual([
      "dist/**",
      "**/*.js",
    ]);
    expect(result.matchedPattern?.pattern).toBe("**/*.js");
  });

  test("negated final match returns not ignored", () => {
    const matcher = createIgnoreMatcher({
      patterns: ["dist/**", "!dist/keep.js"],
    });

    const result = matcher.match("dist/keep.js");

    expect(result.ignored).toBe(false);
    expect(result.matchedPatterns.map((pattern) => pattern.pattern)).toEqual([
      "dist/**",
      "dist/keep.js",
    ]);
    expect(result.matchedPattern?.negated).toBe(true);
  });
});