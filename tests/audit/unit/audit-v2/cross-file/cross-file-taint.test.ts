import { describe, expect, test } from "vitest";
import { createAstProjectFromFiles } from "@procli/audit/ast/ast-project";
import {
  analyzeAllCrossFileTaint,
  analyzeCrossFileTaint,
} from "@procli/audit/flow/cross-file/cross-file-taint";
import {
  FileRole,
  type ClassifiedFile,
} from "@procli/audit/types/file-role";

describe("audit-v2 cross-file taint", () => {
  test("tracks request body into imported service role decision", () => {
    const routeFile = makeFile({
      path: "src/app/api/users/route.ts",
      content: `
        import { updateUserRole } from "@/lib/user-service";

        export async function POST(request: Request) {
          const body = await request.json();

          await updateUserRole(body);

          return Response.json({ ok: true });
        }
      `,
      roles: [FileRole.API_ROUTE],
    });

    const serviceFile = makeFile({
      path: "src/lib/user-service.ts",
      fileName: "user-service.ts",
      content: `
        export async function updateUserRole(input: any) {
          if (input.role === "admin") {
            await deleteUser(input.userId);
          }

          return true;
        }
      `,
      roles: [FileRole.SERVICE],
    });

    const astProject = createAstProjectFromFiles([routeFile, serviceFile]);
    const result = analyzeCrossFileTaint(
      astProject,
      "src/app/api/users/route.ts",
    );

    expect(result.local.sources).toHaveLength(1);
    expect(result.crossFileFlows).toHaveLength(1);

    expect(result.crossFileFlows[0]).toMatchObject({
      riskKind: "client_trusted_role",
      severity: "critical",
      confidence: "medium",
    });

    expect(result.crossFileFlows[0]?.source).toMatchObject({
      kind: "request_json",
      variableName: "body",
      filePath: "src/app/api/users/route.ts",
    });

    expect(result.crossFileFlows[0]?.sink).toMatchObject({
      kind: "admin_decision",
      variableName: "input",
      propertyPath: ["role"],
      filePath: "src/lib/user-service.ts",
    });

    expect(result.crossFileFlows[0]?.crossFileHops).toEqual([
      expect.objectContaining({
        fromFilePath: "src/app/api/users/route.ts",
        toFilePath: "src/lib/user-service.ts",
        importedName: "updateUserRole",
        exportedName: "updateUserRole",
      }),
    ]);
  });

  test("tracks propagated body property into imported service role decision", () => {
    const routeFile = makeFile({
      path: "src/app/api/users/route.ts",
      content: `
        import { updateUserRole } from "@/lib/user-service";

        export async function POST(request: Request) {
          const body = await request.json();
          const payload = body.role;

          await updateUserRole(payload);

          return Response.json({ ok: true });
        }
      `,
      roles: [FileRole.API_ROUTE],
    });

    const serviceFile = makeFile({
      path: "src/lib/user-service.ts",
      fileName: "user-service.ts",
      content: `
        export async function updateUserRole(role: string) {
          if (role === "admin") {
            await exportData();
          }

          return true;
        }
      `,
      roles: [FileRole.SERVICE],
    });

    const astProject = createAstProjectFromFiles([routeFile, serviceFile]);
    const result = analyzeCrossFileTaint(
      astProject,
      "src/app/api/users/route.ts",
    );

    expect(result.crossFileFlows).toHaveLength(1);
    expect(result.crossFileFlows[0]).toMatchObject({
      riskKind: "client_trusted_role",
      severity: "critical",
      confidence: "medium",
    });

    expect(result.crossFileFlows[0]?.propagations).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          fromVariable: "body.role",
          toVariable: "payload",
          propertyPath: ["role"],
        }),
        expect.objectContaining({
          toVariable: "role",
          filePath: "src/lib/user-service.ts",
        }),
      ]),
    );
  });

  test("tracks request body into imported database write", () => {
    const routeFile = makeFile({
      path: "src/app/api/posts/route.ts",
      content: `
        import { createPost } from "@/lib/post-service";

        export async function POST(request: Request) {
          const body = await request.json();

          await createPost(body);

          return Response.json({ ok: true });
        }
      `,
      roles: [FileRole.API_ROUTE],
    });

    const serviceFile = makeFile({
      path: "src/lib/post-service.ts",
      fileName: "post-service.ts",
      content: `
        export async function createPost(input: any) {
          return db.post.create({
            data: input,
          });
        }
      `,
      roles: [FileRole.SERVICE],
    });

    const astProject = createAstProjectFromFiles([routeFile, serviceFile]);
    const result = analyzeCrossFileTaint(
      astProject,
      "src/app/api/posts/route.ts",
    );

    expect(result.crossFileFlows).toHaveLength(1);
    expect(result.crossFileFlows[0]).toMatchObject({
      riskKind: "write_without_validation",
      severity: "high",
      confidence: "medium",
    });

    expect(result.crossFileFlows[0]?.sink).toMatchObject({
      kind: "database_write",
      variableName: "input",
      filePath: "src/lib/post-service.ts",
    });
  });

  test("resolves relative imported service function", () => {
    const routeFile = makeFile({
      path: "src/app/api/users/route.ts",
      content: `
        import { updateUserRole } from "../../../lib/user-service";

        export async function POST(request: Request) {
          const body = await request.json();

          await updateUserRole(body);

          return Response.json({ ok: true });
        }
      `,
      roles: [FileRole.API_ROUTE],
    });

    const serviceFile = makeFile({
      path: "src/lib/user-service.ts",
      fileName: "user-service.ts",
      content: `
        export async function updateUserRole(input: any) {
          if (input.role === "admin") {
            await deleteUser(input.userId);
          }

          return true;
        }
      `,
      roles: [FileRole.SERVICE],
    });

    const astProject = createAstProjectFromFiles([routeFile, serviceFile]);
    const result = analyzeCrossFileTaint(
      astProject,
      "src/app/api/users/route.ts",
    );

    expect(result.crossFileFlows).toHaveLength(1);
    expect(result.crossFileFlows[0]?.crossFileHops[0]).toMatchObject({
      importedName: "updateUserRole",
      toFilePath: "src/lib/user-service.ts",
    });
  });

  test("resolves aliased named import", () => {
    const routeFile = makeFile({
      path: "src/app/api/users/route.ts",
      content: `
        import { updateUserRole as updateRole } from "@/lib/user-service";

        export async function POST(request: Request) {
          const body = await request.json();

          await updateRole(body);

          return Response.json({ ok: true });
        }
      `,
      roles: [FileRole.API_ROUTE],
    });

    const serviceFile = makeFile({
      path: "src/lib/user-service.ts",
      fileName: "user-service.ts",
      content: `
        export async function updateUserRole(input: any) {
          if (input.role === "admin") {
            await deleteUser(input.userId);
          }

          return true;
        }
      `,
      roles: [FileRole.SERVICE],
    });

    const astProject = createAstProjectFromFiles([routeFile, serviceFile]);
    const result = analyzeCrossFileTaint(
      astProject,
      "src/app/api/users/route.ts",
    );

    expect(result.crossFileFlows).toHaveLength(1);
    expect(result.crossFileFlows[0]?.crossFileHops[0]).toMatchObject({
      importedName: "updateRole",
      exportedName: "updateUserRole",
    });
  });

  test("does not create cross-file flow when imported function receives trusted server data", () => {
    const routeFile = makeFile({
      path: "src/app/api/users/route.ts",
      content: `
        import { updateUserRole } from "@/lib/user-service";

        export async function POST() {
          const user = await getUserFromDatabase();

          await updateUserRole(user);

          return Response.json({ ok: true });
        }
      `,
      roles: [FileRole.API_ROUTE],
    });

    const serviceFile = makeFile({
      path: "src/lib/user-service.ts",
      fileName: "user-service.ts",
      content: `
        export async function updateUserRole(input: any) {
          if (input.role === "admin") {
            await deleteUser(input.userId);
          }

          return true;
        }
      `,
      roles: [FileRole.SERVICE],
    });

    const astProject = createAstProjectFromFiles([routeFile, serviceFile]);
    const result = analyzeCrossFileTaint(
      astProject,
      "src/app/api/users/route.ts",
    );

    expect(result.local.sources).toEqual([]);
    expect(result.crossFileFlows).toEqual([]);
  });

  test("does not create cross-file flow when imported function has no risky sink", () => {
    const routeFile = makeFile({
      path: "src/app/api/users/route.ts",
      content: `
        import { normalizeUserInput } from "@/lib/user-service";

        export async function POST(request: Request) {
          const body = await request.json();

          await normalizeUserInput(body);

          return Response.json({ ok: true });
        }
      `,
      roles: [FileRole.API_ROUTE],
    });

    const serviceFile = makeFile({
      path: "src/lib/user-service.ts",
      fileName: "user-service.ts",
      content: `
        export async function normalizeUserInput(input: any) {
          return {
            name: String(input.name ?? ""),
          };
        }
      `,
      roles: [FileRole.SERVICE],
    });

    const astProject = createAstProjectFromFiles([routeFile, serviceFile]);
    const result = analyzeCrossFileTaint(
      astProject,
      "src/app/api/users/route.ts",
    );

    expect(result.local.sources).toHaveLength(1);
    expect(result.crossFileFlows).toEqual([]);
  });

  test("returns empty analysis for missing entry file", () => {
    const astProject = createAstProjectFromFiles([]);

    const result = analyzeCrossFileTaint(
      astProject,
      "src/app/api/missing/route.ts",
    );

    expect(result).toEqual({
      filePath: "src/app/api/missing/route.ts",
      local: {
        filePath: "src/app/api/missing/route.ts",
        sources: [],
        propagations: [],
        sinks: [],
        flows: [],
      },
      crossFileFlows: [],
    });
  });

  test("analyzes all project files", () => {
    const routeFile = makeFile({
      path: "src/app/api/posts/route.ts",
      content: `
        import { createPost } from "@/lib/post-service";

        export async function POST(request: Request) {
          const body = await request.json();

          await createPost(body);

          return Response.json({ ok: true });
        }
      `,
      roles: [FileRole.API_ROUTE],
    });

    const serviceFile = makeFile({
      path: "src/lib/post-service.ts",
      fileName: "post-service.ts",
      content: `
        export async function createPost(input: any) {
          return db.post.create({
            data: input,
          });
        }
      `,
      roles: [FileRole.SERVICE],
    });

    const astProject = createAstProjectFromFiles([routeFile, serviceFile]);
    const results = analyzeAllCrossFileTaint(astProject);

    expect(results).toHaveLength(2);
    expect(
      results.find((result) => result.filePath === "src/app/api/posts/route.ts")
        ?.crossFileFlows,
    ).toHaveLength(1);
  });

  test("dedupes repeated cross-file flows", () => {
    const routeFile = makeFile({
      path: "src/app/api/users/route.ts",
      content: `
        import { updateUserRole } from "@/lib/user-service";

        export async function POST(request: Request) {
          const body = await request.json();

          await updateUserRole(body);
          await updateUserRole(body);

          return Response.json({ ok: true });
        }
      `,
      roles: [FileRole.API_ROUTE],
    });

    const serviceFile = makeFile({
      path: "src/lib/user-service.ts",
      fileName: "user-service.ts",
      content: `
        export async function updateUserRole(input: any) {
          if (input.role === "admin") {
            await deleteUser(input.userId);
          }

          return true;
        }
      `,
      roles: [FileRole.SERVICE],
    });

    const astProject = createAstProjectFromFiles([routeFile, serviceFile]);
    const result = analyzeCrossFileTaint(
      astProject,
      "src/app/api/users/route.ts",
    );

    expect(result.crossFileFlows).toHaveLength(2);
    expect(
      result.crossFileFlows.map((flow) => flow.crossFileHops[0]?.callLine),
    ).toEqual([7, 8]);
  });
});

function makeFile(overrides: Partial<ClassifiedFile> = {}): ClassifiedFile {
  const filePath = overrides.path ?? "src/app/api/users/route.ts";
  const fileName =
    overrides.fileName ?? filePath.split(/[\\/]/).at(-1) ?? "route.ts";

  return {
    absolutePath: overrides.absolutePath ?? `/fake/project/${filePath}`,
    path: filePath,
    fileName,
    extension: overrides.extension ?? getExtension(fileName),
    content: overrides.content ?? "",
    roles: overrides.roles ?? [FileRole.API_ROUTE],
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
