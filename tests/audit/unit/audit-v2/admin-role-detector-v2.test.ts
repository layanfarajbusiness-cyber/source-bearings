import { describe, expect, it } from "vitest";
import {
  FileRole,
  type ClassifiedFile,
} from "@procli/audit/types/file-role";
import { adminRoleV2Detector } from "@procli/audit/patterns/admin-role-detector-v2";
import { createAuditV2DeepAnalysisContext } from "@procli/audit/deep-analysis/deep-analysis-context";
import {
  getMissingAuditV2DetectorIds,
  getRegisteredAuditV2DetectorIds,
} from "@procli/audit/patterns/pattern-detector-registry";

function makeFile(
  path: string,
  content: string,
  roles: FileRole[] = [FileRole.API_ROUTE],
): ClassifiedFile {
  const fileName = path.split("/").pop() ?? "route.ts";

  return {
    absolutePath: `/repo/${path}`,
    path,
    fileName,
    content,
    extension: ".ts",
    roles,
  };
}

describe("P08-V2 imported RBAC helper resolution", () => {
  const route = (importPath: string) =>
    makeFile(
      "src/app/api/admin/users/route.ts",
      `
        import { requireUser } from "${importPath}/auth";
        import { assertCanManageUsers } from "${importPath}/policy";
        import { prisma } from "${importPath}/db";

        export async function POST(req: Request) {
          const user = await requireUser();
          assertCanManageUsers(user);
          const body = await req.json();
          await prisma.user.update({ where: { id: body.userId }, data: { locked: body.locked } });
          return Response.json({ ok: true });
        }
      `,
    );

  const enforcingPolicy = makeFile(
    "src/lib/policy.ts",
    `
      export function canManageUsers(user: { role: string }) {
        return user.role === "admin" || user.role === "owner";
      }
      export function assertCanManageUsers(user: { role: string }) {
        if (!canManageUsers(user)) {
          throw new Response("Forbidden", { status: 403 });
        }
      }
    `,
    [FileRole.SERVICE],
  );

  it("does not flag an admin route protected by a resolved enforcing RBAC helper", () => {
    // Import path is deliberately imperfect (../../../ resolves above src/lib),
    // exercising the basename + exported-binding fallback.
    const findings = adminRoleV2Detector.detect(route("../../../lib"), [
      route("../../../lib"),
      enforcingPolicy,
    ]);
    expect(findings.filter((f) => f.patternId === "P08-V2")).toHaveLength(0);
  });

  it("still flags when the imported RBAC helper is a no-op that enforces nothing", () => {
    const fakePolicy = makeFile(
      "src/lib/policy.ts",
      `
        export function assertCanManageUsers(user: { role: string }) {
          // no real check
          return;
        }
      `,
      [FileRole.SERVICE],
    );
    const findings = adminRoleV2Detector.detect(route("../../../lib"), [
      route("../../../lib"),
      fakePolicy,
    ]);
    expect(findings.some((f) => f.patternId === "P08-V2")).toBe(true);
  });
});

describe("P08-V2 admin operation without role check detector", () => {
  it("detects admin API route with privileged write and no role check", () => {
    const file = makeFile(
      "src/app/api/admin/users/route.ts",
      `
        export async function DELETE(req: Request) {
          const body = await req.json();

          await prisma.user.delete({
            where: { id: body.userId },
          });

          return Response.json({ ok: true });
        }
      `,
    );

    const findings = adminRoleV2Detector.detect(file);

    expect(findings).toHaveLength(1);
    expect(findings[0]).toMatchObject({
      status: "found",
      patternId: "P08-V2",
      confidence: "high",
    });
    expect(findings[0]?.line).toBeGreaterThan(0);
  });

  it("detects admin-looking function name without role check", () => {
    const file = makeFile(
      "src/app/api/users/route.ts",
      `
        export async function POST(req: Request) {
          const body = await req.json();

          await grantAccess(body.userId);

          return Response.json({ ok: true });
        }
      `,
    );

    const findings = adminRoleV2Detector.detect(file);

    expect(findings).toHaveLength(1);
    expect(findings[0]).toMatchObject({
      patternId: "P08-V2",
      confidence: "medium",
    });
  });

  it("uses shared authorization context in evidence for admin actions", () => {
    const file = makeFile(
      "src/app/api/admin/users/route.ts",
      `
        export async function DELETE(req: Request) {
          const body = await req.json();

          await deleteUser(body.userId);

          return Response.json({ ok: true });
        }
      `,
    );

    const deepContext = createAuditV2DeepAnalysisContext([file], {
      rootDir: "/repo",
    });

    const findings = adminRoleV2Detector.detect(file, [file], deepContext);

    expect(findings).toHaveLength(1);
    expect(findings[0]).toMatchObject({
      status: "found",
      patternId: "P08-V2",
    });
    expect(findings[0]?.evidence).toContain("Authorization context");
    expect(findings[0]?.evidence).toContain(
      "admin or privileged action intent",
    );
    expect(findings[0]?.evidence).toContain("Missing guard reason");
    expect(findings[0]?.evidence).toContain(
      "Client-controlled entitlement fields",
    );
  });

  it("does not flag admin route with explicit admin role check", () => {
    const file = makeFile(
      "src/app/api/admin/users/route.ts",
      `
        export async function DELETE(req: Request) {
          const session = await getServerSession();

          if (session.user.role !== "admin") {
            return Response.json({ error: "Forbidden" }, { status: 403 });
          }

          const body = await req.json();

          await prisma.user.delete({
            where: { id: body.userId },
          });

          return Response.json({ ok: true });
        }
      `,
    );

    expect(adminRoleV2Detector.detect(file)).toEqual([]);
  });

  it("does not flag admin service protected by trusted actor role check", () => {
    const file = makeFile(
      "src/lib/services/admin-user-service.ts",
      `
        export async function updateUserRoleAsAdmin(input: {
          actorId: string;
          actorRole: "admin" | "owner";
          tenantId: string;
          targetUserId: string;
          newRole: "user" | "admin";
        }) {
          if (input.actorRole !== "admin" && input.actorRole !== "owner") {
            throw new Error("Forbidden");
          }

          return db.user.update({
            where: {
              id: input.targetUserId,
              tenantId: input.tenantId
            },
            data: {
              role: input.newRole
            }
          });
        }
      `,
      [FileRole.SERVICE],
    );

    const deepContext = createAuditV2DeepAnalysisContext([file], {
      rootDir: "/repo",
    });

    expect(adminRoleV2Detector.detect(file, [file], deepContext)).toEqual([]);
  });

  it("does not flag non-admin user route", () => {
    const file = makeFile(
      "src/app/api/profile/route.ts",
      `
        export async function PATCH(req: Request) {
          const body = await req.json();

          await prisma.profile.update({
            where: { id: body.profileId },
            data: { name: body.name },
          });

          return Response.json({ ok: true });
        }
      `,
    );

    expect(adminRoleV2Detector.detect(file)).toEqual([]);
  });

  it("does not run on unrelated component files", () => {
    const file = makeFile(
      "src/components/AdminButton.tsx",
      "export function AdminButton() { return <button>Admin</button>; }",
      [FileRole.COMPONENT],
    );

    expect(adminRoleV2Detector.detect(file)).toEqual([]);
  });

  it("does not flag admin analytics helper service files without direct admin function intent", () => {
    const file = makeFile(
      "apps/web/app/(ee)/api/admin/commissions/get-top-program-by-commissions.ts",
      `
        import { prisma } from "@dub/prisma";

        export async function getTopProgramsByCommissions({
          startDate,
          endDate,
        }: {
          startDate: Date;
          endDate: Date;
        }) {
          const programCommissions = await prisma.commission.groupBy({
            by: ["programId"],
            where: {
              createdAt: {
                gte: startDate,
                lte: endDate,
              },
            },
          });

          const topPrograms = await prisma.program.findMany({
            where: {
              id: {
                in: programCommissions.map(({ programId }) => programId),
              },
            },
          });

          return topPrograms;
        }
      `,
      [FileRole.SERVICE],
    );

    expect(adminRoleV2Detector.detect(file)).toEqual([]);
  });

  it("registers P08 without asserting build order", () => {
    expect(getRegisteredAuditV2DetectorIds()).toContain("P08-V2");
    expect(getMissingAuditV2DetectorIds()).not.toContain("P08-V2");
  });

  it("detects a privileged database read on an unprotected admin page", () => {
    const file = makeFile(
      "src/app/admin/users/page.tsx",
      `
        async function getUsers() {
          return db.user.findMany();
        }

        export default async function AdminUsersPage() {
          const users = await getUsers();

          return (
            <main>
              <h1>Admin users</h1>
              <pre>{JSON.stringify(users)}</pre>
            </main>
          );
        }
      `,
      [FileRole.PAGE],
    );

    const findings = adminRoleV2Detector.detect(file);

    expect(findings).toHaveLength(1);
    expect(findings[0]).toMatchObject({
      patternId: "P08-V2",
      status: "found",
    });
  });

  it("allows authorization lookup queries before the guard decision", () => {
    const file = makeFile(
      "src/app/api/admin/users/route.ts",
      `
        export async function DELETE(req: Request) {
          const session = await getServerSession();
          const actor = await prisma.user.findUnique({
            where: { id: session.user.id },
            select: { role: true },
          });

          if (actor?.role !== "admin") {
            return Response.json({ error: "Forbidden" }, { status: 403 });
          }

          const body = await req.json();
          await prisma.user.delete({ where: { id: body.userId } });

          return Response.json({ ok: true });
        }
      `,
    );

    expect(adminRoleV2Detector.detect(file)).toEqual([]);
  });

  it("still flags protected business data reads before the admin guard even when a later mutation is guarded", () => {
    const file = makeFile(
      "src/app/api/admin/users/route.ts",
      `
        export async function POST(req: Request) {
          const session = await getServerSession();
          const actor = await prisma.user.findUnique({
            where: { id: session.user.id },
            select: { role: true },
          });

          const users = await prisma.user.findMany();

          if (actor?.role !== "admin") {
            return Response.json({ error: "Forbidden" }, { status: 403 });
          }

          await prisma.auditLog.create({
            data: { actorId: session.user.id, count: users.length },
          });

          return Response.json({ ok: true });
        }
      `,
    );

    const findings = adminRoleV2Detector.detect(file);

    expect(findings).toHaveLength(1);
    expect(findings[0]).toMatchObject({
      patternId: "P08-V2",
      status: "found",
    });
    expect(findings[0]?.evidence).toContain("database_read");
    expect(findings[0]?.evidence).toContain(
      "after the privileged operation",
    );
  });
});

type RuleAccuracyFixture = {
  name: string;
  files: ClassifiedFile[];
  targetPath?: string;
  expected: "found" | "none";
  status?: "found" | "low_confidence";
  confidence?: "high" | "medium" | "low";
  severity?: "critical" | "high" | "warning" | "info";
  evidenceIncludes?: string[];
};

function runAdminFixture(fixture: RuleAccuracyFixture) {
  const target =
    fixture.files.find((file) => file.path === fixture.targetPath) ??
    fixture.files[0];

  if (!target) {
    throw new Error(`Fixture ${fixture.name} has no target file`);
  }

  const deepContext = createAuditV2DeepAnalysisContext(fixture.files, {
    rootDir: "/repo",
  });

  return adminRoleV2Detector.detect(target, fixture.files, deepContext);
}

describe("P08-V2 Rule Accuracy Pack 001 corpus", () => {
  it.each<RuleAccuracyFixture>([
    {
      name: "1. unprotected /admin page",
      files: [
        makeFile(
          "src/app/admin/page.tsx",
          `
            export default async function AdminPage() {
              const users = await prisma.user.findMany();
              return <pre>{JSON.stringify(users)}</pre>;
            }
          `,
          [FileRole.PAGE],
        ),
      ],
      expected: "found",
      status: "found",
      confidence: "high",
    },
    {
      name: "2. client-only protected admin page",
      files: [
        makeFile(
          "src/app/admin/users/page.tsx",
          `
            "use client";

            export default function AdminUsersPage() {
              const session = useSession();
              if (session.user.role !== "admin") router.replace("/");
              fetch("/api/admin/users");
              return <div>Users</div>;
            }
          `,
          [FileRole.PAGE],
        ),
      ],
      expected: "found",
      evidenceIncludes: ["client-side admin UI"],
    },
    {
      name: "3. admin layout with server-side guard protecting children",
      files: [
        makeFile(
          "src/app/admin/layout.tsx",
          `
            export default async function AdminLayout({ children }) {
              await requireAdmin();
              return <section>{children}</section>;
            }
          `,
          [FileRole.PAGE],
        ),
        makeFile(
          "src/app/admin/users/page.tsx",
          `
            export default async function AdminUsersPage() {
              const users = await prisma.user.findMany();
              return <pre>{JSON.stringify(users)}</pre>;
            }
          `,
          [FileRole.PAGE],
        ),
      ],
      targetPath: "src/app/admin/users/page.tsx",
      expected: "none",
    },
    {
      name: "4. /api/admin route with requireAuth only",
      files: [
        makeFile(
          "src/app/api/admin/users/route.ts",
          `
            export async function DELETE(request: Request) {
              await requireAuth();
              const body = await request.json();
              await prisma.user.delete({ where: { id: body.userId } });
              return Response.json({ ok: true });
            }
          `,
        ),
      ],
      expected: "found",
      evidenceIncludes: ["authentication-only"],
    },
    {
      name: "5. /api/admin route with requireAdmin",
      files: [
        makeFile(
          "src/app/api/admin/users/route.ts",
          `
            export async function DELETE(request: Request) {
              await requireAdmin();
              const body = await request.json();
              await prisma.user.delete({ where: { id: body.userId } });
              return Response.json({ ok: true });
            }
          `,
        ),
      ],
      expected: "none",
    },
    {
      name: "6. guard after mutation",
      files: [
        makeFile(
          "src/app/api/admin/users/route.ts",
          `
            export async function DELETE(request: Request) {
              const body = await request.json();
              await prisma.user.delete({ where: { id: body.userId } });
              await requireAdmin();
              return Response.json({ ok: true });
            }
          `,
        ),
      ],
      expected: "found",
      evidenceIncludes: ["after the privileged operation"],
    },
    {
      name: "7. missing return after 403",
      files: [
        makeFile(
          "src/app/api/admin/users/route.ts",
          `
            export async function DELETE(request: Request) {
              const session = await getServerSession();
              if (session.user.role !== "admin") {
                Response.json({ error: "Forbidden" }, { status: 403 });
              }
              const body = await request.json();
              await prisma.user.delete({ where: { id: body.userId } });
              return Response.json({ ok: true });
            }
          `,
        ),
      ],
      expected: "found",
      evidenceIncludes: ["no blocking return/throw"],
    },
    {
      name: "8. middleware matcher covers admin route",
      files: [
        makeFile(
          "src/app/api/admin/users/route.ts",
          `
            export async function DELETE(request: Request) {
              const body = await request.json();
              await prisma.user.delete({ where: { id: body.userId } });
              return Response.json({ ok: true });
            }
          `,
        ),
        makeFile(
          "src/middleware.ts",
          `
            export async function middleware(request: Request) {
              await requireAdmin();
              return NextResponse.next();
            }

            export const config = {
              matcher: ["/api/admin/:path*"],
            };
          `,
          [FileRole.MIDDLEWARE],
        ),
      ],
      expected: "none",
    },
    {
      name: "9. middleware matcher does not cover admin route",
      files: [
        makeFile(
          "src/app/api/admin/users/route.ts",
          `
            export async function DELETE(request: Request) {
              const body = await request.json();
              await prisma.user.delete({ where: { id: body.userId } });
              return Response.json({ ok: true });
            }
          `,
        ),
        makeFile(
          "src/middleware.ts",
          `
            export async function middleware(request: Request) {
              await requireAdmin();
              return NextResponse.next();
            }

            export const config = {
              matcher: ["/dashboard/:path*"],
            };
          `,
          [FileRole.MIDDLEWARE],
        ),
      ],
      expected: "found",
      status: "low_confidence",
      evidenceIncludes: ["did not prove coverage"],
    },
    {
      name: "10. hidden sidebar/admin nav only",
      files: [
        makeFile(
          "src/components/Sidebar.tsx",
          `
            export function Sidebar({ user }) {
              return user.role === "admin" ? <a href="/admin">Admin</a> : null;
            }
          `,
          [FileRole.COMPONENT],
        ),
      ],
      expected: "none",
    },
    {
      name: "11. admin API protected but admin page unprotected",
      files: [
        makeFile(
          "src/app/api/admin/users/route.ts",
          `
            export async function GET() {
              await requireAdmin();
              return Response.json(await prisma.user.findMany());
            }
          `,
        ),
        makeFile(
          "src/app/admin/users/page.tsx",
          `
            export default async function AdminUsersPage() {
              const users = await prisma.user.findMany();
              return <pre>{JSON.stringify(users)}</pre>;
            }
          `,
          [FileRole.PAGE],
        ),
      ],
      targetPath: "src/app/admin/users/page.tsx",
      expected: "found",
    },
    {
      name: "12. admin page protected but API route unprotected",
      files: [
        makeFile(
          "src/app/admin/layout.tsx",
          `
            export default async function AdminLayout({ children }) {
              await requireAdmin();
              return <>{children}</>;
            }
          `,
          [FileRole.PAGE],
        ),
        makeFile(
          "src/app/admin/users/page.tsx",
          `
            export default async function AdminUsersPage() {
              return <AdminUsersClient />;
            }
          `,
          [FileRole.PAGE],
        ),
        makeFile(
          "src/app/api/admin/users/route.ts",
          `
            export async function DELETE(request: Request) {
              const body = await request.json();
              await prisma.user.delete({ where: { id: body.userId } });
              return Response.json({ ok: true });
            }
          `,
        ),
      ],
      targetPath: "src/app/api/admin/users/route.ts",
      expected: "found",
    },
    {
      name: "13. test fixture containing admin code",
      files: [
        makeFile(
          "tests/fixtures/admin-app/src/app/api/admin/users/route.ts",
          `
            export async function DELETE(request: Request) {
              const body = await request.json();
              await prisma.user.delete({ where: { id: body.userId } });
              return Response.json({ ok: true });
            }
          `,
        ),
      ],
      expected: "none",
    },
    {
      name: "14. README admin example",
      files: [
        makeFile(
          "README.md",
          `
            # Admin example

            await deleteUser("example");
          `,
          [FileRole.UNKNOWN],
        ),
      ],
      expected: "none",
    },
    {
      name: "15. Prisma enum ADMIN",
      files: [
        makeFile(
          "prisma/schema.prisma",
          `
            enum Role {
              USER
              ADMIN
            }
          `,
          [FileRole.UNKNOWN],
        ),
      ],
      expected: "none",
    },
    {
      name: "16. seed script creating admin user",
      files: [
        makeFile(
          "prisma/seed.ts",
          `
            await prisma.user.create({
              data: { email: "admin@example.com", role: "ADMIN" },
            });
          `,
          [FileRole.SERVICE],
        ),
      ],
      expected: "none",
    },
    {
      name: "17. org admin route without org-scoped role check",
      files: [
        makeFile(
          "src/app/api/organizations/[orgId]/settings/route.ts",
          `
            export async function PATCH(request: Request, { params }) {
              await requireAuth();
              const body = await request.json();
              await prisma.organization.update({
                where: { id: params.orgId },
                data: { billingEmail: body.billingEmail },
              });
              return Response.json({ ok: true });
            }
          `,
        ),
      ],
      expected: "found",
    },
    {
      name: "18. org admin route with org-scoped role check",
      files: [
        makeFile(
          "src/app/api/organizations/[orgId]/settings/route.ts",
          `
            export async function PATCH(request: Request, { params }) {
              const membership = await prisma.organizationMember.findFirst({
                where: {
                  organizationId: params.orgId,
                  userId: session.user.id,
                  role: { in: ["owner", "admin"] },
                },
              });

              if (!membership) {
                return Response.json({ error: "Forbidden" }, { status: 403 });
              }

              const body = await request.json();
              await prisma.organization.update({
                where: { id: params.orgId },
                data: { billingEmail: body.billingEmail },
              });
              return Response.json({ ok: true });
            }
          `,
        ),
      ],
      expected: "none",
    },
    {
      name: "19. tRPC protectedProcedure only",
      files: [
        makeFile(
          "src/server/trpc/admin-router.ts",
          `
            export const adminRouter = router({
              deleteUser: protectedProcedure
                .input(DeleteUserInput)
                .mutation(async ({ input }) => {
                  await prisma.user.delete({ where: { id: input.userId } });
                }),
            });
          `,
          [FileRole.SERVICE],
        ),
      ],
      expected: "found",
    },
    {
      name: "20. tRPC adminProcedure",
      files: [
        makeFile(
          "src/server/trpc/admin-router.ts",
          `
            export const adminRouter = router({
              deleteUser: adminProcedure
                .input(DeleteUserInput)
                .mutation(async ({ input }) => {
                  await prisma.user.delete({ where: { id: input.userId } });
                }),
            });
          `,
          [FileRole.SERVICE],
        ),
      ],
      expected: "none",
    },
    {
      name: "21. Express route with requireAdmin before handler",
      files: [
        makeFile(
          "server/routes/admin.ts",
          `
            router.delete("/admin/users/:id", requireAdmin, async (req, res) => {
              await deleteUser(req.params.id);
              res.json({ ok: true });
            });
          `,
        ),
      ],
      expected: "none",
    },
    {
      name: "22. Express route with requireAdmin after handler",
      files: [
        makeFile(
          "server/routes/admin.ts",
          `
            router.delete("/admin/users/:id", async (req, res) => {
              await deleteUser(req.params.id);
              res.json({ ok: true });
            }, requireAdmin);
          `,
        ),
      ],
      expected: "found",
    },
    {
      name: "23. server action mutating roles without guard",
      files: [
        makeFile(
          "src/app/admin/actions.ts",
          `
            "use server";

            export async function updateUserRole(input) {
              await prisma.user.update({
                where: { id: input.userId },
                data: { role: input.role },
              });
            }
          `,
          [FileRole.SERVER_ACTION],
        ),
      ],
      expected: "found",
    },
    {
      name: "24. server action mutating roles with guard",
      files: [
        makeFile(
          "src/app/admin/actions.ts",
          `
            "use server";

            export async function updateUserRole(input) {
              await requirePermission("users.role.update");
              await prisma.user.update({
                where: { id: input.userId },
                data: { role: input.role },
              });
            }
          `,
          [FileRole.SERVER_ACTION],
        ),
      ],
      expected: "none",
    },
    {
      name: "25. hardcoded admin email list",
      files: [
        makeFile(
          "src/app/api/admin/users/route.ts",
          `
            const ADMIN_EMAILS = ["founder@example.com"];

            export async function DELETE(request: Request) {
              const session = await getServerSession();
              const isAdmin = ADMIN_EMAILS.includes(session.user.email);
              if (!isAdmin) return Response.json({ error: "Forbidden" }, { status: 403 });
              const body = await request.json();
              await prisma.user.delete({ where: { id: body.userId } });
              return Response.json({ ok: true });
            }
          `,
        ),
      ],
      expected: "found",
      evidenceIncludes: ["hardcoded email"],
    },
    {
      name: "26. request body role/isAdmin trusted",
      files: [
        makeFile(
          "src/app/api/admin/users/route.ts",
          `
            export async function DELETE(request: Request) {
              const body = await request.json();
              if (!body.isAdmin) {
                return Response.json({ error: "Forbidden" }, { status: 403 });
              }
              await prisma.user.delete({ where: { id: body.userId } });
              return Response.json({ ok: true });
            }
          `,
        ),
      ],
      expected: "found",
      evidenceIncludes: ["request-controlled input"],
    },
    {
      name: "27. GraphQL deleteUser mutation without permission middleware",
      files: [
        makeFile(
          "src/graphql/admin-resolvers.ts",
          `
            export const resolvers = {
              Mutation: {
                deleteUser: async (_parent, args) => {
                  await prisma.user.delete({ where: { id: args.userId } });
                  return true;
                },
              },
            };
          `,
          [FileRole.SERVICE],
        ),
      ],
      expected: "found",
    },
    {
      name: "28. GraphQL deleteUser mutation with permission middleware",
      files: [
        makeFile(
          "src/graphql/admin-resolvers.ts",
          `
            export const resolvers = {
              Mutation: {
                deleteUser: requirePermission("users.delete")(async (_parent, args) => {
                  await prisma.user.delete({ where: { id: args.userId } });
                  return true;
                }),
              },
            };
          `,
          [FileRole.SERVICE],
        ),
      ],
      expected: "none",
    },
    {
      name: "29. generated client with admin method names",
      files: [
        makeFile(
          "src/generated/admin-client.generated.ts",
          `
            export class AdminClient {
              deleteUser(id: string) {
                return this.request("DELETE", "/admin/users/" + id);
              }
            }
          `,
          [FileRole.SERVICE],
        ),
      ],
      expected: "none",
    },
    {
      name: "30. AdminAvatar/AdminCard component with no route exposure",
      files: [
        makeFile(
          "src/components/AdminCard.tsx",
          `
            export function AdminAvatar() {
              return <img alt="Admin avatar" />;
            }

            export function AdminCard() {
              return <section><AdminAvatar />Admin</section>;
            }
          `,
          [FileRole.COMPONENT],
        ),
      ],
      expected: "none",
    },
  ])("$name", (fixture) => {
    const findings = runAdminFixture(fixture);

    if (fixture.expected === "none") {
      expect(findings).toEqual([]);
      return;
    }

    expect(findings).toHaveLength(1);
    expect(findings[0]).toMatchObject({
      patternId: "P08-V2",
      status: fixture.status ?? "found",
    });

    if (fixture.confidence) {
      expect(findings[0]?.confidence).toBe(fixture.confidence);
    }

    if (fixture.severity) {
      expect(findings[0]?.severity).toBe(fixture.severity);
    }

    for (const expectedEvidence of fixture.evidenceIncludes ?? []) {
      expect(findings[0]?.evidence).toContain(expectedEvidence);
    }
  });

  it("emits labeled evidence for file, surface, privilege, missing guard, severity, confidence, and recommendation", () => {
    const file = makeFile(
      "src/app/api/admin/users/route.ts",
      `
        export async function DELETE(request: Request) {
          const body = await request.json();
          await prisma.user.delete({ where: { id: body.userId } });
          return Response.json({ ok: true });
        }
      `,
    );

    const findings = adminRoleV2Detector.detect(file, [file]);

    expect(findings).toHaveLength(1);
    expect(findings[0]).toMatchObject({
      patternId: "P08-V2",
      severity: undefined,
      confidence: "high",
      line: expect.any(Number),
    });
    expect(findings[0]?.evidence).toContain(`File: ${file.path}`);
    expect(findings[0]?.evidence).toContain("Surface type:");
    expect(findings[0]?.evidence).toContain("Detected privilege:");
    expect(findings[0]?.evidence).toContain("Missing guard reason:");
    expect(findings[0]?.evidence).toContain("Recommendation:");
  });

  it("uses low-confidence manual review for ambiguous admin route shells", () => {
    const file = makeFile(
      "src/app/admin/page.tsx",
      `
        export default function AdminPage() {
          return <AdminShell />;
        }
      `,
      [FileRole.PAGE],
    );

    const findings = adminRoleV2Detector.detect(file, [file]);

    expect(findings).toHaveLength(1);
    expect(findings[0]).toMatchObject({
      patternId: "P08-V2",
      status: "low_confidence",
      severity: "warning",
      confidence: "low",
    });
  });
});
