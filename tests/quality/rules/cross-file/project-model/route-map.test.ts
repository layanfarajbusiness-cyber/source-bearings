import { describe, expect, test } from "vitest";

import {
  buildRouteMap,
  toRouteDefinition,
} from "@procli/quality/rules/cross-file/project-model/route-map";
import type { FileContext } from "@procli/quality/context/file-context";

function file(filePath: string): FileContext {
  return {
    filePath,
    absolutePath: `/repo/${filePath}`,
    relativePath: filePath,
    extension: filePath.endsWith(".tsx") ? ".tsx" : ".ts",
    status: "ready",
    source: "",
    content: "",
    classification: {
      role: filePath.includes("/api/") ? "api_route" : "page",
      roles: [filePath.includes("/api/") ? "api_route" : "page"],
      layer: "app",
      runtime: "shared",
      language: filePath.endsWith(".tsx") ? "typescript-react" : "typescript",
      reasons: ["test fixture"],
    },
    metrics: {
      sizeBytes: 0,
      lineCount: 0,
      nonEmptyLineCount: 0,
      importCount: 0,
      exportCount: 0,
      functionCount: 0,
      componentCount: 0,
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
    isRouteFile: true,
    isApiFile: filePath.includes("/api/"),
    isClientFile: false,
    isServerFile: false,
    isEmpty: false,
    errors: [],
    warnings: [],
    metadata: {},
  };
}

describe("route-map", () => {
  test("maps app router pages and layouts", () => {
    expect(toRouteDefinition("src/app/page.tsx")).toEqual({
      kind: "page",
      routePath: "/",
      filePath: "src/app/page.tsx",
    });

    expect(toRouteDefinition("src/app/dashboard/page.tsx")).toEqual({
      kind: "page",
      routePath: "/dashboard",
      filePath: "src/app/dashboard/page.tsx",
    });

    expect(toRouteDefinition("src/app/dashboard/layout.tsx")).toEqual({
      kind: "layout",
      routePath: "/dashboard",
      filePath: "src/app/dashboard/layout.tsx",
    });
  });

  test("maps app router API routes", () => {
    expect(toRouteDefinition("src/app/api/users/route.ts")).toEqual({
      kind: "api",
      routePath: "/api/users",
      filePath: "src/app/api/users/route.ts",
    });
  });

  test("maps pages router pages and API routes", () => {
    expect(toRouteDefinition("src/pages/index.tsx")).toEqual({
      kind: "page",
      routePath: "/",
      filePath: "src/pages/index.tsx",
    });

    expect(toRouteDefinition("src/pages/account/settings.tsx")).toEqual({
      kind: "page",
      routePath: "/account/settings",
      filePath: "src/pages/account/settings.tsx",
    });

    expect(toRouteDefinition("src/pages/api/users.ts")).toEqual({
      kind: "api",
      routePath: "/api/users",
      filePath: "src/pages/api/users.ts",
    });
  });

  test("builds a sorted route map", () => {
    const map = buildRouteMap([
      file("src/app/dashboard/page.tsx"),
      file("src/app/api/users/route.ts"),
      file("src/pages/index.tsx"),
    ]);

    expect(map.routes).toEqual([
      {
        kind: "api",
        routePath: "/api/users",
        filePath: "src/app/api/users/route.ts",
      },
      {
        kind: "page",
        routePath: "/dashboard",
        filePath: "src/app/dashboard/page.tsx",
      },
      {
        kind: "page",
        routePath: "/",
        filePath: "src/pages/index.tsx",
      },
    ]);
  });

  test("ignores non-route files", () => {
    expect(toRouteDefinition("src/features/users/UserCard.tsx")).toBeUndefined();
  });
});
