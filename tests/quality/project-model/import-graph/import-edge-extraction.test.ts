import { describe, expect, test } from "vitest";
import type { FileContext } from "@procli/quality/context/file-context";
import { buildQualityImportGraph } from "@procli/quality/project-model/import-graph";

function createFile(overrides: Partial<FileContext>): FileContext {
  return {
    filePath: overrides.filePath ?? "src/example.ts",
    relativePath: overrides.relativePath ?? overrides.filePath ?? "src/example.ts",
    extension: overrides.extension ?? ".ts",
    source: overrides.source ?? "",
    content: overrides.content ?? overrides.source ?? "",
    size: overrides.size ?? 0,
    lines: overrides.lines ?? 1,
    classification: overrides.classification ?? {
      role: "unknown",
      roles: ["unknown"],
      layer: "unknown",
      runtime: "unknown",
      language: "typescript",
      reasons: [],
    },
    imports: overrides.imports ?? [],
    exports: overrides.exports ?? [],
    metrics: overrides.metrics ?? {},
    isIgnored: overrides.isIgnored ?? false,
    isGenerated: overrides.isGenerated ?? false,
    isTestFile: overrides.isTestFile ?? false,
    isClientFile: overrides.isClientFile ?? false,
    isServerFile: overrides.isServerFile ?? false,
    isRouteFile: overrides.isRouteFile ?? false,
    isApiFile: overrides.isApiFile ?? false,
    isConfigFile: overrides.isConfigFile ?? false,
    isEmpty: overrides.isEmpty ?? false,
    errors: overrides.errors ?? [],
    warnings: overrides.warnings ?? [],
    metadata: overrides.metadata ?? {},
    ...overrides,
  } as FileContext;
}

describe("quality import graph edge extraction", () => {
  test("extracts relative import edges", () => {
    const graph = buildQualityImportGraph({
      files: [
        createFile({
          filePath: "src/app/page.tsx",
          relativePath: "src/app/page.tsx",
          source: `
            import { Button } from "../components/Button";
            export default function Page() {
              return <Button />;
            }
          `,
        }),
        createFile({
          filePath: "src/components/Button.tsx",
          relativePath: "src/components/Button.tsx",
          source: `export function Button() { return <button />; }`,
        }),
      ],
    });

    expect(graph.edges).toHaveLength(1);
    expect(graph.edges[0]).toMatchObject({
      fromPath: "src/app/page.tsx",
      toPath: "src/components/Button.tsx",
      moduleSpecifier: "../components/Button",
      kind: "relative",
      isReExport: false,
    });
    expect(graph.importsByFile.get("src/app/page.tsx")).toHaveLength(1);
    expect(graph.importedBy.get("src/components/Button.tsx")).toHaveLength(1);
    expect(graph.summary.edgeCount).toBe(1);
  });

  test("extracts alias imports using @ slash", () => {
    const graph = buildQualityImportGraph({
      files: [
        createFile({
          filePath: "src/app/page.tsx",
          relativePath: "src/app/page.tsx",
          source: `import { formatDate } from "@/lib/format-date";`,
        }),
        createFile({
          filePath: "src/lib/format-date.ts",
          relativePath: "src/lib/format-date.ts",
          source: `export function formatDate() { return ""; }`,
        }),
      ],
    });

    expect(graph.edges[0]).toMatchObject({
      toPath: "src/lib/format-date.ts",
      kind: "alias",
    });
  });

  test("resolves index barrel file imports", () => {
    const graph = buildQualityImportGraph({
      files: [
        createFile({
          filePath: "src/app/page.tsx",
          relativePath: "src/app/page.tsx",
          source: `import { Card } from "../components/Card";`,
        }),
        createFile({
          filePath: "src/components/Card/index.tsx",
          relativePath: "src/components/Card/index.tsx",
          source: `export function Card() { return <section />; }`,
        }),
      ],
    });

    expect(graph.edges[0]).toMatchObject({
      toPath: "src/components/Card/index.tsx",
      kind: "relative",
    });
  });

  test("marks package imports without resolving to project files", () => {
    const graph = buildQualityImportGraph({
      files: [
        createFile({
          filePath: "src/app/page.tsx",
          relativePath: "src/app/page.tsx",
          source: `
            import React from "react";
            import { z } from "zod";
          `,
        }),
      ],
    });

    expect(graph.edges).toHaveLength(2);
    expect(graph.edges.every((edge) => edge.kind === "package")).toBe(true);
    expect(graph.edges.every((edge) => edge.toPath === null)).toBe(true);
    expect(graph.summary.packageImportCount).toBe(2);
  });

  test("marks unresolved local imports", () => {
    const graph = buildQualityImportGraph({
      files: [
        createFile({
          filePath: "src/app/page.tsx",
          relativePath: "src/app/page.tsx",
          source: `import { Missing } from "../components/Missing";`,
        }),
      ],
    });

    expect(graph.edges[0]).toMatchObject({
      toPath: null,
      kind: "unresolved",
      moduleSpecifier: "../components/Missing",
    });
    expect(graph.diagnostics.unresolvedImports).toHaveLength(1);
    expect(graph.summary.unresolvedImportCount).toBe(1);
  });

  test("extracts import specifiers", () => {
    const graph = buildQualityImportGraph({
      files: [
        createFile({
          filePath: "src/app/page.tsx",
          relativePath: "src/app/page.tsx",
          source: `
            import DefaultThing, { named as localNamed, type User } from "../lib/things";
          `,
        }),
        createFile({
          filePath: "src/lib/things.ts",
          relativePath: "src/lib/things.ts",
          source: `export const named = 1; export type User = { id: string };`,
        }),
      ],
    });

    expect(graph.edges[0]?.specifiers).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          kind: "default",
          importedName: "default",
          localName: "DefaultThing",
        }),
        expect.objectContaining({
          kind: "named",
          importedName: "named",
          localName: "localNamed",
        }),
        expect.objectContaining({
          kind: "type-only",
          importedName: "User",
          localName: "User",
          isTypeOnly: true,
        }),
      ]),
    );
  });

  test("extracts exports and re-export edges", () => {
    const graph = buildQualityImportGraph({
      files: [
        createFile({
          filePath: "src/lib/index.ts",
          relativePath: "src/lib/index.ts",
          source: `
            export { formatDate } from "./format-date";
            export type { User } from "./types";
          `,
        }),
        createFile({
          filePath: "src/lib/format-date.ts",
          relativePath: "src/lib/format-date.ts",
          source: `export function formatDate() { return ""; }`,
        }),
        createFile({
          filePath: "src/lib/types.ts",
          relativePath: "src/lib/types.ts",
          source: `export type User = { id: string };`,
        }),
      ],
    });

    expect(graph.edges).toHaveLength(2);
    expect(graph.edges.every((edge) => edge.isReExport)).toBe(true);
    expect(graph.edges.map((edge) => edge.toPath).sort()).toEqual([
      "src/lib/format-date.ts",
      "src/lib/types.ts",
    ]);

    expect(graph.exports).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          filePath: "src/lib/format-date.ts",
          exportedName: "formatDate",
        }),
        expect.objectContaining({
          filePath: "src/lib/types.ts",
          exportedName: "User",
          isTypeOnly: true,
        }),
      ]),
    );
  });
});
