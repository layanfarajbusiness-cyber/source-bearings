import { describe, expect, it } from "vitest";
import { createAuditV2DeepAnalysisContext } from "@procli/audit/deep-analysis/deep-analysis-context";
import { FileRole, type ClassifiedFile } from "@procli/audit/types/file-role";

function makeFile(path: string, content: string, roles: FileRole[] = [FileRole.SERVICE]): ClassifiedFile {
  const fileName = path.split("/").at(-1) ?? "file.ts";

  return {
    absolutePath: `/repo/${path}`,
    path,
    fileName,
    content,
    extension: fileName.endsWith(".tsx") ? ".tsx" : ".ts",
    roles,
  };
}

describe("Audit semantic external auth resolution", () => {
  it("represents trusted auth provider package imports explicitly", () => {
    const action = makeFile(
      "src/app/actions/project-actions.ts",
      "'use server'; import { auth } from '@clerk/nextjs/server'; export async function createProject(input: unknown) { const { userId } = auth(); if (!userId) throw new Error('Unauthorized'); return db.project.create({ data: { userId } }); }",
      [FileRole.SERVER_ACTION],
    );
    const context = createAuditV2DeepAnalysisContext([action], { rootDir: "/repo" });

    const resolution = context.semanticResolver.resolveIdentifier(
      "src/app/actions/project-actions.ts",
      "auth",
    );

    expect(resolution.status).toBe("external");
    expect(resolution.filePath).toBe("@clerk/nextjs/server");
    expect(resolution.confidence).toBe("medium");
  });

  it("represents missing relative auth modules as unresolved", () => {
    const action = makeFile(
      "src/app/actions/project-actions.ts",
      "'use server'; import { auth } from '../missing-auth'; export async function createProject(input: unknown) { const { userId } = auth(); return db.project.create({ data: { userId } }); }",
      [FileRole.SERVER_ACTION],
    );
    const context = createAuditV2DeepAnalysisContext([action], { rootDir: "/repo" });
    const resolution = context.semanticResolver.resolveIdentifier(
      "src/app/actions/project-actions.ts",
      "auth",
    );

    expect(resolution.status).toBe("unresolved");
  });
});
