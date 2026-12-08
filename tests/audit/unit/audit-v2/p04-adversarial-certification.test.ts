import { describe, expect, it } from "vitest";
import {
  FileRole,
  type ClassifiedFile,
} from "@procli/audit/types/file-role";
import { privateRouteAuthV2Detector } from "@procli/audit/patterns/private-route-auth-detector-v2";

function makeFile(
  path: string,
  content: string,
  roles: FileRole[],
): ClassifiedFile {
  const fileName = path.split("/").at(-1) ?? path;

  return {
    absolutePath: `/repo/${path}`,
    path,
    fileName,
    content,
    extension: `.${fileName.split(".").at(-1) ?? ""}`,
    roles,
  };
}

function makeApiRoute(path: string, content: string): ClassifiedFile {
  return makeFile(path, content, [FileRole.API_ROUTE]);
}

function makePage(path: string, content: string): ClassifiedFile {
  return makeFile(path, content, [FileRole.PAGE]);
}

function detect(
  target: ClassifiedFile,
  projectFiles: ClassifiedFile[] = [target],
) {
  return privateRouteAuthV2Detector.detect(target, projectFiles);
}

describe("P04-V2 adversarial certification contract", () => {
  describe("imported authentication helper proof", () => {
    it("flags an auth-looking imported helper whose implementation does not authenticate", () => {
      const route = makeApiRoute(
        "src/app/api/private/fake-helper/route.ts",
        `
          import { requireUser } from "../../../../lib/auth/fake-auth";

          export async function GET() {
            const user = await requireUser();

            return Response.json({
              userId: user.id,
            });
          }
        `,
      );

      const fakeHelper = makeFile(
        "src/lib/auth/fake-auth.ts",
        `
          export async function requireUser() {
            return {
              id: "fake-user",
              authenticated: true,
            };
          }
        `,
        [FileRole.AUTH_CONFIG, FileRole.SERVICE],
      );

      const findings = detect(route, [route, fakeHelper]);

      expect(findings).toHaveLength(1);
      expect(findings[0]).toMatchObject({
        patternId: "P04-V2",
      });
    });

    it("suppresses a resolved imported helper only when it enforces authentication failure", () => {
      const route = makeApiRoute(
        "src/app/api/private/protected/route.ts",
        `
          import { requireUser } from "../../../../lib/auth/require-user";

          export async function GET() {
            const user = await requireUser();

            return Response.json({
              userId: user.id,
            });
          }
        `,
      );

      const strongHelper = makeFile(
        "src/lib/auth/require-user.ts",
        `
          import { auth } from "@clerk/nextjs/server";

          export async function requireUser() {
            const session = await auth();

            if (!session.userId) {
              throw new Error("Unauthorized");
            }

            return {
              id: session.userId,
            };
          }
        `,
        [FileRole.AUTH_CONFIG, FileRole.SERVICE],
      );

      expect(detect(route, [route, strongHelper])).toEqual([]);
    });

    it("does not trust a helper merely because its name contains auth terminology", () => {
      const route = makeApiRoute(
        "src/app/api/private/name-only/route.ts",
        `
          import { authenticatedSession } from "../../../../lib/auth/name-only";

          export async function GET() {
            const session = await authenticatedSession();

            return Response.json(session);
          }
        `,
      );

      const fakeHelper = makeFile(
        "src/lib/auth/name-only.ts",
        `
          export async function authenticatedSession() {
            return {
              userId: "static-user",
            };
          }
        `,
        [FileRole.AUTH_CONFIG, FileRole.SERVICE],
      );

      expect(detect(route, [route, fakeHelper])).toHaveLength(1);
    });
  });

  describe("authenticated route re-exports", () => {
    it("suppresses a re-export only when the target handler resolves and authenticates", () => {
      const route = makeApiRoute(
        "src/app/api/private/reexport/route.ts",
        `
          export {
            GET,
          } from "../../../../lib/routes/protected-handler";
        `,
      );

      const target = makeFile(
        "src/lib/routes/protected-handler.ts",
        `
          import { auth } from "@clerk/nextjs/server";

          export async function GET() {
            const session = await auth();

            if (!session.userId) {
              return new Response("Unauthorized", {
                status: 401,
              });
            }

            return Response.json({
              userId: session.userId,
            });
          }
        `,
        [FileRole.SERVICE],
      );

      expect(detect(route, [route, target])).toEqual([]);
    });

    it("flags a re-export when the target cannot be resolved", () => {
      const route = makeApiRoute(
        "src/app/api/private/unresolved/route.ts",
        `
          export {
            GET,
          } from "../../../../lib/routes/missing-handler";
        `,
      );

      expect(detect(route)).toHaveLength(1);
    });

    it("flags a re-export whose resolved target does not authenticate", () => {
      const route = makeApiRoute(
        "src/app/api/private/unsafe-reexport/route.ts",
        `
          export {
            GET,
          } from "../../../../lib/routes/unsafe-handler";
        `,
      );

      const target = makeFile(
        "src/lib/routes/unsafe-handler.ts",
        `
          export async function GET() {
            return Response.json({
              privateData: "sensitive",
            });
          }
        `,
        [FileRole.SERVICE],
      );

      expect(detect(route, [route, target])).toHaveLength(1);
    });

    it("does not suppress a conflicting re-export containing an unresolved handler", () => {
      const route = makeApiRoute(
        "src/app/api/private/conflicting/route.ts",
        `
          export {
            GET,
          } from "../../../../lib/routes/protected-handler";

          export {
            POST,
          } from "../../../../lib/routes/missing-handler";
        `,
      );

      const target = makeFile(
        "src/lib/routes/protected-handler.ts",
        `
          import { auth } from "@clerk/nextjs/server";

          export async function GET() {
            const session = await auth();

            if (!session.userId) {
              return new Response("Unauthorized", {
                status: 401,
              });
            }

            return Response.json({
              ok: true,
            });
          }
        `,
        [FileRole.SERVICE],
      );

      expect(detect(route, [route, target])).toHaveLength(1);
    });
  });

  describe("private page render shells", () => {
    it("does not flag a page that only renders an imported client component", () => {
      const page = makePage(
        "src/app/dashboard-shell/page.tsx",
        `
          import DashboardClient from "./DashboardClient";

          export default function DashboardPage() {
            return <DashboardClient />;
          }
        `,
      );

      const clientComponent = makeFile(
        "src/app/dashboard-shell/DashboardClient.tsx",
        `
          "use client";

          export default function DashboardClient() {
            return <div>Dashboard</div>;
          }
        `,
        [FileRole.COMPONENT],
      );

      expect(detect(page, [page, clientComponent])).toEqual([]);
    });

    it("does not flag an inline JSX shell without server-sensitive work", () => {
      const page = makePage(
        "src/app/account/page.tsx",
        `
          import AccountClient from "./AccountClient";

          export default function AccountPage() {
            return (
              <main>
                <AccountClient />
              </main>
            );
          }
        `,
      );

      expect(detect(page)).toEqual([]);
    });

    it("flags a private-looking page that performs a database read", () => {
      const page = makePage(
        "src/app/dashboard-data/page.tsx",
        `
          import { prisma } from "../../lib/db";

          export default async function DashboardDataPage() {
            const users = await prisma.user.findMany();

            return <pre>{JSON.stringify(users)}</pre>;
          }
        `,
      );

      expect(detect(page)).toHaveLength(1);
    });

    it("flags a private-looking page that reads request headers", () => {
      const page = makePage(
        "src/app/settings-data/page.tsx",
        `
          import { headers } from "next/headers";

          export default async function SettingsPage() {
            const requestHeaders = await headers();

            return (
              <div>
                {requestHeaders.get("x-user-id")}
              </div>
            );
          }
        `,
      );

      expect(detect(page)).toHaveLength(1);
    });

    it("flags a private-looking page that fetches server data", () => {
      const page = makePage(
        "src/app/account-data/page.tsx",
        `
          export default async function AccountPage() {
            const account = await fetch(
              "https://internal.example/account",
            ).then((response) => response.json());

            return <pre>{JSON.stringify(account)}</pre>;
          }
        `,
      );

      expect(detect(page)).toHaveLength(1);
    });
  });

  describe("middleware authentication proof", () => {
    it("does not treat matcher coverage alone as authentication", () => {
      const page = makePage(
        "src/app/dashboard/page.tsx",
        `
          export default function DashboardPage() {
            return <div>Private dashboard</div>;
          }
        `,
      );

      const middleware = makeFile(
        "middleware.ts",
        `
          import { NextResponse } from "next/server";

          export function middleware() {
            return NextResponse.next();
          }

          export const config = {
            matcher: ["/dashboard/:path*"],
          };
        `,
        [FileRole.CONFIG],
      );

      const findings = detect(page, [page, middleware]);

      expect(findings).toHaveLength(1);
    });

    it("suppresses a page only when matching middleware credibly enforces authentication", () => {
      const page = makePage(
        "src/app/dashboard/page.tsx",
        `
          export default function DashboardPage() {
            return <div>Private dashboard</div>;
          }
        `,
      );

      const middleware = makeFile(
        "middleware.ts",
        `
          import { auth } from "@clerk/nextjs/server";
          import { NextResponse } from "next/server";

          export async function middleware() {
            const session = await auth();

            if (!session.userId) {
              return NextResponse.redirect(
                new URL("/sign-in", "https://example.com"),
              );
            }

            return NextResponse.next();
          }

          export const config = {
            matcher: ["/dashboard/:path*"],
          };
        `,
        [FileRole.CONFIG],
      );

      expect(detect(page, [page, middleware])).toEqual([]);
    });

    it("does not apply dashboard-only middleware coverage to private API routes", () => {
      const route = makeApiRoute(
        "src/app/api/private/users/route.ts",
        `
          export async function GET() {
            const users = await prisma.user.findMany();

            return Response.json(users);
          }
        `,
      );

      const middleware = makeFile(
        "middleware.ts",
        `
          import { auth } from "@clerk/nextjs/server";

          export async function middleware() {
            const session = await auth();

            if (!session.userId) {
              throw new Error("Unauthorized");
            }
          }

          export const config = {
            matcher: ["/dashboard/:path*"],
          };
        `,
        [FileRole.CONFIG],
      );

      expect(detect(route, [route, middleware])).toHaveLength(1);
    });
  });

  describe("non-session machine authentication", () => {
    it("suppresses a cron route when the imported verifier resolves to credible signature enforcement", () => {
      const route = makeApiRoute(
        "src/app/api/cron/verified/route.ts",
        `
          import { verifyQstashSignature } from "../../../../lib/qstash";

          export async function POST(request: Request) {
            await verifyQstashSignature(request);

            return Response.json({
              processed: true,
            });
          }
        `,
      );

      const verifier = makeFile(
        "src/lib/qstash.ts",
        `
          export async function verifyQstashSignature(request: Request) {
            const signature = request.headers.get("Upstash-Signature");

            if (!signature) {
              throw new Error("Unauthorized");
            }

            const verified = await receiver.verify({
              signature,
              body: await request.text(),
            });

            if (!verified) {
              throw new Error("Unauthorized");
            }
          }
        `,
        [FileRole.SERVICE],
      );

      expect(detect(route, [route, verifier])).toEqual([]);
    });

    it("flags a cron route without machine-to-machine verification", () => {
      const route = makeApiRoute(
        "src/app/api/cron/unverified/route.ts",
        `
          export async function POST() {
            await processScheduledJobs();

            return Response.json({
              processed: true,
            });
          }
        `,
      );

      expect(detect(route)).toHaveLength(1);
    });

    it("does not treat a verification-looking function name as proof when the implementation is fake", () => {
      const route = makeApiRoute(
        "src/app/api/cron/fake-verification/route.ts",
        `
          import { verifyCronSignature } from "../../../../lib/fake-cron-auth";

          export async function POST(request: Request) {
            await verifyCronSignature(request);

            return Response.json({
              processed: true,
            });
          }
        `,
      );

      const fakeVerifier = makeFile(
        "src/lib/fake-cron-auth.ts",
        `
          export async function verifyCronSignature() {
            return true;
          }
        `,
        [FileRole.SERVICE],
      );

      expect(detect(route, [route, fakeVerifier])).toHaveLength(1);
    });
  });

  describe("non-runtime path boundaries", () => {
    it.each([
      "examples/private/page.tsx",
      "example/private/page.tsx",
      "tests/private/page.tsx",
      "__tests__/private/page.tsx",
      "fixtures/private/page.tsx",
      "mocks/private/page.tsx",
    ])("ignores root non-runtime route file %s", (path) => {
      const page = makePage(
        path,
        `
          export default async function PrivateExamplePage() {
            const users = await prisma.user.findMany();

            return <pre>{JSON.stringify(users)}</pre>;
          }
        `,
      );

      expect(detect(page)).toEqual([]);
    });

    it("does not exclude a runtime folder named examples below src", () => {
      const page = makePage(
        "src/app/examples/private/page.tsx",
        `
          export default async function PrivatePage() {
            const users = await prisma.user.findMany();

            return <pre>{JSON.stringify(users)}</pre>;
          }
        `,
      );

      expect(detect(page)).toHaveLength(1);
    });
  });
});
