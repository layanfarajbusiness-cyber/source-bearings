import { describe, expect, it } from "vitest";
import {
  FileRole,
  type ClassifiedFile,
} from "@procli/audit/types/file-role";
import { securityConfigV2Detector } from "@procli/audit/patterns/security-headers-detector-v2";
import {
  getMissingAuditV2DetectorIds,
  getRegisteredAuditV2DetectorIds,
} from "@procli/audit/patterns/pattern-detector-registry";

type Fixture = {
  name: string;
  content: string;
  path?: string;
  roles?: FileRole[];
  projectFiles?: ClassifiedFile[];
};

const RULE_ID = "SEC-WEB-SECURITY-HEADERS-001";

function makeFile(fixture: Fixture): ClassifiedFile {
  const path = fixture.path ?? "src/app/dashboard/route.ts";
  const extensionMatch = path.match(/(\.[^.\/]+)$/);

  return {
    absolutePath: `/repo/${path}`,
    path,
    fileName: path.split("/").at(-1) ?? "route.ts",
    content: fixture.content,
    extension: extensionMatch?.[1] ?? "",
    roles: fixture.roles ?? [FileRole.API_ROUTE],
  };
}

function makeNextConfig(content: string): ClassifiedFile {
  return makeFile({
    path: "next.config.ts",
    roles: [FileRole.CONFIG],
    content,
  });
}

function makeConfigFile(path: string, content: string): ClassifiedFile {
  return makeFile({
    path,
    roles: [FileRole.CONFIG],
    content,
  });
}

function secureNextConfig(): ClassifiedFile {
  return makeNextConfig(`
    const nextConfig = {
      async headers() {
        return [
          {
            source: "/(.*)",
            headers: [
              { key: "X-Frame-Options", value: "DENY" },
              { key: "X-Content-Type-Options", value: "nosniff" },
              { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
            ],
          },
        ];
      },
    };

    export default nextConfig;
  `);
}

function nextHeaders(headers: string, source = "/(.*)"): string {
  return `
    const nextConfig = {
      async headers() {
        return [
          {
            source: "${source}",
            headers: [
              ${headers}
            ],
          },
        ];
      },
    };

    export default nextConfig;
  `;
}

function baselineHeaders(): string {
  return `
    { key: "X-Frame-Options", value: "DENY" },
    { key: "X-Content-Type-Options", value: "nosniff" },
    { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  `;
}

function htmlResponse(headers = ""): string {
  return `
    export async function GET(request: Request) {
      requireAuth(request);

      return new Response("<html><body>private</body></html>", {
        headers: {
          ${headers}
        },
      });
    }
  `;
}

function jsonResponse(body = "{ ok: true }"): string {
  return `
    export async function GET(request: Request) {
      return Response.json(${body});
    }
  `;
}

function expressHtml(extra = ""): string {
  return `
    export function register(app) {
      ${extra}
      app.get("/dashboard", (req, res) => {
        requireAuth(req);
        res.send("<html><body>dashboard</body></html>");
      });
    }
  `;
}

const pack016PositiveFixtures: Fixture[] = [
  {
    name: "001 Next config exists without headers()",
    path: "next.config.ts",
    roles: [FileRole.CONFIG],
    content: "const nextConfig = {}; export default nextConfig;",
  },
  {
    name: "002 Next headers() misses required baseline headers",
    path: "next.config.ts",
    roles: [FileRole.CONFIG],
    content: nextHeaders('{ key: "X-Frame-Options", value: "DENY" },'),
  },
  {
    name: "003 Next headers matcher covers API only",
    path: "next.config.ts",
    roles: [FileRole.CONFIG],
    content: nextHeaders(baselineHeaders(), "/api/:path*"),
  },
  {
    name: "004 CSP default-src wildcard",
    path: "next.config.ts",
    roles: [FileRole.CONFIG],
    content: nextHeaders(`${baselineHeaders()}{ key: "Content-Security-Policy", value: "default-src *; object-src 'none'; frame-ancestors 'none'" },`),
  },
  {
    name: "005 CSP unsafe-eval",
    path: "next.config.ts",
    roles: [FileRole.CONFIG],
    content: nextHeaders(`${baselineHeaders()}{ key: "Content-Security-Policy", value: "default-src 'self'; script-src 'self' 'unsafe-eval'; object-src 'none'; frame-ancestors 'none'" },`),
  },
  {
    name: "006 CSP unsafe-inline without nonce",
    path: "next.config.ts",
    roles: [FileRole.CONFIG],
    content: nextHeaders(`${baselineHeaders()}{ key: "Content-Security-Policy", value: "default-src 'self'; script-src 'self' 'unsafe-inline'; object-src 'none'; frame-ancestors 'none'" },`),
  },
  {
    name: "007 CSP static nonce",
    path: "next.config.ts",
    roles: [FileRole.CONFIG],
    content: nextHeaders(`${baselineHeaders()}{ key: "Content-Security-Policy", value: "default-src 'self'; script-src 'nonce-static'; object-src 'none'; frame-ancestors 'none'" },`),
  },
  {
    name: "008 CSP insecure http source",
    path: "next.config.ts",
    roles: [FileRole.CONFIG],
    content: nextHeaders(`${baselineHeaders()}{ key: "Content-Security-Policy", value: "default-src 'self'; connect-src http:; object-src 'none'; frame-ancestors 'none'" },`),
  },
  {
    name: "009 CSP report-only only",
    path: "next.config.ts",
    roles: [FileRole.CONFIG],
    content: nextHeaders(`${baselineHeaders()}{ key: "Content-Security-Policy-Report-Only", value: "default-src 'self'" },`),
  },
  {
    name: "010 X-Frame-Options allow-from",
    path: "next.config.ts",
    roles: [FileRole.CONFIG],
    content: nextHeaders(`
      { key: "X-Frame-Options", value: "ALLOW-FROM" },
      { key: "X-Content-Type-Options", value: "nosniff" },
      { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
    `),
  },
  {
    name: "011 X-Frame-Options empty",
    content: htmlResponse('"X-Frame-Options": "", "X-Content-Type-Options": "nosniff", "Referrer-Policy": "strict-origin-when-cross-origin",'),
  },
  {
    name: "012 X-Content-Type-Options without nosniff",
    content: htmlResponse('"X-Content-Type-Options": "sniff", "X-Frame-Options": "DENY", "Referrer-Policy": "same-origin",'),
  },
  {
    name: "013 Referrer-Policy unsafe-url",
    content: htmlResponse('"Referrer-Policy": "unsafe-url", "X-Frame-Options": "DENY", "X-Content-Type-Options": "nosniff",'),
  },
  {
    name: "014 Referrer-Policy downgrade",
    content: htmlResponse('"Referrer-Policy": "no-referrer-when-downgrade", "X-Frame-Options": "DENY", "X-Content-Type-Options": "nosniff",'),
  },
  {
    name: "015 HSTS disabled",
    content: htmlResponse('"Strict-Transport-Security": "max-age=0", "X-Frame-Options": "DENY", "X-Content-Type-Options": "nosniff", "Referrer-Policy": "same-origin",'),
  },
  {
    name: "016 HSTS too short",
    content: htmlResponse('"Strict-Transport-Security": "max-age=300", "X-Frame-Options": "DENY", "X-Content-Type-Options": "nosniff", "Referrer-Policy": "same-origin",'),
  },
  {
    name: "017 Permissions-Policy wildcard",
    content: htmlResponse('"Permissions-Policy": "geolocation=*", "X-Frame-Options": "DENY", "X-Content-Type-Options": "nosniff", "Referrer-Policy": "same-origin",'),
  },
  {
    name: "018 X-Powered-By framework banner",
    content: htmlResponse('"X-Powered-By": "Express", "X-Frame-Options": "DENY", "X-Content-Type-Options": "nosniff", "Referrer-Policy": "same-origin",'),
  },
  {
    name: "019 Server version banner",
    content: htmlResponse('"Server": "nginx/1.25.0", "X-Frame-Options": "DENY", "X-Content-Type-Options": "nosniff", "Referrer-Policy": "same-origin",'),
  },
  {
    name: "020 Obsolete X-XSS-Protection",
    content: htmlResponse('"X-XSS-Protection": "1; mode=block", "X-Frame-Options": "DENY", "X-Content-Type-Options": "nosniff", "Referrer-Policy": "same-origin",'),
  },
  {
    name: "021 Deprecated HPKP",
    content: htmlResponse('"Public-Key-Pins": "pin-sha256=\\"abc\\"; max-age=1000", "X-Frame-Options": "DENY", "X-Content-Type-Options": "nosniff", "Referrer-Policy": "same-origin",'),
  },
  {
    name: "022 Wildcard CORS with credentials",
    content: htmlResponse('"Access-Control-Allow-Origin": "*", "Access-Control-Allow-Credentials": "true", "X-Frame-Options": "DENY", "X-Content-Type-Options": "nosniff", "Referrer-Policy": "same-origin",'),
  },
  {
    name: "023 Helmet baseline header disabled",
    path: "src/server/web.ts",
    roles: [FileRole.SERVICE],
    content: expressHtml('app.use(helmet({ contentSecurityPolicy: false }));'),
  },
  {
    name: "024 Production branch returns empty headers",
    path: "next.config.ts",
    roles: [FileRole.CONFIG],
    content: `
      export default {
        async headers() {
          if (process.env.NODE_ENV === "production") {
            return [];
          }
          return [{ source: "/(.*)", headers: [${baselineHeaders()}] }];
        },
      };
    `,
  },
  {
    name: "025 Vercel header config incomplete",
    path: "vercel.json",
    roles: [FileRole.CONFIG],
    content: JSON.stringify({ headers: [{ source: "/(.*)", headers: [{ key: "X-Frame-Options", value: "DENY" }] }] }),
  },
  {
    name: "026 Netlify header config incomplete",
    path: "netlify.toml",
    roles: [FileRole.CONFIG],
    content: '[[headers]]\nfor = "/*"\n[headers.values]\nX-Frame-Options = "DENY"',
  },
  {
    name: "027 Static _headers file incomplete",
    path: "_headers",
    roles: [FileRole.CONFIG],
    content: "/*\n  X-Frame-Options: DENY",
  },
  {
    name: "028 Nginx dashboard header config incomplete",
    path: "deploy/nginx.conf",
    roles: [FileRole.CONFIG],
    content: "location /dashboard { add_header X-Frame-Options DENY; }",
  },
  {
    name: "029 Middleware matcher misses browser routes",
    path: "middleware.ts",
    roles: [FileRole.MIDDLEWARE],
    content: `
      import { NextResponse } from "next/server";
      export function middleware() {
        const response = NextResponse.next();
        response.headers.set("X-Frame-Options", "DENY");
        response.headers.set("X-Content-Type-Options", "nosniff");
        response.headers.set("Referrer-Policy", "strict-origin-when-cross-origin");
        return response;
      }
      export const config = { matcher: ["/api/:path*"] };
    `,
  },
  {
    name: "030 Middleware weak CSP",
    path: "middleware.ts",
    roles: [FileRole.MIDDLEWARE],
    content: `
      export function middleware() {
        const response = NextResponse.next();
        response.headers.set("Content-Security-Policy", "default-src *");
        return response;
      }
    `,
  },
  {
    name: "031 CSP built from request input",
    content: `
      export async function GET(request: Request) {
        const csp = new URL(request.url).searchParams.get("csp");
        return new Response("<html></html>", { headers: { "Content-Security-Policy": csp ?? "default-src 'self'" } });
      }
    `,
  },
  {
    name: "032 CSP omits object-src and frame-ancestors",
    content: htmlResponse(`"Content-Security-Policy": "default-src 'self'; script-src 'self'", "X-Frame-Options": "DENY", "X-Content-Type-Options": "nosniff", "Referrer-Policy": "same-origin",`),
  },
  {
    name: "033 Session cookie missing security attributes",
    content: htmlResponse('"Set-Cookie": "session=abc123; Path=/", "X-Frame-Options": "DENY", "X-Content-Type-Options": "nosniff", "Referrer-Policy": "same-origin",'),
  },
  {
    name: "034 SameSite=None cookie missing Secure",
    content: htmlResponse('"Set-Cookie": "authToken=abc123; HttpOnly; SameSite=None", "X-Frame-Options": "DENY", "X-Content-Type-Options": "nosniff", "Referrer-Policy": "same-origin",'),
  },
  {
    name: "035 Sensitive route uses public cache",
    path: "src/app/account/route.ts",
    content: htmlResponse('"Cache-Control": "public, max-age=3600", "X-Frame-Options": "DENY", "X-Content-Type-Options": "nosniff", "Referrer-Policy": "same-origin",'),
  },
  {
    name: "036 Sensitive route uses s-maxage",
    path: "src/app/billing/route.ts",
    content: htmlResponse('"Cache-Control": "s-maxage=60", "X-Frame-Options": "DENY", "X-Content-Type-Options": "nosniff", "Referrer-Policy": "same-origin",'),
  },
  {
    name: "037 Sensitive route uses no-cache only",
    path: "src/app/profile/route.ts",
    content: htmlResponse('"Cache-Control": "no-cache", "X-Frame-Options": "DENY", "X-Content-Type-Options": "nosniff", "Referrer-Policy": "same-origin",'),
  },
  {
    name: "038 Private HTML response missing cache header",
    path: "src/app/dashboard/route.ts",
    content: htmlResponse(`${baselineHeaders()}`),
  },
  {
    name: "039 Download HTML missing nosniff",
    path: "src/app/api/export/route.ts",
    content: `
      export async function GET() {
        const userFile = await loadReportHtml();
        return new Response(userFile, { headers: { "Content-Type": "text/html", "Content-Disposition": "attachment; filename=report.html" } });
      }
    `,
  },
  {
    name: "040 Download HTML missing content disposition",
    path: "src/app/api/download/route.ts",
    content: `
      export async function GET() {
        const userFile = await loadUploadedHtml();
        return new Response(userFile, { headers: { "Content-Type": "text/html", "X-Content-Type-Options": "nosniff" } });
      }
    `,
  },
  {
    name: "041 SharedArrayBuffer without COOP COEP",
    path: "src/app/tools/page.tsx",
    roles: [FileRole.PAGE],
    content: "export default function Page() { const buffer = new SharedArrayBuffer(8); return <main>{buffer.byteLength}</main>; }",
  },
  {
    name: "042 Header mutation after response construction",
    content: `
      export async function GET() {
        const response = new Response("<html></html>");
        response.headers.set("X-Frame-Options", "DENY");
        return response;
      }
    `,
  },
  {
    name: "043 Security header helper result ignored",
    content: `
      export async function GET() {
        const headers = buildSecurityHeaders();
        return new Response("<html></html>");
      }
    `,
  },
  {
    name: "044 Dashboard route missing baseline headers",
    path: "src/app/dashboard/route.ts",
    content: htmlResponse(),
  },
  {
    name: "045 Admin HTML route missing global headers",
    path: "src/app/admin/route.ts",
    content: htmlResponse(),
  },
  {
    name: "046 Billing HTML route missing global headers",
    path: "src/app/billing/route.ts",
    content: htmlResponse(),
  },
  {
    name: "047 Account settings HTML route missing global headers",
    path: "src/app/account/settings/route.ts",
    content: htmlResponse(),
  },
  {
    name: "048 Support impersonation HTML route missing global headers",
    path: "src/app/support/impersonation/route.ts",
    content: htmlResponse(),
  },
  {
    name: "049 Express HTML route missing baseline",
    path: "src/server/web.ts",
    roles: [FileRole.SERVICE],
    content: expressHtml(),
  },
  {
    name: "050 Fastify HTML route missing baseline",
    path: "src/server/fastify.ts",
    roles: [FileRole.SERVICE],
    content: `
      export function register(fastify) {
        fastify.get("/dashboard", async (request, reply) => {
          reply.type("text/html").send("<html>dashboard</html>");
        });
      }
    `,
  },
  {
    name: "051 Hono HTML route missing baseline",
    path: "src/server/hono.ts",
    roles: [FileRole.SERVICE],
    content: `
      const app = new Hono();
      app.get("/dashboard", (c) => c.html("<html>dashboard</html>"));
    `,
  },
  {
    name: "052 Koa HTML route missing baseline",
    path: "src/server/koa.ts",
    roles: [FileRole.SERVICE],
    content: `
      koaRouter.get("/dashboard", (ctx) => {
        ctx.body = "<html>dashboard</html>";
      });
    `,
  },
  {
    name: "053 API route returns HTML missing baseline",
    path: "src/app/api/report/preview/route.ts",
    content: `
      export async function GET() {
        return new Response("<html>report</html>", { headers: { "Content-Type": "text/html" } });
      }
    `,
  },
  {
    name: "054 Upload preview missing nosniff",
    path: "src/app/api/upload/preview/route.ts",
    content: `
      export async function GET() {
        const userFile = await loadUploadedHtml();
        return new Response(userFile, { headers: { "Content-Type": "text/html" } });
      }
    `,
  },
  {
    name: "055 Inline uploaded file response missing nosniff",
    path: "src/app/api/files/route.ts",
    content: `
      export async function GET() {
        const filename = "upload.html";
        return new Response(await readFile(filename), { headers: { "Content-Disposition": "inline; filename=upload.html", "Content-Type": "text/html" } });
      }
    `,
  },
  {
    name: "056 Permissions-Policy interest cohort wildcard",
    content: htmlResponse('"Permissions-Policy": "interest-cohort=*", "X-Frame-Options": "DENY", "X-Content-Type-Options": "nosniff", "Referrer-Policy": "same-origin",'),
  },
  {
    name: "057 Apache server version banner",
    content: htmlResponse('"Server": "Apache/2.4.58", "X-Frame-Options": "DENY", "X-Content-Type-Options": "nosniff", "Referrer-Policy": "same-origin",'),
  },
  {
    name: "058 ASP.NET version banner",
    content: htmlResponse('"X-AspNet-Version": "4.0.30319", "X-Frame-Options": "DENY", "X-Content-Type-Options": "nosniff", "Referrer-Policy": "same-origin",'),
  },
  {
    name: "059 Deprecated Expect-CT header",
    content: htmlResponse('"Expect-CT": "max-age=86400, enforce", "X-Frame-Options": "DENY", "X-Content-Type-Options": "nosniff", "Referrer-Policy": "same-origin",'),
  },
  {
    name: "060 Private report max-age cache",
    path: "src/app/report/route.ts",
    content: htmlResponse('"Cache-Control": "max-age=600", "X-Frame-Options": "DENY", "X-Content-Type-Options": "nosniff", "Referrer-Policy": "same-origin",'),
  },
];

const pack016NegativeFixtures: Fixture[] = [
  {
    name: "001 Next config has baseline headers",
    path: "next.config.ts",
    roles: [FileRole.CONFIG],
    content: secureNextConfig().content,
  },
  {
    name: "002 Hosting config suppresses missing next headers",
    path: "next.config.ts",
    roles: [FileRole.CONFIG],
    content: "const nextConfig = {}; export default nextConfig;",
    projectFiles: [
      makeNextConfig("const nextConfig = {}; export default nextConfig;"),
      makeConfigFile("vercel.json", JSON.stringify({ headers: [{ source: "/(.*)", headers: [
        { key: "X-Frame-Options", value: "DENY" },
        { key: "X-Content-Type-Options", value: "nosniff" },
        { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
      ] }] })),
    ],
  },
  {
    name: "003 Vercel config complete",
    path: "vercel.json",
    roles: [FileRole.CONFIG],
    content: JSON.stringify({ headers: [{ source: "/(.*)", headers: [
      { key: "X-Frame-Options", value: "DENY" },
      { key: "X-Content-Type-Options", value: "nosniff" },
      { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
    ] }] }),
  },
  {
    name: "004 Netlify config complete",
    path: "netlify.toml",
    roles: [FileRole.CONFIG],
    content: '[[headers]]\nfor = "/*"\n[headers.values]\nX-Frame-Options = "DENY"\nX-Content-Type-Options = "nosniff"\nReferrer-Policy = "same-origin"',
  },
  {
    name: "005 Middleware complete global coverage",
    path: "middleware.ts",
    roles: [FileRole.MIDDLEWARE],
    content: `
      export function middleware() {
        const response = NextResponse.next();
        response.headers.set("X-Frame-Options", "DENY");
        response.headers.set("X-Content-Type-Options", "nosniff");
        response.headers.set("Referrer-Policy", "strict-origin-when-cross-origin");
        return response;
      }
      export const config = { matcher: ["/:path*"] };
    `,
  },
  {
    name: "006 Dashboard page covered by project config",
    path: "src/app/dashboard/page.tsx",
    roles: [FileRole.PAGE],
    content: "export default async function Dashboard() { await requireAuth(); return <main>dashboard</main>; }",
    projectFiles: [secureNextConfig()],
  },
  {
    name: "007 Generic JSON API",
    path: "src/app/api/users/route.ts",
    content: jsonResponse("{ users: [] }"),
  },
  {
    name: "008 Low-risk bounded CRUD JSON",
    path: "src/app/api/todos/route.ts",
    content: "export async function POST(request: Request) { const body = await request.json(); return Response.json({ id: 'todo_public' }); }",
  },
  {
    name: "009 Health check",
    path: "src/app/api/health/route.ts",
    content: jsonResponse(),
  },
  {
    name: "010 Robots route",
    path: "src/app/robots.txt/route.ts",
    content: "export function GET() { return new Response('User-agent: *'); }",
  },
  {
    name: "011 Sitemap route",
    path: "src/app/sitemap.xml/route.ts",
    content: "export function GET() { return new Response('<urlset></urlset>'); }",
  },
  {
    name: "012 Docs mention weak headers",
    path: "docs/security-headers.md",
    roles: [FileRole.UNKNOWN],
    content: "Example: Content-Security-Policy default-src * is bad.",
  },
  {
    name: "013 Tests mention weak headers",
    path: "tests/security-headers.test.ts",
    content: "expect('Content-Security-Policy default-src *').toBeTruthy();",
  },
  {
    name: "014 Fixture payload corpus",
    path: "fixtures/payloads/headers.ts",
    content: "export const bad = 'X-Frame-Options ALLOW-FROM';",
  },
  {
    name: "015 Generated file",
    path: "src/generated/headers.ts",
    content: "export const headerName = 'Content-Security-Policy';",
  },
  {
    name: "016 Migration file",
    path: "migrations/001_headers.ts",
    content: "export const note = 'Cache-Control public';",
  },
  {
    name: "017 Seed data",
    path: "prisma/seed.ts",
    content: "console.log('Referrer-Policy unsafe-url example');",
  },
  {
    name: "018 Static asset",
    path: "public/app.css",
    roles: [FileRole.UNKNOWN],
    content: "body { color: black; }",
  },
  {
    name: "019 Secure session cookie",
    content: htmlResponse('"Set-Cookie": "session=abc; HttpOnly; Secure; SameSite=Lax", "X-Frame-Options": "DENY", "X-Content-Type-Options": "nosniff", "Referrer-Policy": "same-origin", "Cache-Control": "private, no-store",'),
  },
  {
    name: "020 Private cache policy",
    path: "src/app/account/route.ts",
    content: htmlResponse('"Cache-Control": "private, no-store", "X-Frame-Options": "DENY", "X-Content-Type-Options": "nosniff", "Referrer-Policy": "same-origin",'),
  },
  {
    name: "021 No-store cache policy",
    path: "src/app/report/route.ts",
    content: htmlResponse('"Cache-Control": "no-store", "X-Frame-Options": "DENY", "X-Content-Type-Options": "nosniff", "Referrer-Policy": "same-origin",'),
  },
  {
    name: "022 Download has safe headers",
    path: "src/app/api/download/route.ts",
    content: `
      export async function GET() {
        return new Response(await readFile("report.pdf"), {
          headers: {
            "Content-Disposition": "attachment; filename=report.pdf",
            "X-Content-Type-Options": "nosniff",
          },
        });
      }
    `,
  },
  {
    name: "023 SharedArrayBuffer has COOP COEP",
    path: "src/app/tools/page.tsx",
    roles: [FileRole.PAGE],
    content: `
      export default function Page() {
        const buffer = new SharedArrayBuffer(8);
        return <main>{buffer.byteLength}</main>;
      }
      export const headers = {
        "Cross-Origin-Opener-Policy": "same-origin",
        "Cross-Origin-Embedder-Policy": "require-corp",
      };
    `,
    projectFiles: [secureNextConfig()],
  },
  {
    name: "024 Strict CSP",
    content: htmlResponse(`"Content-Security-Policy": "default-src 'self'; script-src 'self'; object-src 'none'; frame-ancestors 'none'", "X-Frame-Options": "DENY", "X-Content-Type-Options": "nosniff", "Referrer-Policy": "same-origin", "Cache-Control": "private, no-store",`),
  },
  {
    name: "025 Unsafe inline paired with nonce",
    content: htmlResponse(`"Content-Security-Policy": "default-src 'self'; script-src 'self' 'unsafe-inline' 'nonce-random123'; object-src 'none'; frame-ancestors 'none'", "X-Frame-Options": "DENY", "X-Content-Type-Options": "nosniff", "Referrer-Policy": "same-origin", "Cache-Control": "private, no-store",`),
  },
  {
    name: "026 Express Helmet defaults",
    path: "src/server/web.ts",
    roles: [FileRole.SERVICE],
    content: expressHtml("app.use(helmet());"),
  },
  {
    name: "027 Fastify Helmet defaults",
    path: "src/server/fastify.ts",
    roles: [FileRole.SERVICE],
    content: `
      fastify.register(fastifyHelmet);
      fastify.get("/dashboard", (request, reply) => reply.type("text/html").send("<html></html>"));
    `,
  },
  {
    name: "028 Header helper result applied",
    content: `
      export async function GET() {
        const headers = buildSecurityHeaders();
        return new Response("<html></html>", { headers: { ...headers, "X-Frame-Options": "DENY", "X-Content-Type-Options": "nosniff", "Referrer-Policy": "same-origin", "Cache-Control": "private, no-store" } });
      }
    `,
  },
  {
    name: "029 Comment-only weak CSP mention",
    content: "export async function GET() { /* Content-Security-Policy default-src * */ return Response.json({ ok: true }); }",
  },
  {
    name: "030 String-only payload corpus in service",
    path: "src/server/header-fixture.ts",
    roles: [FileRole.SERVICE],
    content: "export const sample = 'X-Frame-Options ALLOW-FROM placeholder';",
  },
  {
    name: "031 UI display of header name",
    path: "src/components/HeaderBadge.tsx",
    roles: [FileRole.COMPONENT],
    content: "export function HeaderBadge() { return <span>Content-Security-Policy</span>; }",
  },
  {
    name: "032 README mention",
    path: "README.md",
    roles: [FileRole.UNKNOWN],
    content: "Document security headers.",
  },
  {
    name: "033 Examples stay quiet",
    path: "examples/security-headers.ts",
    content: "export const example = 'Referrer-Policy unsafe-url';",
  },
  {
    name: "034 Public catalog cache",
    path: "src/app/api/catalog/route.ts",
    content: "export async function GET() { return Response.json({ products: [] }, { headers: { 'Cache-Control': 'public, max-age=60' } }); }",
  },
  {
    name: "035 Authenticated HTML has safe cache and baseline",
    path: "src/app/private/route.ts",
    content: htmlResponse('"Cache-Control": "private, no-store", "X-Frame-Options": "DENY", "X-Content-Type-Options": "nosniff", "Referrer-Policy": "same-origin",'),
  },
  {
    name: "036 Account page covered by middleware project file",
    path: "src/app/account/page.tsx",
    roles: [FileRole.PAGE],
    content: "export default function Account() { return <main>account</main>; }",
    projectFiles: [
      makeFile({
        path: "middleware.ts",
        roles: [FileRole.MIDDLEWARE],
        content: `
          export function middleware() {
            const response = NextResponse.next();
            response.headers.set("X-Frame-Options", "DENY");
            response.headers.set("X-Content-Type-Options", "nosniff");
            response.headers.set("Referrer-Policy", "strict-origin-when-cross-origin");
            return response;
          }
          export const config = { matcher: ["/:path*"] };
        `,
      }),
    ],
  },
  {
    name: "037 Middleware matcher covers dashboard",
    path: "middleware.ts",
    roles: [FileRole.MIDDLEWARE],
    content: `
      export function middleware() {
        const response = NextResponse.next();
        response.headers.set("X-Frame-Options", "DENY");
        response.headers.set("X-Content-Type-Options", "nosniff");
        response.headers.set("Referrer-Policy", "strict-origin-when-cross-origin");
        return response;
      }
      export const config = { matcher: ["/dashboard/:path*"] };
    `,
  },
  {
    name: "038 Route-specific Next headers for dashboard",
    path: "next.config.ts",
    roles: [FileRole.CONFIG],
    content: nextHeaders(baselineHeaders(), "/dashboard/:path*"),
  },
  {
    name: "039 Public API header config outside P16 scope",
    path: "vercel.json",
    roles: [FileRole.CONFIG],
    content: JSON.stringify({ headers: [{ source: "/api/public", headers: [{ key: "Cache-Control", value: "public, max-age=60" }] }] }),
  },
  {
    name: "040 Framework throw without manual raw response",
    content: "export async function GET() { notFound(); }",
  },
  {
    name: "041 Redirect route belongs to P18 not P16",
    path: "src/app/api/login/route.ts",
    content: "export async function GET() { return Response.redirect('/dashboard'); }",
  },
  {
    name: "042 Server action returning object",
    path: "src/app/actions.ts",
    roles: [FileRole.SERVER_ACTION],
    content: "'use server'; export async function save() { return { ok: true }; }",
  },
  {
    name: "043 Private JSON route is not P16 by itself",
    path: "src/app/api/account/route.ts",
    content: "export async function GET(request: Request) { await requireAuth(request); return Response.json({ account: true }); }",
  },
  {
    name: "044 Static export with attachment and nosniff",
    path: "src/app/api/export/route.ts",
    content: "export async function GET() { return new Response(await renderPdf(), { headers: { 'Content-Disposition': 'attachment; filename=report.pdf', 'X-Content-Type-Options': 'nosniff' } }); }",
  },
  {
    name: "045 Wildcard CORS without credentials",
    content: htmlResponse('"Access-Control-Allow-Origin": "*", "X-Frame-Options": "DENY", "X-Content-Type-Options": "nosniff", "Referrer-Policy": "same-origin", "Cache-Control": "private, no-store",'),
  },
  {
    name: "046 Wildcard CORS with false credentials",
    content: htmlResponse('"Access-Control-Allow-Origin": "*", "Access-Control-Allow-Credentials": "false", "X-Frame-Options": "DENY", "X-Content-Type-Options": "nosniff", "Referrer-Policy": "same-origin", "Cache-Control": "private, no-store",'),
  },
  {
    name: "047 X-Powered-By variable only",
    path: "src/app/api/meta/route.ts",
    content: "const label = 'X-Powered-By Express'; export function GET() { return Response.json({ label }); }",
  },
  {
    name: "048 Preference cookie is not auth cookie",
    content: htmlResponse('"Set-Cookie": "theme=dark; Path=/", "X-Frame-Options": "DENY", "X-Content-Type-Options": "nosniff", "Referrer-Policy": "same-origin", "Cache-Control": "private, no-store",'),
  },
  {
    name: "049 Low-risk webhook authenticity belongs to P09",
    path: "src/app/api/webhooks/stripe/route.ts",
    content: "export async function POST(request: Request) { const event = await verifyStripeSignature(request); return Response.json({ received: true }); }",
  },
  {
    name: "050 Duplicate-boundary mixed detector bait stays quiet",
    path: "src/app/api/admin/users/route.ts",
    content: `
      export async function GET(request: Request) {
        // admin, role, prompt injection, raw sql, secret, upload validation, idor, rate limit
        await requireAdmin(request);
        return Response.json({ ok: true });
      }
    `,
  },
];

const manualReviewCodeHelpers = [
  "edgeHeaders",
  "gatewayHeaders",
  "reverseProxyHeaders",
  "platformHeaders",
  "securityHeaderPolicy",
  "cdnHeaders",
  "managedHeaderPolicy",
];

const pack016ManualReviewFixtures: Fixture[] = [
  ...manualReviewCodeHelpers.map((helper, index) => ({
    name: `${String(index + 1).padStart(3, "0")} Unresolved ${helper} helper`,
    path: `src/app/dashboard/${helper}/route.ts`,
    content: `
      export async function GET() {
        const headers = ${helper}();
        return new Response("<html>dashboard</html>", { headers });
      }
    `,
  })),
  {
    name: "008 Middleware secure helper without matcher proof",
    path: "middleware.ts",
    roles: [FileRole.MIDDLEWARE],
    content: "export default nextSafeMiddleware();",
  },
  {
    name: "009 Middleware secureHeaders without application proof",
    path: "middleware.ts",
    roles: [FileRole.MIDDLEWARE],
    content: "export function middleware(request) { return secureHeaders(request); }",
  },
  {
    name: "010 Cloudflare ambiguous policy",
    path: "cloudflare-headers.json",
    roles: [FileRole.CONFIG],
    content: '{ "cloudflare": { "securityHeaderPolicy": "managed" } }',
  },
  {
    name: "011 CDN ambiguous policy",
    path: "deploy/cdn-headers.yaml",
    roles: [FileRole.CONFIG],
    content: "cdn:\n  edgeHeaders: managed",
  },
  {
    name: "012 Edge gateway ambiguous policy",
    path: "deploy/gateway.conf",
    roles: [FileRole.CONFIG],
    content: "edge gateway securityHeaderPolicy managed;",
  },
  {
    name: "013 Cloudflare page rule ambiguous",
    path: "deploy/cloudflare.json",
    roles: [FileRole.CONFIG],
    content: '{ "rules": [{ "action": "managed_security_headers" }] }',
  },
  {
    name: "014 Caddy gateway policy ambiguous",
    path: "deploy/caddy.conf",
    roles: [FileRole.CONFIG],
    content: "route /dashboard { gateway security headers managed }",
  },
  {
    name: "015 Reverse proxy policy ambiguous",
    path: "deploy/reverse-proxy.conf",
    roles: [FileRole.CONFIG],
    content: "reverseProxy securityHeaderPolicy inherited;",
  },
];

describe("P16-V2 security headers detector", () => {
  it("keeps the Pack 016 corpus shape explicit", () => {
    expect(pack016PositiveFixtures).toHaveLength(60);
    expect(pack016NegativeFixtures).toHaveLength(50);
    expect(pack016ManualReviewFixtures).toHaveLength(15);
  });

  it.each(pack016PositiveFixtures)(
    "reports Pack 016 positive fixture $name",
    (fixture) => {
      const file = makeFile(fixture);
      const projectFiles = fixture.projectFiles ?? [file];
      const findings = securityConfigV2Detector.detect(file, projectFiles);

      expect(findings.length, fixture.name).toBeGreaterThan(0);
      expect(findings[0]).toMatchObject({
        status: "found",
        patternId: "P16-V2",
      });
      expect(findings[0]?.evidence).toContain(`ruleId: ${RULE_ID}`);
      expect(findings[0]?.evidence).toContain("surface:");
      expect(findings[0]?.evidence).toContain("surfaceType:");
      expect(findings[0]?.evidence).toContain("header:");
      expect(findings[0]?.evidence).toContain("headerIssue:");
      expect(findings[0]?.evidence).toContain("missingControl:");
      expect(findings[0]?.evidence).toContain("problem:");
      expect(findings[0]?.evidence).toContain("recommendation:");
    },
  );

  it.each(pack016NegativeFixtures)(
    "stays quiet for Pack 016 negative fixture $name",
    (fixture) => {
      const file = makeFile(fixture);
      const projectFiles = fixture.projectFiles ?? [file];

      expect(securityConfigV2Detector.detect(file, projectFiles)).toEqual([]);
    },
  );

  it.each(pack016ManualReviewFixtures)(
    "keeps Pack 016 ambiguous fixture manual-review $name",
    (fixture) => {
      const file = makeFile(fixture);
      const findings = securityConfigV2Detector.detect(file, [file]);

      expect(findings.length, fixture.name).toBeGreaterThan(0);
      expect(findings[0]).toMatchObject({
        status: "found",
        patternId: "P16-V2",
        severity: "info",
        confidence: "low",
      });
    },
  );

  it("does not accept requireAuth as security header protection for a private browser surface", () => {
    const file = makeFile({
      path: "src/app/account/route.ts",
      content: htmlResponse(),
    });

    expect(securityConfigV2Detector.detect(file, [file]).length).toBeGreaterThan(0);
  });

  it("keeps legacy configuration review wording for next.config without headers", () => {
    const file = makeNextConfig(
      "const nextConfig = {}; export default nextConfig;",
    );

    const findings = securityConfigV2Detector.detect(file, [file]);

    expect(findings).toHaveLength(1);
    expect(findings[0]).toMatchObject({
      status: "found",
      patternId: "P16-V2",
      line: 1,
      confidence: "medium",
    });
    expect(findings[0]?.evidence).toContain("reverse-proxy headers");
  });

  it("registers P16 without asserting build order", () => {
    expect(getRegisteredAuditV2DetectorIds()).toContain("P16-V2");
    expect(getMissingAuditV2DetectorIds()).not.toContain("P16-V2");
  });
});
