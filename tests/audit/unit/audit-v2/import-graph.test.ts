import { describe, expect, test } from "vitest";
import {
  buildImportGraph,
  getAstProjectFileBySourceFile,
  getGraphSummary,
  getImportedByForFile,
  getImportsForFile,
  getPackageImports,
  getTransitiveImporters,
  getTransitiveImports,
  getUnresolvedImports,
  importsFile,
  resolveImportPath,
  sourceFileImportsModule,
  sourceFileImportsPackage,
  transitivelyImportsFile,
} from "@procli/audit/graph/import-graph";
import { createAstProjectFromFiles } from "@procli/audit/ast/ast-project";
import {
  FileRole,
  type ClassifiedFile,
} from "@procli/audit/types/file-role";

describe("audit-v2 import graph", () => {
  test("builds direct relative import edges", () => {
    const astProject = createAstProjectFromFiles([
      makeFile({
        path: "src/app/page.tsx",
        fileName: "page.tsx",
        extension: ".tsx",
        content: `
          import { Button } from "../components/Button";

          export default function Page() {
            return <Button />;
          }
        `,
        roles: [FileRole.PAGE],
      }),
      makeFile({
        path: "src/components/Button.tsx",
        fileName: "Button.tsx",
        extension: ".tsx",
        content: `
          export function Button() {
            return <button>Click</button>;
          }
        `,
        roles: [FileRole.COMPONENT],
      }),
    ]);

    const graph = buildImportGraph(astProject);
    const imports = getImportsForFile(graph, "src/app/page.tsx");

    expect(imports).toHaveLength(1);
    expect(imports[0]).toMatchObject({
      fromPath: "src/app/page.tsx",
      toPath: "src/components/Button.tsx",
      moduleSpecifier: "../components/Button",
      kind: "relative",
      line: 2,
    });

    expect(
      getImportedByForFile(graph, "src/components/Button.tsx"),
    ).toHaveLength(1);
    expect(
      importsFile(graph, "src/app/page.tsx", "src/components/Button.tsx"),
    ).toBe(true);
  });

  test("resolves alias imports using @ slash", () => {
    const astProject = createAstProjectFromFiles([
      makeFile({
        path: "src/app/page.tsx",
        fileName: "page.tsx",
        extension: ".tsx",
        content: `
          import { formatDate } from "@/lib/format-date";

          export default function Page() {
            return <main>{formatDate(new Date())}</main>;
          }
        `,
      }),
      makeFile({
        path: "src/lib/format-date.ts",
        fileName: "format-date.ts",
        extension: ".ts",
        content: `
          export function formatDate(date: Date) {
            return date.toISOString();
          }
        `,
      }),
    ]);

    const graph = buildImportGraph(astProject);
    const imports = getImportsForFile(graph, "src/app/page.tsx");

    expect(imports).toHaveLength(1);
    expect(imports[0]).toMatchObject({
      toPath: "src/lib/format-date.ts",
      kind: "alias",
      moduleSpecifier: "@/lib/format-date",
    });
  });

  test("resolves index file imports", () => {
    const astProject = createAstProjectFromFiles([
      makeFile({
        path: "src/app/page.tsx",
        fileName: "page.tsx",
        extension: ".tsx",
        content: `
          import { Card } from "../components/Card";

          export default function Page() {
            return <Card />;
          }
        `,
      }),
      makeFile({
        path: "src/components/Card/index.tsx",
        fileName: "index.tsx",
        extension: ".tsx",
        content: `
          export function Card() {
            return <section>Card</section>;
          }
        `,
      }),
    ]);

    const graph = buildImportGraph(astProject);

    expect(getImportsForFile(graph, "src/app/page.tsx")[0]).toMatchObject({
      toPath: "src/components/Card/index.tsx",
      kind: "relative",
    });
  });

  test("marks package imports without resolving to project files", () => {
    const astProject = createAstProjectFromFiles([
      makeFile({
        path: "src/app/page.tsx",
        fileName: "page.tsx",
        extension: ".tsx",
        content: `
          import React from "react";
          import { z } from "zod";

          export default function Page() {
            return <main>Hello</main>;
          }
        `,
      }),
    ]);

    const graph = buildImportGraph(astProject);
    const packageImports = getPackageImports(graph);

    expect(packageImports).toHaveLength(2);
    expect(packageImports.map((edge) => edge.moduleSpecifier).sort()).toEqual([
      "react",
      "zod",
    ]);
    expect(packageImports.every((edge) => edge.toPath === null)).toBe(true);
    expect(packageImports.every((edge) => edge.kind === "package")).toBe(true);
  });

  test("marks unresolved relative imports", () => {
    const astProject = createAstProjectFromFiles([
      makeFile({
        path: "src/app/page.tsx",
        fileName: "page.tsx",
        extension: ".tsx",
        content: `
          import { Missing } from "../components/Missing";

          export default function Page() {
            return <Missing />;
          }
        `,
      }),
    ]);

    const graph = buildImportGraph(astProject);
    const unresolved = getUnresolvedImports(graph);

    expect(unresolved).toHaveLength(1);
    expect(unresolved[0]).toMatchObject({
      fromPath: "src/app/page.tsx",
      toPath: null,
      moduleSpecifier: "../components/Missing",
      kind: "unresolved",
    });
  });

  test("collects transitive imports", () => {
    const astProject = createAstProjectFromFiles([
      makeFile({
        path: "src/app/page.tsx",
        fileName: "page.tsx",
        extension: ".tsx",
        content: `
          import { A } from "../components/A";
          export default function Page() { return <A />; }
        `,
      }),
      makeFile({
        path: "src/components/A.tsx",
        fileName: "A.tsx",
        extension: ".tsx",
        content: `
          import { helper } from "../lib/helper";
          export function A() { return <div>{helper()}</div>; }
        `,
      }),
      makeFile({
        path: "src/lib/helper.ts",
        fileName: "helper.ts",
        extension: ".ts",
        content: `
          export function helper() { return "ok"; }
        `,
      }),
    ]);

    const graph = buildImportGraph(astProject);
    const transitive = getTransitiveImports(graph, "src/app/page.tsx");

    expect(transitive.map((edge) => edge.toPath)).toEqual([
      "src/components/A.tsx",
      "src/lib/helper.ts",
    ]);

    expect(
      transitivelyImportsFile(graph, "src/app/page.tsx", "src/lib/helper.ts"),
    ).toBe(true);
  });

  test("collects transitive importers", () => {
    const astProject = createAstProjectFromFiles([
      makeFile({
        path: "src/app/page.tsx",
        fileName: "page.tsx",
        extension: ".tsx",
        content: `
          import { A } from "../components/A";
          export default function Page() { return <A />; }
        `,
      }),
      makeFile({
        path: "src/components/A.tsx",
        fileName: "A.tsx",
        extension: ".tsx",
        content: `
          import { helper } from "../lib/helper";
          export function A() { return <div>{helper()}</div>; }
        `,
      }),
      makeFile({
        path: "src/lib/helper.ts",
        fileName: "helper.ts",
        extension: ".ts",
        content: `
          export function helper() { return "ok"; }
        `,
      }),
    ]);

    const graph = buildImportGraph(astProject);
    const importers = getTransitiveImporters(graph, "src/lib/helper.ts");

    expect(importers.map((edge) => edge.fromPath)).toEqual([
      "src/components/A.tsx",
      "src/app/page.tsx",
    ]);
  });

  test("respects maxDepth in transitive imports", () => {
    const astProject = createAstProjectFromFiles([
      makeFile({
        path: "src/a.ts",
        fileName: "a.ts",
        extension: ".ts",
        content: `import { b } from "./b"; export const a = b;`,
      }),
      makeFile({
        path: "src/b.ts",
        fileName: "b.ts",
        extension: ".ts",
        content: `import { c } from "./c"; export const b = c;`,
      }),
      makeFile({
        path: "src/c.ts",
        fileName: "c.ts",
        extension: ".ts",
        content: `export const c = 1;`,
      }),
    ]);

    const graph = buildImportGraph(astProject);
    const transitive = getTransitiveImports(graph, "src/a.ts", {
      maxDepth: 0,
    });

    expect(transitive.map((edge) => edge.toPath)).toEqual(["src/b.ts"]);
  });

  test("can include package imports in transitive import collection", () => {
    const astProject = createAstProjectFromFiles([
      makeFile({
        path: "src/a.ts",
        fileName: "a.ts",
        extension: ".ts",
        content: `
          import { b } from "./b";
          import { z } from "zod";
          export const a = b;
        `,
      }),
      makeFile({
        path: "src/b.ts",
        fileName: "b.ts",
        extension: ".ts",
        content: `export const b = 1;`,
      }),
    ]);

    const graph = buildImportGraph(astProject);
    const withoutPackages = getTransitiveImports(graph, "src/a.ts");
    const withPackages = getTransitiveImports(graph, "src/a.ts", {
      includePackages: true,
    });

    expect(withoutPackages.map((edge) => edge.moduleSpecifier)).toEqual([
      "./b",
    ]);
    expect(withPackages.map((edge) => edge.moduleSpecifier).sort()).toEqual([
      "./b",
      "zod",
    ]);
  });

  test("handles circular imports without infinite recursion", () => {
    const astProject = createAstProjectFromFiles([
      makeFile({
        path: "src/a.ts",
        fileName: "a.ts",
        extension: ".ts",
        content: `import { b } from "./b"; export const a = b;`,
      }),
      makeFile({
        path: "src/b.ts",
        fileName: "b.ts",
        extension: ".ts",
        content: `import { a } from "./a"; export const b = a;`,
      }),
    ]);

    const graph = buildImportGraph(astProject);
    const transitive = getTransitiveImports(graph, "src/a.ts");

    expect(transitive.map((edge) => edge.toPath)).toEqual([
      "src/b.ts",
      "src/a.ts",
    ]);
  });

  test("omits declaration-level type-only imports from runtime edges", () => {
    const files = [
      makeFile({
        path: "src/client.ts",
        content: `
          import type { AdminResult } from "./admin";

          export type ClientResult = AdminResult;
        `,
      }),
      makeFile({
        path: "src/admin.ts",
        content: `
          export type AdminResult = {
            ok: boolean;
          };
        `,
      }),
    ];

    const project = createAstProjectFromFiles(files);
    const graph = buildImportGraph(project);

    expect(getImportsForFile(graph, "src/client.ts")).toEqual([]);
    expect(
      graph.edges.some(
        (edge) =>
          edge.fromPath === "src/client.ts" && edge.toPath === "src/admin.ts",
      ),
    ).toBe(false);
  });

  test("keeps mixed type-and-runtime imports in runtime edges", () => {
    const files = [
      makeFile({
        path: "src/client.ts",
        content: `
          import {
            type AdminResult,
            createAdmin,
          } from "./admin";

          export const admin = createAdmin();
          export type ClientResult = AdminResult;
        `,
      }),
      makeFile({
        path: "src/admin.ts",
        content: `
          export type AdminResult = {
            ok: boolean;
          };

          export function createAdmin() {
            return { ok: true };
          }
        `,
      }),
    ];

    const project = createAstProjectFromFiles(files);
    const graph = buildImportGraph(project);

    expect(getImportsForFile(graph, "src/client.ts")).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          fromPath: "src/client.ts",
          toPath: "src/admin.ts",
          moduleSpecifier: "./admin",
          kind: "relative",
        }),
      ]),
    );
  });

  test("resolves import paths directly", () => {
    const astProject = createAstProjectFromFiles([
      makeFile({
        path: "src/app/page.tsx",
        fileName: "page.tsx",
        extension: ".tsx",
        content: `export default function Page() { return null; }`,
      }),
      makeFile({
        path: "src/lib/utils.ts",
        fileName: "utils.ts",
        extension: ".ts",
        content: `export const value = 1;`,
      }),
    ]);

    expect(
      resolveImportPath("src/app/page.tsx", "../lib/utils", astProject),
    ).toEqual({
      path: "src/lib/utils.ts",
      kind: "relative",
    });

    expect(
      resolveImportPath("src/app/page.tsx", "@/lib/utils", astProject),
    ).toEqual({
      path: "src/lib/utils.ts",
      kind: "alias",
    });

    expect(resolveImportPath("src/app/page.tsx", "react", astProject)).toEqual({
      path: null,
      kind: "package",
    });

    expect(
      resolveImportPath("src/app/page.tsx", "../missing", astProject),
    ).toEqual({
      path: null,
      kind: "unresolved",
    });
  });

  test("detects package imports from a source file", () => {
    const astProject = createAstProjectFromFiles([
      makeFile({
        path: "src/app/page.tsx",
        fileName: "page.tsx",
        extension: ".tsx",
        content: `
          import React from "react";
          import { auth } from "@clerk/nextjs/server";

          export default function Page() {
            return <main>Hello</main>;
          }
        `,
      }),
    ]);

    const sourceFile = astProject.files[0]?.sourceFile;

    expect(sourceFile).toBeDefined();
    expect(sourceFileImportsModule(sourceFile!, "react")).toBe(true);
    expect(sourceFileImportsPackage(sourceFile!, "@clerk/nextjs")).toBe(true);
    expect(sourceFileImportsPackage(sourceFile!, "zod")).toBe(false);
  });

  test("returns graph summary", () => {
    const astProject = createAstProjectFromFiles([
      makeFile({
        path: "src/a.ts",
        fileName: "a.ts",
        extension: ".ts",
        content: `
          import { b } from "./b";
          import React from "react";
          import { Missing } from "./missing";
          export const a = b;
        `,
      }),
      makeFile({
        path: "src/b.ts",
        fileName: "b.ts",
        extension: ".ts",
        content: `export const b = 1;`,
      }),
    ]);

    const graph = buildImportGraph(astProject);

    expect(getGraphSummary(graph)).toEqual({
      fileCount: 2,
      edgeCount: 3,
      packageImportCount: 1,
      unresolvedImportCount: 1,
    });
  });

  test("maps source file back to AST project file", () => {
    const astProject = createAstProjectFromFiles([
      makeFile({
        path: "src/a.ts",
        fileName: "a.ts",
        extension: ".ts",
        content: `export const a = 1;`,
      }),
    ]);

    const sourceFile = astProject.files[0]?.sourceFile;
    const astFile = getAstProjectFileBySourceFile(astProject, sourceFile!);

    expect(astFile).toMatchObject({
      path: "src/a.ts",
    });
    expect(
      getAstProjectFileBySourceFile(
        astProject,
        astProject.project.createSourceFile(
          "/virtual/project/src/other.ts",
          "export const other = 1;",
          { overwrite: true },
        ),
      ),
    ).toBeNull();
  });
});

function makeFile(overrides: Partial<ClassifiedFile> = {}): ClassifiedFile {
  const filePath = overrides.path ?? "src/app/page.tsx";
  const fileName =
    overrides.fileName ?? filePath.split(/[\\/]/).at(-1) ?? "page.tsx";

  return {
    absolutePath: overrides.absolutePath ?? `/fake/project/${filePath}`,
    path: filePath,
    fileName,
    extension: overrides.extension ?? getExtension(fileName),
    content: overrides.content ?? "",
    roles: overrides.roles ?? [FileRole.UNKNOWN],
  };
}

function getExtension(fileName: string): string {
  if (fileName === ".gitignore") {
    return ".gitignore";
  }

  if (fileName === ".env" || fileName.startsWith(".env.")) {
    return fileName;
  }

  const dotIndex = fileName.lastIndexOf(".");

  return dotIndex === -1 ? "" : fileName.slice(dotIndex);
}
