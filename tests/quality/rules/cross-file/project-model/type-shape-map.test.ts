import { describe, expect, test } from "vitest";

import {
  buildTypeShapeMap,
  extractTypeShapesFromFile,
} from "@procli/quality/rules/cross-file/project-model/type-shape-map";
import type { FileContext } from "@procli/quality/context/file-context";

function file(filePath: string, source: string): FileContext {
  return {
    filePath,
    absolutePath: `/repo/${filePath}`,
    relativePath: filePath,
    extension: ".ts",
    status: "ready",
    source,
    content: source,
    classification: {
      role: "service",
      roles: ["service"],
      layer: "features",
      runtime: "shared",
      language: "typescript",
      reasons: ["test fixture"],
    },
    metrics: {
      sizeBytes: source.length,
      lineCount: source.split(/\r?\n/).length,
      nonEmptyLineCount: source.split(/\r?\n/).filter((line) => line.trim()).length,
      importCount: 0,
      exportCount: 1,
      functionCount: 0,
      componentCount: 0,
      hookCount: 0,
      typeShapeCount: 1,
    },
    imports: [],
    exports: [],
    dependencies: [],
    dependents: [],
    roles: [],
    language: "typescript",
    isGenerated: false,
    isIgnored: false,
    isTestFile: false,
    isConfigFile: false,
    isRouteFile: false,
    isApiFile: false,
    isClientFile: false,
    isServerFile: false,
    isEmpty: source.trim().length === 0,
    errors: [],
    warnings: [],
    metadata: {},
  };
}

describe("type-shape-map", () => {
  test("extracts exported interfaces", () => {
    const shapes = extractTypeShapesFromFile(
      file(
        "src/features/users/user.types.ts",
        `
          export interface UserDto {
            id: string;
            name: string;
            email?: string;
          }
        `,
      ),
    );

    expect(shapes).toEqual([
      expect.objectContaining({
        kind: "interface",
        name: "UserDto",
        filePath: "src/features/users/user.types.ts",
        signature: "email?:string|id:string|name:string",
      }),
    ]);
  });

  test("extracts exported type literals", () => {
    const shapes = extractTypeShapesFromFile(
      file(
        "src/features/users/api.types.ts",
        `
          export type UserResponse = {
            name: string
            id: string
          };
        `,
      ),
    );

    expect(shapes).toEqual([
      expect.objectContaining({
        kind: "type",
        name: "UserResponse",
        signature: "id:string|name:string",
      }),
    ]);
  });

  test("groups duplicated shapes across files", () => {
    const map = buildTypeShapeMap([
      file(
        "src/features/users/user.types.ts",
        `
          export interface UserDto {
            id: string;
            name: string;
          }
        `,
      ),
      file(
        "src/app/api/users/route.ts",
        `
          export type UserPayload = {
            name: string;
            id: string;
          };
        `,
      ),
    ]);

    expect(map.duplicateGroups).toHaveLength(1);
    expect(map.duplicateGroups[0]?.map((shape) => shape.name)).toEqual([
      "UserPayload",
      "UserDto",
    ]);
  });

  test("does not group different shapes", () => {
    const map = buildTypeShapeMap([
      file(
        "src/features/users/user.types.ts",
        `
          export interface UserDto {
            id: string;
            name: string;
          }
        `,
      ),
      file(
        "src/features/orders/order.types.ts",
        `
          export interface OrderDto {
            id: string;
            total: number;
          }
        `,
      ),
    ]);

    expect(map.duplicateGroups).toEqual([]);
  });
});
