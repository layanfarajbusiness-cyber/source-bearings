import { describe, expect, test } from "vitest";
import type { FileContext } from "@procli/quality/context/file-context";
import { buildCrossFileProjectModel } from "@procli/quality/rules/cross-file/project-model";
import {
  getImportsForFile,
  getImportedByForFile,
  findImportCycles,
  getOrphanCandidates,
} from "@procli/quality/project-model/import-graph";

function file(path: string, source: string, overrides: Partial<FileContext> = {}): FileContext {
  return {
    filePath: path,
    relativePath: path,
    path,
    extension: path.endsWith(".tsx") ? ".tsx" : ".ts",
    source,
    content: source,
    language: path.endsWith(".tsx") ? "typescript-react" : "typescript",
    classification: {
      role: "service",
      roles: ["service"],
      layer: "lib",
      runtime: "shared",
      language: path.endsWith(".tsx") ? "typescript-react" : "typescript",
      reasons: [],
    },
    imports: [],
    exports: [],
    functions: [],
    components: [],
    dependencies: [],
    metrics: {
      linesOfCode: source.split(/\r?\n/).length,
      nonEmptyLines: source.split(/\r?\n/).filter((line) => line.trim()).length,
      commentLines: 0,
      importCount: 0,
      exportCount: 0,
      functionCount: 0,
      componentCount: 0,
      hookCount: 0,
      complexity: 1,
    },
    isIgnored: false,
    isGenerated: false,
    isTestFile: false,
    isClientFile: false,
    isServerFile: true,
    isRouteFile: false,
    isApiFile: false,
    isConfigFile: false,
    isEmpty: false,
    errors: [],
    warnings: [],
    metadata: {},
    ...overrides,
  } as FileContext;
}

describe("buildCrossFileProjectModel", () => {
  test("builds a reusable import graph from cross-file rule files", () => {
    const model = buildCrossFileProjectModel({
      files: [
        file("src/app/page.tsx", `import { Button } from "../components/Button";`),
        file("src/components/Button.tsx", `export function Button() { return <button />; }`),
      ],
    });

    expect(model.files).toHaveLength(2);
    expect(model.graph.nodes.size).toBe(2);

    expect(getImportsForFile(model.graph, "src/app/page.tsx")).toHaveLength(1);
    expect(getImportedByForFile(model.graph, "src/components/Button.tsx")).toHaveLength(1);
  });

  test("keeps graph queries available for cycles and orphan candidates", () => {
    const model = buildCrossFileProjectModel({
      files: [
        file("src/lib/a.ts", `import { b } from "./b"; export const a = b;`),
        file("src/lib/b.ts", `import { a } from "./a"; export const b = a;`),
        file("src/lib/orphan.ts", `export const orphan = true;`),
      ],
    });

    expect(findImportCycles(model.graph)).toHaveLength(1);

    expect(getOrphanCandidates(model.graph).map((candidate) => candidate.filePath)).toContain(
      "src/lib/orphan.ts",
    );
  });

  test("respects generated and ignored file exclusions by default", () => {
    const model = buildCrossFileProjectModel({
      files: [
        file("src/lib/a.ts", `export const a = 1;`),
        file("src/lib/generated.ts", `export const generated = 1;`, {
          isGenerated: true,
        }),
        file("src/lib/ignored.ts", `export const ignored = 1;`, {
          isIgnored: true,
        }),
      ],
    });

    expect([...model.graph.nodes.keys()].sort()).toEqual(["src/lib/a.ts"]);
  });

  test("can include generated and ignored files when explicitly requested", () => {
    const model = buildCrossFileProjectModel({
      includeGenerated: true,
      includeIgnored: true,
      files: [
        file("src/lib/a.ts", `export const a = 1;`),
        file("src/lib/generated.ts", `export const generated = 1;`, {
          isGenerated: true,
        }),
        file("src/lib/ignored.ts", `export const ignored = 1;`, {
          isIgnored: true,
        }),
      ],
    });

    expect([...model.graph.nodes.keys()].sort()).toEqual([
      "src/lib/a.ts",
      "src/lib/generated.ts",
      "src/lib/ignored.ts",
    ]);
  });
});
