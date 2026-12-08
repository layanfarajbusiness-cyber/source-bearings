import { describe, expect, test } from "vitest";

import {
  buildApiCallerMap,
  findInternalApiFetchCalls,
  toApiRoutePath,
} from "@procli/quality/rules/cross-file/project-model/api-caller-map";
import type { FileContext } from "@procli/quality/context/file-context";

function file(filePath: string, source: string): FileContext {
  return {
    filePath,
    absolutePath: `/repo/${filePath}`,
    relativePath: filePath,
    extension: filePath.endsWith(".tsx") ? ".tsx" : ".ts",
    status: "ready",
    source,
    content: source,
    classification: {
      role: filePath.includes("/api/") ? "api_route" : filePath.endsWith(".tsx") ? "component" : "service",
      roles: [filePath.includes("/api/") ? "api_route" : filePath.endsWith(".tsx") ? "component" : "service"],
      layer: filePath.includes("/app/") ? "app" : "features",
      runtime: source.includes('"use client"') ? "client" : "shared",
      language: filePath.endsWith(".tsx") ? "typescript-react" : "typescript",
      reasons: ["test fixture"],
    },
    metrics: {
      sizeBytes: source.length,
      lineCount: source.split(/\r?\n/).length,
      nonEmptyLineCount: source.split(/\r?\n/).filter((line) => line.trim()).length,
      importCount: 0,
      exportCount: 0,
      functionCount: 0,
      componentCount: filePath.endsWith(".tsx") ? 1 : 0,
      hookCount: 0,
      typeShapeCount: 0,
    },
    imports: [],
    exports: [],
    dependencies: [],
    dependents: [],
    roles: [],
    language: filePath.endsWith(".tsx") ? "typescript-react" : "typescript",
    isGenerated: false,
    isIgnored: false,
    isTestFile: false,
    isConfigFile: false,
    isRouteFile: /\/route\.(ts|tsx|js|jsx)$/.test(filePath),
    isApiFile: filePath.includes("/api/"),
    isClientFile: source.includes('"use client"'),
    isServerFile: false,
    isEmpty: source.trim().length === 0,
    errors: [],
    warnings: [],
    metadata: {},
  };
}

describe("api-caller-map", () => {
  test("converts app route files to API paths", () => {
    expect(toApiRoutePath("src/app/api/users/route.ts")).toBe("/api/users");
    expect(toApiRoutePath("src/app/api/users/[id]/route.ts")).toBe("/api/users/[id]");
  });

  test("converts pages API files to API paths", () => {
    expect(toApiRoutePath("src/pages/api/users.ts")).toBe("/api/users");
    expect(toApiRoutePath("src/pages/api/users/[id].ts")).toBe("/api/users/[id]");
  });

  test("extracts internal fetch calls", () => {
    const calls = findInternalApiFetchCalls(`
      await fetch("/api/users");
      await fetch('/api/orders?limit=10');
    `);

    expect(calls.map((call) => call.apiPath)).toEqual([
      "/api/users",
      "/api/orders?limit=10",
    ]);
  });

  test("maps callers to existing route files", () => {
    const map = buildApiCallerMap([
      file("src/app/api/users/route.ts", "export async function GET() { return Response.json([]); }"),
      file(
        "src/features/users/components/UsersClient.tsx",
        '"use client";\nexport async function UsersClient() { await fetch("/api/users"); return <section />; }',
      ),
    ]);

    expect(map.routes).toEqual([
      {
        routePath: "/api/users",
        filePath: "src/app/api/users/route.ts",
      },
    ]);

    expect(map.callers).toEqual([
      expect.objectContaining({
        callerFilePath: "src/features/users/components/UsersClient.tsx",
        apiPath: "/api/users",
        routeFilePath: "src/app/api/users/route.ts",
      }),
    ]);
  });

  test("ignores fetch calls without matching internal route files", () => {
    const map = buildApiCallerMap([
      file(
        "src/features/users/components/UsersClient.tsx",
        '"use client";\nexport async function UsersClient() { await fetch("/api/missing"); return <section />; }',
      ),
    ]);

    expect(map.callers).toEqual([]);
  });
});
