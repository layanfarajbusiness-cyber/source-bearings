import { describe, expect, it } from "vitest";
import {
  FileRole,
  type ClassifiedFile,
} from "@procli/audit/types/file-role";
import { privateRouteAuthV2Detector } from "@procli/audit/patterns/private-route-auth-detector-v2";
import { createAuditV2DeepAnalysisContext } from "@procli/audit/deep-analysis/deep-analysis-context";
import {
  getMissingAuditV2DetectorIds,
  getRegisteredAuditV2DetectorIds,
} from "@procli/audit/patterns/pattern-detector-registry";

function makeFile(
  path: string,
  content: string,
  roles: FileRole[] = [FileRole.PAGE],
): ClassifiedFile {
  const fileName = path.split("/").pop() ?? "page.tsx";

  return {
    absolutePath: `/repo/${path}`,
    path,
    fileName,
    content,
    extension: fileName.endsWith(".tsx") ? ".tsx" : ".ts",
    roles,
  };
}

describe("P04-V2 private route no auth detector", () => {
  it("detects a dashboard page with no auth guard", () => {
    const file = makeFile(
      "src/app/dashboard/settings/page.tsx",
      `
        export default async function SettingsPage() {
          const settings = await getSettings();
          const profile = await getProfile();
          const billing = await getBillingDetails();

          return <div>{settings.name}</div>;
        }
      `,
    );

    const findings = privateRouteAuthV2Detector.detect(file);

    expect(findings).toHaveLength(1);
    expect(findings[0]).toMatchObject({
      status: "found",
      patternId: "P04-V2",
      line: 1,
      confidence: "high",
    });
  });

  it("does not flag client-only dashboard pages that delegate data access to API routes", () => {
    // Source: https://github.com/sunnypatell/securebank-ctf
    // Commit: a9de5d4213c800b82ca02b6e5c6c093edc59f10b
    // Original path: frontend/app/dashboard/transactions/page.tsx
    // Pattern: P04-V2 false positive on a client-only page shell; minimized to the
    // client component, API fetch delegation, and absence of server-side data access.
    const file = makeFile(
      "frontend/app/dashboard/transactions/page.tsx",
      `
        "use client";

        import { useEffect, useState } from "react";

        export default function Transactions() {
          const [transactions, setTransactions] = useState([]);

          useEffect(() => {
            void fetch("/api/transactions")
              .then((res) => res.json())
              .then(setTransactions);
          }, []);

          return <div>{transactions.length}</div>;
        }
      `,
    );

    const findings = privateRouteAuthV2Detector.detect(file);

    expect(findings).toEqual([]);
  });

  it("detects a private API route with no auth guard", () => {
    const file = makeFile(
      "src/app/api/billing/route.ts",
      `
        export async function GET() {
          const invoices = await db.invoice.findMany();
          const subscriptions = await db.subscription.findMany();
          const paymentMethods = await db.paymentMethod.findMany();
          const account = await db.account.findFirst();

          return Response.json({
            invoices,
            subscriptions,
            paymentMethods,
            account,
          });
        }
      `,
      [FileRole.API_ROUTE],
    );

    const findings = privateRouteAuthV2Detector.detect(file);

    expect(findings).toHaveLength(1);
    expect(findings[0]).toMatchObject({
      status: "found",
      patternId: "P04-V2",
    });
    expect(["medium", "high"]).toContain(findings[0]?.confidence);
  });

  it("does not flag public auth registration route allowlisted in middleware", () => {
    const route = makeFile(
      "app/api/v1/auth/register/route.ts",
      `
        import { z } from "zod";

        const registerSchema = z.object({
          email: z.string().email(),
          password: z.string().min(8),
        });

        export async function POST(request: Request) {
          const body = await request.json();
          const input = registerSchema.parse(body);
          await createUser(input.email, input.password);
          return Response.json({ ok: true });
        }
      `,
      [FileRole.API_ROUTE],
    );
    const middleware = makeFile(
      "middleware.ts",
      `
        const publicPaths = [
          "/api/v1/auth/login",
          "/api/v1/auth/register",
          "/api/v1/auth/refresh-token",
        ];

        export async function middleware(request: NextRequest) {
          const { pathname } = request.nextUrl;
          if (pathname.startsWith("/api/v1")) {
            if (publicPaths.some((path) => pathname.startsWith(path))) {
              return NextResponse.next();
            }

            const token = request.cookies.get("token")?.value;
            if (!token) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
            await verifyJwt(token);
          }

          return NextResponse.next();
        }

        export const config = { matcher: ["/api/v1/:path*"] };
      `,
      [FileRole.MIDDLEWARE],
    );

    expect(privateRouteAuthV2Detector.detect(route, [route, middleware])).toEqual(
      [],
    );
  });

  it("does not flag /api/v1 route covered by middleware and route getAuthUser helper", () => {
    const route = makeFile(
      "app/api/v1/companies/[id]/route.ts",
      `
        import { getAuthUser } from "@/lib/auth";

        export async function GET(request: NextRequest, { params }) {
          const { userId } = getAuthUser(request);
          const company = await db.company.findFirst({
            where: { id: params.id, users: { some: { id: userId } } },
          });

          return Response.json(company);
        }
      `,
      [FileRole.API_ROUTE],
    );
    const authHelper = makeFile(
      "lib/auth.ts",
      `
        export function getAuthUser(request: NextRequest) {
          const userId = request.headers.get("x-user-id");
          if (!userId) throw new Error("User ID not found");
          return { userId };
        }
      `,
      [FileRole.SERVICE],
    );
    const middleware = makeFile(
      "middleware.ts",
      `
        export async function middleware(request: NextRequest) {
          const { pathname } = request.nextUrl;

          if (pathname.startsWith("/api/v1")) {
            const token = request.cookies.get("token")?.value;
            if (!token) {
              return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
            }

            const decoded = await verifyJwt(token);
            const requestHeaders = new Headers(request.headers);
            requestHeaders.set("x-user-id", decoded.userId);
            return NextResponse.next({ request: { headers: requestHeaders } });
          }

          return NextResponse.next();
        }

        export const config = { matcher: ["/api/v1/:path*"] };
      `,
      [FileRole.MIDDLEWARE],
    );

    const projectFiles = [route, authHelper, middleware];
    const deepContext = createAuditV2DeepAnalysisContext(projectFiles, {
      rootDir: "/repo",
    });

    expect(
      privateRouteAuthV2Detector.detect(route, projectFiles, deepContext),
    ).toEqual([]);
  });

  it("still detects a private /api/v1 route without auth or middleware coverage", () => {
    const route = makeFile(
      "app/api/v1/users/route.ts",
      `
        export async function GET() {
          const users = await db.user.findMany();

          return Response.json({ users });
        }
      `,
      [FileRole.API_ROUTE],
    );

    const projectFiles = [route];
    const deepContext = createAuditV2DeepAnalysisContext(projectFiles, {
      rootDir: "/repo",
    });
    const findings = privateRouteAuthV2Detector.detect(
      route,
      projectFiles,
      deepContext,
    );

    expect(findings).toHaveLength(1);
    expect(findings[0]).toMatchObject({ patternId: "P04-V2" });
  });

  it("does not flag private route when auth guard is visible", () => {
    const file = makeFile(
      "src/app/dashboard/page.tsx",
      `
        import { auth } from "@clerk/nextjs/server";

        export default function DashboardPage() {
          const { userId } = auth();
          if (!userId) redirect('/login');

          return <div>Dashboard</div>;
        }
      `,
    );

    expect(privateRouteAuthV2Detector.detect(file)).toEqual([]);
  });

  it("does not flag an admin API route protected by a custom admin auth verifier", () => {
    const file = makeFile(
      "src/app/api/competition/admin/route.ts",
      `
        // Source: bb1nfosec/dvai
        // Commit: 1d2134b94cf1445d66b15ef5b75fb5dbc5ad771e
        // Minimized from custom admin verifier false positive.
        import { getAdminOverview, verifyAdminAuth } from "@/lib/competition-store";

        export async function GET(request: Request) {
          if (!verifyAdminAuth(request)) {
            return Response.json({ error: "Admin authentication required" }, { status: 401 });
          }

          const overview = await getAdminOverview();
          return Response.json(overview);
        }
      `,
      [FileRole.API_ROUTE],
    );

    expect(privateRouteAuthV2Detector.detect(file)).toEqual([]);
  });

  it("does not flag dashboard page protected by Clerk proxy matcher", () => {
    const page = makeFile(
      "src/app/dashboard/projects/page.tsx",
      `
        export default async function ProjectsPage() {
          const projects = await db.project.findMany();
          return <div>{projects.length}</div>;
        }
      `,
    );

    const proxy = makeFile(
      "src/proxy.ts",
      `
        import { clerkMiddleware, createRouteMatcher } from "@clerk/nextjs/server";

        const isProtectedRoute = createRouteMatcher(["/dashboard(.*)"]);

        export default clerkMiddleware(async (auth, request) => {
          if (isProtectedRoute(request)) {
            await auth.protect();
          }
        });

        export const config = {
          matcher: ["/((?!_next|.*\\\\..*).*)"],
        };
      `,
      [FileRole.MIDDLEWARE],
    );

    expect(privateRouteAuthV2Detector.detect(page, [page, proxy])).toEqual([]);
  });

  it("does not flag dashboard page protected through an imported server component", () => {
    const page = makeFile(
      "src/app/dashboard/projects/[slug]/page.tsx",
      `
        import ProjectDashboard from "./ProjectDashboard";

        export default async function Page({ params }) {
          return <ProjectDashboard slug={params.slug} />;
        }
      `,
    );

    const component = makeFile(
      "src/app/dashboard/projects/[slug]/ProjectDashboard.tsx",
      `
        import { auth } from "@clerk/nextjs/server";
        import { redirect } from "next/navigation";

        export default async function ProjectDashboard() {
          const { userId } = auth();
          if (!userId) redirect("/sign-in");

          const project = await db.project.findFirst({ where: { userId } });
          return <div>{project?.name}</div>;
        }
      `,
      [FileRole.COMPONENT],
    );

    expect(
      privateRouteAuthV2Detector.detect(page, [page, component]),
    ).toEqual([]);
  });

  it("downgrades private route when project auth exists but matcher coverage is uncertain", () => {
    const page = makeFile(
      "src/app/dashboard/projects/page.tsx",
      `
        export default async function ProjectsPage() {
          const projects = await db.project.findMany();
          return <div>{projects.length}</div>;
        }
      `,
    );

    const proxy = makeFile(
      "src/proxy.ts",
      `
        import { clerkMiddleware } from "@clerk/nextjs/server";

        export default clerkMiddleware(async (auth) => {
          await auth.protect();
        });
      `,
      [FileRole.MIDDLEWARE],
    );

    const findings = privateRouteAuthV2Detector.detect(page, [page, proxy]);

    expect(findings).toHaveLength(1);
    expect(findings[0]).toMatchObject({
      status: "low_confidence",
      confidence: "low",
      severity: "warning",
      patternId: "P04-V2",
    });
  });

  it("does not flag Supabase auth.getUser guard", () => {
    const file = makeFile(
      "src/app/api/profile/route.ts",
      `
        export async function GET() {
          const { data } = await supabase.auth.getUser();
          if (!data.user) return Response.json({ error: "Unauthorized" }, { status: 401 });

          return Response.json({ ok: true });
        }
      `,
      [FileRole.API_ROUTE],
    );

    expect(privateRouteAuthV2Detector.detect(file)).toEqual([]);
  });

  it("does not flag public marketing route", () => {
    const file = makeFile(
      "src/app/pricing/page.tsx",
      "export default function PricingPage() { return <div>Pricing</div>; }",
    );

    expect(privateRouteAuthV2Detector.detect(file)).toEqual([]);
  });

  it("marks tiny wrappers as low confidence", () => {
    const file = makeFile(
      "src/app/account/page.tsx",
      "export { default } from './AccountPage';",
    );

    const findings = privateRouteAuthV2Detector.detect(file);

    expect(findings).toHaveLength(1);
    expect(findings[0]).toMatchObject({
      status: "low_confidence",
      patternId: "P04-V2",
      confidence: "low",
    });
  });

  it("flags private API route when middleware protects pages but not API routes", () => {
    const apiRoute = makeFile(
      "src/app/api/private/profile/route.ts",
      `
        export async function GET() {
          const profile = await db.profile.findFirst();

          return Response.json(profile);
        }
      `,
      [FileRole.API_ROUTE],
    );

    const middleware = makeFile(
      "middleware.ts",
      `
        import { NextResponse } from "next/server";

        export function middleware(req: Request) {
          requireUser();
          return NextResponse.next();
        }

        export const config = {
          matcher: ["/dashboard/:path*", "/account/:path*"],
        };
      `,
      [FileRole.CONFIG],
    );

    const findings = privateRouteAuthV2Detector.detect(apiRoute, [
      apiRoute,
      middleware,
    ]);

    expect(findings).toHaveLength(1);
    expect(findings[0]).toMatchObject({
      status: "found",
      patternId: "P04-V2",
    });
  });

  it("does not flag private API route covered by middleware matcher", () => {
    const apiRoute = makeFile(
      "src/app/api/private/profile/route.ts",
      `
        export async function GET() {
          return Response.json({ profile: true });
        }
      `,
      [FileRole.API_ROUTE],
    );

    const middleware = makeFile(
      "src/middleware.ts",
      `
        import { NextResponse } from "next/server";

        export async function middleware(request: Request) {
          const user = await requireAuth(request);

          if (!user) {
            return NextResponse.redirect(new URL("/login", "https://example.com"));
          }

          return NextResponse.next();
        }

        export const config = {
          matcher: ["/dashboard/:path*", "/account/:path*", "/admin/:path*", "/api/private/:path*"],
        };
      `,
      [FileRole.CONFIG],
    );

    expect(
      privateRouteAuthV2Detector.detect(apiRoute, [apiRoute, middleware]),
    ).toEqual([]);
  });

  it("does not flag private API route covered by a hand-rolled cookie-session middleware gate", () => {
    const apiRoute = makeFile(
      "src/app/api/private/profile/route.ts",
      `
        export async function GET() {
          return Response.json({ profile: true });
        }
      `,
      [FileRole.API_ROUTE],
    );

    // No named auth helper (auth()/getSession/requireAuth); the middleware
    // authenticates by inspecting a session cookie and redirecting to /login.
    const middleware = makeFile(
      "src/middleware.ts",
      `
        import { NextResponse } from "next/server";

        export function middleware(request: Request) {
          const cookie = request.headers.get("cookie") ?? "";

          if (!cookie.includes("session=")) {
            return NextResponse.redirect(new URL("/login", "https://example.com"));
          }

          return NextResponse.next();
        }

        export const config = {
          matcher: ["/dashboard/:path*", "/account/:path*", "/admin/:path*", "/api/private/:path*"],
        };
      `,
      [FileRole.CONFIG],
    );

    expect(
      privateRouteAuthV2Detector.detect(apiRoute, [apiRoute, middleware]),
    ).toEqual([]);
  });

  it("does not treat layout auth as protection for API routes", () => {
    const apiRoute = makeFile(
      "src/app/api/private/profile/route.ts",
      `
        export async function GET() {
          const profile = await db.profile.findFirst();

          return Response.json(profile);
        }
      `,
      [FileRole.API_ROUTE],
    );

    const layout = makeFile(
      "src/app/layout.tsx",
      `
        export default async function RootLayout({ children }) {
          await requireUser();
          return <html><body>{children}</body></html>;
        }
      `,
      [FileRole.PAGE],
    );

    const findings = privateRouteAuthV2Detector.detect(apiRoute, [
      apiRoute,
      layout,
    ]);

    expect(findings).toHaveLength(1);
    expect(findings[0]).toMatchObject({
      patternId: "P04-V2",
    });
  });

  it("does not treat fake auth helper names as real auth guards", () => {
    const file = makeFile(
      "src/app/api/settings/route.ts",
      `
        function requireUserMaybe() {
          return null;
        }

        export async function PATCH(req: Request) {
          requireUserMaybe();

          const body = await req.json();

          await prisma.settings.update({
            where: { id: body.id },
            data: { theme: body.theme },
          });

          return Response.json({ ok: true });
        }
      `,
      [FileRole.API_ROUTE],
    );

    const findings = privateRouteAuthV2Detector.detect(file);

    expect(findings).toHaveLength(1);
    expect(findings[0]).toMatchObject({
      status: "found",
      patternId: "P04-V2",
      confidence: "high",
    });
  });

  it("does not flag private route protected by imported strong withUser wrapper", () => {
    const route = makeFile(
      "src/app/api/profile/route.ts",
      `
        import { withUser } from "../../../lib/auth-wrapper";

        export const PATCH = withUser(async (req, user) => {
          await prisma.profile.update({
            where: { userId: user.id },
            data: { name: "Samir" },
          });

          return Response.json({ ok: true });
        });
      `,
      [FileRole.API_ROUTE],
    );

    const wrapper = makeFile(
      "src/lib/auth-wrapper.ts",
      `
        export function withUser(handler) {
          return async function wrapped(req) {
            const user = await requireUser();

            if (!user) {
              return Response.json({ error: "Unauthorized" }, { status: 401 });
            }

            return handler(req, user);
          };
        }
      `,
      [FileRole.SERVICE],
    );

    expect(privateRouteAuthV2Detector.detect(route, [route, wrapper])).toEqual(
      [],
    );
  });

  it("flags private route using fake withUser wrapper without auth enforcement", () => {
    const route = makeFile(
      "src/app/api/profile/route.ts",
      `
        import { withUser } from "../../../lib/auth-wrapper";

        export const PATCH = withUser(async (req) => {
          return Response.json({ ok: true });
        });
      `,
      [FileRole.API_ROUTE],
    );

    const wrapper = makeFile(
      "src/lib/auth-wrapper.ts",
      `
        export function withUser(handler) {
          return async function wrapped(req) {
            return handler(req);
          };
        }
      `,
      [FileRole.SERVICE],
    );

    const findings = privateRouteAuthV2Detector.detect(route, [route, wrapper]);

    expect(findings).toHaveLength(1);
    expect(findings[0]).toMatchObject({
      status: "found",
      patternId: "P04-V2",
      confidence: "high",
    });
  });

  it("does not flag admin route protected by imported strong withAdmin wrapper", () => {
    const route: ClassifiedFile = {
      absolutePath: "/repo/src/app/api/admin/users/route.ts",
      path: "src/app/api/admin/users/route.ts",
      fileName: "route.ts",
      content: `
        import { withAdmin } from "../../../../lib/http/wrappers";
        import { db } from "../../../../lib/db/client";

        export const GET = withAdmin(async (_req, { user }) => {
          const users = await db.user.findMany({
            where: {
              tenantId: user.tenantId
            }
          });

          return Response.json({ users });
        });
      `,
      extension: ".ts",
      roles: [FileRole.API_ROUTE],
    };

    const wrapper: ClassifiedFile = {
      absolutePath: "/repo/src/lib/http/wrappers.ts",
      path: "src/lib/http/wrappers.ts",
      fileName: "wrappers.ts",
      content: `
        import { requireAdmin } from "../auth/session";

        export function withAdmin(handler: any) {
          return async function wrapped(req: Request, ctx: any) {
            const user = await requireAdmin();

            return handler(req, {
              ...ctx,
              user
            });
          };
        }
      `,
      extension: ".ts",
      roles: [FileRole.SERVICE],
    };

    expect(privateRouteAuthV2Detector.detect(route, [route, wrapper])).toEqual(
      [],
    );
  });

  it("flags sensitive reports API without auth even when path is not explicitly private", () => {
    const file = makeFile(
      "src/app/api/reports/route.ts",
      `
        import { query } from "../../../lib/db";

        export async function GET(req: Request) {
          const users = await query("select * from users");
          const projects = await query("select * from projects");
          const invoices = await query("select * from invoices");

          return Response.json({
            users: users.rows,
            projects: projects.rows,
            invoices: invoices.rows,
          });
        }
      `,
      [FileRole.API_ROUTE],
    );

    const deepContext = createAuditV2DeepAnalysisContext([file], {
      rootDir: "/repo",
    });

    const findings = privateRouteAuthV2Detector.detect(
      file,
      [file],
      deepContext,
    );

    expect(findings).toHaveLength(1);
    expect(findings[0]).toMatchObject({
      status: "found",
      patternId: "P04-V2",
      confidence: "high",
    });
    expect(findings[0]?.evidence).toContain("privateSignal:");
    expect(findings[0]?.evidence).toContain("reports");
    expect(findings[0]?.evidence).toContain("database read");
  });

  it("does not flag webhook route for missing session auth because P09 owns webhook verification", () => {
    const file = makeFile(
      "src/app/api/webhook/stripe/route.ts",
      `
        export async function POST(req: Request) {
          const event = await req.json();

          await db.billingEvent.create({
            data: {
              type: event.type,
              providerEventId: event.id,
            },
          });

          return Response.json({ received: true });
        }
      `,
      [FileRole.API_ROUTE],
    );

    expect(privateRouteAuthV2Detector.detect(file)).toEqual([]);
  });

  it("does not flag public non-sensitive API without auth", () => {
    const file = makeFile(
      "src/app/api/health/route.ts",
      `
        export async function GET() {
          return Response.json({ ok: true });
        }
      `,
      [FileRole.API_ROUTE],
    );

    const deepContext = createAuditV2DeepAnalysisContext([file], {
      rootDir: "/repo",
    });

    expect(
      privateRouteAuthV2Detector.detect(file, [file], deepContext),
    ).toEqual([]);
  });

  it("does not flag private route protected by imported strong helper resolved by helper context", () => {
    const route = makeFile(
      "src/app/api/billing/route.ts",
      `
        import { requireUser } from "../../../lib/auth";

        export async function GET() {
          const user = await requireUser();
          return Response.json({ userId: user.id });
        }
      `,
    );

    const authHelper = makeFile(
      "src/lib/auth.ts",
      `
        export async function requireUser() {
          const session = await getServerSession();

          if (!session?.user) {
            return Response.json({ error: "Unauthorized" }, { status: 401 });
          }

          return session.user;
        }
      `,
      [FileRole.SERVICE],
    );

    const files = [route, authHelper];
    const deepContext = createAuditV2DeepAnalysisContext(files, {
      rootDir: "/repo",
    });

    expect(
      privateRouteAuthV2Detector.detect(route, files, deepContext),
    ).toEqual([]);
  });

  it("flags private route using imported fake auth helper resolved by helper context", () => {
    const route = makeFile(
      "src/app/api/billing/route.ts",
      `
        import { requireUser } from "../../../lib/auth";

        export async function GET() {
          const user = await requireUser();
          return Response.json({ userId: user?.id });
        }
      `,
      [FileRole.API_ROUTE],
    );

    const authHelper = makeFile(
      "src/lib/auth.ts",
      `
        export async function requireUser() {
          return null;
        }
      `,
      [FileRole.SERVICE],
    );

    const files = [route, authHelper];
    const deepContext = createAuditV2DeepAnalysisContext(files, {
      rootDir: "/repo",
    });

    const findings = privateRouteAuthV2Detector.detect(
      route,
      files,
      deepContext,
    );

    expect(findings).toHaveLength(1);
    expect(findings[0]).toMatchObject({
      status: "found",
      patternId: "P04-V2",
    });
    expect(findings[0]?.evidence).toContain("Resolved auth helper context");
    expect(findings[0]?.evidence).toContain("fake auth helper");
  });

  it("does not flag empty files", () => {
    const file = makeFile("src/app/dashboard/page.tsx", "");

    expect(privateRouteAuthV2Detector.detect(file)).toEqual([]);
  });

  it("does not flag API-folder helper files that are not route entrypoints", () => {
    const file: ClassifiedFile = {
      absolutePath: "/repo/apps/web/app/api/admin/reports/get-timeseries.ts",
      path: "apps/web/app/api/admin/reports/get-timeseries.ts",
      fileName: "get-timeseries.ts",
      content: `
        import { prisma } from "@dub/prisma";

        export async function getTimeseries({ startDate, endDate }: {
          startDate: Date;
          endDate: Date;
        }) {
          return prisma.report.findMany({
            where: { createdAt: { gte: startDate, lte: endDate } }
          });
        }
      `,
      extension: ".ts",
      roles: [FileRole.API_ROUTE],
    };

    const findings = privateRouteAuthV2Detector.detect(file);

    expect(findings).toHaveLength(0);
  });

  it("keeps flagging real private route entrypoints without auth", () => {
    const file: ClassifiedFile = {
      absolutePath: "/repo/apps/web/app/api/admin/reports/route.ts",
      path: "apps/web/app/api/admin/reports/route.ts",
      fileName: "route.ts",
      content: `
        export async function GET() {
          return Response.json({ reports: [] });
        }
      `,
      extension: ".ts",
      roles: [FileRole.API_ROUTE],
    };

    const findings = privateRouteAuthV2Detector.detect(file);

    expect(findings).toHaveLength(1);
    expect(findings[0]).toMatchObject({
      patternId: "P04-V2",
      status: "found",
    });
  });

  it("registers P04 without asserting build order", () => {
    expect(getRegisteredAuditV2DetectorIds()).toContain("P04-V2");
    expect(getMissingAuditV2DetectorIds()).not.toContain("P04-V2");
  });
});

describe("P04-V2 Dub-style workspace auth wrappers", () => {
  it("does not flag API routes protected by withWorkspace and required permissions", () => {
    const route = makeFile(
      "src/app/api/workspaces/[idOrSlug]/route.ts",
      `
        import { withWorkspace } from "@/lib/auth";

        export const GET = withWorkspace(
          async ({ workspace }) => {
            return Response.json({ id: workspace.id });
          },
          {
            requiredPermissions: ["workspaces.read"],
          },
        );
      `,
      [FileRole.API_ROUTE],
    );

    const findings = privateRouteAuthV2Detector.detect(route);

    expect(findings).toHaveLength(0);
  });
});

describe("P04-V2 machine-to-machine cron auth", () => {
  it("does not flag cron routes protected by verifyQstashSignature", () => {
    const route = makeFile(
      "src/app/api/cron/bounties/create-draft-submissions/route.ts",
      `
        import { verifyQstashSignature } from "@/lib/cron/verify-qstash";

        export async function POST(req: Request) {
          const rawBody = await req.text();

          await verifyQstashSignature({
            req,
            rawBody,
          });

          return Response.json({ ok: true });
        }
      `,
      [FileRole.API_ROUTE],
    );

    const findings = privateRouteAuthV2Detector.detect(route);

    expect(findings).toHaveLength(0);
  });

  it("still flags cron routes without machine-to-machine verification", () => {
    const route = makeFile(
      "src/app/api/cron/bounties/create-draft-submissions/route.ts",
      `
        export async function POST(req: Request) {
          const body = await req.json();
          return Response.json({ body });
        }
      `,
      [FileRole.API_ROUTE],
    );

    const findings = privateRouteAuthV2Detector.detect(route);

    expect(findings.some((finding) => finding.patternId === "P04-V2")).toBe(
      true,
    );
  });
});

describe("P04-V2 Dub-style trusted route wrappers", () => {
  it("does not flag API routes protected by withPartnerProfile", () => {
    const route = makeFile(
      "src/app/api/partner-profile/programs/route.ts",
      `
        import { withPartnerProfile } from "@/lib/auth/partner";

        export const GET = withPartnerProfile(async ({ partner }) => {
          return Response.json({ partnerId: partner.id });
        });
      `,
      [FileRole.API_ROUTE],
    );

    expect(privateRouteAuthV2Detector.detect(route)).toHaveLength(0);
  });

  it("does not flag cron workers protected by withCron", () => {
    const route = makeFile(
      "src/app/api/cron/export/customers/route.ts",
      `
        import { withCron } from "@/lib/cron/with-cron";
        import { verifyQstashSignature } from "@/lib/cron/verify-qstash";

        export const POST = withCron(async ({ req, rawBody }) => {
          await verifyQstashSignature({ req, rawBody });
          const body = JSON.parse(rawBody);
          return Response.json({ ok: true, body });
        });
      `,
      [FileRole.API_ROUTE],
    );

    expect(privateRouteAuthV2Detector.detect(route)).toHaveLength(0);
  });
});

describe("P04-V2 imported cron wrapper verification", () => {
  it("does not flag cron routes protected by imported withCron implementation that verifies QStash", () => {
    const route = makeFile(
      "src/app/api/cron/export/customers/route.ts",
      `
        import { withCron } from "@/lib/cron/with-cron";

        export const POST = withCron(async ({ rawBody }) => {
          const body = JSON.parse(rawBody);
          return Response.json({ ok: true, body });
        });
      `,
      [FileRole.API_ROUTE],
    );

    const withCron = makeFile(
      "src/lib/cron/with-cron.ts",
      `
        import { verifyQstashSignature } from "./verify-qstash";

        export function withCron(handler) {
          return async function POST(req: Request) {
            const rawBody = await req.text();
            await verifyQstashSignature({ req, rawBody });
            return handler({ req, rawBody });
          };
        }
      `,
      [FileRole.SERVICE],
    );

    const findings = privateRouteAuthV2Detector.detect(route, [
      route,
      withCron,
    ]);

    expect(findings).toHaveLength(0);
  });

  it("still flags cron routes protected by imported withCron implementation without verification", () => {
    const route = makeFile(
      "src/app/api/cron/export/customers/route.ts",
      `
        import { withCron } from "@/lib/cron/with-cron";

        export const POST = withCron(async ({ rawBody }) => {
          const body = JSON.parse(rawBody);
          return Response.json({ ok: true, body });
        });
      `,
      [FileRole.API_ROUTE],
    );

    const withCron = makeFile(
      "src/lib/cron/with-cron.ts",
      `
        export function withCron(handler) {
          return async function POST(req: Request) {
            const rawBody = await req.text();
            return handler({ req, rawBody });
          };
        }
      `,
      [FileRole.SERVICE],
    );

    const findings = privateRouteAuthV2Detector.detect(route, [
      route,
      withCron,
    ]);

    expect(findings.some((finding) => finding.patternId === "P04-V2")).toBe(
      true,
    );
  });
});

describe("P04-V2 admin host middleware protection", () => {
  it("does not flag admin dashboard pages protected by admin host middleware", () => {
    const page = makeFile(
      "apps/web/app/(ee)/admin.dub.co/(dashboard)/analytics/page.tsx",
      `
        export default function AdminAnalytics() {
          return <Analytics adminPage />;
        }
      `,
      [FileRole.PAGE],
    );

    const rootMiddleware = makeFile(
      "apps/web/middleware.ts",
      `
        import { AdminMiddleware } from "./lib/middleware/admin";

        export default async function middleware(req) {
          if (req.nextUrl.hostname === "admin.dub.co") {
            return AdminMiddleware(req);
          }
        }
      `,
      [FileRole.SERVICE],
    );

    const adminMiddleware = makeFile(
      "apps/web/lib/middleware/admin.ts",
      `
        import { getUserViaToken } from "./utils/get-user-via-token";

        export async function AdminMiddleware(req) {
          const user = await getUserViaToken(req);

          const isAdminUser = await prismaEdge.projectUsers.findUnique({
            where: { userId_projectId: { userId: user.id, projectId: "admin" } },
          });

          if (!isAdminUser) {
            return Response.redirect("/login");
          }

          return Response.next();
        }
      `,
      [FileRole.SERVICE],
    );

    const findings = privateRouteAuthV2Detector.detect(page, [
      page,
      rootMiddleware,
      adminMiddleware,
    ]);

    expect(findings).toHaveLength(0);
  });

  it("still flags admin dashboard pages when admin middleware evidence is missing", () => {
    const page = makeFile(
      "apps/web/app/(ee)/admin.dub.co/(dashboard)/analytics/page.tsx",
      `
        export default function AdminAnalytics() {
          return <Analytics adminPage />;
        }
      `,
      [FileRole.PAGE],
    );

    const findings = privateRouteAuthV2Detector.detect(page, [page]);

    expect(findings.some((finding) => finding.patternId === "P04-V2")).toBe(
      true,
    );
  });
});

describe("P04-V2 Vercel cron signature verification", () => {
  it("does not flag cron routes protected by verifyVercelSignature", () => {
    const route = makeFile(
      "src/app/api/cron/payouts/reminders/program-owners/route.ts",
      `
        import { verifyVercelSignature } from "@/lib/cron/verify-vercel";
        import { prisma } from "@dub/prisma";

        export async function GET(req: Request) {
          await verifyVercelSignature(req);

          const pendingPayouts = await prisma.payout.groupBy({
            by: ["programId"],
            where: { status: "pending" },
          });

          return Response.json(pendingPayouts);
        }
      `,
      [FileRole.API_ROUTE],
    );

    expect(privateRouteAuthV2Detector.detect(route)).toHaveLength(0);
  });
});

describe("P04-V2 known safe public and delegated route false positives", () => {
  it("does not flag re-export-only route handlers when the target is protected", () => {
    const file = makeFile(
      "src/app/api/admin/fraud-alerts/route.ts",
      'export { GET } from "../partners/fraud/route";',
      [FileRole.API_ROUTE],
    );

    const target = makeFile(
      "src/app/api/admin/partners/fraud/route.ts",
      `
        import { withAdmin } from "@/lib/auth";

        export const GET = withAdmin(async () => {
          return Response.json({ ok: true });
        });
      `,
      [FileRole.API_ROUTE],
    );

    const authHelper = makeFile(
      "src/lib/auth.ts",
      `
        export const withAdmin = (handler: Function) => {
          const session = getSession();

          if (!session?.user?.isAdmin) {
            return Response.json({ error: "Unauthorized" }, { status: 401 });
          }

          return handler;
        };
      `,
      [FileRole.UTILITY],
    );

    expect(
      privateRouteAuthV2Detector.detect(file, [file, target, authHelper]),
    ).toEqual([]);
  });

  it("keeps flagging re-export-only private routes when the target cannot be resolved", () => {
    const file = makeFile(
      "src/app/api/admin/fraud-alerts/route.ts",
      'export { GET } from "../partners/fraud/route";',
      [FileRole.API_ROUTE],
    );

    const findings = privateRouteAuthV2Detector.detect(file);

    expect(findings.some((finding) => finding.patternId === "P04-V2")).toBe(
      true,
    );
  });

  it("does not flag SCIM routes protected through Authorization apiSecret delegation", () => {
    const file = makeFile(
      "src/app/api/scim/v2.0/[...directory]/route.ts",
      `
        import { headers } from "next/headers";

        const handler = async (req: Request) => {
          const headersList = await headers();
          const authHeader = headersList.get("Authorization");
          const apiSecret = authHeader ? authHeader.split(" ")[1] : null;
          const { directorySyncController } = await jackson();

          return directorySyncController.requests.handle({
            method: req.method,
            apiSecret,
          });
        };

        export { handler as DELETE, handler as GET, handler as POST, handler as PUT };
      `,
      [FileRole.API_ROUTE],
    );

    expect(privateRouteAuthV2Detector.detect(file)).toEqual([]);
  });

  it("does not flag public analytics dashboard routes with explicit public-dashboard checks", () => {
    const file = makeFile(
      "src/app/api/analytics/dashboard/route.ts",
      `
        export const GET = async () => {
          if (!folder?.dashboard) {
            throw new DubApiError({
              code: "forbidden",
              message: "This folder does not have a public analytics dashboard",
            });
          }

          if (!link?.dashboard) {
            throw new DubApiError({
              code: "forbidden",
              message: "This link does not have a public analytics dashboard",
            });
          }

          return NextResponse.json(await getAnalytics({ linkId: link.id }));
        };
      `,
      [FileRole.API_ROUTE],
    );

    expect(privateRouteAuthV2Detector.detect(file)).toEqual([]);
  });

  it("does not flag reset password routes protected by reset token and rate limit", () => {
    const file = makeFile(
      "src/app/api/auth/reset-password/route.ts",
      `
        export async function POST(req: NextRequest) {
          await ratelimitOrThrow(req, "reset-password");

          const { token, password } = resetPasswordSchema.parse(await parseRequestBody(req));

          const tokenFound = await prisma.passwordResetToken.findFirst({
            where: {
              token,
              expires: {
                gte: new Date(),
              },
            },
          });

          if (!tokenFound) throw new Error("Password reset token not found or expired.");

          await prisma.passwordResetToken.deleteMany({ where: { token } });
          return NextResponse.json({ ok: true });
        }
      `,
      [FileRole.API_ROUTE],
    );

    expect(privateRouteAuthV2Detector.detect(file)).toEqual([]);
  });

  it("does not flag OAuth userinfo routes protected by bearer token lookup", () => {
    const file = makeFile(
      "src/app/api/oauth/userinfo/route.ts",
      `
        export async function GET(req: NextRequest) {
          const accessToken = getAuthTokenOrThrow(req);

          const tokenRecord = await prisma.restrictedToken.findFirst({
            where: {
              hashedKey: await hashToken(accessToken),
              expires: {
                gte: new Date(),
              },
            },
          });

          if (!tokenRecord) {
            throw new DubApiError({
              code: "unauthorized",
              message: "Access token not found or expired.",
            });
          }

          return NextResponse.json(tokenRecord.user);
        }
      `,
      [FileRole.API_ROUTE],
    );

    expect(privateRouteAuthV2Detector.detect(file)).toEqual([]);
  });

  it("does not flag unsubscribe notification preferences protected by signed unsubscribe token", () => {
    const file = makeFile(
      "src/app/api/user/notification-preferences/route.ts",
      `
        const requestSchema = z.object({
          token: z.string(),
        });

        export async function POST(request: NextRequest) {
          await ratelimitOrThrow(request, "notification-preferences");
          const { token } = requestSchema.parse(await request.json());
          const email = verifyUnsubscribeToken(token);

          if (!email) {
            return NextResponse.json({ error: "Invalid or expired token" }, { status: 400 });
          }

          return NextResponse.json({ success: true });
        }
      `,
      [FileRole.API_ROUTE],
    );

    expect(privateRouteAuthV2Detector.detect(file)).toEqual([]);
  });

  it("does not flag redirect-only pages", () => {
    const file = makeFile(
      "src/app/account/settings/referrals/page.tsx",
      `
        import { redirect } from "next/navigation";

        export default function OldWorkspaceReferrals() {
          redirect("/account/settings/referrals");
        }
      `,
      [FileRole.PAGE],
    );

    expect(privateRouteAuthV2Detector.detect(file)).toEqual([]);
  });

  it("still flags real private API routes with sensitive data and no auth", () => {
    const file = makeFile(
      "src/app/api/admin/users/route.ts",
      `
        export async function GET() {
          const users = await prisma.user.findMany({
            select: { id: true, email: true, passwordHash: true }
          });

          return Response.json(users);
        }
      `,
      [FileRole.API_ROUTE],
    );

    const findings = privateRouteAuthV2Detector.detect(file);

    expect(findings.some((finding) => finding.patternId === "P04-V2")).toBe(
      true,
    );
  });
});

describe("P04-V2 pure page shell false positives", () => {
  it("does not flag a private-looking page that only renders a client component", () => {
    const file = makeFile(
      "src/app/account/settings/tokens/page.tsx",
      `
        import { PageContent } from "@/ui/layout/page-content";
        import TokensPageClient from "./page-client";

        export default function TokensPage() {
          return (
            <PageContent title="API Keys">
              <TokensPageClient />
            </PageContent>
          );
        }
      `,
      [FileRole.PAGE],
    );

    expect(privateRouteAuthV2Detector.detect(file)).toEqual([]);
  });

  it("still flags a private-looking page shell if it reads server data directly", () => {
    const file = makeFile(
      "src/app/account/settings/tokens/page.tsx",
      `
        import { PageContent } from "@/ui/layout/page-content";

        export default async function TokensPage() {
          const tokens = await prisma.restrictedToken.findMany();

          return (
            <PageContent title="API Keys">
              <div>{tokens.length}</div>
            </PageContent>
          );
        }
      `,
      [FileRole.PAGE],
    );

    const findings = privateRouteAuthV2Detector.detect(file);

    expect(findings.some((finding) => finding.patternId === "P04-V2")).toBe(
      true,
    );
  });

  it("still flags a private-looking page shell if it accesses request headers directly", () => {
    const file = makeFile(
      "src/app/account/settings/security/page.tsx",
      `
        import { headers } from "next/headers";

        export default function SecurityPage() {
          const requestHeaders = headers();

          return <SecurityPageClient />;
        }
      `,
      [FileRole.PAGE],
    );

    const findings = privateRouteAuthV2Detector.detect(file);

    expect(findings.some((finding) => finding.patternId === "P04-V2")).toBe(
      true,
    );
  });
});

describe("P04-V2 inline JSX pure page shells", () => {
  it("does not flag private-looking pages that return only an inline client component", () => {
    const file = makeFile(
      "src/app/account/settings/referrals/page.tsx",
      `
        import { ReferralsPageClient } from "./page-client";

        export default function ReferralsPage() {
          return <ReferralsPageClient />;
        }
      `,
      [FileRole.PAGE],
    );

    expect(privateRouteAuthV2Detector.detect(file)).toEqual([]);
  });
});

type Pack011Fixture = {
  id: number;
  name: string;
  path: string;
  content: string;
  roles?: FileRole[];
  projectFiles?: ClassifiedFile[];
};

function apiHandler(body: string): string {
  return `
    export async function GET(request: Request) {
      ${body}
    }
  `;
}

function mutationHandler(body: string): string {
  return `
    export async function POST(request: Request) {
      ${body}
    }
  `;
}

function pageHandler(body: string): string {
  return `
    export default async function Page() {
      ${body}
    }
  `;
}

function serverAction(body: string): string {
  return `
    "use server";

    export async function action(input: FormData) {
      ${body}
    }
  `;
}

function privateRead(entity: string): string {
  return `
    const records = await db.${entity}.findMany();
    return Response.json({ ${entity}: records });
  `;
}

function privateMutation(entity: string): string {
  return `
    await db.${entity}.update({ where: { id: "current" }, data: {} });
    return Response.json({ ok: true });
  `;
}

function pack011File(fixture: Pack011Fixture): ClassifiedFile {
  return makeFile(
    fixture.path,
    fixture.content,
    fixture.roles ?? [FileRole.API_ROUTE],
  );
}

function pack011Findings(fixture: Pack011Fixture) {
  const file = pack011File(fixture);
  const projectFiles = [file, ...(fixture.projectFiles ?? [])];
  const deepContext = createAuditV2DeepAnalysisContext(projectFiles, {
    rootDir: "/repo",
  });

  return privateRouteAuthV2Detector
    .detect(file, projectFiles, deepContext)
    .filter((finding) => finding.patternId === "P04-V2");
}

function expectPack011Shape(finding: NonNullable<ReturnType<typeof pack011Findings>[number]>): void {
  expect(finding.evidence).toContain("ruleId: SEC-AUTH-PRIVATE-ROUTE-001");
  expect(finding.evidence).toContain("surface:");
  expect(finding.evidence).toContain("surfaceType:");
  expect(finding.evidence).toContain("privateSignal:");
  expect(finding.evidence).toContain("sink:");
  expect(finding.evidence).toContain("missingControl:");
  expect(finding.evidence).toContain("problem:");
  expect(finding.evidence).toContain("evidence:");
  expect(finding.evidence).toContain("recommendation:");
  expect(finding.confidence).not.toBe("low");
}

const pack011PositiveFixtures: Pack011Fixture[] = [
  {
    id: 1,
    name: "Next.js dashboard page reads user projects with no auth",
    path: "src/app/dashboard/page.tsx",
    roles: [FileRole.PAGE],
    content: pageHandler("const projects = await getProjects(); return <div>{projects.length}</div>;"),
  },
  {
    id: 2,
    name: "Next.js app settings page reads account settings with no auth",
    path: "src/app/app/settings/page.tsx",
    roles: [FileRole.PAGE],
    content: pageHandler("const settings = await getSettings(); return <div>{settings.name}</div>;"),
  },
  {
    id: 3,
    name: "Next.js billing page reads invoices with no auth",
    path: "src/app/billing/page.tsx",
    roles: [FileRole.PAGE],
    content: pageHandler("const invoices = await getInvoices(); return <div>{invoices.length}</div>;"),
  },
  {
    id: 4,
    name: "Next.js projects page reads private projects with no auth",
    path: "src/app/projects/page.tsx",
    roles: [FileRole.PAGE],
    content: pageHandler("const projects = await getProjects(); return <div>{projects.length}</div>;"),
  },
  { id: 5, name: "/api/me returns current user data with no auth", path: "src/app/api/me/route.ts", content: apiHandler(privateRead("user")) },
  { id: 6, name: "/api/account returns account data with no auth", path: "src/app/api/account/route.ts", content: apiHandler(privateRead("account")) },
  { id: 7, name: "/api/dashboard/projects returns dashboard data with no auth", path: "src/app/api/dashboard/projects/route.ts", content: apiHandler(privateRead("project")) },
  { id: 8, name: "/api/projects reads project list with no auth", path: "src/app/api/projects/route.ts", content: apiHandler(privateRead("project")) },
  { id: 9, name: "/api/repositories returns repositories with no auth", path: "src/app/api/repositories/route.ts", content: apiHandler(privateRead("repository")) },
  { id: 10, name: "/api/scans returns scan results with no auth", path: "src/app/api/scans/route.ts", content: apiHandler(privateRead("scan")) },
  { id: 11, name: "/api/findings returns findings with no auth", path: "src/app/api/findings/route.ts", content: apiHandler(privateRead("finding")) },
  { id: 12, name: "/api/reports returns reports with no auth", path: "src/app/api/reports/route.ts", content: apiHandler(privateRead("report")) },
  { id: 13, name: "/api/integrations returns integration config with no auth", path: "src/app/api/integrations/route.ts", content: apiHandler(privateRead("integration")) },
  { id: 14, name: "/api/billing/invoices returns invoices with no auth", path: "src/app/api/billing/invoices/route.ts", content: apiHandler(privateRead("invoice")) },
  { id: 15, name: "/api/github/installations returns installations with no auth", path: "src/app/api/github/installations/route.ts", content: apiHandler(privateRead("installation")) },
  { id: 16, name: "server action updates profile with no auth", path: "src/actions/update-profile.ts", roles: [FileRole.SERVER_ACTION], content: serverAction(privateMutation("profile")) },
  { id: 17, name: "server action updates project settings with no auth", path: "src/actions/update-project-settings.ts", roles: [FileRole.SERVER_ACTION], content: serverAction(privateMutation("project")) },
  { id: 18, name: "server action triggers private scan with no auth", path: "src/actions/trigger-scan.ts", roles: [FileRole.SERVER_ACTION], content: serverAction("await triggerScan({ repositoryId: input.get('repositoryId') }); return { ok: true };") },
  { id: 19, name: "server action exports report with no auth", path: "src/actions/export-report.ts", roles: [FileRole.SERVER_ACTION], content: serverAction("await exportReport({ reportId: input.get('reportId') }); return { ok: true };") },
  {
    id: 20,
    name: "tRPC publicProcedure returns private projects",
    path: "src/server/trpc/project-router.ts",
    roles: [FileRole.SERVICE],
    content: "export const projectRouter = { list: publicProcedure.query(async () => { const projects = await db.project.findMany(); return projects; }) };",
  },
  {
    id: 21,
    name: "tRPC publicProcedure mutates account settings",
    path: "src/server/trpc/account-router.ts",
    roles: [FileRole.SERVICE],
    content: "export const accountRouter = { update: publicProcedure.mutation(async ({ input }) => { await db.account.update({ where: { id: input.id }, data: input }); return { ok: true }; }) };",
  },
  {
    id: 22,
    name: "GraphQL resolver returns viewer account data without auth context check",
    path: "src/graphql/resolvers.ts",
    roles: [FileRole.SERVICE],
    content: "export const resolvers = { Query: { viewer: async (_root, _args, context) => { const account = await db.account.findFirst(); return account; } } };",
  },
  {
    id: 23,
    name: "GraphQL mutation updates private project without auth",
    path: "src/graphql/mutations.ts",
    roles: [FileRole.SERVICE],
    content: "export const resolvers = { Mutation: { updateProject: async (_root, args) => { await db.project.update({ where: { id: args.projectId }, data: args.input }); return true; } } };",
  },
  {
    id: 24,
    name: "Express /api/profile returns user profile without auth middleware",
    path: "src/server/routes/profile.ts",
    roles: [FileRole.SERVICE],
    content: "router.get('/api/profile', async (_req, res) => { const profile = await db.profile.findFirst(); res.json(profile); });",
  },
  {
    id: 25,
    name: "Express /api/projects returns private data without auth middleware",
    path: "src/server/routes/projects.ts",
    roles: [FileRole.SERVICE],
    content: "app.get('/api/projects', async (_req, res) => { const projects = await db.project.findMany(); res.json(projects); });",
  },
  {
    id: 26,
    name: "Fastify private route without authenticate preHandler",
    path: "src/server/fastify-projects.ts",
    roles: [FileRole.SERVICE],
    content: "fastify.get('/api/projects', async (_request, reply) => { const projects = await db.project.findMany(); return reply.send(projects); });",
  },
  {
    id: 27,
    name: "Nest controller private route without AuthGuard",
    path: "src/server/project.controller.ts",
    roles: [FileRole.SERVICE],
    content: "@Controller('api/projects') export class ProjectController { @Get() async list() { return db.project.findMany(); } }",
  },
  {
    id: 28,
    name: "Koa/Hono route returns private data without auth middleware",
    path: "src/server/hono-projects.ts",
    roles: [FileRole.SERVICE],
    content: "const app = new Hono(); app.get('/api/projects', async (c) => { const projects = await db.project.findMany(); return c.json(projects); });",
  },
  {
    id: 29,
    name: "middleware exists but matcher misses /dashboard",
    path: "src/app/dashboard/page.tsx",
    roles: [FileRole.PAGE],
    content: pageHandler("const projects = await getProjects(); return <div>{projects.length}</div>;"),
    projectFiles: [makeFile("src/middleware.ts", "export async function middleware(){ await requireAuth(); } export const config = { matcher: ['/account/:path*'] };", [FileRole.MIDDLEWARE])],
  },
  {
    id: 30,
    name: "middleware exists but matcher misses /api/dashboard/:path*",
    path: "src/app/api/dashboard/projects/route.ts",
    content: apiHandler(privateRead("project")),
    projectFiles: [makeFile("src/middleware.ts", "export async function middleware(){ await requireAuth(); } export const config = { matcher: ['/dashboard/:path*'] };", [FileRole.MIDDLEWARE])],
  },
  {
    id: 31,
    name: "layout guard exists for /dashboard but route is under /app",
    path: "src/app/app/settings/page.tsx",
    roles: [FileRole.PAGE],
    content: pageHandler("const settings = await getSettings(); return <div>{settings.name}</div>;"),
    projectFiles: [makeFile("src/app/dashboard/layout.tsx", "export default async function Layout({ children }) { await requireAuth(); return children; }", [FileRole.PAGE])],
  },
  { id: 32, name: "auth helper imported but not called", path: "src/app/api/settings/route.ts", content: "import { requireAuth } from '@/auth';" + mutationHandler(privateMutation("settings")) },
  { id: 33, name: "getServerSession called but result ignored", path: "src/app/api/account/route.ts", content: apiHandler("await getServerSession(); " + privateRead("account")) },
  { id: 34, name: "auth() called but userId/session is not checked", path: "src/app/api/profile/route.ts", content: apiHandler("const { userId } = auth(); " + privateRead("profile")) },
  { id: 35, name: "currentUser() called after DB read", path: "src/app/api/projects/route.ts", content: apiHandler("const projects = await db.project.findMany(); const user = await currentUser(); return Response.json({ projects, user });") },
  { id: 36, name: "async requireAuth() called without await before private access", path: "src/app/api/projects/route.ts", content: apiHandler("requireAuth(); " + privateRead("project")) },
  { id: 37, name: "auth check happens after project update mutation", path: "src/app/api/projects/route.ts", content: mutationHandler("await db.project.update({ where: { id: 'current' }, data: {} }); await requireAuth(); return Response.json({ ok: true });") },
  { id: 38, name: "client-side redirect only protects dashboard", path: "src/app/dashboard/page.tsx", roles: [FileRole.PAGE], content: "'use client';" + pageHandler("const projects = await getProjects(); if (!useUser().isSignedIn) router.push('/login'); return <div>{projects.length}</div>;") },
  { id: 39, name: "client component checks useUser but API route has no auth", path: "src/app/api/profile/route.ts", content: apiHandler(privateRead("profile")), projectFiles: [makeFile("src/app/profile/ProfileClient.tsx", "'use client'; export function ProfileClient(){ const user = useUser(); return null; }", [FileRole.COMPONENT])] },
  { id: 40, name: "localStorage user check controls private request", path: "src/app/api/projects/route.ts", content: apiHandler("if (!localStorage.getItem('user')) return Response.json({ error: 'login' }); " + privateRead("project")) },
  { id: 41, name: "cookie existence check only", path: "src/app/api/profile/route.ts", content: apiHandler("if (!request.headers.get('cookie')?.includes('session=')) return Response.json({ error: 'Unauthorized' }, { status: 401 }); " + privateRead("profile")) },
  { id: 42, name: "JWT decode without verify used as auth", path: "src/app/api/account/route.ts", content: apiHandler("const decoded = decodeJwt(request.headers.get('authorization')); if (!decoded?.sub) return Response.json({ error: 'Unauthorized' }, { status: 401 }); " + privateRead("account")) },
  { id: 43, name: "request body userId used as identity", path: "src/app/api/projects/route.ts", content: mutationHandler("const body = await request.json(); if (!body.userId) return Response.json({ error: 'Unauthorized' }, { status: 401 }); await db.project.update({ where: { id: body.projectId }, data: {} }); return Response.json({ ok: true });") },
  { id: 44, name: "x-user-id header used as identity", path: "src/app/api/repositories/route.ts", content: apiHandler("const userId = request.headers.get('x-user-id'); if (!userId) return Response.json({ error: 'Unauthorized' }, { status: 401 }); " + privateRead("repository")) },
  { id: 45, name: "CORS CSRF and input validation only before private response", path: "src/app/api/settings/route.ts", content: apiHandler("assertCsrf(request); cors(request); schema.parse(await request.json()); " + privateRead("settings")) },
  { id: 46, name: "private route group (authenticated) with no guard", path: "src/app/(authenticated)/settings/page.tsx", roles: [FileRole.PAGE], content: pageHandler("const settings = await getSettings(); return <div>{settings.name}</div>;") },
  { id: 47, name: "API route under /api/private returns data with no auth", path: "src/app/api/private/files/route.ts", content: apiHandler(privateRead("file")) },
  { id: 48, name: "route returns session cookies and request headers with no auth", path: "src/app/api/private/session/route.ts", content: apiHandler("const cookies = request.headers.get('cookie'); const headers = Object.fromEntries(request.headers); return Response.json({ cookies, headers });") },
  { id: 49, name: "route creates private notification with no auth", path: "src/app/api/notifications/route.ts", content: mutationHandler("await createNotification({ message: 'private notification' }); return Response.json({ ok: true });") },
  { id: 50, name: "route creates GitHub repository job with no auth", path: "src/app/api/github/repositories/jobs/route.ts", content: mutationHandler("await createRepositoryJob({ repositoryId: 'current' }); return Response.json({ ok: true });") },
  { id: 51, name: "authenticated page exists but duplicate server action mutates settings without auth", path: "src/actions/update-settings.ts", roles: [FileRole.SERVER_ACTION], content: serverAction(privateMutation("settings")), projectFiles: [makeFile("src/app/settings/page.tsx", pageHandler("await requireAuth(); return <Settings />;"), [FileRole.PAGE])] },
  { id: 52, name: "auth middleware applied after route handler", path: "src/server/express-late-auth.ts", roles: [FileRole.SERVICE], content: "router.get('/api/projects', async (_req, res) => { const projects = await db.project.findMany(); res.json(projects); }, requireAuth);" },
  { id: 53, name: "requireAuth result computed but failure does not return or throw", path: "src/app/api/projects/route.ts", content: apiHandler("const user = await requireAuth(); if (!user) console.warn('missing user'); " + privateRead("project")) },
  { id: 54, name: "protected page calls unprotected private API route", path: "src/app/api/dashboard/projects/route.ts", content: apiHandler(privateRead("project")), projectFiles: [makeFile("src/app/dashboard/page.tsx", pageHandler("await requireAuth(); const res = await fetch('/api/dashboard/projects'); return <Dashboard />;"), [FileRole.PAGE])] },
  { id: 55, name: "route uses external gateway comment only", path: "src/app/api/reports/route.ts", content: apiHandler("// protected by external gateway\n" + privateRead("report")) },
  { id: 56, name: "private download route streams artifact without auth", path: "src/app/api/reports/download/route.ts", content: apiHandler("return stream(await createReadStream('/private/report.pdf'));") },
  { id: 57, name: "private file list route returns uploads without auth", path: "src/app/api/uploads/route.ts", content: apiHandler(privateRead("upload")) },
  { id: 58, name: "private workflow route updates workflow without auth", path: "src/app/api/workflows/route.ts", content: mutationHandler(privateMutation("workflow")) },
  { id: 59, name: "private organization/team route returns members with no auth", path: "src/app/api/team/members/route.ts", content: apiHandler(privateRead("member")) },
  { id: 60, name: "private API key list route returns key metadata with no auth", path: "src/app/api/integrations/api-keys/route.ts", content: apiHandler(privateRead("apiKey")) },
];

const pack011NegativeFixtures: Pack011Fixture[] = [
  { id: 61, name: "login page", path: "src/app/login/page.tsx", roles: [FileRole.PAGE], content: pageHandler("return <Login />;") },
  { id: 62, name: "signup page", path: "src/app/signup/page.tsx", roles: [FileRole.PAGE], content: pageHandler("return <Signup />;") },
  { id: 63, name: "logout route", path: "src/app/api/auth/logout/route.ts", content: mutationHandler("return Response.json({ ok: true });") },
  { id: 64, name: "password reset request route", path: "src/app/api/auth/password-reset/route.ts", content: mutationHandler("await sendPasswordResetLink(await request.json()); return Response.json({ ok: true });") },
  { id: 65, name: "magic link request route", path: "src/app/api/auth/magic-link/route.ts", content: mutationHandler("await sendMagicLink(await request.json()); return Response.json({ ok: true });") },
  { id: 66, name: "public landing page", path: "src/app/page.tsx", roles: [FileRole.PAGE], content: pageHandler("return <Landing />;") },
  { id: 67, name: "public blog docs page", path: "src/app/docs/page.tsx", roles: [FileRole.PAGE], content: pageHandler("return <Docs />;") },
  { id: 68, name: "public pricing page", path: "src/app/pricing/page.tsx", roles: [FileRole.PAGE], content: pageHandler("return <Pricing />;") },
  { id: 69, name: "public health check", path: "src/app/api/health/route.ts", content: apiHandler("return Response.json({ ok: true });") },
  { id: 70, name: "sitemap robots routes", path: "src/app/robots.ts", roles: [FileRole.PAGE], content: "export default function robots(){ return { rules: [] }; }" },
  { id: 71, name: "static assets", path: "public/logo.ts", roles: [FileRole.UNKNOWN], content: "export const asset = 'logo';" },
  { id: 72, name: "public catalog search route", path: "src/app/api/catalog/search/route.ts", content: apiHandler("const products = await db.product.findMany(); return Response.json({ products });") },
  { id: 73, name: "safe public config route", path: "src/app/api/config/route.ts", content: apiHandler("return Response.json({ publicBaseUrl: process.env.NEXT_PUBLIC_BASE_URL });") },
  { id: 74, name: "version build only route", path: "src/app/api/version/route.ts", content: apiHandler("return Response.json({ version: '1.0.0' });") },
  { id: 75, name: "Next.js route calls requireAuth before private data", path: "src/app/api/projects/route.ts", content: apiHandler("await requireAuth(); " + privateRead("project")) },
  { id: 76, name: "Next.js page calls auth protect before dashboard data", path: "src/app/dashboard/page.tsx", roles: [FileRole.PAGE], content: pageHandler("auth().protect(); const projects = await getProjects(); return <div>{projects.length}</div>;") },
  { id: 77, name: "NextAuth session checked before data", path: "src/app/api/account/route.ts", content: apiHandler("const session = await getServerSession(); if (!session?.user) return Response.json({ error: 'Unauthorized' }, { status: 401 }); " + privateRead("account")) },
  { id: 78, name: "Clerk auth userId checked before data", path: "src/app/api/profile/route.ts", content: apiHandler("const { userId } = auth(); if (!userId) return Response.json({ error: 'Unauthorized' }, { status: 401 }); " + privateRead("profile")) },
  { id: 79, name: "currentUser checked before private data", path: "src/app/api/profile/route.ts", content: apiHandler("const user = await currentUser(); if (!user) redirect('/login'); " + privateRead("profile")) },
  { id: 80, name: "Auth0 withApiAuthRequired wraps route", path: "src/app/api/account/route.ts", content: "export const GET = withApiAuthRequired(async function GET() { const account = await db.account.findFirst(); return Response.json(account); });" },
  { id: 81, name: "Supabase auth.getUser checked before data", path: "src/app/api/profile/route.ts", content: apiHandler("const { data } = await supabase.auth.getUser(); if (!data.user) return Response.json({ error: 'Unauthorized' }, { status: 401 }); " + privateRead("profile")) },
  { id: 82, name: "Firebase verifyIdToken checked before data", path: "src/app/api/profile/route.ts", content: apiHandler("const payload = await verifyIdToken(request.headers.get('authorization')); " + privateRead("profile")) },
  { id: 83, name: "API key verified server-side before private API access", path: "src/app/api/reports/route.ts", content: apiHandler("const apiKey = request.headers.get('authorization'); const key = await db.apiKey.findFirst({ where: { hash: apiKey } }); if (!key) return Response.json({ error: 'Unauthorized' }, { status: 401 }); " + privateRead("report")) },
  { id: 84, name: "middleware matcher covers dashboard", path: "src/app/dashboard/page.tsx", roles: [FileRole.PAGE], content: pageHandler("const projects = await getProjects(); return <div>{projects.length}</div>;"), projectFiles: [makeFile("src/middleware.ts", "export async function middleware(){ await auth().protect(); } export const config = { matcher: ['/dashboard/:path*'] };", [FileRole.MIDDLEWARE])] },
  { id: 85, name: "middleware matcher covers api dashboard", path: "src/app/api/dashboard/projects/route.ts", content: apiHandler(privateRead("project")), projectFiles: [makeFile("src/middleware.ts", "export async function middleware(){ await auth().protect(); } export const config = { matcher: ['/api/dashboard/:path*'] };", [FileRole.MIDDLEWARE])] },
  { id: 86, name: "parent layout protects child dashboard pages", path: "src/app/dashboard/projects/page.tsx", roles: [FileRole.PAGE], content: pageHandler("const projects = await getProjects(); return <div>{projects.length}</div>;"), projectFiles: [makeFile("src/app/dashboard/layout.tsx", "export default async function Layout({ children }) { await requireAuth(); return children; }", [FileRole.PAGE])] },
  { id: 87, name: "route group layout protects app settings pages", path: "src/app/(private)/settings/page.tsx", roles: [FileRole.PAGE], content: pageHandler("const settings = await getSettings(); return <div>{settings.name}</div>;"), projectFiles: [makeFile("src/app/(private)/layout.tsx", "export default async function Layout({ children }) { await requireAuth(); return children; }", [FileRole.PAGE])] },
  { id: 88, name: "tRPC protectedProcedure returns private data", path: "src/server/trpc/project-router.ts", roles: [FileRole.SERVICE], content: "export const projectRouter = { list: protectedProcedure.query(async () => { const projects = await db.project.findMany(); return projects; }) };" },
  { id: 89, name: "GraphQL resolver checks authenticated context", path: "src/graphql/resolvers.ts", roles: [FileRole.SERVICE], content: "export const resolvers = { Query: { viewer: async (_root, _args, context) => { if (!context.user) throw new Error('Unauthorized'); const account = await db.account.findFirst(); return account; } } };" },
  { id: 90, name: "Express route uses auth middleware before handler", path: "src/server/routes/projects.ts", roles: [FileRole.SERVICE], content: "router.get('/api/projects', requireAuth, async (_req, res) => { const projects = await db.project.findMany(); res.json(projects); });" },
  { id: 91, name: "Fastify route has authenticate preHandler", path: "src/server/fastify-projects.ts", roles: [FileRole.SERVICE], content: "fastify.get('/api/projects', { preHandler: fastify.authenticate }, async () => { const projects = await db.project.findMany(); return projects; });" },
  { id: 92, name: "Nest controller uses AuthGuard", path: "src/server/project.controller.ts", roles: [FileRole.SERVICE], content: "@UseGuards(AuthGuard) @Controller('api/projects') export class ProjectController { @Get() async list() { return db.project.findMany(); } }" },
  { id: 93, name: "server action calls requireAuth before mutation", path: "src/actions/update-profile.ts", roles: [FileRole.SERVER_ACTION], content: serverAction("await requireAuth(); " + privateMutation("profile")) },
  { id: 94, name: "admin route uses requireAdmin before access", path: "src/app/api/admin/users/route.ts", content: apiHandler("await requireAdmin(); " + privateRead("user")) },
  { id: 95, name: "public share route verifies share token before report access", path: "src/app/api/share/report/route.ts", content: apiHandler("const share = await verifyShareToken(request); if (!share) throw new Error('Invalid share token'); " + privateRead("report")) },
  { id: 96, name: "signed webhook verifies provider signature", path: "src/app/api/webhooks/stripe/route.ts", content: mutationHandler("const event = stripe.webhooks.constructEvent(await request.text(), request.headers.get('stripe-signature'), process.env.STRIPE_WEBHOOK_SECRET); return Response.json({ received: true });") },
  { id: 97, name: "cron internal job verified by server secret", path: "src/app/api/cron/reports/route.ts", content: mutationHandler("await verifyInternalSignature(request); await createExport({ reportId: 'current' }); return Response.json({ ok: true });") },
  { id: 98, name: "service helper resolved and enforces authentication internally", path: "src/app/api/projects/route.ts", content: "import { getPrivateProjects } from '../../../lib/projects';" + apiHandler("const projects = await getPrivateProjects(); return Response.json(projects);"), projectFiles: [makeFile("src/lib/projects.ts", "export async function getPrivateProjects(){ await requireAuth(); return db.project.findMany(); }", [FileRole.SERVICE])] },
  { id: 99, name: "docs contain unauthenticated private route example", path: "docs/private-route-example.ts", roles: [FileRole.SERVICE], content: "const example = `export async function GET(){ return Response.json(await db.project.findMany()) }`;" },
  { id: 100, name: "tests contain vulnerable sample route", path: "tests/fixtures/private-route.test.ts", content: apiHandler(privateRead("project")) },
  { id: 101, name: "fixtures contain auth examples", path: "fixtures/app/api/projects/route.ts", content: apiHandler(privateRead("project")) },
  { id: 102, name: "generated client has getPrivateData method only", path: "src/generated/client.ts", roles: [FileRole.SERVICE], content: "export function getPrivateData(){ return client.request('projects'); }" },
  { id: 103, name: "UI component builds dashboard link only", path: "src/components/DashboardLink.tsx", roles: [FileRole.COMPONENT], content: "export function Link(){ return <a href='/dashboard'>Dashboard</a>; }" },
  { id: 104, name: "route logs request path but returns no private data", path: "src/app/api/debug/path/route.ts", content: apiHandler("console.log(request.url); return Response.json({ ok: true });") },
  { id: 105, name: "low-risk public route has private-sounding variable only", path: "src/app/api/public-flags/route.ts", content: apiHandler("const privateMode = false; return Response.json({ privateMode });") },
  { id: 106, name: "optional auth route public fallback is safe", path: "src/app/api/feed/route.ts", content: apiHandler("const session = await getServerSession(); const posts = await db.post.findMany({ where: { public: true } }); return Response.json({ posts, personalized: Boolean(session) });") },
  { id: 107, name: "server-only function not request reachable", path: "src/lib/private-projects.ts", roles: [FileRole.SERVICE], content: "export async function getPrivateProjects(){ return db.project.findMany(); }" },
  { id: 108, name: "route returns 401 before data", path: "src/app/api/projects/route.ts", content: apiHandler("const session = await getServerSession(); if (!session) return Response.json({ error: 'Unauthorized' }, { status: 401 }); " + privateRead("project")) },
  { id: 109, name: "route redirects unauthenticated user before data", path: "src/app/dashboard/page.tsx", roles: [FileRole.PAGE], content: pageHandler("const { userId } = auth(); if (!userId) redirect('/login'); const projects = await getProjects(); return <div>{projects.length}</div>;") },
  { id: 110, name: "route throws unauthorized before mutation", path: "src/app/api/settings/route.ts", content: mutationHandler("const user = await currentUser(); if (!user) throw new Error('Unauthorized'); " + privateMutation("settings")) },
  { id: 121, name: "public AI chat route is owned by rate limit and prompt-injection detectors", path: "src/app/api/chat/route.ts", content: mutationHandler("const body = await request.json(); const message = await anthropic.messages.create({ apiKey: process.env.ANTHROPIC_API_KEY, messages: [{ role: 'user', content: body.prompt }] }); return Response.json(message);") },
  { id: 122, name: "rate-limited AI route reading request headers is not private auth", path: "src/app/api/ai/route.ts", content: mutationHandler("const ip = request.headers.get('x-forwarded-for'); await assertRateLimit(`ai:${ip}`); const result = await openai.chat.completions.create({ messages: [] }); return Response.json(result);") },
  { id: 123, name: "validated create-only project route belongs to write-validation boundary", path: "src/app/api/projects/route.ts", content: mutationHandler("const input = schema.parse(await request.json()); const project = await prisma.project.create({ data: { name: input.name } }); return Response.json(project);") },
  { id: 124, name: "upload validation route belongs to upload detector boundary", path: "src/app/api/upload/route.ts", content: mutationHandler("const formData = await request.formData(); const file = formData.get('file'); if (!['image/png'].includes(file.type)) return Response.json({ error: 'Invalid type' }, { status: 400 }); return Response.json({ ok: true });") },
  { id: 125, name: "trusted requireUser helper stub models project auth helper", path: "src/app/api/documents/[id]/route.ts", content: "import { requireUser } from '../../../../lib/auth/session';" + apiHandler("const user = await requireUser(); const document = await getDocumentForUser(params.id, user.id); return Response.json(document);"), projectFiles: [makeFile("src/lib/auth/session.ts", "export async function requireUser(){ return { id: 'current-user' }; }", [FileRole.SERVICE])] },
  { id: 126, name: "root app dashboard page covered by verified middleware matcher", path: "app/dashboard/page.tsx", roles: [FileRole.PAGE], content: pageHandler("const invoices = await db.invoice.findMany(); return <main>{invoices.length}</main>;"), projectFiles: [makeFile("middleware.ts", "export async function middleware(request){ const user = await getAuthUserFromRequest(request); if (request.nextUrl.pathname.startsWith('/dashboard') && !user) return NextResponse.redirect(new URL('/sign-in', request.url)); return NextResponse.next(); } export const config = { matcher: ['/dashboard/:path*'] };", [FileRole.MIDDLEWARE])] },
  { id: 127, name: "auth-derived scoped ForUser helper returns not found before private report response", path: "src/app/api/dashboard/scan-results/[reportId]/route.ts", content: apiHandler("const { userId } = await auth(); const report = await getReportForUser({ userId, reportId: params.reportId }); if (!report) { return Response.json({ error: 'Not found' }, { status: 404 }); } return Response.json({ report: toSafeReport(report) });") },
];

const pack011ManualReviewFixtures: Pack011Fixture[] = [
  { id: 111, name: "imported auth wrapper cannot be resolved", path: "src/app/api/projects/route.ts", content: "import { ensureUser } from './auth';" + apiHandler("await ensureUser(); " + privateRead("project")) },
  { id: 112, name: "service layer receives request session but implementation unavailable", path: "src/app/api/projects/route.ts", content: apiHandler("const session = await loadSession(request); const projects = await getPrivateProjects(session); return Response.json(projects);") },
  { id: 113, name: "external gateway auth referenced but config unavailable", path: "src/app/api/reports/route.ts", content: apiHandler("await ensureGatewayAuth(request); " + privateRead("report")) },
  { id: 114, name: "middleware matcher resolution uncertain", path: "src/app/dashboard/page.tsx", roles: [FileRole.PAGE], content: pageHandler("const projects = await getProjects(); return <div>{projects.length}</div>;"), projectFiles: [makeFile("src/proxy.ts", "export default clerkMiddleware(async (auth) => { await auth.protect(); });", [FileRole.MIDDLEWARE])] },
  { id: 115, name: "route path looks private but no private sink is proven", path: "src/app/dashboard/help/page.tsx", roles: [FileRole.PAGE], content: pageHandler("return <Help />;") },
  { id: 116, name: "internal-only reachability unclear", path: "src/app/api/internal/status/route.ts", content: apiHandler("return Response.json({ internalStatus: true });") },
  { id: 117, name: "framework auth callback behavior unclear", path: "src/server/routes/projects.ts", roles: [FileRole.SERVICE], content: "router.get('/api/projects', maybeAuthenticated(async (_req, res) => { const projects = await db.project.findMany(); res.json(projects); }));" },
  { id: 118, name: "optional auth route fallback unclear", path: "src/app/api/account/summary/route.ts", content: apiHandler("const session = await customSession(request); const account = await db.account.findFirst(); return Response.json({ account, publicFallback: !session });") },
  { id: 119, name: "auth helper failure behavior unclear", path: "src/app/api/profile/route.ts", content: apiHandler("await validateSession(request); " + privateRead("profile")) },
  { id: 120, name: "custom session helper unclear verification", path: "src/app/api/settings/route.ts", content: apiHandler("const session = await withSessionUser(request); const settings = await db.settings.findMany(); return Response.json({ session, settings });") },
];

describe("P04-V2 Rule Accuracy Pack 011 private route auth contract", () => {
  it.each(pack011PositiveFixtures)(
    "flags positive fixture $id: $name",
    (fixture) => {
      const findings = pack011Findings(fixture);
      const finding = findings[0];

      expect(findings.length, fixture.name).toBeGreaterThan(0);
      expect(finding?.status, fixture.name).toBe("found");
      expectPack011Shape(finding);
    },
  );

  it.each(pack011NegativeFixtures)(
    "stays quiet for negative fixture $id: $name",
    (fixture) => {
      expect(pack011Findings(fixture), fixture.name).toEqual([]);
    },
  );

  it.each(pack011ManualReviewFixtures)(
    "marks manual-review fixture $id: $name as low confidence",
    (fixture) => {
      const findings = pack011Findings(fixture);
      const finding = findings[0];

      expect(findings.length, fixture.name).toBeGreaterThan(0);
      expect(finding?.status, fixture.name).toBe("low_confidence");
      expect(finding?.confidence, fixture.name).toBe("low");
      expect(finding?.severity, fixture.name).toBe("warning");
      expect(finding?.evidence).toContain("ruleId: SEC-AUTH-PRIVATE-ROUTE-001");
    },
  );
});
