import { describe, expect, test } from "vitest";
import {
  analyzeMiddlewareCoverage,
  buildMiddlewareCoverageSummary,
  collectMiddlewareMatchers,
  collectMiddlewareSecuritySignals,
  findMiddlewareFile,
  inferCoverage,
  inferMiddlewareCoverageRisks,
  matcherCoversFamily,
  normalizePath,
  type MiddlewareCoverageRisk,
} from "@procli/audit/config/middleware-coverage-model";

describe("audit-v2 middleware coverage model", () => {
  test("detects missing middleware file", () => {
    const model = analyzeMiddlewareCoverage([
      {
        path: "src/app/page.tsx",
        content: "export default function Page() { return null; }",
      },
    ]);

    expect(model).toMatchObject({
      filePath: null,
      exists: false,
      coversApiRoutes: false,
      coversDashboardRoutes: false,
      coversAdminRoutes: false,
      coversAccountRoutes: false,
      coversBillingRoutes: false,
    });

    expect(model.risks).toEqual([
      expect.objectContaining({
        kind: "middleware_missing",
        severity: "warning",
        confidence: "high",
      }),
    ]);

    expect(model.summary).toMatchObject({
      matcherCount: 0,
      coveredPrivateRouteFamilyCount: 0,
      missingPrivateRouteFamilyCount: 6,
      riskCount: 1,
    });
  });

  test("finds middleware file in project root", () => {
    const file = findMiddlewareFile([
      {
        path: "middleware.ts",
        content: "export function middleware() {}",
      },
    ]);

    expect(file).toMatchObject({
      path: "middleware.ts",
    });
  });

  test("finds middleware file in src root", () => {
    const file = findMiddlewareFile([
      {
        path: "src/middleware.ts",
        content: "export function middleware() {}",
      },
    ]);

    expect(file).toMatchObject({
      path: "src/middleware.ts",
    });
  });

  test("finds Next proxy file in src root", () => {
    const file = findMiddlewareFile([
      {
        path: "src/proxy.ts",
        content: "export default function proxy() {}",
      },
    ]);

    expect(file).toMatchObject({
      path: "src/proxy.ts",
    });
  });

  test("collects matcher array", () => {
    const matchers = collectMiddlewareMatchers(`
      export const config = {
        matcher: [
          "/api/:path*",
          "/dashboard/:path*",
          "/admin/:path*",
        ],
      };
    `);

    expect(matchers).toEqual([
      expect.objectContaining({
        pattern: "/api/:path*",
      }),
      expect.objectContaining({
        pattern: "/dashboard/:path*",
      }),
      expect.objectContaining({
        pattern: "/admin/:path*",
      }),
    ]);
  });

  test("collects single matcher string", () => {
    const matchers = collectMiddlewareMatchers(`
      export const config = {
        matcher: "/dashboard/:path*",
      };
    `);

    expect(matchers).toHaveLength(1);
    expect(matchers[0]).toMatchObject({
      pattern: "/dashboard/:path*",
    });
  });

  test("dedupes duplicate matchers", () => {
    const matchers = collectMiddlewareMatchers(`
      export const config = {
        matcher: [
          "/api/:path*",
          "/api/:path*",
        ],
      };
    `);

    expect(matchers).toHaveLength(1);
    expect(matchers[0]?.pattern).toBe("/api/:path*");
  });

  test("collects security signals from middleware", () => {
    const signals = collectMiddlewareSecuritySignals(`
      import { auth } from "@clerk/nextjs/server";
      import { NextResponse } from "next/server";

      export async function middleware(request: Request) {
        const user = await auth();

        if (!user.userId) {
          return NextResponse.redirect(new URL("/login", request.url));
        }

        if (user.role !== "admin") {
          return NextResponse.json({ error: "Forbidden" }, { status: 403 });
        }

        await rateLimiter.check(user.userId);

        const origin = request.headers.get("origin");
        verifyOrigin(origin);

        const response = NextResponse.next();
        response.headers.set("Content-Security-Policy", "default-src 'self'");

        return response;
      }
    `);

    expect(signals.map((signal) => signal.kind)).toEqual(
      expect.arrayContaining([
        "auth_check",
        "role_check",
        "redirect_or_unauthorized",
        "rate_limit_check",
        "csrf_or_origin_check",
        "security_header_set",
      ]),
    );
  });

  test("infers broad matcher coverage", () => {
    const coverage = inferCoverage(
      [
        {
          pattern: "/:path*",
          line: 1,
          text: "/:path*",
        },
      ],
      "",
    );

    expect(coverage.coveredPrivateRouteFamilies).toEqual([
      "account",
      "admin",
      "api",
      "billing",
      "dashboard",
      "settings",
    ]);
    expect(coverage.missingPrivateRouteFamilies).toEqual([]);
  });

  test("infers specific matcher coverage", () => {
    const coverage = inferCoverage(
      [
        {
          pattern: "/api/:path*",
          line: 1,
          text: "/api/:path*",
        },
        {
          pattern: "/dashboard/:path*",
          line: 2,
          text: "/dashboard/:path*",
        },
      ],
      "",
    );

    expect(coverage.coveredPrivateRouteFamilies).toEqual(["api", "dashboard"]);

    expect(coverage.missingPrivateRouteFamilies).toEqual([
      "admin",
      "account",
      "settings",
      "billing",
    ]);
  });

  test("infers coverage from middleware content when matcher is absent", () => {
    const coverage = inferCoverage(
      [],
      `
        if (request.nextUrl.pathname.startsWith("/api")) {
          return requireAuth(request);
        }

        if (request.nextUrl.pathname.startsWith("/dashboard")) {
          return requireAuth(request);
        }
      `,
    );

    expect(coverage.coveredPrivateRouteFamilies).toEqual(["api", "dashboard"]);
  });

  test("matcherCoversFamily handles broad and family-specific patterns", () => {
    expect(matcherCoversFamily("/:path*", "api")).toBe(true);
    expect(matcherCoversFamily("/((?!_next).*)", "admin")).toBe(true);
    expect(matcherCoversFamily("/api/:path*", "api")).toBe(true);
    expect(matcherCoversFamily("/dashboard/:path*", "dashboard")).toBe(true);
    expect(matcherCoversFamily("/dashboard/:path*", "api")).toBe(false);
  });

  test("detects matcher missing", () => {
    const risks = inferMiddlewareCoverageRisks({
      content: `
        export function middleware() {
          return NextResponse.next();
        }
      `,
      matchers: [],
      signals: [],
      coverage: {
        coveredPrivateRouteFamilies: [],
        missingPrivateRouteFamilies: [
          "api",
          "dashboard",
          "admin",
          "account",
          "settings",
          "billing",
        ],
      },
    });

    expect(risks.map((risk) => risk.kind)).toEqual(
      expect.arrayContaining([
        "matcher_missing",
        "matcher_excludes_api",
        "matcher_excludes_private_routes",
        "auth_signal_missing",
        "security_headers_missing",
      ]),
    );
  });

  test("detects matcher excluding API routes", () => {
    const risks = inferMiddlewareCoverageRisks({
      content: `
        export const config = {
          matcher: ["/dashboard/:path*"],
        };
      `,
      matchers: [
        {
          pattern: "/dashboard/:path*",
          line: 3,
          text: "/dashboard/:path*",
        },
      ],
      signals: [
        {
          kind: "auth_check",
          line: 1,
          text: "auth",
          confidence: "high",
        },
      ],
      coverage: {
        coveredPrivateRouteFamilies: ["dashboard"],
        missingPrivateRouteFamilies: [
          "api",
          "admin",
          "account",
          "settings",
          "billing",
        ],
      },
    });

    expect(risks).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          kind: "matcher_excludes_api",
          severity: "high",
          confidence: "medium",
        }),
      ]),
    );
  });

  test("detects auth signal missing", () => {
    const risks = inferMiddlewareCoverageRisks({
      content: `
        export const config = {
          matcher: ["/:path*"],
        };
      `,
      matchers: [
        {
          pattern: "/:path*",
          line: 3,
          text: "/:path*",
        },
      ],
      signals: [],
      coverage: {
        coveredPrivateRouteFamilies: [
          "api",
          "dashboard",
          "admin",
          "account",
          "settings",
          "billing",
        ],
        missingPrivateRouteFamilies: [],
      },
    });

    expect(risks).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          kind: "auth_signal_missing",
          severity: "high",
          confidence: "medium",
        }),
      ]),
    );
  });

  test("detects unsafe public allowlist", () => {
    const risks = inferMiddlewareCoverageRisks({
      content: `
        export function middleware(request: Request) {
          if (request.nextUrl.pathname.startsWith("/")) {
            return NextResponse.next();
          }

          return requireAuth(request);
        }
      `,
      matchers: [
        {
          pattern: "/:path*",
          line: 1,
          text: "/:path*",
        },
      ],
      signals: [
        {
          kind: "auth_check",
          line: 6,
          text: "requireAuth",
          confidence: "high",
        },
        {
          kind: "public_route_allowlist",
          line: 3,
          text: "pathname.startsWith",
          confidence: "medium",
        },
      ],
      coverage: {
        coveredPrivateRouteFamilies: [
          "api",
          "dashboard",
          "admin",
          "account",
          "settings",
          "billing",
        ],
        missingPrivateRouteFamilies: [],
      },
    });

    expect(risks).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          kind: "unsafe_public_allowlist",
          severity: "high",
          confidence: "medium",
        }),
      ]),
    );
  });

  test("detects API coverage without CSRF or origin check", () => {
    const risks = inferMiddlewareCoverageRisks({
      content: `
        export function middleware(request: Request) {
          return requireAuth(request);
        }
      `,
      matchers: [
        {
          pattern: "/api/:path*",
          line: 1,
          text: "/api/:path*",
        },
      ],
      signals: [
        {
          kind: "auth_check",
          line: 3,
          text: "requireAuth",
          confidence: "high",
        },
      ],
      coverage: {
        coveredPrivateRouteFamilies: ["api"],
        missingPrivateRouteFamilies: [
          "dashboard",
          "admin",
          "account",
          "settings",
          "billing",
        ],
      },
    });

    expect(risks).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          kind: "csrf_or_origin_missing_for_api",
          severity: "warning",
          confidence: "medium",
        }),
      ]),
    );
  });

  test("does not flag fully covered secure middleware except optional limitations", () => {
    const model = analyzeMiddlewareCoverage([
      {
        path: "middleware.ts",
        content: `
          import { NextResponse } from "next/server";
          import { auth } from "@clerk/nextjs/server";

          export async function middleware(request: Request) {
            const user = await auth();

            if (!user.userId) {
              return NextResponse.redirect(new URL("/login", request.url));
            }

            const origin = request.headers.get("origin");
            checkOrigin(origin);

            const response = NextResponse.next();
            response.headers.set("Content-Security-Policy", "default-src 'self'");
            response.headers.set("X-Frame-Options", "DENY");

            return response;
          }

          export const config = {
            matcher: [
              "/api/:path*",
              "/dashboard/:path*",
              "/admin/:path*",
              "/account/:path*",
              "/settings/:path*",
              "/billing/:path*",
            ],
          };
        `,
      },
    ]);

    expect(model.exists).toBe(true);
    expect(model.coveredPrivateRouteFamilies).toEqual([
      "account",
      "admin",
      "api",
      "billing",
      "dashboard",
      "settings",
    ]);
    expect(model.missingPrivateRouteFamilies).toEqual([]);

    expect(model.risks.filter((risk) => risk.severity === "high")).toEqual([]);
    expect(model.risks.filter((risk) => risk.severity === "critical")).toEqual(
      [],
    );
  });

  test("builds full model for narrow unsafe middleware", () => {
    const model = analyzeMiddlewareCoverage([
      {
        path: "src/middleware.ts",
        content: `
          import { NextResponse } from "next/server";

          export function middleware(request: Request) {
            if (request.nextUrl.pathname.startsWith("/")) {
              return NextResponse.next();
            }

            return NextResponse.next();
          }

          export const config = {
            matcher: ["/dashboard/:path*"],
          };
        `,
      },
    ]);

    expect(model).toMatchObject({
      filePath: "src/middleware.ts",
      exists: true,
      coversApiRoutes: false,
      coversDashboardRoutes: true,
      coversAdminRoutes: false,
      coversAccountRoutes: false,
      coversBillingRoutes: false,
    });

    expect(model.risks.map((risk) => risk.kind)).toEqual(
      expect.arrayContaining([
        "matcher_too_narrow",
        "matcher_excludes_api",
        "matcher_excludes_private_routes",
        "auth_signal_missing",
        "unsafe_public_allowlist",
        "security_headers_missing",
      ]),
    );

    expect(model.summary.riskCount).toBe(model.risks.length);
    expect(model.summary.highRiskCount).toBeGreaterThanOrEqual(2);
  });

  test("builds middleware coverage summary", () => {
    const risks: MiddlewareCoverageRisk[] = [
      {
        kind: "auth_signal_missing",
        severity: "high",
        confidence: "medium",
        line: 1,
        text: "x",
        reason: "x",
      },
      {
        kind: "matcher_too_narrow",
        severity: "warning",
        confidence: "medium",
        line: 2,
        text: "x",
        reason: "x",
      },
      {
        kind: "security_headers_missing",
        severity: "info",
        confidence: "medium",
        line: 3,
        text: "x",
        reason: "x",
      },
    ];

    expect(
      buildMiddlewareCoverageSummary({
        matchers: [
          {
            pattern: "/api/:path*",
            line: 1,
            text: "/api/:path*",
          },
        ],
        coveredPrivateRouteFamilies: ["api"],
        missingPrivateRouteFamilies: [
          "dashboard",
          "admin",
          "account",
          "settings",
          "billing",
        ],
        signals: [
          {
            kind: "auth_check",
            line: 1,
            text: "auth",
            confidence: "high",
          },
        ],
        risks,
      }),
    ).toEqual({
      matcherCount: 1,
      coveredPrivateRouteFamilyCount: 1,
      missingPrivateRouteFamilyCount: 5,
      signalCount: 1,
      riskCount: 3,
      criticalRiskCount: 0,
      highRiskCount: 1,
      warningRiskCount: 1,
      infoRiskCount: 1,
    });
  });

  test("normalizes paths", () => {
    expect(normalizePath("./src\\middleware.ts")).toBe("src/middleware.ts");
    expect(normalizePath("/middleware.ts")).toBe("middleware.ts");
  });
});
