import { describe, expect, test } from "vitest";
import type { FileContext } from "@procli/quality/context/file-context";
import {
  buildQualityImportGraph,
  findImportCycles,
  followsBarrelReExport,
  getFanIn,
  getFanOut,
  getImportedByForFile,
  getImportsForFile,
  getOrphanCandidates,
  getPackageImports,
  getTransitiveImporters,
  getTransitiveImports,
  getUnresolvedImports,
  importsFile,
  transitivelyImportsFile,
} from "@procli/quality/project-model/import-graph";

function file(path: string, source: string, overrides: Partial<FileContext> = {}): FileContext {
  return {
    filePath: path,
    relativePath: path,
    absolutePath: `/repo/${path}`,
    extension: path.slice(path.lastIndexOf(".")),
    source,
    content: source,
    sizeBytes: source.length,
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

describe("quality import graph queries", () => {
  test("returns direct imports and importers", () => {
    const graph = buildQualityImportGraph({
      files: [
        file("src/app/page.tsx", `import { Button } from "../components/Button";`),
        file("src/components/Button.tsx", `export function Button() { return null; }`),
      ],
    });

    expect(getImportsForFile(graph, "src/app/page.tsx")).toHaveLength(1);
    expect(getImportedByForFile(graph, "src/components/Button.tsx")).toHaveLength(1);
    expect(importsFile(graph, "src/app/page.tsx", "src/components/Button.tsx")).toBe(true);
  });

  test("walks transitive imports and importers", () => {
    const graph = buildQualityImportGraph({
      files: [
        file("src/app/page.tsx", `import { A } from "../components/A";`),
        file("src/components/A.tsx", `import { helper } from "../lib/helper";`),
        file("src/lib/helper.ts", `export const helper = 1;`),
      ],
    });

    expect(getTransitiveImports(graph, "src/app/page.tsx").map((edge) => edge.toPath)).toEqual([
      "src/components/A.tsx",
      "src/lib/helper.ts",
    ]);

    expect(
      getTransitiveImporters(graph, "src/lib/helper.ts").map((edge) => edge.fromPath),
    ).toEqual(["src/components/A.tsx", "src/app/page.tsx"]);

    expect(transitivelyImportsFile(graph, "src/app/page.tsx", "src/lib/helper.ts")).toBe(true);
  });

  test("detects import cycles", () => {
    const graph = buildQualityImportGraph({
      files: [
        file("src/lib/a.ts", `import { b } from "./b"; export const a = b;`),
        file("src/lib/b.ts", `import { c } from "./c"; export const b = c;`),
        file("src/lib/c.ts", `import { a } from "./a"; export const c = a;`),
      ],
    });

    const cycles = findImportCycles(graph);

    expect(cycles).toHaveLength(1);
    expect(cycles[0]?.files).toEqual([
      "src/lib/a.ts",
      "src/lib/b.ts",
      "src/lib/c.ts",
      "src/lib/a.ts",
    ]);
    expect(cycles[0]?.edges).toHaveLength(3);
  });

  test("reports fan-in and fan-out", () => {
    const graph = buildQualityImportGraph({
      files: [
        file("src/app/page.tsx", `import { a } from "../lib/a"; import { b } from "../lib/b";`),
        file("src/features/x.ts", `import { a } from "../lib/a";`),
        file("src/lib/a.ts", `export const a = 1;`),
        file("src/lib/b.ts", `export const b = 1;`),
      ],
    });

    expect(getFanIn(graph)[0]).toMatchObject({
      filePath: "src/lib/a.ts",
      count: 2,
    });

    expect(getFanOut(graph)[0]).toMatchObject({
      filePath: "src/app/page.tsx",
      count: 2,
    });
  });

  test("returns orphan candidates but excludes routes and barrels", () => {
    const graph = buildQualityImportGraph({
      files: [
        file("src/app/page.tsx", `export default function Page() { return null; }`, {
          isRouteFile: true,
        }),
        file("src/components/index.ts", `export { Button } from "./Button";`),
        file("src/components/Button.tsx", `export function Button() { return null; }`),
        file("src/lib/orphan.ts", `export const orphan = true;`),
      ],
    });

    expect(getOrphanCandidates(graph).map((candidate) => candidate.filePath)).toEqual([
      "src/lib/orphan.ts",
    ]);
  });

  test("returns package and unresolved imports", () => {
    const graph = buildQualityImportGraph({
      files: [
        file(
          "src/app/page.tsx",
          `
            import React from "react";
            import { Missing } from "../missing";
          `,
        ),
      ],
    });

    expect(getPackageImports(graph).map((edge) => edge.moduleSpecifier)).toEqual(["react"]);
    expect(getUnresolvedImports(graph).map((edge) => edge.moduleSpecifier)).toEqual([
      "../missing",
    ]);
  });

  test("follows barrel re-export chains", () => {
    const graph = buildQualityImportGraph({
      files: [
        file("src/components/index.ts", `export { Button } from "./Button";`),
        file("src/components/Button.tsx", `export { Label } from "./Label";`),
        file("src/components/Label.tsx", `export function Label() { return null; }`),
      ],
    });

    expect(
      followsBarrelReExport(graph, "src/components/index.ts").map((edge) => edge.toPath),
    ).toEqual(["src/components/Button.tsx", "src/components/Label.tsx"]);
  });
});
