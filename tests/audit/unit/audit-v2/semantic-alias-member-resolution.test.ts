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

describe("Audit semantic alias and member resolution", () => {
  it("preserves imported auth identity through a local alias", () => {
    const action = makeFile(
      "src/actions/update-post.ts",
      "'use server'; import { requireAuth } from '../lib/auth'; const verify = requireAuth; export async function updatePost(input: FormData) { await verify(); await prisma.post.update({ where: { id: input.get('id') }, data: { title: input.get('title') } }); }",
      [FileRole.SERVER_ACTION],
    );
    const auth = makeFile("src/lib/auth.ts", "export function requireAuth() { return { id: 'user_1' }; }");
    const files = [action, auth];
    const context = createAuditV2DeepAnalysisContext(files, { rootDir: "/repo" });

    const resolution = context.semanticResolver.resolveIdentifier("src/actions/update-post.ts", "verify");

    expect(resolution.status).toBe("resolved");
    expect(resolution.filePath).toBe("src/lib/auth.ts");
  });

  it("does not treat a local object method as imported authorization", () => {
    const route = makeFile(
      "src/app/api/admin/users/route.ts",
      "export async function POST(user) { const authz = { requireAdmin() { return true; } }; await authz.requireAdmin(user); await prisma.user.delete({ where: { id } }); }",
      [FileRole.API_ROUTE],
    );
    const files = [route];
    const context = createAuditV2DeepAnalysisContext(files, { rootDir: "/repo" });

    const resolution = context.semanticResolver.resolveQualifiedName(
      "src/app/api/admin/users/route.ts",
      "authz",
      "requireAdmin",
    );

    expect(resolution.status).toBe("local");
  });

  it("resolves imported object methods to their source module identity", () => {
    const route = makeFile(
      "src/app/api/admin/users/route.ts",
      "import { authz } from '../../../../lib/auth'; export async function POST(user) { await authz.requireAdmin(user); await prisma.user.delete({ where: { id } }); }",
      [FileRole.API_ROUTE],
    );
    const auth = makeFile("src/lib/auth.ts", "export const authz = { requireAdmin(user: unknown) { return user; } };");
    const files = [route, auth];
    const context = createAuditV2DeepAnalysisContext(files, { rootDir: "/repo" });

    const resolution = context.semanticResolver.resolveQualifiedName(
      "src/app/api/admin/users/route.ts",
      "authz",
      "requireAdmin",
    );

    expect(resolution.status).toBe("resolved");
    expect(resolution.filePath).toBe("src/lib/auth.ts");
  });

  it("resolves imported static class methods to their source module identity", () => {
    const route = makeFile(
      "src/app/api/admin/users/route.ts",
      "import { Guards } from '../../../../lib/auth'; export async function POST(user) { await Guards.requireAdmin(user); await prisma.user.delete({ where: { id } }); }",
      [FileRole.API_ROUTE],
    );
    const auth = makeFile("src/lib/auth.ts", "export class Guards { static requireAdmin(user: unknown) { return user; } }");
    const files = [route, auth];
    const context = createAuditV2DeepAnalysisContext(files, { rootDir: "/repo" });

    const resolution = context.semanticResolver.resolveQualifiedName(
      "src/app/api/admin/users/route.ts",
      "Guards",
      "requireAdmin",
    );

    expect(resolution.status).toBe("resolved");
    expect(resolution.declarationKind).toBe("method");
  });
});
