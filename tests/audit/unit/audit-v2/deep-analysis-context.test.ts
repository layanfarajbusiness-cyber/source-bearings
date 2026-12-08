import { describe, expect, it } from "vitest";
import {
  FileRole,
  type ClassifiedFile,
} from "@procli/audit/types/file-role";
import { createAuditV2DeepAnalysisContext } from "@procli/audit/deep-analysis/deep-analysis-context";

function makeFile(
  path: string,
  content: string,
  roles: FileRole[],
): ClassifiedFile {
  const fileName = path.split("/").pop() ?? "file.ts";

  return {
    absolutePath: `/repo/${path}`,
    path,
    fileName,
    content,
    extension: fileName.endsWith(".tsx") ? ".tsx" : ".ts",
    roles,
  };
}

describe("Audit V2 deep analysis context", () => {
  it("builds shared AST, import graph, client boundary, and file lookup", () => {
    const files = [
      makeFile(
        "src/components/Button.tsx",
        `"use client"; export function Button() { return <button />; }`,
        [FileRole.COMPONENT],
      ),
      makeFile(
        "src/lib/server.ts",
        `export const secret = process.env.SUPABASE_SERVICE_ROLE_KEY;`,
        [FileRole.SERVICE],
      ),
    ];

    const context = createAuditV2DeepAnalysisContext(files, {
      rootDir: "/repo",
    });

    expect(context.rootDir).toBe("/repo");
    expect(context.files).toHaveLength(2);
    expect(context.fileMap.get("src/components/Button.tsx")).toBeDefined();
    expect(context.astProject).toBeDefined();
    expect(context.importGraph).toBeDefined();
    expect(context.clientBoundary).toBeDefined();
    expect(context.crossFileTaint).toEqual([]);
    expect(
      context.getSourceFileForPath("src/components/Button.tsx"),
    ).toBeDefined();
  });

  it("uses an explicit root outside process.cwd() for virtual source paths and imports", () => {
    const externalRoot = "C:/tmp/procli-external-audit-root";
    const files = [
      {
        ...makeFile(
          "src/app/api/projects/route.ts",
          `
            import { requireOwner } from "../../../lib/authz";

            export async function GET() {
              await requireOwner();
              return Response.json({});
            }
          `,
          [FileRole.API_ROUTE],
        ),
        absolutePath: `${externalRoot}/src/app/api/projects/route.ts`,
      },
      {
        ...makeFile(
          "src/lib/authz.ts",
          `export async function requireOwner() { return true; }`,
          [FileRole.SERVICE],
        ),
        absolutePath: `${externalRoot}/src/lib/authz.ts`,
      },
    ];

    const context = createAuditV2DeepAnalysisContext(files, {
      rootDir: externalRoot,
    });
    const routeSource = context.getSourceFileForPath(
      "src/app/api/projects/route.ts",
    );
    const routeImports =
      context.importGraph.nodes.get("src/app/api/projects/route.ts")?.imports ??
      [];

    expect(routeSource?.getFilePath().replace(/\\/g, "/")).toBe(
      `${externalRoot}/src/app/api/projects/route.ts`,
    );
    expect(routeImports).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          kind: "relative",
          toPath: "src/lib/authz.ts",
        }),
      ]),
    );
    expect(context.rootDir).not.toBe(process.cwd());
  });

  it("can include cross-file taint when requested", () => {
    const files = [
      makeFile(
        "src/app/api/projects/route.ts",
        `
          import { createProject } from "../../../services/projects";

          export async function POST(req: Request) {
            const body = await req.json();
            return createProject(body);
          }
        `,
        [FileRole.API_ROUTE],
      ),
      makeFile(
        "src/services/projects.ts",
        `
          export async function createProject(input: any) {
            return prisma.project.create({ data: input });
          }
        `,
        [FileRole.SERVICE],
      ),
    ];

    const context = createAuditV2DeepAnalysisContext(files, {
      rootDir: "/repo",
      includeCrossFileTaint: true,
    });

    expect(Array.isArray(context.crossFileTaint)).toBe(true);
  });
});
