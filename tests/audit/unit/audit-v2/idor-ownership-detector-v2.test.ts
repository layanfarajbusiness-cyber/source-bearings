import { describe, expect, it } from "vitest";
import {
  FileRole,
  type ClassifiedFile,
} from "@procli/audit/types/file-role";
import { idorOwnershipV2Detector } from "@procli/audit/patterns/idor-ownership-detector-v2";
import { createAuditV2DeepAnalysisContext } from "@procli/audit/deep-analysis/deep-analysis-context";
import {
  getMissingAuditV2DetectorIds,
  getRegisteredAuditV2DetectorIds,
} from "@procli/audit/patterns/pattern-detector-registry";

function makeApiRoute(content: string): ClassifiedFile {
  return {
    absolutePath: "/repo/src/app/api/documents/[id]/route.ts",
    path: "src/app/api/documents/[id]/route.ts",
    fileName: "route.ts",
    content,
    extension: ".ts",
    roles: [FileRole.API_ROUTE],
  };
}

describe("P06-V2 IDOR no ownership detector", () => {
  it("detects params.id used as the only Supabase id filter", () => {
    const file = makeApiRoute(`
      export async function GET(req: Request, { params }: { params: { id: string } }) {
        const document = await supabase
          .from("documents")
          .select("*")
          .eq("id", params.id)
          .single();

        return Response.json(document);
      }
    `);

    const findings = idorOwnershipV2Detector.detect(file);

    expect(findings).toHaveLength(1);
    expect(findings[0]).toMatchObject({
      status: "found",
      patternId: "P06-V2",
      confidence: "high",
    });
    expect(findings[0]?.line).toBeGreaterThan(0);
  });

  it("detects body.id used in Prisma query without ownership filter", () => {
    const file = makeApiRoute(`
      export async function POST(req: Request) {
        const body = await req.json();

        const document = await prisma.document.findUnique({
          where: { id: body.id },
        });

        return Response.json(document);
      }
    `);

    const findings = idorOwnershipV2Detector.detect(file);

    expect(findings).toHaveLength(1);
    expect(findings[0]).toMatchObject({
      patternId: "P06-V2",
    });
  });

  it("detects Prisma update by ctx.params.id without ownership filter", () => {
    const file = makeApiRoute(`
      export async function PATCH(req: Request, ctx: { params: { id: string } }) {
        const body = await req.json();

        const post = await prisma.post.update({
          where: { id: ctx.params.id },
          data: { title: body.title },
        });

        return Response.json(post);
      }
    `);

    const findings = idorOwnershipV2Detector.detect(file);

    expect(findings).toHaveLength(1);
    expect(findings[0]).toMatchObject({
      status: "found",
      patternId: "P06-V2",
      confidence: "high",
    });
  });

  it("detects route passing params.id to Supabase service lookup without owner scope", () => {
    const route = makeApiRoute(`
      import { requireUser } from "../../../../lib/auth";
      import { getDocumentById } from "../../../../lib/services/documents";

      export async function GET(req: Request, ctx: { params: { id: string } }) {
        await requireUser();
        const document = await getDocumentById(ctx.params.id);
        return Response.json(document);
      }
    `);

    const service: ClassifiedFile = {
      absolutePath: "/repo/src/lib/services/documents.ts",
      path: "src/lib/services/documents.ts",
      fileName: "documents.ts",
      content: `
        export async function getDocumentById(id: string) {
          return supabase
            .from("documents")
            .select("*")
            .eq("id", id)
            .single();
        }
      `,
      extension: ".ts",
      roles: [FileRole.SERVICE],
    };

    const findings = idorOwnershipV2Detector.detect(route, [route, service]);

    expect(findings).toHaveLength(1);
    expect(findings[0]).toMatchObject({
      patternId: "P06-V2",
      confidence: "medium",
    });
  });

  it("detects ctx.params.id passed to Supabase service using named invoiceId without owner scope", () => {
    const route = makeApiRoute(`
      import { requireUser } from "../../../../lib/auth";
      import { getInvoice } from "../../../../lib/services/invoice-service";

      export async function GET(req: Request, ctx: { params: { id: string } }) {
        await requireUser();

        const invoice = await getInvoice(ctx.params.id);

        return Response.json(invoice);
      }
    `);

    const service: ClassifiedFile = {
      absolutePath: "/repo/src/lib/services/invoice-service.ts",
      path: "src/lib/services/invoice-service.ts",
      fileName: "invoice-service.ts",
      content: `
        import { supabase } from "../supabase";

        export async function getInvoice(invoiceId: string) {
          return supabase
            .from("invoices")
            .select("*")
            .eq("id", invoiceId)
            .single();
        }
      `,
      extension: ".ts",
      roles: [FileRole.SERVICE],
    };

    const findings = idorOwnershipV2Detector.detect(route, [route, service]);

    expect(findings).toHaveLength(1);
    expect(findings[0]).toMatchObject({
      patternId: "P06-V2",
      confidence: "medium",
    });
  });

  it("uses shared ownership context in evidence for request-controlled object access", () => {
    const file = makeApiRoute(`
      export async function GET(req: Request, ctx: { params: { id: string } }) {
        const invoice = await prisma.invoice.findUnique({
          where: { id: ctx.params.id },
        });

        return Response.json(invoice);
      }
    `);

    const deepContext = createAuditV2DeepAnalysisContext([file], {
      rootDir: "/repo",
    });

    const findings = idorOwnershipV2Detector.detect(file, [file], deepContext);

    expect(findings).toHaveLength(1);
    expect(findings[0]).toMatchObject({
      status: "found",
      patternId: "P06-V2",
      confidence: "high",
    });
    expect(findings[0]?.evidence).toContain("Ownership context");
    expect(findings[0]?.evidence).toContain("request-controlled object ID");
    expect(findings[0]?.evidence).toContain("Ownership scope detected: none");
  });

  it("does not link unrelated routes to the first risky service in the project", () => {
    const route = makeApiRoute(`
      export async function POST(req: Request) {
        const body = await req.json();

        await db.aiRequest.create({
          data: {
            purpose: "support",
            userId: body.userId
          }
        });

        return Response.json({ ok: true });
      }
    `);

    const unrelatedService: ClassifiedFile = {
      absolutePath: "/repo/src/lib/services/admin-user-service.ts",
      path: "src/lib/services/admin-user-service.ts",
      fileName: "admin-user-service.ts",
      content: `
        export async function updateUserRoleUnsafe(input: {
          targetUserId: string;
          role: "user" | "admin";
        }) {
          return db.user.update({
            where: {
              id: input.targetUserId
            },
            data: {
              role: input.role
            }
          });
        }
      `,
      extension: ".ts",
      roles: [FileRole.SERVICE],
    };

    const findings = idorOwnershipV2Detector.detect(route, [
      route,
      unrelatedService,
    ]);

    expect(findings).toEqual([]);
  });

  it("does not flag a route that imports a mixed service file but calls only the scoped function", () => {
    const route = makeApiRoute(`
      import { getProjectForTenant } from "../../../../lib/services/project-service";

      export async function GET(req: Request, ctx: { params: { id: string } }) {
        const user = await requireUser();

        const project = await getProjectForTenant({
          projectId: ctx.params.id,
          tenantId: user.tenantId
        });

        return Response.json({ project });
      }
    `);

    const service: ClassifiedFile = {
      absolutePath: "/repo/src/lib/services/project-service.ts",
      path: "src/lib/services/project-service.ts",
      fileName: "project-service.ts",
      extension: ".ts",
      roles: [FileRole.SERVICE],
      content: `
        export async function getProjectForTenant(input: {
          projectId: string;
          tenantId: string;
        }) {
          return db.project.findFirst({
            where: {
              id: input.projectId,
              tenantId: input.tenantId
            }
          });
        }

        export async function exportProjectUnsafe(projectId: string) {
          return db.project.findUnique({
            where: {
              id: projectId
            }
          });
        }
      `,
    };

    expect(idorOwnershipV2Detector.detect(route, [route, service])).toEqual([]);
  });

  it("flags a route that calls the unscoped function from a mixed service file", () => {
    const route = makeApiRoute(`
      import { exportProjectUnsafe } from "../../../../lib/services/project-service";

      export async function GET(req: Request, ctx: { params: { id: string } }) {
        const user = await requireUser();

        const project = await exportProjectUnsafe(ctx.params.id);

        return Response.json({ project });
      }
    `);

    const service: ClassifiedFile = {
      absolutePath: "/repo/src/lib/services/project-service.ts",
      path: "src/lib/services/project-service.ts",
      fileName: "project-service.ts",
      extension: ".ts",
      roles: [FileRole.SERVICE],
      content: `
        export async function getProjectForTenant(input: {
          projectId: string;
          tenantId: string;
        }) {
          return db.project.findFirst({
            where: {
              id: input.projectId,
              tenantId: input.tenantId
            }
          });
        }

        export async function exportProjectUnsafe(projectId: string) {
          return db.project.findUnique({
            where: {
              id: projectId
            }
          });
        }
      `,
    };

    const findings = idorOwnershipV2Detector.detect(route, [route, service]);

    expect(findings).toHaveLength(1);
    expect(findings[0]).toMatchObject({
      patternId: "P06-V2",
      confidence: "medium",
    });
    expect(findings[0]?.evidence).toContain("project-service.ts");
  });

  it("detects request-controlled id passed into imported risky object lookup helper context", () => {
    const route = makeApiRoute(`
      import { requireUser } from "../../../../lib/auth";
      import { getDocumentById } from "../../../../lib/documents";

      export async function GET(req: Request, ctx: { params: { id: string } }) {
        await requireUser();

        const document = await getDocumentById(ctx.params.id);

        return Response.json(document);
      }
    `);

    const helper: ClassifiedFile = {
      absolutePath: "/repo/src/lib/documents.ts",
      path: "src/lib/documents.ts",
      fileName: "documents.ts",
      content: `
        export async function getDocumentById(id: string) {
          return prisma.document.findUnique({
            where: { id },
          });
        }
      `,
      extension: ".ts",
      roles: [FileRole.SERVICE],
    };

    const files = [route, helper];
    const deepContext = createAuditV2DeepAnalysisContext(files, {
      rootDir: "/repo",
    });

    const findings = idorOwnershipV2Detector.detect(route, files, deepContext);

    expect(findings).toHaveLength(1);
    expect(findings[0]).toMatchObject({
      status: "found",
      patternId: "P06-V2",
      confidence: "medium",
    });
    expect(findings[0]?.evidence).toContain(
      "helper-context ownership evidence",
    );
    expect(findings[0]?.evidence).toContain("getDocumentById");
    expect(findings[0]?.evidence).toContain("without_ownership_scope");
  });

  it("flags only the unsafe exported function inside a mixed service file", () => {
    const service: ClassifiedFile = {
      absolutePath: "/repo/src/lib/services/project-service.ts",
      path: "src/lib/services/project-service.ts",
      fileName: "project-service.ts",
      extension: ".ts",
      roles: [FileRole.SERVICE],
      content: `
        export async function getProjectForTenant(input: {
          projectId: string;
          tenantId: string;
        }) {
          return db.project.findFirst({
            where: {
              id: input.projectId,
              tenantId: input.tenantId
            }
          });
        }

        export async function exportProjectUnsafe(projectId: string) {
          return db.project.findUnique({
            where: {
              id: projectId
            }
          });
        }
      `,
    };

    const findings = idorOwnershipV2Detector.detect(service, [service]);

    expect(findings).toHaveLength(1);
    expect(findings[0]).toMatchObject({
      patternId: "P06-V2",
      confidence: "high",
    });
    expect(findings[0]?.evidence).toContain("exportProjectUnsafe");
    expect(findings[0]?.evidence).not.toContain("getProjectForTenant performs");
  });

  it("does not flag query with user ownership filter", () => {
    const file = makeApiRoute(`
      export async function GET(req: Request, { params }: { params: { id: string } }) {
        const { userId } = auth();

        const document = await supabase
          .from("documents")
          .select("*")
          .eq("id", params.id)
          .eq("user_id", userId)
          .single();

        return Response.json(document);
      }
    `);

    expect(idorOwnershipV2Detector.detect(file)).toEqual([]);
  });

  it("does not flag non-request-controlled id query", () => {
    const file = makeApiRoute(`
      export async function GET() {
        const document = await prisma.document.findUnique({
          where: { id: SYSTEM_DOCUMENT_ID },
        });

        return Response.json(document);
      }
    `);

    expect(idorOwnershipV2Detector.detect(file)).toEqual([]);
  });

  it("does not run on unrelated component files", () => {
    const file: ClassifiedFile = {
      absolutePath: "/repo/src/components/Card.tsx",
      path: "src/components/Card.tsx",
      fileName: "Card.tsx",
      content: "export function Card() { return <div />; }",
      extension: ".tsx",
      roles: [FileRole.COMPONENT],
    };

    expect(idorOwnershipV2Detector.detect(file)).toEqual([]);
  });

  it("flags unsafe service deleteMany by member id without tenant ownership scope", () => {
    const service: ClassifiedFile = {
      absolutePath: "/repo/src/lib/services/member-service.ts",
      path: "src/lib/services/member-service.ts",
      fileName: "member-service.ts",
      content: `
        import { db } from "../db/client";

        export async function removeMemberUnsafe(memberId: string) {
          return db.member.deleteMany({
            where: {
              id: memberId
            }
          });
        }
      `,
      extension: ".ts",
      roles: [FileRole.SERVICE],
    };

    const files = [service];
    const deepContext = createAuditV2DeepAnalysisContext(files);

    const findings = idorOwnershipV2Detector.detect(
      service,
      files,
      deepContext,
    );

    expect(
      findings.some(
        (finding) =>
          finding.patternId === "P06-V2" &&
          finding.evidence?.includes("removeMemberUnsafe"),
      ),
    ).toBe(true);
  });

  it("registers P06 without asserting build order", () => {
    expect(getRegisteredAuditV2DetectorIds()).toContain("P06-V2");
    expect(getMissingAuditV2DetectorIds()).not.toContain("P06-V2");
  });
});

describe("P06-V2 project-scoped ownership false positives", () => {
  it("does not flag Prisma findUnique scoped by projectId from workspace", () => {
    const file = makeApiRoute(`
      import { prisma } from "@dub/prisma";

      export async function GET(req, { params }) {
        const token = await prisma.restrictedToken.findUnique({
          where: {
            id: params.id,
            projectId: workspace.id,
          },
        });

        return Response.json(token);
      }
    `);

    expect(idorOwnershipV2Detector.detect(file)).toEqual([]);
  });

  it("does not flag Prisma update scoped by projectId from workspace", () => {
    const file = makeApiRoute(`
      import { prisma } from "@dub/prisma";

      export async function PATCH(req, { params }) {
        const token = await prisma.restrictedToken.update({
          where: {
            id: params.id,
            projectId: workspace.id,
          },
          data: {
            name: "Updated",
          },
        });

        return Response.json(token);
      }
    `);

    expect(idorOwnershipV2Detector.detect(file)).toEqual([]);
  });

  it("does not flag Prisma delete scoped by projectId from workspace", () => {
    const file = makeApiRoute(`
      import { prisma } from "@dub/prisma";

      export async function DELETE(req, { params }) {
        const token = await prisma.restrictedToken.delete({
          where: {
            id: params.id,
            projectId: workspace.id,
          },
        });

        return Response.json(token);
      }
    `);

    expect(idorOwnershipV2Detector.detect(file)).toEqual([]);
  });

  it("still flags Prisma lookup by request id without ownership scope", () => {
    const file = makeApiRoute(`
      import { prisma } from "@dub/prisma";

      export async function GET(req, { params }) {
        const token = await prisma.restrictedToken.findUnique({
          where: {
            id: params.id,
          },
        });

        return Response.json(token);
      }
    `);

    const findings = idorOwnershipV2Detector.detect(file);

    expect(findings.some((finding) => finding.patternId === "P06-V2")).toBe(
      true,
    );
  });
});

describe("P06-V2 request-controlled ownership scope regressions", () => {
  it("still flags projectId when projectId itself comes from request params", () => {
    const file = makeApiRoute(`
      import { prisma } from "@dub/prisma";

      export async function GET(req, { params }) {
        const record = await prisma.integration.findFirst({
          where: {
            id: params.id,
            projectId: params.projectId,
          },
        });

        return Response.json(record);
      }
    `);

    const findings = idorOwnershipV2Detector.detect(file);

    expect(findings.some((finding) => finding.patternId === "P06-V2")).toBe(
      true,
    );
  });
});

describe("P06-V2 remaining real-world false positives", () => {
  it("does not flag explicitly guarded E2E workspace routes", () => {
    const file: ClassifiedFile = {
      absolutePath: "/repo/apps/web/app/api/e2e/notification-emails/route.ts",
      path: "apps/web/app/api/e2e/notification-emails/route.ts",
      fileName: "route.ts",
      extension: ".ts",
      roles: [FileRole.API_ROUTE],
      content: `
        import { withWorkspace } from "@/lib/auth";
        import { prisma } from "@dub/prisma";
        import { assertE2EWorkspace } from "../guard";

        export const GET = withWorkspace(async ({ workspace, searchParams }) => {
          assertE2EWorkspace(workspace);

          const { campaignId, partnerId } = searchParams;

          const emails = await prisma.notificationEmail.findMany({
            where: {
              ...(campaignId && { campaignId }),
              ...(partnerId && { partnerId }),
              type: "Campaign",
            },
          });

          return Response.json(emails);
        });
      `,
    };

    expect(idorOwnershipV2Detector.detect(file)).toEqual([]);
  });

  it("does not flag mutation after a prior owned lookup gates the same request id", () => {
    const file: ClassifiedFile = {
      absolutePath: "/repo/apps/web/app/api/oauth/apps/[appId]/route.ts",
      path: "apps/web/app/api/oauth/apps/[appId]/route.ts",
      fileName: "route.ts",
      extension: ".ts",
      roles: [FileRole.API_ROUTE],
      content: `
        export const DELETE = withWorkspace(
          async ({ params, workspace }) => {
            const integration = await prisma.integration.findFirst({
              where: {
                id: params.appId,
                projectId: workspace.id,
              },
            });

            if (!integration) {
              throw new DubApiError({
                code: "not_found",
                message: "OAuth app not found.",
              });
            }

            await prisma.integration.delete({
              where: {
                id: params.appId,
              },
            });

            return Response.json({ id: params.appId });
          },
          {
            requiredPermissions: ["oauth_apps.write"],
          },
        );
      `,
    };

    expect(idorOwnershipV2Detector.detect(file)).toEqual([]);
  });

  it("does not flag mutation after a local ownership helper gates the same request id", () => {
    const file: ClassifiedFile = {
      absolutePath: "/repo/apps/web/app/api/posts/[postId]/route.ts",
      path: "apps/web/app/api/posts/[postId]/route.ts",
      fileName: "route.ts",
      extension: ".ts",
      roles: [FileRole.API_ROUTE],
      content: `
        export async function DELETE(
          req: Request,
          { params }: { params: { postId: string } },
        ) {
          if (!(await verifyCurrentUserHasAccessToPost(params.postId))) {
            return new Response(null, { status: 403 });
          }

          await db.post.delete({
            where: {
              id: params.postId,
            },
          });

          return new Response(null, { status: 204 });
        }

        async function verifyCurrentUserHasAccessToPost(postId: string) {
          const session = await getServerSession(authOptions);
          const count = await db.post.count({
            where: {
              id: postId,
              authorId: session?.user.id,
            },
          });

          return count > 0;
        }
      `,
    };

    expect(idorOwnershipV2Detector.detect(file)).toEqual([]);
  });

  it("does not flag storage cleanup as IDOR", () => {
    const file: ClassifiedFile = {
      absolutePath: "/repo/apps/web/app/api/oauth/apps/[appId]/route.ts",
      path: "apps/web/app/api/oauth/apps/[appId]/route.ts",
      fileName: "route.ts",
      extension: ".ts",
      roles: [FileRole.API_ROUTE],
      content: `
        export const DELETE = withWorkspace(
          async ({ params, workspace }) => {
            const integration = await prisma.integration.findFirst({
              where: {
                id: params.appId,
                projectId: workspace.id,
              },
            });

            if (!integration) throw new Error("not found");

            await storage.delete({
              key: integration.logo.replace("https://cdn.example.com/", ""),
            });

            return Response.json({ id: params.appId });
          },
          {
            requiredPermissions: ["oauth_apps.write"],
          },
        );
      `,
    };

    expect(idorOwnershipV2Detector.detect(file)).toEqual([]);
  });

  it("still flags direct delete by request id without a prior owned lookup", () => {
    const file: ClassifiedFile = {
      absolutePath: "/repo/apps/web/app/api/documents/[id]/route.ts",
      path: "apps/web/app/api/documents/[id]/route.ts",
      fileName: "route.ts",
      extension: ".ts",
      roles: [FileRole.API_ROUTE],
      content: `
        export async function DELETE(req: Request, { params }: { params: { id: string } }) {
          await requireUser();

          await prisma.document.delete({
            where: {
              id: params.id,
            },
          });

          return Response.json({ ok: true });
        }
      `,
    };

    const findings = idorOwnershipV2Detector.detect(file);

    expect(findings.some((finding) => finding.patternId === "P06-V2")).toBe(
      true,
    );
  });
});

describe("P06-V2 final real-world false positive cleanup", () => {
  it("does not flag findUnique when programId is included in the same Prisma where clause", () => {
    const file = makeApiRoute(`
      export const GET = withWorkspace(async ({ workspace, params }) => {
        const programId = getDefaultProgramIdOrThrow(workspace);

        const reward = await prisma.reward.findUnique({
          where: {
            id: params.rewardId,
            programId,
          },
        });

        if (!reward) {
          throw new DubApiError({ code: "not_found" });
        }

        return Response.json(reward);
      });
    `);

    expect(idorOwnershipV2Detector.detect(file)).toEqual([]);
  });

  it("does not flag post-lookup program ownership guard that throws not_found before returning data", () => {
    const file = makeApiRoute(`
      export const GET = withWorkspace(async ({ workspace, params }) => {
        const programId = getDefaultProgramIdOrThrow(workspace);

        const application = await prisma.programApplication.findUnique({
          where: {
            id: params.applicationId,
          },
          include: {
            partnerGroup: true,
          },
        });

        if (!application || application.programId !== programId) {
          throw new DubApiError({
            code: "not_found",
            message: "Application not found.",
          });
        }

        return Response.json(application);
      });
    `);

    expect(idorOwnershipV2Detector.detect(file)).toEqual([]);
  });

  it("does not flag storage cleanup after a scoped workspace-owned record lookup", () => {
    const file = makeApiRoute(`
      export const DELETE = withWorkspace(async ({ params, workspace }) => {
        const integration = await prisma.integration.findFirst({
          where: {
            id: params.appId,
            projectId: workspace.id,
          },
        });

        if (!integration) {
          throw new DubApiError({ code: "not_found" });
        }

        await prisma.integration.delete({
          where: {
            id: params.appId,
          },
        });

        waitUntil(
          (async () => {
            if (
              integration.logo &&
              integration.logo.startsWith("https://r2.example/integrations")
            ) {
              await storage.delete({
                key: integration.logo.replace("https://r2.example/", ""),
              });
            }
          })(),
        );

        return Response.json({ id: params.appId });
      });
    `);

    const findings = idorOwnershipV2Detector.detect(file);

    expect(
      findings.some(
        (finding) => finding.line === 22 && finding.patternId === "P06-V2",
      ),
    ).toBe(false);
  });

  it("still flags direct request id lookup without trusted ownership scope", () => {
    const file = makeApiRoute(`
      export async function GET(req: Request, ctx: { params: { id: string } }) {
        const document = await prisma.document.findUnique({
          where: {
            id: ctx.params.id,
          },
        });

        return Response.json(document);
      }
    `);

    expect(
      idorOwnershipV2Detector
        .detect(file)
        .some((finding) => finding.patternId === "P06-V2"),
    ).toBe(true);
  });

  it("detects Drizzle company route param lookup without tenant ownership binding", () => {
    const file: ClassifiedFile = {
      absolutePath: "/repo/src/app/api/v1/companies/[id]/route.ts",
      path: "src/app/api/v1/companies/[id]/route.ts",
      fileName: "route.ts",
      content: `
        import { eq } from "drizzle-orm";

        export async function GET(
          request: Request,
          { params }: { params: Promise<{ id: string }> },
        ) {
          const { id: companyId } = await params;

          const company = await db
            .select()
            .from(companies)
            .where(eq(companies.id, companyId))
            .limit(1);

          return Response.json({ company });
        }
      `,
      extension: ".ts",
      roles: [FileRole.API_ROUTE],
    };

    const findings = idorOwnershipV2Detector.detect(file);

    expect(findings).toHaveLength(1);
    expect(findings[0]).toMatchObject({
      status: "found",
      patternId: "P06-V2",
      confidence: "high",
    });
  });

  it("does not flag Drizzle company lookup scoped by trusted tenant/user binding", () => {
    const file: ClassifiedFile = {
      absolutePath: "/repo/src/app/api/v1/companies/[id]/route.ts",
      path: "src/app/api/v1/companies/[id]/route.ts",
      fileName: "route.ts",
      content: `
        import { and, eq } from "drizzle-orm";

        export async function GET(
          request: Request,
          { params }: { params: { id: string } },
        ) {
          const { userId } = await getAuthUser(request);
          const { id: companyId } = params;

          const company = await db
            .select()
            .from(companies)
            .where(and(
              eq(companies.id, companyId),
              eq(companies.ownerId, userId),
            ))
            .limit(1);

          return Response.json({ company });
        }
      `,
      extension: ".ts",
      roles: [FileRole.API_ROUTE],
    };

    expect(idorOwnershipV2Detector.detect(file)).toEqual([]);
  });
});

describe("P06-V2 candidate verification gate", () => {
  it("does not promote lookup-shaped documentation text into a finding", () => {
    const file: ClassifiedFile = {
      absolutePath: "/repo/src/lib/services/ownership-guidance.ts",
      path: "src/lib/services/ownership-guidance.ts",
      fileName: "ownership-guidance.ts",
      extension: ".ts",
      roles: [FileRole.SERVICE],
      content: `
        export const ownershipExamples = {
          unsafe:
            "prisma.document.findUnique({ where: { id: params.id } })",
          explanation:
            "A request-controlled object ID needs an ownership scope.",
          matcher:
            /findUnique.*params\\.id/,
        };
      `,
    };

    expect(idorOwnershipV2Detector.detect(file, [file])).toEqual([]);
  });

  it("does not promote an imported but unused risky service into a finding", () => {
    const route = makeApiRoute(`
      import {
        getDocumentById,
      } from "../../../../lib/documents";

      export async function GET() {
        return Response.json({ ok: true });
      }
    `);

    const service: ClassifiedFile = {
      absolutePath: "/repo/src/lib/documents.ts",
      path: "src/lib/documents.ts",
      fileName: "documents.ts",
      extension: ".ts",
      roles: [FileRole.SERVICE],
      content: `
        export async function getDocumentById(
          id: string,
        ) {
          return prisma.document.findUnique({
            where: { id },
          });
        }
      `,
    };

    expect(idorOwnershipV2Detector.detect(route, [route, service])).toEqual([]);
  });

  it("still confirms a directly reachable unscoped request-id lookup", () => {
    const file = makeApiRoute(`
      export async function GET(
        req: Request,
        { params }: {
          params: { id: string };
        },
      ) {
        const document =
          await prisma.document.findUnique({
            where: {
              id: params.id,
            },
          });

        return Response.json(document);
      }
    `);

    const findings = idorOwnershipV2Detector.detect(file);

    expect(findings.some((finding) => finding.patternId === "P06-V2")).toBe(
      true,
    );
  });
});

describe("P06-V2 AST candidate ownership regressions", () => {
  it("suppresses a lookup scoped by trusted userId in the same AST call", () => {
    const file = makeApiRoute(`
      export async function GET(
        req: Request,
        { params }: { params: { id: string } },
      ) {
        const user = await requireUser();

        const document = await db.document.findFirst({
          where: {
            id: params.id,
            userId: user.id,
          },
        });

        return Response.json(document);
      }
    `);

    const deepContext = createAuditV2DeepAnalysisContext([file], {
      rootDir: "/repo",
    });

    expect(idorOwnershipV2Detector.detect(file, [file], deepContext)).toEqual(
      [],
    );
  });

  it("confirms a request-controlled ID stored in a local alias", () => {
    const file = makeApiRoute(`
      export async function DELETE(
        req: Request,
        { params }: { params: { id: string } },
      ) {
        const recordId = params.id;

        await db.document.delete({
          where: {
            id: recordId,
          },
        });

        return Response.json({ ok: true });
      }
    `);

    const deepContext = createAuditV2DeepAnalysisContext([file], {
      rootDir: "/repo",
    });

    const findings = idorOwnershipV2Detector.detect(file, [file], deepContext);

    expect(findings).toHaveLength(1);
    expect(findings[0]).toMatchObject({
      patternId: "P06-V2",
      confidence: "high",
    });
  });

  it("detects request ID flowing through a same-file helper parameter", () => {
    const file = makeApiRoute(`
      async function loadDocument(documentId: string) {
        return db.document.findFirst({
          where: {
            id: documentId,
          },
        });
      }

      export async function GET(
        request: Request,
        ctx: { params: { id: string } },
      ) {
        const document = await loadDocument(
          ctx.params.id,
        );

        return Response.json(document);
      }
    `);

    const deepContext = createAuditV2DeepAnalysisContext([file], {
      rootDir: "/repo",
    });

    const findings = idorOwnershipV2Detector.detect(file, [file], deepContext);

    expect(findings).toHaveLength(1);
    expect(findings[0]).toMatchObject({
      patternId: "P06-V2",
      confidence: "high",
    });

    expect(findings[0]?.evidence).toContain(
      "same_file_helper_object_lookup_without_ownership_scope",
    );
  });

  it("does not flag a same-file helper when the lookup is ownership scoped", () => {
    const file = makeApiRoute(`
      async function loadDocument(
        documentId: string,
        userId: string,
      ) {
        return db.document.findFirst({
          where: {
            id: documentId,
            userId,
          },
        });
      }

      export async function GET(
        request: Request,
        ctx: { params: { id: string } },
      ) {
        const { userId } = auth();

        const document = await loadDocument(
          ctx.params.id,
          userId,
        );

        return Response.json(document);
      }
    `);

    const deepContext = createAuditV2DeepAnalysisContext([file], {
      rootDir: "/repo",
    });

    expect(idorOwnershipV2Detector.detect(file, [file], deepContext)).toEqual(
      [],
    );
  });

  it("suppresses shorthand ownership ID destructured from authenticated context", () => {
    const file = makeApiRoute(`
      export async function GET(
        request: Request,
        { params }: { params: { id: string } },
      ) {
        const { userId } = auth();

        const document = await db.document.findFirst({
          where: {
            id: params.id,
            userId,
          },
        });

        return Response.json(document);
      }
    `);

    const deepContext = createAuditV2DeepAnalysisContext([file], {
      rootDir: "/repo",
    });

    expect(idorOwnershipV2Detector.detect(file, [file], deepContext)).toEqual(
      [],
    );
  });

  it("suppresses an admin target operation after a verified server-derived role guard", () => {
    const file = makeApiRoute(`
      export async function DELETE(req: Request) {
        const session = await getServerSession();

        if (!session?.user?.id) {
          return Response.json(
            { error: "Unauthorized" },
            { status: 401 },
          );
        }

        const currentUser = await db.user.findUnique({
          where: {
            id: session.user.id,
          },
          select: {
            role: true,
          },
        });

        if (currentUser?.role !== "admin") {
          return Response.json(
            { error: "Forbidden" },
            { status: 403 },
          );
        }

        const body = await req.json();
        const parsed = deleteUserSchema.parse(body);

        await db.user.delete({
          where: {
            id: parsed.userId,
          },
        });

        return Response.json({ ok: true });
      }
    `);

    const deepContext = createAuditV2DeepAnalysisContext([file], {
      rootDir: "/repo",
    });

    expect(idorOwnershipV2Detector.detect(file, [file], deepContext)).toEqual(
      [],
    );
  });

  it("suppresses an admin target operation after a trusted session user role guard", () => {
    const file = makeApiRoute(`
      import { z } from "zod";

      const adminDeleteSchema = z.object({
        userId: z.string(),
      });

      export async function DELETE(req: Request) {
        const session = await getServerSession();

        if (session.user.role !== "admin") {
          return Response.json(
            { error: "Forbidden" },
            { status: 403 },
          );
        }

        const body = await req.json();
        const parsed = adminDeleteSchema.parse(body);

        await prisma.user.delete({
          where: {
            id: parsed.userId,
          },
        });

        return Response.json({ ok: true });
      }
    `);

    const deepContext = createAuditV2DeepAnalysisContext([file], {
      rootDir: "/repo",
    });

    expect(idorOwnershipV2Detector.detect(file, [file], deepContext)).toEqual(
      [],
    );
  });

  it("still flags a validated target ID when no admin authorization guard exists", () => {
    const file = makeApiRoute(`
      export async function DELETE(req: Request) {
        const session = await getServerSession();

        if (!session?.user?.id) {
          return Response.json(
            { error: "Unauthorized" },
            { status: 401 },
          );
        }

        const body = await req.json();
        const parsed = deleteUserSchema.parse(body);

        await db.user.delete({
          where: {
            id: parsed.userId,
          },
        });

        return Response.json({ ok: true });
      }
    `);

    const deepContext = createAuditV2DeepAnalysisContext([file], {
      rootDir: "/repo",
    });

    const findings = idorOwnershipV2Detector.detect(file, [file], deepContext);

    expect(findings.some((finding) => finding.patternId === "P06-V2")).toBe(
      true,
    );
  });

  it("does not trust a client-controlled admin role guard", () => {
    const file = makeApiRoute(`
      export async function DELETE(req: Request) {
        const body = await req.json();

        if (body.role !== "admin") {
          return Response.json(
            { error: "Forbidden" },
            { status: 403 },
          );
        }

        await db.user.delete({
          where: {
            id: body.userId,
          },
        });

        return Response.json({ ok: true });
      }
    `);

    const deepContext = createAuditV2DeepAnalysisContext([file], {
      rootDir: "/repo",
    });

    const findings = idorOwnershipV2Detector.detect(file, [file], deepContext);

    expect(findings.some((finding) => finding.patternId === "P06-V2")).toBe(
      true,
    );
  });

  it("confirms a destructured request-controlled object ID", () => {
    const file = makeApiRoute(`
      export async function DELETE(
        req: Request,
        { params }: { params: { memberId: string } },
      ) {
        const { memberId } = params;

        await db.member.delete({
          where: {
            id: memberId,
          },
        });

        return Response.json({ ok: true });
      }
    `);

    const deepContext = createAuditV2DeepAnalysisContext([file], {
      rootDir: "/repo",
    });

    const findings = idorOwnershipV2Detector.detect(file, [file], deepContext);

    expect(findings).toHaveLength(1);
    expect(findings[0]?.patternId).toBe("P06-V2");
  });
});

type Pack007Fixture = {
  id: number;
  name: string;
  content: string;
  path?: string;
  roles?: FileRole[];
  extraFiles?: ClassifiedFile[];
};

function pack007Route(body: string, method = "GET"): string {
  return `
    export async function ${method}(
      req: Request,
      { params }: { params: Record<string, string> },
    ) {
      ${body}
    }
  `;
}

function pack007PrismaParam(
  id: number,
  name: string,
  model: string,
  param: string,
  method = "findUnique",
): Pack007Fixture {
  const data =
    method === "update" || method === "updateMany"
      ? "data: { name: 'updated' },"
      : "";

  return {
    id,
    name,
    content: pack007Route(`
      await requireAuth();
      const object = await prisma.${model}.${method}({
        where: { id: params.${param} },
        ${data}
      });
      return Response.json(object);
    `),
  };
}

function pack007PrismaBody(
  id: number,
  name: string,
  model: string,
  field: string,
  method = "findUnique",
): Pack007Fixture {
  const data =
    method === "update" || method === "updateMany"
      ? "data: { name: body.name },"
      : "";

  return {
    id,
    name,
    content: pack007Route(
      `
        const body = await req.json();
        await requireAuth();
        const object = await prisma.${model}.${method}({
          where: { id: body.${field} },
          ${data}
        });
        return Response.json(object);
      `,
      method.startsWith("find") ? "POST" : "PATCH",
    ),
  };
}

function pack007File(fixture: Pack007Fixture): ClassifiedFile {
  const path =
    fixture.path ?? `src/app/api/pack007/${fixture.id}/[id]/route.ts`;

  return {
    absolutePath: `/repo/${path}`,
    path,
    fileName: path.split("/").pop() ?? "route.ts",
    content: fixture.content,
    extension: path.endsWith(".tsx") ? ".tsx" : ".ts",
    roles: fixture.roles ?? [FileRole.API_ROUTE],
  };
}

function detectPack007Fixture(fixture: Pack007Fixture) {
  const file = pack007File(fixture);
  const files = [file, ...(fixture.extraFiles ?? [])];
  const deepContext = createAuditV2DeepAnalysisContext(files, {
    rootDir: "/repo",
  });

  return idorOwnershipV2Detector.detect(file, files, deepContext);
}

function expectPack007Shape(finding: NonNullable<ReturnType<typeof detectPack007Fixture>[number]>): void {
  expect(finding.patternId).toBe("P06-V2");
  expect(finding.evidence).toContain("SEC-AUTH-IDOR-OWNERSHIP-001");
  expect(finding.evidence).toContain("surface:");
  expect(finding.evidence).toContain("surfaceType:");
  expect(finding.evidence).toContain("objectType:");
  expect(finding.evidence).toContain("objectIdSource:");
  expect(finding.evidence).toContain("sink:");
  expect(finding.evidence).toContain("missingControl:");
  expect(finding.evidence).toContain("problem:");
  expect(finding.evidence).toContain("evidence:");
  expect(finding.evidence).toContain("recommendation:");
  expect(finding.line).toBeGreaterThan(0);
}

function expectPack007Found(fixture: Pack007Fixture): void {
  const findings = detectPack007Fixture(fixture);
  const finding = findings.find((candidate) => candidate.patternId === "P06-V2");

  if (!finding) {
    throw new Error(`Expected Pack 007 fixture ${fixture.id} to be found: ${fixture.name}`);
  }

  expect(finding.status).toBe("found");
  expect(finding.confidence).not.toBe("low");
  expectPack007Shape(finding);
}

function expectPack007Quiet(fixture: Pack007Fixture): void {
  const findings = detectPack007Fixture(fixture);

  if (findings.length > 0) {
    throw new Error(
      `Expected Pack 007 fixture ${fixture.id} to stay quiet: ${fixture.name}\n${findings
        .map((finding) => finding.evidence ?? finding.patternId)
        .join("\n---\n")}`,
    );
  }

  expect(findings).toEqual([]);
}

function expectPack007ManualReview(fixture: Pack007Fixture): void {
  const findings = detectPack007Fixture(fixture);
  const finding = findings.find((candidate) => candidate.patternId === "P06-V2");

  if (!finding) {
    throw new Error(
      `Expected Pack 007 fixture ${fixture.id} to be manual review: ${fixture.name}`,
    );
  }

  expect(finding.status).toBe("low_confidence");
  expect(finding.confidence).toBe("low");
  expectPack007Shape(finding);
}

const pack007PositiveFixtures: Pack007Fixture[] = [
  pack007PrismaParam(1, "route param project read with requireAuth only", "project", "projectId"),
  pack007PrismaParam(2, "route param document read by id", "document", "documentId", "findFirst"),
  pack007PrismaBody(3, "body invoice read by id", "invoice", "invoiceId"),
  {
    id: 4,
    name: "query report read by id alias",
    content: pack007Route(`
      const url = new URL(req.url);
      const reportId = url.searchParams.get("reportId");
      const report = await prisma.report.findUnique({
        where: { id: reportId },
      });
      return Response.json(report);
    `),
  },
  pack007PrismaBody(5, "body target user delete", "user", "userId", "delete"),
  pack007PrismaBody(6, "body member update", "member", "memberId", "update"),
  pack007PrismaParam(7, "restricted token delete by route id", "restrictedToken", "tokenId", "delete"),
  pack007PrismaParam(8, "scan read by route id", "scan", "scanId"),
  pack007PrismaParam(9, "finding update by route id", "finding", "findingId", "update"),
  pack007PrismaParam(10, "repository read by route id", "repository", "repositoryId"),
  pack007PrismaParam(11, "installation read by route id", "installation", "installationId"),
  pack007PrismaBody(12, "file metadata read by body id", "file", "fileId"),
  pack007PrismaParam(13, "workflow bulk update by route id", "workflow", "workflowId", "updateMany"),
  {
    id: 14,
    name: "artifact bulk delete by query id",
    content: pack007Route(`
      const artifactId = request.nextUrl.searchParams.get("artifactId");
      await prisma.artifact.deleteMany({
        where: { id: artifactId },
      });
      return Response.json({ ok: true });
    `, "DELETE"),
  },
  pack007PrismaBody(15, "invitation read by body id", "invitation", "invitationId", "findFirst"),
  pack007PrismaBody(16, "membership delete by body id", "membership", "membershipId", "delete"),
  pack007PrismaParam(17, "API key delete by route id", "apiKey", "keyId", "delete"),
  pack007PrismaParam(18, "payment read by route id", "payment", "paymentId"),
  pack007PrismaBody(19, "subscription update by body id", "subscription", "subscriptionId", "update"),
  {
    id: 20,
    name: "header organization id used as target object",
    content: pack007Route(`
      const orgId = headers.get("x-org-id");
      const organization = await prisma.organization.findUnique({
        where: { id: orgId },
      });
      return Response.json(organization);
    `),
  },
  {
    id: 21,
    name: "cookie tenant id used as target object",
    content: pack007Route(`
      const tenantId = cookies().get("tenant-id")?.value;
      const tenant = await prisma.tenant.findUnique({
        where: { id: tenantId },
      });
      return Response.json(tenant);
    `),
  },
  {
    id: 22,
    name: "form data project id reaches server action update",
    path: "src/app/actions/update-project.ts",
    roles: [FileRole.SERVER_ACTION],
    content: `
      "use server";
      export async function updateProject(formData: FormData) {
        const projectId = formData.get("projectId");
        await prisma.project.update({
          where: { id: projectId },
          data: { name: String(formData.get("name")) },
        });
      }
    `,
  },
  {
    id: 23,
    name: "Mongoose findById by params id",
    content: pack007Route(`
      const project = await ProjectModel.findById(params.projectId);
      return Response.json(project);
    `),
  },
  {
    id: 24,
    name: "Mongoose findOne by body document id",
    content: pack007Route(`
      const body = await req.json();
      const document = await DocumentModel.findOne({ _id: body.documentId });
      return Response.json(document);
    `, "POST"),
  },
  {
    id: 25,
    name: "Sequelize findByPk by params id",
    content: pack007Route(`
      const invoice = await Invoice.findByPk(params.invoiceId);
      return Response.json(invoice);
    `),
  },
  {
    id: 26,
    name: "Sequelize destroy by body id",
    content: pack007Route(`
      const body = await req.json();
      await Invoice.destroy({ where: { id: body.invoiceId } });
      return Response.json({ ok: true });
    `, "DELETE"),
  },
  {
    id: 27,
    name: "TypeORM findOneBy by params id",
    content: pack007Route(`
      const repository = dataSource.getRepository(Project);
      const project = await repository.findOneBy({ id: params.projectId });
      return Response.json(project);
    `),
  },
  {
    id: 28,
    name: "TypeORM update by params id",
    content: pack007Route(`
      const repository = dataSource.getRepository(Project);
      await repository.update(params.projectId, { name: "updated" });
      return Response.json({ ok: true });
    `, "PATCH"),
  },
  {
    id: 29,
    name: "Supabase eq id by route param",
    content: pack007Route(`
      const document = await supabase
        .from("documents")
        .select("*")
        .eq("id", params.documentId)
        .single();
      return Response.json(document);
    `),
  },
  {
    id: 30,
    name: "Supabase match id by request body",
    content: pack007Route(`
      const body = await req.json();
      const document = await supabase
        .from("documents")
        .select("*")
        .match({ id: body.documentId })
        .single();
      return Response.json(document);
    `, "POST"),
  },
  {
    id: 31,
    name: "raw SQL query by route param",
    content: pack007Route(`
      const project = await prisma.$queryRaw\`
        SELECT * FROM projects WHERE id = \${params.projectId}
      \`;
      return Response.json(project);
    `),
  },
  {
    id: 32,
    name: "raw SQL delete by body id",
    content: pack007Route(`
      const body = await req.json();
      await prisma.$executeRaw\`
        DELETE FROM documents WHERE id = \${body.documentId}
      \`;
      return Response.json({ ok: true });
    `, "DELETE"),
  },
  {
    id: 33,
    name: "raw SQL trusts client org predicate",
    content: pack007Route(`
      const body = await req.json();
      const report = await prisma.$queryRaw\`
        SELECT * FROM reports WHERE id = \${body.reportId} AND org_id = \${body.orgId}
      \`;
      return Response.json(report);
    `, "POST"),
  },
  {
    id: 34,
    name: "storage signed URL by route file key",
    content: pack007Route(`
      const signed = await storage.getSignedUrl({
        key: params.fileKey,
      });
      return Response.json({ signed });
    `),
  },
  {
    id: 35,
    name: "storage download by body key",
    content: pack007Route(`
      const body = await req.json();
      const file = await storage.download({ key: body.fileKey });
      return new Response(file);
    `, "POST"),
  },
  {
    id: 36,
    name: "object store getObject by query key",
    content: pack007Route(`
      const fileKey = url.searchParams.get("fileKey");
      const file = await s3.getObject({ Key: fileKey });
      return new Response(file.Body);
    `),
  },
  {
    id: 37,
    name: "file read by body file path",
    content: pack007Route(`
      const body = await req.json();
      const file = await readFile(body.filePath, "utf8");
      return new Response(file);
    `, "POST"),
  },
  {
    id: 38,
    name: "file stream by route file path",
    content: pack007Route(`
      const stream = createReadStream(params.filePath);
      return new Response(stream);
    `),
  },
  {
    id: 39,
    name: "export job by route report id",
    content: pack007Route(`
      const job = await exportService.create({
        reportId: params.reportId,
      });
      return Response.json(job);
    `, "POST"),
  },
  {
    id: 40,
    name: "scan queue job by route project id",
    content: pack007Route(`
      const job = await queue.add("scan", {
        projectId: params.projectId,
      });
      return Response.json(job);
    `, "POST"),
  },
  {
    id: 41,
    name: "repository job by body repository id",
    content: pack007Route(`
      const body = await req.json();
      const job = await jobs.enqueue("repository", {
        repositoryId: body.repositoryId,
      });
      return Response.json(job);
    `, "POST"),
  },
  {
    id: 42,
    name: "repository scan service by body repo id",
    content: pack007Route(`
      const body = await req.json();
      const scan = await repoService.start({
        repositoryId: body.repositoryId,
      });
      return Response.json(scan);
    `, "POST"),
  },
  {
    id: 43,
    name: "Stripe invoice retrieve by route invoice id",
    content: pack007Route(`
      const invoice = await stripe.invoices.retrieve(params.invoiceId);
      return Response.json(invoice);
    `),
  },
  {
    id: 44,
    name: "Stripe refund by body payment id",
    content: pack007Route(`
      const body = await req.json();
      const refund = await stripe.refunds.create({
        payment_intent: body.paymentId,
      });
      return Response.json(refund);
    `, "POST"),
  },
  {
    id: 45,
    name: "GitHub installation token by route installation id",
    content: pack007Route(`
      const token = await octokit.apps.createInstallationAccessToken({
        installation_id: params.installationId,
      });
      return Response.json(token);
    `, "POST"),
  },
  {
    id: 46,
    name: "repository provider request by body repository name",
    content: pack007Route(`
      const body = await req.json();
      const response = await repositoryClient.request("GET /repos/{repo}", {
        repo: body.repositoryFullName,
      });
      return Response.json(response);
    `, "POST"),
  },
  {
    id: 47,
    name: "tRPC protectedProcedure read trusts input id",
    content: `
      export const projectRouter = router({
        byId: protectedProcedure
          .input(z.object({ projectId: z.string() }))
          .query(async ({ input, ctx }) => {
            const project = await ctx.db.project.findUnique({
              where: { id: input.projectId },
            });
            return project;
          }),
      });
    `,
  },
  {
    id: 48,
    name: "tRPC mutation deletes report by input id",
    content: `
      export const reportRouter = router({
        remove: protectedProcedure
          .input(z.object({ reportId: z.string() }))
          .mutation(async ({ input, ctx }) => {
            await ctx.db.report.delete({
              where: { id: input.reportId },
            });
            return { ok: true };
          }),
      });
    `,
  },
  {
    id: 49,
    name: "GraphQL query reads document by args id",
    content: `
      export const resolvers = {
        Query: {
          document: async (_parent: unknown, args: { documentId: string }, ctx: Context) => {
            return ctx.db.document.findUnique({
              where: { id: args.documentId },
            });
          },
        },
      };
    `,
  },
  {
    id: 50,
    name: "GraphQL mutation updates project by args id",
    content: `
      export const resolvers = {
        Mutation: {
          updateProject: async (_parent: unknown, args: { projectId: string; name: string }, ctx: Context) => {
            return prisma.project.update({
              where: { id: args.projectId },
              data: { name: args.name },
            });
          },
        },
      };
    `,
  },
  {
    id: 51,
    name: "Express route reads project by route id",
    path: "src/server/routes/projects.ts",
    content: `
      export function register(app: any) {
        app.get("/projects/:projectId", async (req: any, res: any) => {
          const project = await prisma.project.findUnique({
            where: { id: req.params.projectId },
          });
          res.json(project);
        });
      }
    `,
  },
  {
    id: 52,
    name: "Express route deletes document by body id",
    path: "src/server/routes/documents.ts",
    content: `
      export function register(router: any) {
        router.delete("/documents", async (req: any, res: any) => {
          await prisma.document.delete({
            where: { id: req.body.documentId },
          });
          res.json({ ok: true });
        });
      }
    `,
  },
  {
    id: 53,
    name: "Fastify route reads scan by params id",
    path: "src/server/routes/scans.ts",
    content: `
      export async function register(fastify: any) {
        fastify.get("/scans/:scanId", async (request: any) => {
          return prisma.scan.findUnique({
            where: { id: request.params.scanId },
          });
        });
      }
    `,
  },
  {
    id: 54,
    name: "Fastify route updates finding by body id",
    path: "src/server/routes/findings.ts",
    content: `
      export async function register(fastify: any) {
        fastify.post("/findings", async (request: any) => {
          return prisma.finding.update({
            where: { id: request.body.findingId },
            data: { status: "fixed" },
          });
        });
      }
    `,
  },
  {
    id: 55,
    name: "requireAuth alone before object read",
    content: pack007Route(`
      await requireAuth();
      const project = await prisma.project.findUnique({
        where: { id: params.projectId },
      });
      return Response.json(project);
    `),
  },
  {
    id: 56,
    name: "Zod validation alone before object read",
    content: pack007Route(`
      const body = await req.json();
      const parsed = schema.parse(body);
      const project = await prisma.project.findUnique({
        where: { id: parsed.projectId },
      });
      return Response.json(project);
    `, "POST"),
  },
  {
    id: 57,
    name: "client-controlled tenant scope is not ownership",
    content: pack007Route(`
      const body = await req.json();
      const report = await prisma.report.findFirst({
        where: {
          id: body.reportId,
          tenantId: body.tenantId,
        },
      });
      return Response.json(report);
    `, "POST"),
  },
  {
    id: 58,
    name: "object authorization after read is too late",
    content: pack007Route(`
      const project = await prisma.project.findUnique({
        where: { id: params.projectId },
      });
      await requireProjectAccess(params.projectId);
      return Response.json(project);
    `),
  },
  {
    id: 59,
    name: "parent guard without child relationship is still IDOR",
    content: pack007Route(`
      await requireProjectAccess(params.projectId);
      const document = await prisma.document.findUnique({
        where: { id: params.documentId },
      });
      return Response.json(document);
    `),
  },
  {
    id: 60,
    name: "client admin flag does not authorize target object",
    content: pack007Route(`
      const body = await req.json();
      if (!body.isAdmin) {
        return Response.json({ error: "forbidden" }, { status: 403 });
      }
      await prisma.user.delete({
        where: { id: body.userId },
      });
      return Response.json({ ok: true });
    `, "DELETE"),
  },
];

const pack007NegativeFixtures: Pack007Fixture[] = [
  {
    id: 61,
    name: "docs IDOR wording is ignored",
    path: "docs/idor-example.ts",
    content: "prisma.project.findUnique({ where: { id: params.projectId } });",
  },
  {
    id: 62,
    name: "README params id wording is ignored",
    path: "README.md",
    content: "Example: GET /projects/:id uses params.id in docs only.",
  },
  {
    id: 63,
    name: "test fixture object lookup is ignored",
    path: "tests/audit/idor-fixture.ts",
    content: pack007Route(`
      const project = await prisma.project.findUnique({ where: { id: params.projectId } });
      return Response.json(project);
    `),
  },
  {
    id: 64,
    name: "fixtures folder object lookup is ignored",
    path: "fixtures/unsafe-project-route.ts",
    content: pack007Route(`
      const project = await prisma.project.findUnique({ where: { id: params.projectId } });
      return Response.json(project);
    `),
  },
  {
    id: 65,
    name: "generated file is ignored",
    path: "src/generated/client.ts",
    content: `
      // @generated
      export const sample = "prisma.project.findUnique({ where: { id: params.projectId } })";
    `,
  },
  {
    id: 66,
    name: "migration file is ignored",
    path: "prisma/migrations/add-projects.ts",
    content: "await prisma.project.findUnique({ where: { id: params.projectId } });",
  },
  {
    id: 67,
    name: "seed file is ignored",
    path: "prisma/seeds/projects.ts",
    content: "await prisma.project.findUnique({ where: { id: params.projectId } });",
  },
  {
    id: 68,
    name: "Prisma schema enum is ignored",
    path: "prisma/schema.prisma",
    content: "enum Role { admin user }",
  },
  {
    id: 69,
    name: "UI-only display is ignored",
    path: "src/components/ProjectIdBadge.tsx",
    roles: [FileRole.COMPONENT],
    content: "export function Badge({ id }: { id: string }) { return <span>{id}</span>; }",
  },
  {
    id: 70,
    name: "logging-only route does not create object sink",
    content: pack007Route(`
      console.info("requested project", params.projectId);
      return Response.json({ ok: true });
    `),
  },
  {
    id: 71,
    name: "health check route stays quiet",
    path: "src/app/api/health/route.ts",
    content: pack007Route("return Response.json({ ok: true });"),
  },
  {
    id: 72,
    name: "static asset route stays quiet",
    path: "src/app/api/static/[asset]/route.ts",
    content: pack007Route("return new Response('asset');"),
  },
  {
    id: 73,
    name: "trusted session user scope in Prisma query",
    content: pack007Route(`
      const session = await requireAuth();
      const document = await prisma.document.findFirst({
        where: {
          id: params.documentId,
          userId: session.user.id,
        },
      });
      return Response.json(document);
    `),
  },
  {
    id: 74,
    name: "trusted organization scope in Prisma query",
    content: pack007Route(`
      const organization = await getCurrentOrganization();
      const project = await prisma.project.findFirst({
        where: {
          id: params.projectId,
          organizationId: organization.id,
        },
      });
      return Response.json(project);
    `),
  },
  {
    id: 75,
    name: "trusted Supabase owner filter",
    content: pack007Route(`
      const user = await currentUser();
      const document = await supabase
        .from("documents")
        .select("*")
        .eq("id", params.documentId)
        .eq("user_id", user.id)
        .single();
      return Response.json(document);
    `),
  },
  {
    id: 76,
    name: "object loaded then checked before return",
    content: pack007Route(`
      const programId = getDefaultProgramIdOrThrow(workspace);
      const application = await prisma.programApplication.findUnique({
        where: { id: params.applicationId },
      });
      if (!application || application.programId !== programId) {
        throw new Error("not found");
      }
      return Response.json(application);
    `),
  },
  {
    id: 77,
    name: "prior owned lookup gates mutation",
    content: pack007Route(`
      const integration = await prisma.integration.findFirst({
        where: {
          id: params.integrationId,
          projectId: workspace.id,
        },
      });
      if (!integration) throw new Error("not found");
      await prisma.integration.delete({
        where: { id: params.integrationId },
      });
      return Response.json({ ok: true });
    `, "DELETE"),
  },
  {
    id: 78,
    name: "local ownership helper gates mutation",
    content: pack007Route(`
      if (!(await verifyCurrentUserHasAccessToPost(params.postId))) {
        return new Response(null, { status: 403 });
      }
      await db.post.delete({ where: { id: params.postId } });
      return Response.json({ ok: true });

      async function verifyCurrentUserHasAccessToPost(postId: string) {
        const session = await getServerSession();
        const count = await db.post.count({
          where: { id: postId, authorId: session.user.id },
        });
        return count > 0;
      }
    `, "DELETE"),
  },
  {
    id: 79,
    name: "requireProjectAccess protects same project object",
    content: pack007Route(`
      await requireProjectAccess(params.projectId);
      const project = await prisma.project.findUnique({
        where: { id: params.projectId },
      });
      return Response.json(project);
    `),
  },
  {
    id: 80,
    name: "parent project guard and child relation protect document",
    content: pack007Route(`
      await requireProjectAccess(params.projectId);
      const document = await prisma.document.findFirst({
        where: {
          id: params.documentId,
          projectId: params.projectId,
        },
      });
      return Response.json(document);
    `),
  },
  {
    id: 81,
    name: "requireOrgAccess plus org relation protects report",
    content: pack007Route(`
      await requireOrgAccess(params.orgId);
      const report = await prisma.report.findFirst({
        where: {
          id: params.reportId,
          orgId: params.orgId,
        },
      });
      return Response.json(report);
    `),
  },
  {
    id: 82,
    name: "requireMembership protects same membership object",
    content: pack007Route(`
      const session = await requireAuth();
      await requireMembership(params.memberId, session.user.id);
      const member = await prisma.member.findUnique({
        where: { id: params.memberId },
      });
      return Response.json(member);
    `),
  },
  {
    id: 83,
    name: "server-derived admin guard protects target user operation",
    content: pack007Route(`
      const session = await getServerSession();
      if (session.user.role !== "admin") {
        return Response.json({ error: "forbidden" }, { status: 403 });
      }
      await prisma.user.delete({
        where: { id: params.userId },
      });
      return Response.json({ ok: true });
    `, "DELETE"),
  },
  {
    id: 84,
    name: "verified share token protects file download",
    content: pack007Route(`
      const token = await verifyShareToken(params.fileId, req);
      if (!token) return new Response(null, { status: 404 });
      const file = await storage.download({ key: params.fileId });
      return new Response(file);
    `),
  },
  {
    id: 85,
    name: "public flag protects public post read",
    content: pack007Route(`
      const post = await prisma.post.findFirst({
        where: {
          id: params.postId,
          published: true,
        },
      });
      return Response.json(post);
    `),
  },
  {
    id: 86,
    name: "storage key derived from trusted session scope",
    content: pack007Route(`
      const session = await requireAuth();
      const file = await storage.download({
        key: \`\${session.user.id}/\${params.fileKey}\`,
      });
      return new Response(file);
    `),
  },
  {
    id: 87,
    name: "raw SQL uses trusted user predicate",
    content: pack007Route(`
      const session = await requireAuth();
      const document = await prisma.$queryRaw\`
        SELECT * FROM documents WHERE id = \${params.documentId} AND user_id = \${session.user.id}
      \`;
      return Response.json(document);
    `),
  },
  {
    id: 88,
    name: "middleware coverage protects storage route",
    content: pack007Route(`
      const signed = await storage.getSignedUrl({ key: params.fileKey });
      return Response.json({ signed });
    `),
    extraFiles: [
      {
        absolutePath: "/repo/src/middleware.ts",
        path: "src/middleware.ts",
        fileName: "middleware.ts",
        extension: ".ts",
        roles: [FileRole.API_ROUTE],
        content: `
          export const config = { matcher: ["/api/pack007/88/:path*"] };
          export async function middleware(req: Request) {
            await requireProjectAccess(req);
          }
        `,
      },
    ],
  },
  {
    id: 89,
    name: "ownerProcedure protects tRPC resolver",
    content: `
      export const projectRouter = router({
        byId: ownerProcedure
          .input(z.object({ projectId: z.string() }))
          .query(async ({ input, ctx }) => {
            return ctx.db.project.findUnique({
              where: { id: input.projectId },
            });
          }),
      });
    `,
  },
  {
    id: 90,
    name: "authorizeObject protects GraphQL resolver",
    content: `
      export const resolvers = {
        Query: {
          project: async (_parent: unknown, args: { projectId: string }, ctx: Context) => {
            await authorizeObject(args.projectId, ctx.user);
            return ctx.db.project.findUnique({
              where: { id: args.projectId },
            });
          },
        },
      };
    `,
  },
  {
    id: 91,
    name: "verified webhook maps to server-owned record",
    content: pack007Route(`
      const event = await verifyWebhookSignature(req);
      const record = await prisma.webhookEvent.findUnique({
        where: { providerEventId: event.id },
      });
      return Response.json(record);
    `, "POST"),
  },
  {
    id: 92,
    name: "authorization lookup before guard decision is allowed",
    content: pack007Route(`
      const session = await requireAuth();
      const membership = await prisma.membership.findFirst({
        where: {
          userId: session.user.id,
          orgId: params.orgId,
        },
      });
      if (!membership) return new Response(null, { status: 403 });
      return Response.json({ ok: true });
    `),
  },
  {
    id: 93,
    name: "cached public object read with no client object id",
    content: pack007Route(`
      const projects = await cache.get("public-projects");
      return Response.json(projects);
    `),
  },
  {
    id: 94,
    name: "bounded CRUD list scoped to session user",
    content: pack007Route(`
      const session = await requireAuth();
      const documents = await prisma.document.findMany({
        where: { userId: session.user.id },
        take: 20,
      });
      return Response.json(documents);
    `),
  },
  {
    id: 95,
    name: "service helper scopes by trusted user id",
    path: "src/lib/services/projects.ts",
    roles: [FileRole.SERVICE],
    content: `
      export async function getProject(projectId: string, userId: string) {
        return db.project.findFirst({
          where: { id: projectId, userId },
        });
      }
    `,
  },
  {
    id: 96,
    name: "Stripe checkout price selection is not P06 object ownership",
    content: pack007Route(`
      const body = await req.json();
      const input = checkoutSchema.parse(body);
      const user = await requireAuth();
      const session = await stripe.checkout.sessions.create({
        mode: "subscription",
        customer: await getStripeCustomerId(user.id),
        line_items: [{ price: input.priceId, quantity: 1 }],
        idempotencyKey: user.id,
      });
      return Response.json(session);
    `, "POST"),
  },
  {
    id: 97,
    name: "hidden UI has no server object sink",
    path: "src/components/AdminProjectButton.tsx",
    roles: [FileRole.COMPONENT],
    content: "export function Button({ projectId }: { projectId: string }) { return null; }",
  },
  {
    id: 98,
    name: "comments and TODOs do not count",
    content: pack007Route(`
      // TODO: do not call prisma.project.findUnique({ where: { id: params.projectId } })
      return Response.json({ ok: true });
    `),
  },
  {
    id: 99,
    name: "robots route stays quiet",
    path: "src/app/api/robots.txt/route.ts",
    content: pack007Route("return new Response('User-agent: *');"),
  },
  {
    id: 100,
    name: "low-risk list has no client-selected object",
    content: pack007Route(`
      const projects = await prisma.project.findMany({
        where: { archived: false },
        take: 10,
      });
      return Response.json(projects);
    `),
  },
];

const pack007ManualReviewFixtures: Pack007Fixture[] = [
  {
    id: 101,
    name: "unresolved project loader receives route id",
    content: pack007Route(`
      const session = await requireAuth();
      const project = await fetchProjectForViewer(params.projectId, session);
      return Response.json(project);
    `),
  },
  {
    id: 102,
    name: "unresolved repository gateway receives header id",
    content: pack007Route(`
      const repositoryId = headers.get("x-repository-id");
      const repository = await loadRepositoryForGateway(repositoryId);
      return Response.json(repository);
    `),
  },
  {
    id: 103,
    name: "unresolved file signer receives body id",
    content: pack007Route(`
      const body = await req.json();
      const signed = await signFileForDownload(body.fileId);
      return Response.json({ signed });
    `, "POST"),
  },
  {
    id: 104,
    name: "unresolved export helper receives report id",
    content: pack007Route(`
      const reportId = searchParams.get("reportId");
      const job = await createReportExport(reportId);
      return Response.json(job);
    `, "POST"),
  },
  {
    id: 105,
    name: "unresolved installation client receives params id",
    content: pack007Route(`
      const token = await createInstallationToken(params.installationId);
      return Response.json(token);
    `, "POST"),
  },
  {
    id: 106,
    name: "unresolved scan helper receives body scan id",
    content: pack007Route(`
      const body = await req.json();
      const result = await startScanForRequest(body.scanId);
      return Response.json(result);
    `, "POST"),
  },
  {
    id: 107,
    name: "unresolved artifact download receives query id",
    content: pack007Route(`
      const artifactId = url.searchParams.get("artifactId");
      const artifact = await downloadArtifactForRequest(artifactId);
      return new Response(artifact);
    `),
  },
  {
    id: 108,
    name: "unresolved workspace object helper receives input id",
    content: pack007Route(`
      const object = await loadWorkspaceObject(params.workspaceId);
      return Response.json(object);
    `),
  },
  {
    id: 109,
    name: "unresolved payment helper receives form id",
    path: "src/app/actions/refund-payment.ts",
    roles: [FileRole.SERVER_ACTION],
    content: `
      "use server";
      export async function refundPayment(formData: FormData) {
        const paymentId = formData.get("paymentId");
        return createPaymentRefund(paymentId);
      }
    `,
  },
  {
    id: 110,
    name: "unresolved member update helper receives route id",
    content: pack007Route(`
      const result = await updateMemberForRequest(params.memberId);
      return Response.json(result);
    `, "PATCH"),
  },
];

describe("P06-V2 Rule Accuracy Pack 007 IDOR ownership contract", () => {
  for (const fixture of pack007PositiveFixtures) {
    it(`positive ${fixture.id}: ${fixture.name}`, () => {
      expectPack007Found(fixture);
    });
  }

  for (const fixture of pack007NegativeFixtures) {
    it(`negative ${fixture.id}: ${fixture.name}`, () => {
      expectPack007Quiet(fixture);
    });
  }

  for (const fixture of pack007ManualReviewFixtures) {
    it(`manual review ${fixture.id}: ${fixture.name}`, () => {
      expectPack007ManualReview(fixture);
    });
  }
});
