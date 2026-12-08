import { describe, expect, it } from "vitest";
import { buildAuditFrameworkModel, explainAuditFramework } from "@procli/audit/framework/framework-model";
import { createAuditV2DeepAnalysisContext } from "@procli/audit/deep-analysis/deep-analysis-context";
import { FileRole, type ClassifiedFile } from "@procli/audit/types/file-role";

function file(input: Partial<ClassifiedFile> & { path: string; content?: string }): ClassifiedFile {
  const fileName = input.path.split(/[\\/]/).pop() ?? input.path;
  const extension = fileName.includes(".") ? `.${fileName.split(".").pop()}` : "";

  return {
    absolutePath: `/repo/${input.path}`,
    path: input.path,
    fileName,
    content: input.content ?? "",
    extension,
    roles: input.roles ?? [FileRole.UNKNOWN],
  };
}

describe("Phase 6 audit framework model", () => {
  it("does not activate a framework from one weak token alone", () => {
    const model = buildAuditFrameworkModel([
      file({
        path: "src/lib/copy.ts",
        content: "export const label = 'next steps';",
      }),
    ]);

    expect(model.profiles.next.status).toBe("absent");
    expect(model.primaryFrameworks).not.toContain("next");
  });

  it("confirms Next.js from dependency plus route convention", () => {
    const model = buildAuditFrameworkModel([
      file({
        path: "package.json",
        content: JSON.stringify({ dependencies: { next: "latest", react: "latest" } }),
        roles: [FileRole.CONFIG],
      }),
      file({
        path: "src/app/api/admin/route.ts",
        content: "export async function GET() { return Response.json({ ok: true }); }",
        roles: [FileRole.API_ROUTE],
      }),
    ]);

    expect(model.profiles.next.status).toBe("confirmed");
    expect(model.profiles.next.evidence.map((item) => item.kind)).toEqual(
      expect.arrayContaining(["package_dependency", "route_convention"]),
    );
    expect(explainAuditFramework(model, "next")).toContain("confirmed");
  });

  it("confirms Supabase from dependency plus environment convention without treating anon key as service role", () => {
    const model = buildAuditFrameworkModel([
      file({
        path: "package.json",
        content: JSON.stringify({ dependencies: { "@supabase/supabase-js": "latest" } }),
        roles: [FileRole.CONFIG],
      }),
      file({
        path: ".env.local",
        content: "NEXT_PUBLIC_SUPABASE_ANON_KEY=public-anon-key\nSUPABASE_URL=https://example.supabase.co",
        roles: [FileRole.CONFIG],
      }),
    ]);

    expect(model.profiles.supabase.status).toBe("confirmed");
    expect(model.profiles.supabase.evidence.map((item) => item.kind)).toEqual(
      expect.arrayContaining(["package_dependency", "env_convention"]),
    );
  });

  it("detects Express, NestJS, and Prisma using scoped evidence", () => {
    const model = buildAuditFrameworkModel([
      file({
        path: "package.json",
        content: JSON.stringify({
          dependencies: {
            express: "latest",
            "@nestjs/core": "latest",
            "@prisma/client": "latest",
          },
        }),
        roles: [FileRole.CONFIG],
      }),
      file({ path: "src/users/users.controller.ts", content: "import { Controller } from '@nestjs/common';" }),
      file({ path: "src/server.ts", content: "import express from 'express';" }),
      file({ path: "prisma/schema.prisma", content: "model User { id String @id }" }),
    ]);

    expect(model.profiles.express.status).not.toBe("absent");
    expect(model.profiles.nestjs.status).toBe("confirmed");
    expect(model.profiles.prisma.status).toBe("confirmed");
  });

  it("exposes framework context through deep analysis", () => {
    const files = [
      file({
        path: "package.json",
        content: JSON.stringify({ dependencies: { next: "latest" } }),
        roles: [FileRole.CONFIG],
      }),
      file({
        path: "src/app/account/page.tsx",
        content: "export default function Page() { return null; }",
        roles: [FileRole.PAGE],
      }),
    ];

    const context = createAuditV2DeepAnalysisContext(files, { rootDir: "/repo" });

    expect(context.frameworkModel.profiles.next.status).toBe("confirmed");
    expect(context.frameworkModel.primaryFrameworks).toContain("next");
  });

});
