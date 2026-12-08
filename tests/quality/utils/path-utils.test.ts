import { describe, expect, test } from "vitest";
import {
  classifyPathKind,
  commonPathPrefix,
  ensurePathInsideRoot,
  getBaseName,
  getDirectoryPath,
  getExtension,
  getFileNameWithoutExtension,
  getPathDepth,
  getPathSegments,
  hasExtension,
  hasPathSegment,
  isInsidePath,
  isLikelyAssetPath,
  isLikelyConfigPath,
  isLikelyDocumentationPath,
  isLikelyGeneratedPath,
  isLikelySourcePath,
  isLikelyTestPath,
  isSamePath,
  joinPath,
  normalizeExtension,
  normalizePath,
  normalizeRelativePath,
  pathStartsWith,
  relativePath,
  removeExtension,
  replaceExtension,
  resolvePath,
  sortPaths,
  startsWithPathSegment,
  stripLeadingDotSlash,
  stripRootPath,
  stripTrailingSlash,
  toPosixPath,
  uniquePaths,
} from "@procli/quality/utils/path-utils";

describe("quality path-utils", () => {
  test("normalizes and decomposes paths", () => {
    expect(toPosixPath("src\\quality\\index.ts")).toBe("src/quality/index.ts");
    expect(normalizePath("./src//quality/../quality/index.ts/")).toMatch(
      /src\/quality\/index\.ts$/,
    );
    expect(normalizeRelativePath("./src/quality/index.ts")).toBe(
      "src/quality/index.ts",
    );
    expect(joinPath("src", "quality", "index.ts")).toBe("src/quality/index.ts");
    expect(resolvePath(".")).toContain(process.cwd().replace(/\\/g, "/"));
    expect(relativePath("src/quality", "src/quality/index.ts")).toBe("index.ts");
    expect(getDirectoryPath("src/quality/index.ts")).toBe("src/quality");
    expect(getBaseName("src/quality/index.ts")).toBe("index.ts");
    expect(getFileNameWithoutExtension("src/quality/index.ts")).toBe("index");
    expect(getExtension("src/quality/INDEX.TS")).toBe(".ts");
  });

  test("classifies path kinds and extensions", () => {
    expect(hasExtension("src/app/page.tsx", ["tsx"])).toBe(true);
    expect(normalizeExtension(" TS ")).toBe(".ts");
    expect(isLikelySourcePath("src/quality/index.ts")).toBe(true);
    expect(isLikelyTestPath("tests/quality/index.test.ts")).toBe(true);
    expect(isLikelyConfigPath("vitest.config.ts")).toBe(true);
    expect(isLikelyDocumentationPath("README.md")).toBe(true);
    expect(isLikelyAssetPath("public/logo.svg")).toBe(true);
    expect(isLikelyGeneratedPath("src/graphql/schema.generated.ts")).toBe(true);
    expect(classifyPathKind("src/graphql/schema.generated.ts")).toBe("generated");
    expect(classifyPathKind("src/quality/index.ts")).toBe("source");
    expect(classifyPathKind("unknown.file")).toBe("unknown");
  });

  test("checks root containment and throws for escapes", () => {
    expect(
      isInsidePath({
        parentPath: "src",
        childPath: "src/quality/index.ts",
      }),
    ).toBe(true);
    expect(isSamePath("src/quality", "./src/quality")).toBe(true);
    expect(
      stripRootPath({
        rootPath: "src/quality",
        filePath: "src/quality/index.ts",
      }),
    ).toBe("index.ts");

    expect(() =>
      ensurePathInsideRoot({
        rootPath: "src/quality",
        filePath: "src/audit/index.ts",
      }),
    ).toThrow("Path is outside project root");
  });

  test("handles path segments and sorting helpers", () => {
    expect(getPathSegments("./src/quality/index.ts")).toEqual([
      "src",
      "quality",
      "index.ts",
    ]);
    expect(getPathDepth("./src/quality/index.ts")).toBe(3);
    expect(hasPathSegment("src/quality/index.ts", "quality")).toBe(true);
    expect(startsWithPathSegment("src/quality/index.ts", "src")).toBe(true);
    expect(removeExtension("src/quality/index.ts")).toBe("src/quality/index");
    expect(replaceExtension("src/quality/index.ts", "js")).toBe(
      "src/quality/index.js",
    );
    expect(stripLeadingDotSlash("./src/quality")).toBe("src/quality");
    expect(stripTrailingSlash("src/quality///")).toBe("src/quality");
    expect(pathStartsWith({ filePath: "src/quality/index.ts", prefix: "src" }))
      .toBe(true);
    expect(sortPaths(["b.ts", "a.ts"])).toEqual(["a.ts", "b.ts"]);
    expect(uniquePaths(["./b.ts", "b.ts", "a.ts"])).toEqual(["a.ts", "b.ts"]);
    expect(commonPathPrefix(["src/quality/a.ts", "src/quality/b.ts"])).toBe(
      "src/quality",
    );
    expect(commonPathPrefix([])).toBe("");
  });
});

