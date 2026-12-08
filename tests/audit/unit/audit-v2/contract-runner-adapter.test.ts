import { describe, expect, it } from "vitest";
import type { AuditContext } from "@procli/audit/types/audit-context";
import {
  FileRole,
  type ClassifiedFile,
} from "@procli/audit/types/file-role";
import { runAuditV2ContractFromContext } from "@procli/audit/contract-runner-adapter";
import { expectedAuditV2PatternIds } from "@procli/audit/patterns/pattern-registry";

function makeFile(input: {
  path: string;
  content: string;
  roles: FileRole[];
}): ClassifiedFile {
  const fileName = input.path.split("/").pop() ?? "file.ts";

  return {
    absolutePath: `/repo/${input.path}`,
    path: input.path,
    fileName,
    content: input.content,
    extension: fileName.endsWith(".tsx") ? ".tsx" : ".ts",
    roles: input.roles,
  };
}

function makeContext(files: ClassifiedFile[]): AuditContext {
  return {
    rootDir: "/repo",
    files,
    fileMap: new Map(files.map((file) => [file.path, file])),
  };
}

describe("Audit V2 contract runner adapter", () => {
  it("runs the pattern contract runner from an AuditContext", () => {
    const context = makeContext([]);

    const result = runAuditV2ContractFromContext(context);

    expect(result.summary.patternsRun).toBe(expectedAuditV2PatternIds.length);
    expect(result.patternIdsRun).toHaveLength(expectedAuditV2PatternIds.length);
    expect(result.findings).toEqual([]);
  });

  it("detects findings through AuditContext files", () => {
    const context = makeContext([
      makeFile({
        path: "src/app/api/projects/route.ts",
        content: `
          export async function POST(req: Request) {
            const body = await req.json();

            const project = await prisma.project.create({
              data: { name: body.name },
            });

            return Response.json(project);
          }
        `,
        roles: [FileRole.API_ROUTE],
      }),
    ]);

    const result = runAuditV2ContractFromContext(context);

    expect(result.summary.patternsRun).toBe(expectedAuditV2PatternIds.length);
    expect(
      result.findings.some((finding) => finding.patternId === "P07-V2"),
    ).toBe(true);
  });

  it("passes the AuditContext rootDir into deep analysis", () => {
    const context: AuditContext = {
      ...makeContext([]),
      rootDir: "/outside/current-working-directory",
    };

    const result = runAuditV2ContractFromContext(context);

    expect(result.diagnostics.rootDir).toBe(
      "/outside/current-working-directory",
    );
  });

  it("passes experimental cross-file analysis into deep analysis only when requested", () => {
    const context = makeContext([]);

    expect(
      runAuditV2ContractFromContext(context).diagnostics.includeCrossFileTaint,
    ).toBe(false);
    expect(
      runAuditV2ContractFromContext(context, {
        includeCrossFileTaint: true,
      }).diagnostics.includeCrossFileTaint,
    ).toBe(true);
  });
});
