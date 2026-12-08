import { describe, expect, test } from "vitest";
import {
  buildProjectProfileFromParsedFiles,
} from "@procli/quality/project-profile-from-parsed-files";
import {
  createEmptyParsedFileResult,
  type ParsedFileResult,
} from "@procli/quality/parser/parser-result.types";

function parsedFile(input: {
  filePath: string;
  language?: ParsedFileResult["language"];
  source?: string;
  imports?: number;
  exports?: number;
  symbols?: number;
  functions?: number;
  components?: number;
  hooks?: number;
  typeShapes?: number;
  ok?: boolean;
}): ParsedFileResult {
  const result = createEmptyParsedFileResult({
    filePath: input.filePath,
    language: input.language ?? "typescript",
    status: input.ok === false ? "error" : "parsed",
    source: input.source ?? "export const value = true;\n",
  });

  return {
    ...result,
    imports: Array.from({ length: input.imports ?? 0 }, (_, index) => ({
      source: `dep-${index}`,
      specifier: `dep-${index}`,
      kind: "import",
    })),
    exports: Array.from({ length: input.exports ?? 0 }, (_, index) => ({
      name: `export${index}`,
      kind: "named",
    })),
    symbols: Array.from({ length: input.symbols ?? 0 }, (_, index) => ({
      name: `symbol${index}`,
      kind: "variable",
    })),
    functions: Array.from({ length: input.functions ?? 0 }, (_, index) => ({
      name: `function${index}`,
      startLine: index + 1,
      endLine: index + 2,
      lineCount: 2,
    })),
    components: Array.from({ length: input.components ?? 0 }, (_, index) => ({
      name: `Component${index}`,
      startLine: index + 1,
      endLine: index + 2,
    })),
    hooks: Array.from({ length: input.hooks ?? 0 }, (_, index) => ({
      name: `useHook${index}`,
      startLine: index + 1,
      endLine: index + 2,
    })),
    typeShapes: Array.from({ length: input.typeShapes ?? 0 }, (_, index) => ({
      name: `TypeShape${index}`,
      kind: "type",
      startLine: index + 1,
      endLine: index + 2,
      fields: [],
    })),
  };
}

describe("project-profile-from-parsed-files", () => {
  test("builds a Next/React profile from parsed files", () => {
    const profile = buildProjectProfileFromParsedFiles(
      [
        parsedFile({
          filePath: "package.json",
          language: "json",
          imports: 0,
          exports: 0,
        }),
        parsedFile({
          filePath: "app/dashboard/page.tsx",
          language: "typescript-react",
          imports: 2,
          exports: 1,
          functions: 1,
          components: 1,
          hooks: 1,
          typeShapes: 1,
        }),
        parsedFile({
          filePath: "src/lib/service.ts",
          language: "typescript",
          imports: 1,
          exports: 2,
          symbols: 2,
          functions: 2,
        }),
        parsedFile({
          filePath: "tests/lib/service.test.ts",
          language: "typescript",
        }),
        parsedFile({
          filePath: "tsconfig.json",
          language: "json",
        }),
        parsedFile({
          filePath: ".env.example",
          language: "unknown",
        }),
      ],
      "/repo/procli",
    );

    expect(profile.rootPath).toBe("/repo/procli");
    expect(profile.framework).toBe("next");
    expect(profile.frameworks).toEqual(["next"]);
    expect(profile.languages).toEqual(["json", "typescript", "typescript-react", "unknown"]);
    expect(profile.sourceRoots).toEqual([".env.example", "app", "package.json", "src", "tests", "tsconfig.json"]);
    expect(profile.configFiles).toEqual(["package.json", "tsconfig.json"]);
    expect(profile.testFiles).toEqual(["tests/lib/service.test.ts"]);
    expect(profile.packageJsonFiles).toEqual(["package.json"]);
    expect(profile.tsconfigFiles).toEqual(["tsconfig.json"]);
    expect(profile.envExampleFiles).toEqual([".env.example"]);
    expect(profile.hasTypeScript).toBe(true);
    expect(profile.hasJavaScript).toBe(false);
    expect(profile.hasReact).toBe(true);
    expect(profile.hasNext).toBe(true);
    expect(profile.hasNextAppRouter).toBe(true);
    expect(profile.hasTests).toBe(true);
    expect(profile.metrics.importCount).toBe(3);
    expect(profile.metrics.exportCount).toBe(3);
    expect(profile.metrics.functionCount).toBe(3);
    expect(profile.metrics.componentCount).toBe(1);
    expect(profile.metrics.hookCount).toBe(1);
    expect(profile.metrics.typeShapeCount).toBe(1);
  });

  test("builds an unknown empty profile without findings", () => {
    const profile = buildProjectProfileFromParsedFiles([], ".");

    expect(profile.framework).toBe("unknown");
    expect(profile.frameworks).toEqual([]);
    expect(profile.languages).toEqual([]);
    expect(profile.hasTests).toBe(false);
    expect(profile.metrics.totalFiles).toBe(0);
    expect(profile.metrics.parsedFiles).toBe(0);
    expect(profile.metrics.errorFiles).toBe(0);
    expect(profile.summary).toBe("Project profile generated from parsed files.");
  });
});

