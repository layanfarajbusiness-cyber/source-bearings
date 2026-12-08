import { describe, expect, it } from "vitest";
import { openRedirectV2Detector } from "@procli/audit/patterns/open-redirect-detector-v2";
import {
  FileRole,
  type ClassifiedFile,
} from "@procli/audit/types/file-role";

function makeRoute(content: string): ClassifiedFile {
  return {
    absolutePath: "/repo/src/app/api/auth/callback/route.ts",
    path: "src/app/api/auth/callback/route.ts",
    fileName: "route.ts",
    content,
    extension: ".ts",
    roles: [FileRole.API_ROUTE],
  };
}

describe("P18-V2 unsafe user-controlled redirect detector", () => {
  it("detects query parameter flowing into NextResponse.redirect", () => {
    const file = makeRoute(`
      import { NextResponse } from "next/server";

      export async function GET(req: Request) {
        const url = new URL(req.url);
        const next = url.searchParams.get("next") ?? "/dashboard";

        return NextResponse.redirect(next);
      }
    `);

    expect(openRedirectV2Detector.detect(file)).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          status: "found",
          patternId: "P18-V2",
          confidence: "high",
        }),
      ]),
    );
  });

  it("does not flag constant internal redirects", () => {
    const file = makeRoute(`
      import { redirect } from "next/navigation";

      export async function GET() {
        redirect("/dashboard");
      }
    `);

    expect(openRedirectV2Detector.detect(file)).toEqual([]);
  });

  it("does not flag a redirect sanitized through sanitizeRedirectUrl", () => {
    const file = makeRoute(`
      import { redirect } from "next/navigation";
      import { sanitizeRedirectUrl } from "@/lib/sanitize-redirect";

      export default function Page({ searchParams }: { searchParams: { redirect_url?: string } }) {
        const requested = searchParams.redirect_url ?? "/dashboard";
        const safe = sanitizeRedirectUrl(requested);
        if (requested !== safe) {
          redirect("/login?redirect_url=" + encodeURIComponent(safe));
        }
        redirect(safe);
      }
    `);

    expect(openRedirectV2Detector.detect(file)).toEqual([]);
  });

  it("does not flag single-slash internal path guard", () => {
    const file = makeRoute(`
      import { NextResponse } from "next/server";

      export async function GET(req: Request) {
        const url = new URL(req.url);
        const next = url.searchParams.get("next") ?? "/dashboard";

        if (
          next.startsWith("/") &&
          !next.startsWith("//") &&
          !next.includes("\\\\") &&
          !/%2f|%5c/i.test(next) &&
          !/^[a-z][a-z0-9+.-]*:/i.test(next)
        ) {
          return NextResponse.redirect(next);
        }

        return NextResponse.redirect("/dashboard");
      }
    `);

    expect(openRedirectV2Detector.detect(file)).toEqual([]);
  });

  it("does not flag explicit host allowlist validation", () => {
    const file = makeRoute(`
      import { NextResponse } from "next/server";

      const allowedHosts = ["app.example.com"];

      export async function GET(req: Request) {
        const url = new URL(req.url);
        const next = url.searchParams.get("next") ?? "/dashboard";
        const redirectUrl = new URL(next, req.url);

        if (allowedHosts.includes(redirectUrl.hostname)) {
          return NextResponse.redirect(redirectUrl.toString());
        }

        return NextResponse.redirect("/dashboard");
      }
    `);

    expect(openRedirectV2Detector.detect(file)).toEqual([]);
  });

  it("detects protocol-relative near miss when only startsWith slash is checked", () => {
    const file = makeRoute(`
      import { NextResponse } from "next/server";

      export async function GET(req: Request) {
        const url = new URL(req.url);
        const next = url.searchParams.get("next") ?? "/dashboard";

        if (next.startsWith("/")) {
          return NextResponse.redirect(next);
        }

        return NextResponse.redirect("/dashboard");
      }
    `);

    expect(openRedirectV2Detector.detect(file)).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          status: "found",
          patternId: "P18-V2",
        }),
      ]),
    );
  });

  it("does not flag enum-mapped internal redirects", () => {
    const file = makeRoute(`
      import { redirect } from "next/navigation";

      const routes = {
        billing: "/settings/billing",
        dashboard: "/dashboard",
      } as const;

      export async function GET(req: Request) {
        const url = new URL(req.url);
        const next = url.searchParams.get("next") ?? "dashboard";
        const target = routes[next as keyof typeof routes] ?? "/dashboard";

        redirect(target);
      }
    `);

    expect(openRedirectV2Detector.detect(file)).toEqual([]);
  });

  it("does not flag internal base-path redirect built from an env-backed base path", () => {
    const file = makeRoute(`
      import { NextResponse } from "next/server";

      export async function GET(request: Request) {
        const base = process.env.NEXT_PUBLIC_BASE_PATH ?? "";

        return NextResponse.redirect(new URL(\`\${base}/\`, request.url));
      }
    `);

    expect(openRedirectV2Detector.detect(file)).toEqual([]);
  });

  it("does not flag redirects prefixed with the current request origin", () => {
    const file = makeRoute(`
      import { NextResponse } from "next/server";

      export async function GET(request: Request) {
        const requestUrl = new URL(request.url);
        const next = requestUrl.searchParams.get("next");

        if (next) {
          return NextResponse.redirect(requestUrl.origin + next);
        }

        return NextResponse.redirect(requestUrl.origin);
      }
    `);

    expect(openRedirectV2Detector.detect(file)).toEqual([]);
  });

  it("does not flag Supabase provider-generated OAuth redirect URLs", () => {
    const file = makeRoute(`
      import { redirect } from "next/navigation";

      const PUBLIC_URL =
        process.env.NEXT_PUBLIC_WEBSITE_URL || "http://localhost:3000";

      export async function signInWithGoogle() {
        const supabase = createClient();
        const { data, error } = await supabase.auth.signInWithOAuth({
          provider: "google",
          options: {
            redirectTo: \`\${PUBLIC_URL}/auth/callback\`,
          },
        });

        if (data.url) {
          redirect(data.url);
        }
      }
    `);

    expect(openRedirectV2Detector.detect(file)).toEqual([]);
  });

  it("still detects a raw next query parameter redirected after auth callback", () => {
    const file = makeRoute(`
      import { redirect } from "next/navigation";

      export async function GET(request: Request) {
        const { searchParams } = new URL(request.url);
        const token_hash = searchParams.get("token_hash");
        const type = searchParams.get("type");
        const next = searchParams.get("next") ?? "/";

        if (token_hash && type) {
          const { error } = await supabase.auth.verifyOtp({ type, token_hash });

          if (!error) {
            redirect(next);
          }
        }

        redirect("/error");
      }
    `);

    expect(openRedirectV2Detector.detect(file)).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          patternId: "P18-V2",
          confidence: "high",
        }),
      ]),
    );
  });
});

type Pack009ProjectFile = {
  path: string;
  content: string;
  roles?: FileRole[];
};

type Pack009Fixture = Pack009ProjectFile & {
  name: string;
  extraFiles?: Pack009ProjectFile[];
};

function fileNameForPack009Path(path: string): string {
  return path.split("/").at(-1) ?? path;
}

function extensionForPack009Path(path: string): string {
  const fileName = fileNameForPack009Path(path);
  const dotIndex = fileName.lastIndexOf(".");

  return dotIndex >= 0 ? fileName.slice(dotIndex) : ".ts";
}

function defaultPack009Roles(path: string, content: string): FileRole[] {
  if (/(?:^|\/)(?:middleware|proxy)\.[cm]?[jt]s$/i.test(path)) {
    return [FileRole.MIDDLEWARE];
  }

  if (/\/api\/|\/route\.[cm]?[jt]sx?$/i.test(path)) {
    return [FileRole.API_ROUTE];
  }

  if (/^\s*["']use client["'];?/m.test(content) || /\.(?:tsx|jsx)$/i.test(path)) {
    return [FileRole.COMPONENT];
  }

  return [FileRole.SERVICE];
}

function makePack009File(fixture: Pack009ProjectFile): ClassifiedFile {
  const fileName = fileNameForPack009Path(fixture.path);

  return {
    absolutePath: `/workspace/${fixture.path}`,
    path: fixture.path,
    fileName,
    content: fixture.content,
    extension: extensionForPack009Path(fixture.path),
    roles: fixture.roles ?? defaultPack009Roles(fixture.path, fixture.content),
  };
}

function detectPack009Fixture(fixture: Pack009Fixture) {
  const file = makePack009File(fixture);
  const projectFiles = [
    file,
    ...(fixture.extraFiles ?? []).map((extraFile) => makePack009File(extraFile)),
  ];

  return openRedirectV2Detector.detect(file, projectFiles);
}

function expectPack009FindingShape(finding: { evidence?: string }) {
  expect(finding.evidence).toContain("ruleId: SEC-WEB-OPEN-REDIRECT-001");
  expect(finding.evidence).toContain(
    "title: User-controlled redirect target is not safely validated",
  );
  expect(finding.evidence).toContain("surface:");
  expect(finding.evidence).toContain("surfaceType:");
  expect(finding.evidence).toContain("source:");
  expect(finding.evidence).toContain("sink:");
  expect(finding.evidence).toContain("redirectTarget:");
  expect(finding.evidence).toContain("missingControl:");
  expect(finding.evidence).toContain("problem:");
  expect(finding.evidence).toContain("evidence:");
  expect(finding.evidence).toContain("recommendation:");
}

const pack009PositiveFixtures: Pack009Fixture[] = [
  {
    name: "001 Next route redirects to query next",
    path: "src/app/api/auth/callback/route.ts",
    content: `
      import { NextResponse } from "next/server";
      export function GET(request: Request) {
        const url = new URL(request.url);
        const next = url.searchParams.get("next") ?? "/dashboard";
        return NextResponse.redirect(next);
      }
    `,
  },
  {
    name: "002 Next route redirects to callbackUrl",
    path: "src/app/api/auth/callback/route.ts",
    content: `
      import { NextResponse } from "next/server";
      export function GET(request: Request) {
        const callbackUrl = request.nextUrl.searchParams.get("callbackUrl");
        return NextResponse.redirect(callbackUrl ?? "/");
      }
    `,
  },
  {
    name: "003 NextResponse redirects direct search param url",
    path: "src/app/api/go/route.ts",
    content: `
      import { NextResponse } from "next/server";
      export function GET(request: Request) {
        return NextResponse.redirect(request.nextUrl.searchParams.get("url") ?? "/");
      }
    `,
  },
  {
    name: "004 next/navigation redirect uses returnUrl",
    path: "src/app/api/login/route.ts",
    content: `
      import { redirect } from "next/navigation";
      export function GET(request: Request) {
        const returnUrl = new URL(request.url).searchParams.get("returnUrl");
        redirect(returnUrl ?? "/dashboard");
      }
    `,
  },
  {
    name: "005 Express redirects to req.query.next",
    path: "src/routes/auth.ts",
    content: `
      app.get("/login", (req, res) => {
        res.redirect(req.query.next);
      });
    `,
  },
  {
    name: "006 Express redirects to request body redirectUrl",
    path: "src/routes/signup.ts",
    content: `
      app.post("/signup", (req, res) => {
        res.redirect(req.body.redirectUrl);
      });
    `,
  },
  {
    name: "007 Fastify reply redirects to query url",
    path: "src/routes/fastify.ts",
    content: `
      fastify.get("/go", (request, reply) => {
        const target = request.query.url;
        return reply.redirect(target);
      });
    `,
  },
  {
    name: "008 Koa redirects to ctx query goto",
    path: "src/routes/koa.ts",
    content: `
      router.get("/go", (ctx) => {
        const target = ctx.query.goto;
        ctx.redirect(target);
      });
    `,
  },
  {
    name: "009 Nest redirect return object uses query returnUrl",
    path: "src/controllers/auth.controller.ts",
    content: `
      @Redirect()
      login(req) {
        const returnUrl = req.query.returnUrl;
        return { url: returnUrl };
      }
    `,
  },
  {
    name: "010 Response Location header from query redirect",
    path: "src/app/api/redirect/route.ts",
    content: `
      export function GET(request: Request) {
        const redirect = new URL(request.url).searchParams.get("redirect");
        return new Response(null, { status: 302, headers: { Location: redirect } });
      }
    `,
  },
  {
    name: "011 client router pushes search param next",
    path: "src/components/AutoRedirect.tsx",
    content: `
      "use client";
      import { useRouter, useSearchParams } from "next/navigation";
      export function AutoRedirect() {
        const router = useRouter();
        const next = useSearchParams().get("next");
        router.push(next ?? "/dashboard");
        return null;
      }
    `,
  },
  {
    name: "012 client window location href uses query url",
    path: "src/components/LegacyRedirect.tsx",
    content: `
      "use client";
      const target = new URLSearchParams(window.location.search).get("url");
      window.location.href = target ?? "/";
    `,
  },
  {
    name: "013 client location assign uses returnTo",
    path: "src/components/AssignRedirect.tsx",
    content: `
      "use client";
      const returnTo = new URLSearchParams(window.location.search).get("returnTo");
      location.assign(returnTo ?? "/");
    `,
  },
  {
    name: "014 magic link flow redirects to returnTo",
    path: "src/app/api/magic-link/callback/route.ts",
    content: `
      import { NextResponse } from "next/server";
      export function GET(request: Request) {
        const returnTo = request.nextUrl.searchParams.get("returnTo");
        return NextResponse.redirect(returnTo ?? "/dashboard");
      }
    `,
  },
  {
    name: "015 password reset redirects to next",
    path: "src/app/api/password/reset/route.ts",
    content: `
      import { redirect } from "next/navigation";
      export function POST(request: Request) {
        const next = new URL(request.url).searchParams.get("next");
        redirect(next ?? "/login");
      }
    `,
  },
  {
    name: "016 signup redirects to callbackUrl",
    path: "src/app/api/signup/route.ts",
    content: `
      import { NextResponse } from "next/server";
      export function POST(request: Request) {
        const callbackUrl = request.nextUrl.searchParams.get("callbackUrl");
        return NextResponse.redirect(callbackUrl ?? "/welcome");
      }
    `,
  },
  {
    name: "017 OAuth callback redirects to callbackUrl",
    path: "src/app/api/oauth/callback/route.ts",
    content: `
      import { NextResponse } from "next/server";
      export function GET(request: Request) {
        const callbackUrl = request.nextUrl.searchParams.get("callbackUrl");
        return NextResponse.redirect(callbackUrl ?? "/dashboard");
      }
    `,
  },
  {
    name: "018 OAuth state decoded without signature",
    path: "src/app/api/oauth/callback/route.ts",
    content: `
      import { NextResponse } from "next/server";
      export function GET(request: Request) {
        const state = request.nextUrl.searchParams.get("state") ?? "";
        const decoded = JSON.parse(atob(state));
        const target = decoded.returnTo;
        return NextResponse.redirect(target);
      }
    `,
  },
  {
    name: "019 SAML RelayState used directly",
    path: "src/app/api/saml/acs/route.ts",
    content: `
      import { redirect } from "next/navigation";
      export function POST(request: Request) {
        const relayState = request.nextUrl.searchParams.get("RelayState");
        redirect(relayState ?? "/dashboard");
      }
    `,
  },
  {
    name: "020 invite accept redirects to continueUrl",
    path: "src/app/api/invite/accept/route.ts",
    content: `
      import { NextResponse } from "next/server";
      export function GET(request: Request) {
        const continueUrl = request.nextUrl.searchParams.get("continueUrl");
        return NextResponse.redirect(continueUrl ?? "/dashboard");
      }
    `,
  },
  {
    name: "021 checkout success redirects to return_url",
    path: "src/app/api/checkout/success/route.ts",
    content: `
      import { NextResponse } from "next/server";
      export function GET(request: Request) {
        const return_url = request.nextUrl.searchParams.get("return_url");
        return NextResponse.redirect(return_url ?? "/billing");
      }
    `,
  },
  {
    name: "022 redirect target stored in cookie and trusted later",
    path: "src/app/api/login/finish/route.ts",
    content: `
      import { NextResponse } from "next/server";
      export function GET(request: Request) {
        const target = request.cookies.get("callbackUrl")?.value;
        return NextResponse.redirect(target ?? "/dashboard");
      }
    `,
  },
  {
    name: "023 Referer header used as redirect target",
    path: "src/app/api/back/route.ts",
    content: `
      import { NextResponse } from "next/server";
      export function GET(request: Request) {
        const back = request.headers.get("referer");
        return NextResponse.redirect(back ?? "/");
      }
    `,
  },
  {
    name: "024 X-Forwarded-Host builds redirect origin",
    path: "src/app/api/auth/callback/route.ts",
    content: `
      import { NextResponse } from "next/server";
      export function GET(request: Request) {
        const host = request.headers.get("x-forwarded-host");
        return NextResponse.redirect("https://" + host + "/dashboard");
      }
    `,
  },
  {
    name: "025 Host header builds redirect origin",
    path: "src/app/api/auth/callback/route.ts",
    content: `
      import { redirect } from "next/navigation";
      export function GET(req) {
        const host = req.headers.host;
        redirect("https://" + host + "/dashboard");
      }
    `,
  },
  {
    name: "026 startsWith slash allows protocol-relative URL",
    path: "src/app/api/auth/callback/route.ts",
    content: `
      import { NextResponse } from "next/server";
      export function GET(request: Request) {
        const next = request.nextUrl.searchParams.get("next") ?? "/";
        if (next.startsWith("/")) return NextResponse.redirect(next);
        return NextResponse.redirect("/dashboard");
      }
    `,
  },
  {
    name: "027 startsWith slash allows encoded external URL",
    path: "src/app/api/auth/callback/route.ts",
    content: `
      import { NextResponse } from "next/server";
      export function GET(request: Request) {
        const next = decodeURIComponent(request.nextUrl.searchParams.get("next") ?? "/");
        if (next.startsWith("/")) return NextResponse.redirect(next);
        return NextResponse.redirect("/dashboard");
      }
    `,
  },
  {
    name: "028 backslash bypassable path validation",
    path: "src/app/api/auth/callback/route.ts",
    content: `
      import { NextResponse } from "next/server";
      export function GET(request: Request) {
        const next = request.nextUrl.searchParams.get("next") ?? "/";
        if (next.startsWith("/") && !next.startsWith("//")) {
          return NextResponse.redirect(next);
        }
        return NextResponse.redirect("/dashboard");
      }
    `,
  },
  {
    name: "029 includes trusted domain validation",
    path: "src/app/api/auth/callback/route.ts",
    content: `
      import { NextResponse } from "next/server";
      export function GET(request: Request) {
        const next = request.nextUrl.searchParams.get("next") ?? "/";
        if (next.includes("trusted.example")) return NextResponse.redirect(next);
        return NextResponse.redirect("/dashboard");
      }
    `,
  },
  {
    name: "030 unsafe suffix trusted domain validation",
    path: "src/app/api/auth/callback/route.ts",
    content: `
      import { NextResponse } from "next/server";
      export function GET(request: Request) {
        const next = request.nextUrl.searchParams.get("next") ?? "/";
        if (next.endsWith("trusted.example")) return NextResponse.redirect(next);
        return NextResponse.redirect("/dashboard");
      }
    `,
  },
  {
    name: "031 denylist blocks one host only",
    path: "src/app/api/go/route.ts",
    content: `
      import { NextResponse } from "next/server";
      export function GET(request: Request) {
        const url = request.nextUrl.searchParams.get("url") ?? "/";
        if (!url.includes("evil.example")) return NextResponse.redirect(url);
        return NextResponse.redirect("/");
      }
    `,
  },
  {
    name: "032 URL parser only",
    path: "src/app/api/go/route.ts",
    content: `
      import { NextResponse } from "next/server";
      export function GET(request: Request) {
        const url = request.nextUrl.searchParams.get("url") ?? "/";
        const parsed = new URL(url);
        return NextResponse.redirect(parsed);
      }
    `,
  },
  {
    name: "033 Zod URL validation only",
    path: "src/app/api/go/route.ts",
    content: `
      import { z } from "zod";
      import { redirect } from "next/navigation";
      export function GET(request: Request) {
        const url = request.nextUrl.searchParams.get("url") ?? "/";
        z.string().url().parse(url);
        redirect(url);
      }
    `,
  },
  {
    name: "034 safe helper imported but unused",
    path: "src/app/api/go/route.ts",
    content: `
      import { safeRedirect } from "@/lib/safeRedirect";
      import { redirect } from "next/navigation";
      export function GET(request: Request) {
        const next = request.nextUrl.searchParams.get("next");
        return redirect(next ?? "/");
      }
    `,
  },
  {
    name: "035 safe helper result ignored",
    path: "src/app/api/go/route.ts",
    content: `
      import { isSafeRedirectTarget } from "@/lib/safeRedirect";
      import { redirect } from "next/navigation";
      export function GET(request: Request) {
        const next = request.nextUrl.searchParams.get("next") ?? "/";
        const ok = isSafeRedirectTarget(next);
        return redirect(next);
      }
    `,
  },
  {
    name: "036 validation happens after redirect",
    path: "src/app/api/go/route.ts",
    content: `
      import { redirect } from "next/navigation";
      export function GET(request: Request) {
        const next = request.nextUrl.searchParams.get("next") ?? "/";
        redirect(next);
        assertSafeReturnTo(next);
      }
    `,
  },
  {
    name: "037 fallback exists but input preferred",
    path: "src/app/api/go/route.ts",
    content: `
      import { redirect } from "next/navigation";
      export function GET(request: Request) {
        const next = request.nextUrl.searchParams.get("next");
        redirect(next || "/dashboard");
      }
    `,
  },
  {
    name: "038 middleware matcher misses redirect route",
    path: "src/app/api/auth/callback/route.ts",
    content: `
      import { NextResponse } from "next/server";
      export function GET(request: Request) {
        const next = request.nextUrl.searchParams.get("next");
        return NextResponse.redirect(next ?? "/dashboard");
      }
    `,
    extraFiles: [
      {
        path: "src/middleware.ts",
        roles: [FileRole.MIDDLEWARE],
        content:
          'export function middleware(request) { safeRedirect(request.nextUrl.searchParams.get("next")); }\nexport const config = { matcher: ["/dashboard/:path*"] };',
      },
    ],
  },
  {
    name: "039 requireAuth only before redirect",
    path: "src/app/api/auth/callback/route.ts",
    content: `
      import { NextResponse } from "next/server";
      export function GET(request: Request) {
        requireAuth();
        const next = request.nextUrl.searchParams.get("next");
        return NextResponse.redirect(next ?? "/dashboard");
      }
    `,
  },
  {
    name: "040 client-only validation before server redirect",
    path: "src/app/api/auth/callback/route.ts",
    content: `
      import { NextResponse } from "next/server";
      export function GET(request: Request) {
        const next = request.nextUrl.searchParams.get("next");
        // The frontend checks this before submitting.
        return NextResponse.redirect(next ?? "/dashboard");
      }
    `,
  },
  {
    name: "041 external redirector route without allowlist",
    path: "src/app/api/go/route.ts",
    content: `
      import { NextResponse } from "next/server";
      export function GET(request: Request) {
        const url = request.nextUrl.searchParams.get("url");
        return NextResponse.redirect(url ?? "/");
      }
    `,
  },
  {
    name: "042 shortlink redirects stored full URL",
    path: "src/app/api/shortlink/route.ts",
    content: `
      import { redirect } from "next/navigation";
      export async function GET(request: Request) {
        const link = await db.shortlink.findFirst();
        redirect(link.url);
      }
    `,
  },
  {
    name: "043 forward to admin path from fwd param",
    path: "src/app/api/forward/route.ts",
    content: `
      import { NextResponse } from "next/server";
      export function GET(request: Request) {
        const fwd = request.nextUrl.searchParams.get("fwd");
        return NextResponse.redirect(fwd ?? "/admin");
      }
    `,
  },
  {
    name: "044 rewrite to user-controlled path",
    path: "src/app/api/proxy/route.ts",
    content: `
      import { NextResponse } from "next/server";
      export function GET(request: Request) {
        const path = request.nextUrl.searchParams.get("path");
        return NextResponse.rewrite(path ?? "/dashboard");
      }
    `,
  },
  {
    name: "045 dangerous javascript scheme not rejected",
    path: "src/app/api/go/route.ts",
    content: `
      import { redirect } from "next/navigation";
      export function GET(request: Request) {
        const url = request.nextUrl.searchParams.get("url") ?? "javascript:alert(1)";
        redirect(url);
      }
    `,
  },
  {
    name: "046 dangerous data scheme not rejected",
    path: "src/app/api/go/route.ts",
    content: `
      import { redirect } from "next/navigation";
      export function GET(request: Request) {
        const url = request.nextUrl.searchParams.get("url") ?? "data:text/html,hi";
        redirect(url);
      }
    `,
  },
  {
    name: "047 protocol-relative URL not rejected",
    path: "src/app/api/go/route.ts",
    content: `
      import { redirect } from "next/navigation";
      export function GET(request: Request) {
        const url = request.nextUrl.searchParams.get("url") ?? "//evil.example";
        redirect(url);
      }
    `,
  },
  {
    name: "048 double-encoded external URL not rejected",
    path: "src/app/api/go/route.ts",
    content: `
      import { redirect } from "next/navigation";
      export function GET(request: Request) {
        const url = decodeURIComponent(request.nextUrl.searchParams.get("url") ?? "%252f%252fevil.example");
        redirect(url);
      }
    `,
  },
  {
    name: "049 user profile website redirects automatically",
    path: "src/app/api/profile/leave/route.ts",
    content: `
      import { redirect } from "next/navigation";
      export async function GET() {
        const user = await db.user.findFirst();
        redirect(user.profile.website);
      }
    `,
  },
  {
    name: "050 tenant branding redirectUrl redirects automatically",
    path: "src/app/api/tenant/branding/route.ts",
    content: `
      import { redirect } from "next/navigation";
      export async function GET() {
        const tenant = await db.tenant.findFirst();
        redirect(tenant.branding.redirectUrl);
      }
    `,
  },
];

const pack009NegativeFixtures: Pack009Fixture[] = [
  {
    name: "051 constant dashboard redirect",
    path: "src/app/api/auth/callback/route.ts",
    content: 'import { redirect } from "next/navigation"; export function GET() { redirect("/dashboard"); }',
  },
  {
    name: "052 fixed login redirect",
    path: "src/app/api/private/route.ts",
    content: 'import { redirect } from "next/navigation"; export function GET() { redirect("/login"); }',
  },
  {
    name: "053 server mapped route token",
    path: "src/app/api/nav/route.ts",
    content: `
      import { redirect } from "next/navigation";
      const routes = { dashboard: "/dashboard", billing: "/billing" } as const;
      export function GET(request: Request) {
        const next = request.nextUrl.searchParams.get("next") ?? "dashboard";
        const target = routes[next as keyof typeof routes] ?? "/dashboard";
        redirect(target);
      }
    `,
  },
  {
    name: "054 same-origin validation before redirect",
    path: "src/app/api/auth/callback/route.ts",
    content: `
      import { NextResponse } from "next/server";
      const APP_ORIGIN = "https://app.example";
      export function GET(request: Request) {
        const next = request.nextUrl.searchParams.get("next") ?? "/";
        const targetUrl = new URL(next, APP_ORIGIN);
        if (targetUrl.origin === APP_ORIGIN) return NextResponse.redirect(targetUrl.toString());
        return NextResponse.redirect("/dashboard");
      }
    `,
  },
  {
    name: "055 exact allowlisted origin",
    path: "src/app/api/auth/callback/route.ts",
    content: `
      import { NextResponse } from "next/server";
      const allowedOrigins = ["https://app.example", "https://auth.example"];
      export function GET(request: Request) {
        const next = request.nextUrl.searchParams.get("next") ?? "/";
        const targetUrl = new URL(next, "https://app.example");
        if (allowedOrigins.includes(targetUrl.origin)) return NextResponse.redirect(targetUrl.toString());
        return NextResponse.redirect("/dashboard");
      }
    `,
  },
  {
    name: "056 strict relative path validation",
    path: "src/app/api/auth/callback/route.ts",
    content: `
      import { NextResponse } from "next/server";
      export function GET(request: Request) {
        const next = request.nextUrl.searchParams.get("next") ?? "/";
        if (next.startsWith("/") && !next.startsWith("//") && !next.includes("\\\\") && !/%2f|%5c/i.test(next) && !/^[a-z][a-z0-9+.-]*:/i.test(next)) {
          return NextResponse.redirect(next);
        }
        return NextResponse.redirect("/dashboard");
      }
    `,
  },
  {
    name: "057 safeRedirect helper enforced",
    path: "src/app/api/auth/callback/route.ts",
    content: `
      import { redirect } from "next/navigation";
      export function GET(request: Request) {
        const next = request.nextUrl.searchParams.get("next") ?? "/";
        const target = safeRedirect(next, "/dashboard");
        redirect(target);
      }
    `,
  },
  {
    name: "058 invalid redirect falls back through helper",
    path: "src/app/api/auth/callback/route.ts",
    content: `
      import { redirect } from "next/navigation";
      export function GET(request: Request) {
        const next = request.nextUrl.searchParams.get("next") ?? "/";
        redirect(safeRedirect(next, "/dashboard"));
      }
    `,
  },
  {
    name: "059 OAuth redirect_uri server config only",
    path: "src/app/api/oauth/start/route.ts",
    content: `
      import { NextResponse } from "next/server";
      export function GET() {
        const authUrl = new URL("https://provider.example/oauth");
        authUrl.searchParams.set("redirect_uri", process.env.OAUTH_CALLBACK_URL!);
        return NextResponse.redirect(authUrl);
      }
    `,
  },
  {
    name: "060 signed OAuth state server mapping",
    path: "src/app/api/oauth/callback/route.ts",
    content: `
      import { redirect } from "next/navigation";
      export function GET(request: Request) {
        const state = request.nextUrl.searchParams.get("state") ?? "";
        const target = getSafeRedirectForState(state);
        redirect(target);
      }
    `,
  },
  {
    name: "061 auth library callback enforces same-origin fallback",
    path: "src/auth/config.ts",
    roles: [FileRole.AUTH_CONFIG],
    content: `
      export const callbacks = {
        redirect({ url, baseUrl }) {
          if (url.startsWith(baseUrl)) return url;
          return baseUrl;
        },
      };
    `,
  },
  {
    name: "062 external redirect interstitial confirmation",
    path: "src/app/api/go/route.ts",
    content: `
      import { NextResponse } from "next/server";
      export function GET(request: Request) {
        const url = request.nextUrl.searchParams.get("url") ?? "";
        return NextResponse.redirect("/external-redirect/confirm?url=" + encodeURIComponent(url));
      }
    `,
  },
  {
    name: "063 external anchor requires user click",
    path: "src/components/ExternalLink.tsx",
    content: `
      export function ExternalLink({ href }: { href: string }) {
        return <a href={href}>Continue to destination</a>;
      }
    `,
  },
  {
    name: "064 router push fixed internal route",
    path: "src/components/DashboardButton.tsx",
    content: '"use client"; export function Go({ router }) { router.push("/dashboard"); return null; }',
  },
  {
    name: "065 enum route ID mapped to safe routes",
    path: "src/components/RouteById.tsx",
    content: `
      "use client";
      const routes = { home: "/", dashboard: "/dashboard" } as const;
      export function Go({ router, routeId }) {
        const target = routes[routeId as keyof typeof routes] ?? "/";
        router.push(target);
      }
    `,
  },
  {
    name: "066 callbackUrl ignored",
    path: "src/app/api/auth/callback/route.ts",
    content: `
      import { redirect } from "next/navigation";
      export function GET(request: Request) {
        request.nextUrl.searchParams.get("callbackUrl");
        redirect("/dashboard");
      }
    `,
  },
  {
    name: "067 Referer analytics only",
    path: "src/app/api/analytics/route.ts",
    content: `
      export function GET(request: Request) {
        const referer = request.headers.get("referer");
        logAnalytics(referer);
        return Response.json({ ok: true });
      }
    `,
  },
  {
    name: "068 app origin from server config",
    path: "src/app/api/auth/callback/route.ts",
    content: 'import { redirect } from "next/navigation"; export function GET() { redirect(process.env.APP_ORIGIN + "/dashboard"); }',
  },
  {
    name: "069 exact hostname allowlist",
    path: "src/app/api/auth/callback/route.ts",
    content: `
      import { NextResponse } from "next/server";
      const allowedHosts = ["app.example", "auth.example"];
      export function GET(request: Request) {
        const next = request.nextUrl.searchParams.get("next") ?? "/";
        const targetUrl = new URL(next, "https://app.example");
        if (allowedHosts.includes(targetUrl.hostname)) return NextResponse.redirect(targetUrl.toString());
        return NextResponse.redirect("/dashboard");
      }
    `,
  },
  {
    name: "070 docs vulnerable redirect example",
    path: "docs/open-redirect.md",
    content: 'Example only: res.redirect(req.query.next);',
  },
  {
    name: "071 tests vulnerable redirect fixture",
    path: "tests/open-redirect.test.ts",
    content: 'expect("res.redirect(req.query.next)").toBeTruthy();',
  },
  {
    name: "072 generated client redirect method",
    path: "src/generated/client.ts",
    content: "export function redirect(url: string) { return { url }; }",
  },
  {
    name: "073 README mentions callbackUrl",
    path: "README.md",
    content: "The callbackUrl parameter must be validated.",
  },
  {
    name: "074 safe helper implementation examples",
    path: "src/lib/safeRedirect.ts",
    content: `
      export function safeRedirect(value: string) {
        // Example unsafe snippet: redirect(searchParams.get("next"))
        return value.startsWith("/") && !value.startsWith("//") ? value : "/";
      }
    `,
  },
  {
    name: "075 static 301 internal route map",
    path: "src/app/api/legacy/route.ts",
    content: 'import { redirect } from "next/navigation"; export function GET() { redirect("/new-home"); }',
  },
  {
    name: "076 framework config fixed redirect",
    path: "next.config.ts",
    roles: [FileRole.CONFIG],
    content: 'export default { async redirects() { return [{ source: "/old", destination: "/new", permanent: true }]; } };',
  },
  {
    name: "077 framework config constant external company redirect",
    path: "next.config.ts",
    roles: [FileRole.CONFIG],
    content: 'export default { async redirects() { return [{ source: "/blog", destination: "https://company.example/blog", permanent: true }]; } };',
  },
  {
    name: "078 validated sanitized URL",
    path: "src/app/api/auth/callback/route.ts",
    content: `
      import { redirect } from "next/navigation";
      export function GET(request: Request) {
        const next = request.nextUrl.searchParams.get("next") ?? "/";
        const sanitized = safeRedirect(next, "/dashboard");
        redirect(sanitized);
      }
    `,
  },
  {
    name: "079 constant marketing site redirect",
    path: "src/app/api/marketing/route.ts",
    content: 'import { redirect } from "next/navigation"; export function GET() { redirect(process.env.MARKETING_SITE_URL); }',
  },
  {
    name: "080 logout fixed home redirect",
    path: "src/app/api/logout/route.ts",
    content: 'import { redirect } from "next/navigation"; export function POST() { redirect("/"); }',
  },
  {
    name: "081 health route redirect-like string no sink",
    path: "src/app/api/health/route.ts",
    content: 'export function GET() { return Response.json({ callbackUrl: "/health" }); }',
  },
  {
    name: "082 trusted server-side config origin",
    path: "src/app/api/auth/callback/route.ts",
    content: 'import { redirect } from "next/navigation"; export function GET() { const target = process.env.APP_ORIGIN + "/dashboard"; redirect(target); }',
  },
  {
    name: "083 URL resolved against base and origin enforced",
    path: "src/app/api/auth/callback/route.ts",
    content: `
      import { redirect } from "next/navigation";
      const APP_ORIGIN = "https://app.example";
      export function GET(request: Request) {
        const next = request.nextUrl.searchParams.get("next") ?? "/";
        const resolved = new URL(next, APP_ORIGIN);
        if (resolved.origin === APP_ORIGIN) redirect(resolved.toString());
        redirect("/dashboard");
      }
    `,
  },
  {
    name: "084 route prefix allowlist helper",
    path: "src/app/api/auth/callback/route.ts",
    content: `
      import { redirect } from "next/navigation";
      export function GET(request: Request) {
        const next = request.nextUrl.searchParams.get("next") ?? "/";
        if (isAllowedRedirect(next)) redirect(next);
        redirect("/dashboard");
      }
    `,
  },
  {
    name: "085 shortlink slug lookup allowlisted by helper",
    path: "src/app/api/s/route.ts",
    content: `
      import { redirect } from "next/navigation";
      export async function GET(request: Request) {
        const slug = request.nextUrl.searchParams.get("to") ?? "";
        const target = await getRedirectTarget(slug);
        const safe = safeRedirect(target, "/");
        redirect(safe);
      }
    `,
  },
];

const pack009ManualFixtures: Pack009Fixture[] = [
  {
    name: "086 imported normalizeRedirect helper unresolved",
    path: "src/app/api/auth/callback/route.ts",
    content: 'import { redirect } from "next/navigation"; export function GET(request: Request) { const next = request.nextUrl.searchParams.get("next") ?? "/"; const target = normalizeRedirect(next); redirect(target); }',
  },
  {
    name: "087 config allowlist helper values unavailable",
    path: "src/app/api/auth/callback/route.ts",
    content: 'import { redirect } from "next/navigation"; export function GET(request: Request) { const next = request.nextUrl.searchParams.get("next") ?? "/"; const target = resolveRedirect(next); redirect(target); }',
  },
  {
    name: "088 framework auth callback behavior unclear",
    path: "src/app/api/auth/callback/route.ts",
    content: 'import { redirect } from "next/navigation"; export function GET(request: Request) { const callbackUrl = request.nextUrl.searchParams.get("callbackUrl") ?? "/"; redirect(authRedirect(callbackUrl)); }',
  },
  {
    name: "089 signed cookie helper unresolved",
    path: "src/app/api/login/finish/route.ts",
    content: 'import { redirect } from "next/navigation"; export function GET(request: Request) { const raw = request.cookies.get("returnTo")?.value; const target = verifyRedirectCookie(raw); redirect(target); }',
  },
  {
    name: "090 internal-only reachability unclear",
    path: "src/internal/redirect-service.ts",
    content: 'import { redirect } from "next/navigation"; export function run(request) { const next = request.query.next; const target = resolveReturnTo(next); redirect(target); }',
  },
  {
    name: "091 click-only client router navigation",
    path: "src/components/RedirectButton.tsx",
    content: '"use client"; export function Button({ router }) { const next = new URLSearchParams(window.location.search).get("next"); return <button onClick={() => router.push(next ?? "/")}>Go</button>; }',
  },
  {
    name: "092 gateway may constrain callbackUrl",
    path: "src/app/api/auth/callback/route.ts",
    content: 'import { redirect } from "next/navigation"; export function GET(request: Request) { const callbackUrl = request.nextUrl.searchParams.get("callbackUrl") ?? "/"; redirect(providerRedirect(callbackUrl)); }',
  },
  {
    name: "093 tenant allowlist enforcement unresolved",
    path: "src/app/api/tenant/callback/route.ts",
    content: 'import { redirect } from "next/navigation"; export function GET(request: Request) { const url = request.nextUrl.searchParams.get("url") ?? "/"; const target = redirectForTenant(url); redirect(target); }',
  },
  {
    name: "094 URL normalization helper unclear",
    path: "src/app/api/go/route.ts",
    content: 'import { redirect } from "next/navigation"; export function GET(request: Request) { const url = request.nextUrl.searchParams.get("url") ?? "/"; const target = normalizeRedirect(url); redirect(target); }',
  },
  {
    name: "095 external provider SDK helper unclear",
    path: "src/app/api/oauth/callback/route.ts",
    content: 'import { redirect } from "next/navigation"; export function GET(request: Request) { const callbackUrl = request.nextUrl.searchParams.get("callbackUrl") ?? "/"; redirect(providerRedirect(callbackUrl)); }',
  },
];

describe("P18-V2 Rule Accuracy Pack 009 open redirect contract", () => {
  it.each(pack009PositiveFixtures.map((fixture) => [fixture.name, fixture] as const))(
    "flags positive fixture %s",
    (_name, fixture) => {
      const findings = detectPack009Fixture(fixture);

      expect(findings.length).toBeGreaterThan(0);
      expect(findings.some((finding) => finding.status === "found")).toBe(true);
      expectPack009FindingShape(findings[0]);
    },
  );

  it.each(pack009NegativeFixtures.map((fixture) => [fixture.name, fixture] as const))(
    "stays quiet for negative fixture %s",
    (_name, fixture) => {
      expect(detectPack009Fixture(fixture)).toEqual([]);
    },
  );

  it.each(pack009ManualFixtures.map((fixture) => [fixture.name, fixture] as const))(
    "marks manual-review fixture %s as low confidence",
    (_name, fixture) => {
      const findings = detectPack009Fixture(fixture);

      expect(findings.length).toBeGreaterThan(0);
      expect(findings.some((finding) => finding.status === "low_confidence")).toBe(
        true,
      );
      expectPack009FindingShape(findings[0]);
    },
  );
});
