import { describe, expect, test } from "vitest";
import {
  createGitignoreMatcher,
  createGitignoreMatcherFromContent,
  normalizeGitignorePath,
  parseGitignore,
} from "@procli/quality/ignore/gitignore-matcher";

describe("parseGitignore", () => {
  test("skips blank lines and comments", () => {
    const rules = parseGitignore("# comment\n\n   \nnode_modules\n");
    expect(rules).toHaveLength(1);
    expect(rules[0]?.pattern).toBe("node_modules");
  });

  test("strips a leading UTF-8 BOM before the first rule", () => {
    const rules = parseGitignore("﻿*.log\n");
    expect(rules).toHaveLength(1);
    expect(rules[0]?.pattern).toBe("*.log");
  });

  test("records negation, directory-only, and anchoring flags", () => {
    const [negated, dirOnly, anchored, unanchored] = parseGitignore(
      "!keep.ts\nlogs/\n/build\nfoo\n",
    );

    expect(negated?.negated).toBe(true);
    expect(dirOnly?.dirOnly).toBe(true);
    expect(anchored?.anchored).toBe(true);
    expect(unanchored?.anchored).toBe(false);
  });
});

describe("createGitignoreMatcher", () => {
  test("matches an unanchored basename at any depth", () => {
    const matcher = createGitignoreMatcherFromContent("node_modules\n*.log\n");

    expect(matcher.isIgnored("node_modules/foo.js")).toBe(true);
    expect(matcher.isIgnored("packages/a/node_modules/foo.js")).toBe(true);
    expect(matcher.isIgnored("src/logs/app.log")).toBe(true);
    expect(matcher.isIgnored("app.log")).toBe(true);
    expect(matcher.isIgnored("src/index.ts")).toBe(false);
  });

  test("last matching rule wins, so a later negation re-includes", () => {
    const matcher = createGitignoreMatcherFromContent(
      ".env\n.env.*\n!.env.example\n",
    );

    expect(matcher.isIgnored(".env")).toBe(true);
    expect(matcher.isIgnored(".env.local")).toBe(true);
    expect(matcher.isIgnored(".env.example")).toBe(false);
  });

  test("a leading slash anchors to the root", () => {
    const matcher = createGitignoreMatcherFromContent("/build\n");

    expect(matcher.isIgnored("build/out.js")).toBe(true);
    expect(matcher.isIgnored("packages/build/out.js")).toBe(false);
  });

  test("a directory-only rule matches contents but not a same-named file", () => {
    const matcher = createGitignoreMatcherFromContent("logs/\n");

    expect(matcher.isIgnored("logs/today.txt")).toBe(true);
    expect(matcher.isIgnored("srv/logs/today.txt")).toBe(true);
    expect(matcher.isIgnored("logs")).toBe(false);
  });

  test("an anchored subpath only matches at that depth", () => {
    const matcher = createGitignoreMatcherFromContent(
      "src/generated/\ndocs/*.tmp\n",
    );

    expect(matcher.isIgnored("src/generated/api.ts")).toBe(true);
    expect(matcher.isIgnored("a/src/generated/api.ts")).toBe(false);
    expect(matcher.isIgnored("docs/build.tmp")).toBe(true);
    expect(matcher.isIgnored("docs/sub/build.tmp")).toBe(false);
  });

  test("double-star spans path segments", () => {
    const matcher = createGitignoreMatcherFromContent("a/**/z\n**/temp\n");

    expect(matcher.isIgnored("a/z")).toBe(true);
    expect(matcher.isIgnored("a/b/c/z")).toBe(true);
    expect(matcher.isIgnored("x/y/temp")).toBe(true);
  });

  test("an empty matcher never ignores anything", () => {
    const matcher = createGitignoreMatcher([]);
    expect(matcher.isIgnored("anything.ts")).toBe(false);
    expect(matcher.match("anything.ts").matchedRule).toBeUndefined();
  });

  test("reports the matched rule for observability", () => {
    const matcher = createGitignoreMatcherFromContent("dist\n");
    const result = matcher.match("dist/bundle.js");
    expect(result.ignored).toBe(true);
    expect(result.matchedRule?.pattern).toBe("dist");
  });
});

describe("normalizeGitignorePath", () => {
  test("normalizes separators and strips leading markers", () => {
    expect(normalizeGitignorePath("./src\\a//b.ts")).toBe("src/a/b.ts");
    expect(normalizeGitignorePath("/foo/")).toBe("foo");
    expect(normalizeGitignorePath("")).toBe("");
  });
});
