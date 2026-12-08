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

describe("buildQualityImportGraph", () => {
  test("creates graph nodes from active files", () => {
    const graph = buildQualityImportGraph({
      files: [
        createFile({
          filePath: "src/app/page.tsx",
          relativePath: "src/app/page.tsx",
          extension: ".tsx",
          isServerFile: true,
        }),
        createFile({
          filePath: "src/components/Button.tsx",
          relativePath: "src/components/Button.tsx",
          extension: ".tsx",
          isClientFile: true,
        }),
      ],
    });

    expect(graph.summary.fileCount).toBe(2);
    expect(graph.nodes.get("src/app/page.tsx")).toMatchObject({
      layer: "app",
      runtime: "server",
      isEntryPoint: true,
    });
    expect(graph.nodes.get("src/components/Button.tsx")).toMatchObject({
      layer: "components",
      runtime: "client",
      isEntryPoint: false,
    });
  });

  test("skips ignored and generated files by default", () => {
    const graph = buildQualityImportGraph({
      files: [
        createFile({ filePath: "src/app/page.tsx", relativePath: "src/app/page.tsx" }),
        createFile({
          filePath: "src/generated/client.ts",
          relativePath: "src/generated/client.ts",
          isGenerated: true,
        }),
        createFile({
          filePath: "src/ignored.ts",
          relativePath: "src/ignored.ts",
          isIgnored: true,
        }),
      ],
    });

    expect([...graph.nodes.keys()]).toEqual(["src/app/page.tsx"]);
  });

  test("can include generated and ignored files when explicitly requested", () => {
    const graph = buildQualityImportGraph({
      files: [
        createFile({
          filePath: "src/generated/client.ts",
          relativePath: "src/generated/client.ts",
          isGenerated: true,
        }),
        createFile({
          filePath: "src/ignored.ts",
          relativePath: "src/ignored.ts",
          isIgnored: true,
        }),
      ],
      options: {
        includeGenerated: true,
        includeIgnored: true,
      },
    });

    expect(graph.summary.fileCount).toBe(2);
    expect(graph.nodes.get("src/generated/client.ts")).toMatchObject({
      layer: "generated",
      isGenerated: true,
    });
    expect(graph.nodes.get("src/ignored.ts")).toMatchObject({
      isIgnored: true,
    });
  });

  test("marks route api and barrel metadata", () => {
    const graph = buildQualityImportGraph({
      files: [
        createFile({
          filePath: "src/app/api/users/route.ts",
          relativePath: "src/app/api/users/route.ts",
          isRouteFile: true,
          isApiFile: true,
        }),
        createFile({
          filePath: "src/lib/index.ts",
          relativePath: "src/lib/index.ts",
        }),
      ],
    });

    expect(graph.nodes.get("src/app/api/users/route.ts")).toMatchObject({
      isEntryPoint: true,
      isRouteFile: true,
      isApiFile: true,
    });

    expect(graph.nodes.get("src/lib/index.ts")).toMatchObject({
      isBarrelFile: true,
    });
  });
});
