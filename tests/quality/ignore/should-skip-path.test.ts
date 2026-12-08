import { describe, expect, test } from "vitest";
import {
  createSkipPathResult,
  getSkipPathSummary,
  isAlwaysSkippedPath,
  isBuildOutputPath,
  isDependencyPath,
  isGeneratedSkipPath,
  isHiddenToolingPath,
  isLockfilePath,
  isMinifiedPath,
  isPublicAssetPath,
  isSkippedByConfig,
  isSkippedByIgnore,
  isTestSkipPath,
  normalizeSkipPathInput,
  shouldSkipPath,
  shouldSkipPaths,
} from "@procli/quality/ignore/should-skip-path";
import { createIgnoreMatcher } from "@procli/quality/ignore/create-ignore-matcher";

describe("should-skip-path", () => {
  test("skips dependency paths", () => {
    const result = shouldSkipPath({
      filePath: "node_modules/react/index.js",
    });

    expect(result.skipped).toBe(true);
    expect(result.reason).toContain("dependency");
    expect(result.kind).toBe("dependency");
    expect(isDependencyPath("node_modules/react/index.js")).toBe(true);
  });

  test("skips build output paths", () => {
    for (const filePath of [
      "dist/index.js",
      "dist-server/src/server.js",
      "build/app.js",
      "out/page.html",
      ".next/server/app/page.js",
      ".nuxt/dist/server.js",
      ".svelte-kit/output/server.js",
    ]) {
      const result = shouldSkipPath({
        filePath,
      });

      expect(result.skipped).toBe(true);
      expect(result.kind).toBe("build-output");
      expect(isBuildOutputPath(filePath)).toBe(true);
    }
  });

  test("skips local environment files before source reading", () => {
    for (const filePath of [
      ".env",
      ".env.local",
      "packages/app/.env.production",
    ]) {
      const result = shouldSkipPath({ filePath });

      expect(result.skipped).toBe(true);
      expect(result.kind).toBe("tooling");
    }
  });

  test("skips hidden tooling paths", () => {
    for (const filePath of [
      ".git/config",
      ".audit-lab/public-repos/example/src/app.ts",
      ".quality-lab/public-repos/example/src/app.ts",
      ".turbo/cache/file",
      ".cache/vite/file",
      ".vercel/output/config.json",
      ".astro/types.d.ts",
    ]) {
      const result = shouldSkipPath({
        filePath,
      });

      expect(result.skipped).toBe(true);
      expect(result.kind).toBe("tooling");
      expect(isHiddenToolingPath(filePath)).toBe(true);
    }
  });

  test("skips lockfiles by default", () => {
    for (const filePath of [
      "package-lock.json",
      "pnpm-lock.yaml",
      "yarn.lock",
      "bun.lock",
      "bun.lockb",
    ]) {
      const result = shouldSkipPath({
        filePath,
      });

      expect(result.skipped).toBe(true);
      expect(result.kind).toBe("lockfile");
      expect(isLockfilePath(filePath)).toBe(true);
    }
  });

  test("skips minified and sourcemap files", () => {
    for (const filePath of [
      "public/app.min.js",
      "public/styles.min.css",
      "dist/app.js.map",
      "src/vendor/library.min.js",
    ]) {
      const result = shouldSkipPath({
        filePath,
      });

      expect(result.skipped).toBe(true);
      expect(result.kind).toBe("minified");
      expect(isMinifiedPath(filePath)).toBe(true);
    }
  });

  test("skips public assets by default", () => {
    for (const filePath of [
      "public/logo.svg",
      "public/images/hero.png",
      "assets/font.woff2",
      "static/favicon.ico",
    ]) {
      const result = shouldSkipPath({
        filePath,
      });

      expect(result.skipped).toBe(true);
      expect(result.kind).toBe("asset");
      expect(isPublicAssetPath(filePath)).toBe(true);
    }
  });

  test("does not skip normal source files", () => {
    for (const filePath of [
      "src/app/page.tsx",
      "src/components/Hero.tsx",
      "src/lib/api.ts",
      "src/styles/globals.css",
      "README.md",
      "package.json",
    ]) {
      const result = shouldSkipPath({
        filePath,
      });

      expect(result.skipped).toBe(false);
      expect(result.kind).toBe("not-skipped");
    }
  });

  test("skips generated files when includeGenerated is false", () => {
    const result = shouldSkipPath({
      filePath: "src/generated/types.ts",
      includeGenerated: false,
    });

    expect(result.skipped).toBe(true);
    expect(result.kind).toBe("generated");
    expect(isGeneratedSkipPath("src/generated/types.ts")).toBe(true);
  });

  test("does not skip generated files when includeGenerated is true", () => {
    const result = shouldSkipPath({
      filePath: "src/generated/types.ts",
      includeGenerated: true,
    });

    expect(result.skipped).toBe(false);
    expect(result.kind).toBe("not-skipped");
  });

  test("skips test files when includeTests is false", () => {
    for (const filePath of [
      "tests/app.test.ts",
      "src/components/Hero.test.tsx",
      "src/lib/api.spec.ts",
      "__tests__/sample.ts",
    ]) {
      const result = shouldSkipPath({
        filePath,
        includeTests: false,
      });

      expect(result.skipped).toBe(true);
      expect(result.kind).toBe("test");
      expect(isTestSkipPath(filePath)).toBe(true);
    }
  });

  test("does not skip test files when includeTests is true", () => {
    const result = shouldSkipPath({
      filePath: "src/components/Hero.test.tsx",
      includeTests: true,
    });

    expect(result.skipped).toBe(false);
    expect(result.kind).toBe("not-skipped");
  });

  test("skips paths excluded by config patterns", () => {
    const result = shouldSkipPath({
      filePath: "src/legacy/old.ts",
      exclude: ["src/legacy/**"],
    });

    expect(result.skipped).toBe(true);
    expect(result.kind).toBe("config");
    expect(result.matchedPattern).toBe("src/legacy/**");
    expect(isSkippedByConfig("src/legacy/old.ts", ["src/legacy/**"])).toBe(true);
  });

  test("does not skip when include pattern does not match if include is provided", () => {
    const result = shouldSkipPath({
      filePath: "scripts/release.ts",
      include: ["src/**/*.ts"],
    });

    expect(result.skipped).toBe(true);
    expect(result.kind).toBe("not-included");
    expect(result.reason).toContain("include");
  });

  test("does not skip when include pattern matches", () => {
    const result = shouldSkipPath({
      filePath: "src/lib/api.ts",
      include: ["src/**/*.ts"],
    });

    expect(result.skipped).toBe(false);
    expect(result.kind).toBe("not-skipped");
  });

  test("uses ignore matcher result", () => {
    const matcher = createIgnoreMatcher({
      patterns: ["src/ignored/**"],
    });

    const result = shouldSkipPath({
      filePath: "src/ignored/file.ts",
      ignoreMatcher: matcher,
    });

    expect(result.skipped).toBe(true);
    expect(result.kind).toBe("ignore-file");
    expect(result.matchedPattern).toBe("src/ignored/**");
    expect(isSkippedByIgnore("src/ignored/file.ts", matcher)).toBe(true);
  });

  test("ignore negation can unskip a previously ignored path", () => {
    const matcher = createIgnoreMatcher({
      patterns: ["src/generated/**", "!src/generated/index.ts"],
    });

    expect(
      shouldSkipPath({
        filePath: "src/generated/types.ts",
        ignoreMatcher: matcher,
        includeGenerated: true,
      }).skipped,
    ).toBe(true);

    expect(
      shouldSkipPath({
        filePath: "src/generated/index.ts",
        ignoreMatcher: matcher,
        includeGenerated: true,
      }).skipped,
    ).toBe(false);
  });

  test("explicit include can allow otherwise generated path when includeGenerated true", () => {
    const result = shouldSkipPath({
      filePath: "src/generated/types.ts",
      include: ["src/generated/**"],
      includeGenerated: true,
    });

    expect(result.skipped).toBe(false);
    expect(result.kind).toBe("not-skipped");
  });

  test("always skipped paths win before include patterns", () => {
    const result = shouldSkipPath({
      filePath: "node_modules/pkg/index.ts",
      include: ["node_modules/**/*.ts"],
    });

    expect(result.skipped).toBe(true);
    expect(result.kind).toBe("dependency");
    expect(isAlwaysSkippedPath("node_modules/pkg/index.ts")).toBe(true);
  });

  test("creates skip path result", () => {
    const result = createSkipPathResult({
      filePath: "./src\\generated\\types.ts",
      skipped: true,
      kind: "generated",
      reason: "Generated file skipped.",
      matchedPattern: "src/generated/**",
    });

    expect(result.filePath).toBe("src/generated/types.ts");
    expect(result.skipped).toBe(true);
    expect(result.kind).toBe("generated");
    expect(result.reason).toBe("Generated file skipped.");
    expect(result.matchedPattern).toBe("src/generated/**");
  });

  test("normalizes skip path input", () => {
    const input = normalizeSkipPathInput({
      filePath: "./src\\components\\Hero.tsx",
      include: [" src/**/*.tsx ", ""],
      exclude: [" dist/** ", ""],
      includeGenerated: true,
      includeTests: false,
    });

    expect(input.filePath).toBe("src/components/Hero.tsx");
    expect(input.include).toEqual(["src/**/*.tsx"]);
    expect(input.exclude).toEqual(["dist/**"]);
    expect(input.includeGenerated).toBe(true);
    expect(input.includeTests).toBe(false);
  });

  test("normalizes missing options to safe defaults", () => {
    const input = normalizeSkipPathInput({
      filePath: "./src/app/page.tsx",
    });

    expect(input.filePath).toBe("src/app/page.tsx");
    expect(input.include).toEqual([]);
    expect(input.exclude).toEqual([]);
    expect(input.includeGenerated).toBe(false);
    expect(input.includeTests).toBe(true);
  });

  test("shouldSkipPaths evaluates many paths", () => {
    const result = shouldSkipPaths({
      filePaths: [
        "src/app/page.tsx",
        "src/generated/types.ts",
        "tests/app.test.ts",
        "node_modules/react/index.js",
        "dist/index.js",
      ],
      includeGenerated: false,
      includeTests: false,
    });

    expect(result.results).toHaveLength(5);
    expect(result.results.map((item) => item.skipped)).toEqual([
      false,
      true,
      true,
      true,
      true,
    ]);
    expect(result.skippedPaths).toEqual([
      "src/generated/types.ts",
      "tests/app.test.ts",
      "node_modules/react/index.js",
      "dist/index.js",
    ]);
    expect(result.includedPaths).toEqual(["src/app/page.tsx"]);
    expect(result.summary.totalPaths).toBe(5);
    expect(result.summary.skippedPaths).toBe(4);
    expect(result.summary.includedPaths).toBe(1);
  });

  test("shouldSkipPaths handles empty list", () => {
    const result = shouldSkipPaths({
      filePaths: [],
    });

    expect(result.results).toEqual([]);
    expect(result.skippedPaths).toEqual([]);
    expect(result.includedPaths).toEqual([]);
    expect(result.summary.totalPaths).toBe(0);
  });

  test("summarizes skip path results by kind", () => {
    const results = [
      createSkipPathResult({
        filePath: "src/app/page.tsx",
        skipped: false,
        kind: "not-skipped",
        reason: "Included.",
      }),
      createSkipPathResult({
        filePath: "src/generated/types.ts",
        skipped: true,
        kind: "generated",
        reason: "Generated.",
      }),
      createSkipPathResult({
        filePath: "tests/app.test.ts",
        skipped: true,
        kind: "test",
        reason: "Test.",
      }),
      createSkipPathResult({
        filePath: "node_modules/react/index.js",
        skipped: true,
        kind: "dependency",
        reason: "Dependency.",
      }),
    ];

    const summary = getSkipPathSummary(results);

    expect(summary.totalPaths).toBe(4);
    expect(summary.skippedPaths).toBe(3);
    expect(summary.includedPaths).toBe(1);
    expect(summary.byKind.generated).toBe(1);
    expect(summary.byKind.test).toBe(1);
    expect(summary.byKind.dependency).toBe(1);
    expect(summary.byKind["not-skipped"]).toBe(1);
  });

  test("handles Windows paths", () => {
    expect(
      shouldSkipPath({
        filePath: "src\\generated\\types.ts",
        includeGenerated: false,
      }),
    ).toMatchObject({
      filePath: "src/generated/types.ts",
      skipped: true,
      kind: "generated",
    });

    expect(
      shouldSkipPath({
        filePath: "src\\components\\Hero.tsx",
      }),
    ).toMatchObject({
      filePath: "src/components/Hero.tsx",
      skipped: false,
    });
  });

  test("handles blank file path safely", () => {
    const result = shouldSkipPath({
      filePath: "",
    });

    expect(result.skipped).toBe(true);
    expect(result.kind).toBe("invalid");
    expect(result.reason).toContain("empty");
  });

  test("helper predicates detect expected categories", () => {
    expect(isDependencyPath("node_modules/react/index.js")).toBe(true);
    expect(isBuildOutputPath("dist/index.js")).toBe(true);
    expect(isHiddenToolingPath(".git/config")).toBe(true);
    expect(isLockfilePath("pnpm-lock.yaml")).toBe(true);
    expect(isMinifiedPath("public/app.min.js")).toBe(true);
    expect(isPublicAssetPath("public/logo.svg")).toBe(true);
    expect(isGeneratedSkipPath("src/generated/types.ts")).toBe(true);
    expect(isTestSkipPath("src/app/page.test.tsx")).toBe(true);

    expect(isDependencyPath("src/lib/api.ts")).toBe(false);
    expect(isBuildOutputPath("src/lib/api.ts")).toBe(false);
    expect(isHiddenToolingPath("src/lib/api.ts")).toBe(false);
    expect(isLockfilePath("src/lib/api.ts")).toBe(false);
    expect(isMinifiedPath("src/lib/api.ts")).toBe(false);
    expect(isPublicAssetPath("src/lib/api.ts")).toBe(false);
    expect(isGeneratedSkipPath("src/lib/api.ts")).toBe(false);
    expect(isTestSkipPath("src/lib/api.ts")).toBe(false);
  });

  test("does not mutate input arrays", () => {
    const include = [" src/**/*.ts "];
    const exclude = [" dist/** "];

    const result = shouldSkipPath({
      filePath: "src/lib/api.ts",
      include,
      exclude,
    });

    expect(result.skipped).toBe(false);
    expect(include).toEqual([" src/**/*.ts "]);
    expect(exclude).toEqual([" dist/** "]);
  });
});
