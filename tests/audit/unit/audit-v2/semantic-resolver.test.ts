import { SyntaxKind } from "ts-morph";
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

describe("Audit semantic symbol resolver", () => {
  it("resolves direct named imports", () => {
    const files = [
      makeFile("src/lib/auth.ts", "export function requireAdmin(user: unknown) { return user; }"),
      makeFile("src/app/api/admin/route.ts", "import { requireAdmin } from '../../../lib/auth'; requireAdmin(user);", [FileRole.API_ROUTE]),
    ];
    const context = createAuditV2DeepAnalysisContext(files, { rootDir: "/repo" });

    const resolution = context.semanticResolver.resolveIdentifier("src/app/api/admin/route.ts", "requireAdmin");

    expect(resolution.status).toBe("resolved");
    expect(resolution.filePath).toBe("src/lib/auth.ts");
    expect(resolution.declarationName).toBe("requireAdmin");
  });

  it("resolves aliased named imports", () => {
    const files = [
      makeFile("src/lib/auth.ts", "export function requireAdmin(user: unknown) { return user; }"),
      makeFile("src/app/api/admin/route.ts", "import { requireAdmin as verify } from '../../../lib/auth'; verify(user);", [FileRole.API_ROUTE]),
    ];
    const context = createAuditV2DeepAnalysisContext(files, { rootDir: "/repo" });

    const resolution = context.semanticResolver.resolveIdentifier("src/app/api/admin/route.ts", "verify");

    expect(resolution.status).toBe("resolved");
    expect(resolution.filePath).toBe("src/lib/auth.ts");
    expect(resolution.requestedExportName).toBe("requireAdmin");
  });

  it("resolves default imports", () => {
    const files = [
      makeFile("src/lib/auth.ts", "export default function requireAuth(user: unknown) { return user; }"),
      makeFile("src/actions/save.ts", "import verify from '../lib/auth'; verify(user);", [FileRole.SERVER_ACTION]),
    ];
    const context = createAuditV2DeepAnalysisContext(files, { rootDir: "/repo" });

    const resolution = context.semanticResolver.resolveIdentifier("src/actions/save.ts", "verify");

    expect(resolution.status).toBe("resolved");
    expect(resolution.filePath).toBe("src/lib/auth.ts");
    expect(resolution.requestedExportName).toBe("default");
  });

  it("resolves namespace imports", () => {
    const files = [
      makeFile("src/lib/auth.ts", "export function requireAdmin(user: unknown) { return user; }"),
      makeFile("src/app/api/admin/route.ts", "import * as authz from '../../../lib/auth'; authz.requireAdmin(user);", [FileRole.API_ROUTE]),
    ];
    const context = createAuditV2DeepAnalysisContext(files, { rootDir: "/repo" });

    const resolution = context.semanticResolver.resolveQualifiedName("src/app/api/admin/route.ts", "authz", "requireAdmin");

    expect(resolution.status).toBe("resolved");
    expect(resolution.filePath).toBe("src/lib/auth.ts");
  });

  it("resolves re-export aliases and multi-level barrel exports", () => {
    const files = [
      makeFile("src/lib/auth/guards.ts", "export function requireAdmin(user: unknown) { return user; }"),
      makeFile("src/lib/auth/index.ts", "export { requireAdmin as verifyAdmin } from './guards';"),
      makeFile("src/lib/index.ts", "export * from './auth';"),
      makeFile("src/app/api/admin/route.ts", "import { verifyAdmin } from '../../../lib'; verifyAdmin(user);", [FileRole.API_ROUTE]),
    ];
    const context = createAuditV2DeepAnalysisContext(files, { rootDir: "/repo" });

    const resolution = context.semanticResolver.resolveIdentifier("src/app/api/admin/route.ts", "verifyAdmin");

    expect(resolution.status).toBe("resolved");
    expect(resolution.filePath).toBe("src/lib/auth/guards.ts");
    expect(resolution.declarationName).toBe("requireAdmin");
  });

  it("returns unresolved for circular exports instead of crashing", () => {
    const files = [
      makeFile("src/a.ts", "export * from './b';"),
      makeFile("src/b.ts", "export * from './a';"),
      makeFile("src/use.ts", "import { missing } from './a'; missing();"),
    ];
    const context = createAuditV2DeepAnalysisContext(files, { rootDir: "/repo" });

    const resolution = context.semanticResolver.resolveIdentifier("src/use.ts", "missing");

    expect(resolution.status).toBe("unresolved");
    expect(resolution.confidence).toBe("low");
  });

  it("local declarations shadow imported symbols", () => {
    const files = [
      makeFile("src/lib/auth.ts", "export function requireAdmin(user: unknown) { return user; }"),
      makeFile("src/app/api/admin/route.ts", "import { requireAdmin } from '../../../lib/auth'; function handler() { const requireAdmin = () => true; return requireAdmin(user); }", [FileRole.API_ROUTE]),
    ];
    const context = createAuditV2DeepAnalysisContext(files, { rootDir: "/repo" });

    const resolution = context.semanticResolver.resolveIdentifier("src/app/api/admin/route.ts", "requireAdmin");

    expect(resolution.status).toBe("local");
    expect(resolution.filePath).toBe("src/app/api/admin/route.ts");
  });

  it("represents missing modules explicitly", () => {
    const files = [makeFile("src/use.ts", "import { requireAdmin } from './missing'; requireAdmin(user);")];
    const context = createAuditV2DeepAnalysisContext(files, { rootDir: "/repo" });

    const resolution = context.semanticResolver.resolveIdentifier("src/use.ts", "requireAdmin");

    expect(resolution.status).toBe("unresolved");
    expect(resolution.filePath).toBeNull();
  });

  it("returns unresolved for dynamic import calls", () => {
    const file = makeFile("src/use.ts", "export async function load() { return import('./auth'); }");
    const context = createAuditV2DeepAnalysisContext([file], { rootDir: "/repo" });
    const sourceFile = context.getSourceFileForPath("src/use.ts");
    const call = sourceFile?.getFirstDescendantByKindOrThrow(SyntaxKind.CallExpression);

    const resolution = context.semanticResolver.resolveCallExpression("src/use.ts", call!);

    expect(resolution.status).toBe("unresolved");
    expect(resolution.reason).toContain("Dynamic");
  });

  it("resolves supported @ path aliases", () => {
    const files = [
      makeFile("src/lib/auth.ts", "export function requireAdmin(user: unknown) { return user; }"),
      makeFile("src/app/api/admin/route.ts", "import { requireAdmin } from '@/lib/auth'; requireAdmin(user);", [FileRole.API_ROUTE]),
    ];
    const context = createAuditV2DeepAnalysisContext(files, { rootDir: "/repo" });

    const resolution = context.semanticResolver.resolveIdentifier("src/app/api/admin/route.ts", "requireAdmin");

    expect(resolution.status).toBe("resolved");
    expect(resolution.filePath).toBe("src/lib/auth.ts");
  });

  it("keeps same-name symbols from different modules distinct", () => {
    const files = [
      makeFile("src/lib/auth.ts", "export function requireAdmin(user: unknown) { return user; }"),
      makeFile("src/lib/feature-flags.ts", "export function requireAdmin(user: unknown) { return true; }"),
      makeFile("src/app/api/admin/secure.ts", "import { requireAdmin } from '../../../lib/auth'; requireAdmin(user);", [FileRole.API_ROUTE]),
      makeFile("src/app/api/admin/fake.ts", "import { requireAdmin } from '../../../lib/feature-flags'; requireAdmin(user);", [FileRole.API_ROUTE]),
    ];
    const context = createAuditV2DeepAnalysisContext(files, { rootDir: "/repo" });

    const secure = context.semanticResolver.resolveIdentifier("src/app/api/admin/secure.ts", "requireAdmin");
    const fake = context.semanticResolver.resolveIdentifier("src/app/api/admin/fake.ts", "requireAdmin");

    expect(secure.status).toBe("resolved");
    expect(fake.status).toBe("resolved");
    expect(secure.filePath).toBe("src/lib/auth.ts");
    expect(fake.filePath).toBe("src/lib/feature-flags.ts");
  });
});
