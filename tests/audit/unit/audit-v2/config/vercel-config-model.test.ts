import { describe, expect, test } from "vitest";
import {
  analyzeVercelConfig,
  buildVercelConfigSummary,
  collectVercelHeaderRules,
  collectVercelRedirectRules,
  collectVercelRewriteRules,
  getConfiguredSecurityHeaders,
  getMissingSecurityHeaders,
  inferCspRisks,
  inferEnvRisks,
  inferFunctionRisks,
  inferHeaderRisks,
  inferRedirectRisks,
  inferRewriteRisks,
  isVercelConfigFile,
  normalizeHeaderKey,
  normalizePath,
  type VercelConfigRisk,
} from "@procli/audit/config/vercel-config-model";

describe("audit-v2 Vercel config model", () => {
  test("collects header rules from vercel.json", () => {
    const raw = JSON.stringify(
      {
        headers: [
          {
            source: "/(.*)",
            headers: [
              {
                key: "Content-Security-Policy",
                value: "default-src 'self'; object-src 'none'",
              },
              {
                key: "X-Frame-Options",
                value: "DENY",
              },
            ],
          },
        ],
      },
      null,
      2,
    );

    const parsed = JSON.parse(raw);
    const rules = collectVercelHeaderRules(parsed, raw);

    expect(rules).toHaveLength(1);
    expect(rules[0]).toMatchObject({
      source: "/(.*)",
      headers: [
        {
          key: "Content-Security-Policy",
          value: "default-src 'self'; object-src 'none'",
        },
        {
          key: "X-Frame-Options",
          value: "DENY",
        },
      ],
    });
  });

  test("collects redirect rules", () => {
    const raw = JSON.stringify(
      {
        redirects: [
          {
            source: "/old/:path*",
            destination: "https://example.com/:path*",
            permanent: false,
          },
        ],
      },
      null,
      2,
    );

    const redirects = collectVercelRedirectRules(JSON.parse(raw), raw);

    expect(redirects).toHaveLength(1);
    expect(redirects[0]).toMatchObject({
      source: "/old/:path*",
      destination: "https://example.com/:path*",
      permanent: false,
    });
  });

  test("collects rewrite rules", () => {
    const raw = JSON.stringify(
      {
        rewrites: [
          {
            source: "/api/proxy/:path*",
            destination: "https://backend.example.com/:path*",
          },
        ],
      },
      null,
      2,
    );

    const rewrites = collectVercelRewriteRules(JSON.parse(raw), raw);

    expect(rewrites).toHaveLength(1);
    expect(rewrites[0]).toMatchObject({
      source: "/api/proxy/:path*",
      destination: "https://backend.example.com/:path*",
    });
  });

  test("gets configured and missing security headers", () => {
    const configured = getConfiguredSecurityHeaders([
      {
        source: "/(.*)",
        line: 1,
        text: "headers",
        headers: [
          {
            key: "Content-Security-Policy",
            value: "default-src 'self'",
          },
          {
            key: "X-Frame-Options",
            value: "DENY",
          },
          {
            key: "X-Content-Type-Options",
            value: "nosniff",
          },
        ],
      },
    ]);

    expect(configured).toEqual([
      "content-security-policy",
      "x-content-type-options",
      "x-frame-options",
    ]);

    expect(getMissingSecurityHeaders(configured)).toEqual([
      "referrer-policy",
      "permissions-policy",
    ]);
  });

  test("does not flag complete secure header set", () => {
    const model = analyzeVercelConfig({
      path: "vercel.json",
      content: JSON.stringify(
        {
          headers: [
            {
              source: "/(.*)",
              headers: [
                {
                  key: "Content-Security-Policy",
                  value:
                    "default-src 'self'; object-src 'none'; frame-ancestors 'none'; base-uri 'self'",
                },
                {
                  key: "X-Frame-Options",
                  value: "DENY",
                },
                {
                  key: "X-Content-Type-Options",
                  value: "nosniff",
                },
                {
                  key: "Referrer-Policy",
                  value: "strict-origin-when-cross-origin",
                },
                {
                  key: "Permissions-Policy",
                  value: "camera=(), microphone=(), geolocation=()",
                },
              ],
            },
          ],
        },
        null,
        2,
      ),
    });

    expect(model.configuredSecurityHeaders).toEqual([
      "content-security-policy",
      "permissions-policy",
      "referrer-policy",
      "x-content-type-options",
      "x-frame-options",
    ]);

    expect(model.missingSecurityHeaders).toEqual([]);
    expect(model.risks).toEqual([]);
    expect(model.summary).toMatchObject({
      headerRuleCount: 1,
      configuredHeaderCount: 5,
      missingHeaderCount: 0,
      riskCount: 0,
    });
  });

  test("detects missing security headers", () => {
    const risks = inferHeaderRisks({
      headers: [
        {
          source: "/(.*)",
          line: 3,
          text: "headers",
          headers: [
            {
              key: "X-Frame-Options",
              value: "DENY",
            },
          ],
        },
      ],
      configuredSecurityHeaders: ["x-frame-options"],
      missingSecurityHeaders: [
        "content-security-policy",
        "x-content-type-options",
        "referrer-policy",
        "permissions-policy",
      ],
    });

    expect(risks.map((risk) => risk.kind)).toEqual(
      expect.arrayContaining(["missing_security_header"]),
    );

    expect(
      risks.find((risk) => risk.headerKey === "content-security-policy"),
    ).toMatchObject({
      severity: "high",
      confidence: "high",
    });

    expect(
      risks.find((risk) => risk.headerKey === "referrer-policy"),
    ).toMatchObject({
      severity: "warning",
      confidence: "high",
    });
  });

  test("detects unsafe CSP", () => {
    const risks = inferCspRisks(
      {
        key: "Content-Security-Policy",
        value:
          "default-src *; script-src 'self' 'unsafe-inline' 'unsafe-eval' http: data:",
      },
      8,
    );

    expect(risks).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          kind: "unsafe_csp",
          severity: "high",
          confidence: "high",
          line: 8,
        }),
      ]),
    );

    expect(risks[0]?.reason).toContain("unsafe");
  });

  test("detects CSP missing default-src", () => {
    const risks = inferCspRisks(
      {
        key: "Content-Security-Policy",
        value: "script-src 'self'; object-src 'none'",
      },
      4,
    );

    expect(risks).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          kind: "unsafe_csp",
          severity: "warning",
          confidence: "medium",
          reason: expect.stringContaining("default-src"),
        }),
      ]),
    );
  });

  test("detects overbroad CORS", () => {
    const risks = inferHeaderRisks({
      headers: [
        {
          source: "/api/(.*)",
          line: 4,
          text: "api headers",
          headers: [
            {
              key: "Access-Control-Allow-Origin",
              value: "*",
            },
          ],
        },
      ],
      configuredSecurityHeaders: [],
      missingSecurityHeaders: [],
    });

    expect(risks).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          kind: "overbroad_cors",
          severity: "warning",
          confidence: "high",
        }),
      ]),
    );
  });

  test("detects powered-by header exposure", () => {
    const risks = inferHeaderRisks({
      headers: [
        {
          source: "/(.*)",
          line: 4,
          text: "headers",
          headers: [
            {
              key: "X-Powered-By",
              value: "Next.js",
            },
          ],
        },
      ],
      configuredSecurityHeaders: [],
      missingSecurityHeaders: [],
    });

    expect(risks).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          kind: "dangerous_powered_by_header",
          severity: "info",
          confidence: "medium",
        }),
      ]),
    );
  });

  test("detects API header rule with incomplete security headers", () => {
    const risks = inferHeaderRisks({
      headers: [
        {
          source: "/api/(.*)",
          line: 3,
          text: "api headers",
          headers: [
            {
              key: "X-Content-Type-Options",
              value: "nosniff",
            },
          ],
        },
      ],
      configuredSecurityHeaders: ["x-content-type-options"],
      missingSecurityHeaders: [],
    });

    expect(risks).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          kind: "public_api_without_headers",
          severity: "warning",
          confidence: "medium",
        }),
      ]),
    );
  });

  test("detects unsafe external redirect", () => {
    const risks = inferRedirectRisks([
      {
        source: "/go/:path*",
        destination: "https://external.example.com/:path*",
        permanent: false,
        line: 4,
        text: JSON.stringify({
          source: "/go/:path*",
          destination: "https://external.example.com/:path*",
        }),
      },
    ]);

    expect(risks.map((risk) => risk.kind)).toEqual([
      "unsafe_redirect",
      "unsafe_redirect",
    ]);

    expect(risks.some((risk) => risk.severity === "high")).toBe(true);
  });

  test("detects external rewrite", () => {
    const risks = inferRewriteRisks([
      {
        source: "/api/proxy/:path*",
        destination: "https://backend.example.com/:path*",
        line: 5,
        text: JSON.stringify({
          source: "/api/proxy/:path*",
          destination: "https://backend.example.com/:path*",
        }),
      },
    ]);

    expect(risks.map((risk) => risk.kind)).toEqual([
      "external_rewrite",
      "external_rewrite",
    ]);

    expect(risks.some((risk) => risk.severity === "high")).toBe(true);
  });

  test("detects sensitive env values in vercel config", () => {
    const raw = JSON.stringify(
      {
        env: {
          NEXT_PUBLIC_SUPABASE_SERVICE_ROLE_KEY: "bad",
          DATABASE_URL: "postgres://example",
        },
      },
      null,
      2,
    );

    const risks = inferEnvRisks(JSON.parse(raw), raw);

    expect(risks).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          kind: "sensitive_env_exposed",
          severity: "critical",
          confidence: "high",
          text: expect.stringContaining(
            "NEXT_PUBLIC_SUPABASE_SERVICE_ROLE_KEY",
          ),
        }),
        expect.objectContaining({
          kind: "sensitive_env_exposed",
          severity: "high",
          confidence: "high",
          text: expect.stringContaining("DATABASE_URL"),
        }),
      ]),
    );
  });

  test("detects sensitive build env values", () => {
    const raw = JSON.stringify(
      {
        build: {
          env: {
            STRIPE_SECRET_KEY: "sk_test_fake",
          },
        },
      },
      null,
      2,
    );

    const risks = inferEnvRisks(JSON.parse(raw), raw);

    expect(risks).toHaveLength(1);
    expect(risks[0]).toMatchObject({
      kind: "sensitive_env_exposed",
      severity: "high",
      confidence: "high",
    });
  });

  test("detects function timeout too high", () => {
    const raw = JSON.stringify(
      {
        functions: {
          "api/ai/route.ts": {
            maxDuration: 120,
          },
        },
      },
      null,
      2,
    );

    const risks = inferFunctionRisks(JSON.parse(raw), raw);

    expect(risks).toHaveLength(1);
    expect(risks[0]).toMatchObject({
      kind: "function_timeout_too_high",
      severity: "warning",
      confidence: "high",
    });
  });

  test("builds full risk model for unsafe vercel config", () => {
    const model = analyzeVercelConfig({
      path: "./vercel.json",
      content: JSON.stringify(
        {
          headers: [
            {
              source: "/api/(.*)",
              headers: [
                {
                  key: "Content-Security-Policy",
                  value: "script-src 'self' 'unsafe-eval'",
                },
                {
                  key: "Access-Control-Allow-Origin",
                  value: "*",
                },
                {
                  key: "X-Powered-By",
                  value: "Vercel",
                },
              ],
            },
          ],
          redirects: [
            {
              source: "/go/:path*",
              destination: "https://evil.example.com/:path*",
              permanent: false,
            },
          ],
          rewrites: [
            {
              source: "/api/proxy/:path*",
              destination: "https://backend.example.com/:path*",
            },
          ],
          env: {
            NEXT_PUBLIC_SUPABASE_SERVICE_ROLE_KEY: "bad",
          },
          functions: {
            "api/ai/route.ts": {
              maxDuration: 120,
            },
          },
        },
        null,
        2,
      ),
    });

    expect(model.filePath).toBe("vercel.json");

    expect(model.risks.map((risk) => risk.kind)).toEqual(
      expect.arrayContaining([
        "missing_security_header",
        "unsafe_csp",
        "overbroad_cors",
        "dangerous_powered_by_header",
        "unsafe_redirect",
        "external_rewrite",
        "sensitive_env_exposed",
        "function_timeout_too_high",
        "public_api_without_headers",
      ]),
    );

    expect(model.summary.riskCount).toBe(model.risks.length);
    expect(model.summary.criticalRiskCount).toBeGreaterThanOrEqual(1);
    expect(model.summary.highRiskCount).toBeGreaterThanOrEqual(2);
  });

  test("handles invalid vercel json", () => {
    const model = analyzeVercelConfig({
      path: "vercel.json",
      content: "{bad-json",
    });

    expect(model.filePath).toBe("vercel.json");
    expect(model.headers).toEqual([]);
    expect(model.redirects).toEqual([]);
    expect(model.rewrites).toEqual([]);

    expect(model.risks).toEqual([
      expect.objectContaining({
        kind: "missing_security_header",
        severity: "high",
        confidence: "low",
      }),
    ]);
  });

  test("builds Vercel config summary", () => {
    const risks: VercelConfigRisk[] = [
      {
        kind: "sensitive_env_exposed",
        severity: "critical",
        confidence: "high",
        line: 1,
        text: "x",
        reason: "x",
      },
      {
        kind: "unsafe_redirect",
        severity: "high",
        confidence: "medium",
        line: 2,
        text: "x",
        reason: "x",
      },
      {
        kind: "unsafe_csp",
        severity: "warning",
        confidence: "high",
        line: 3,
        text: "x",
        reason: "x",
      },
      {
        kind: "dangerous_powered_by_header",
        severity: "info",
        confidence: "medium",
        line: 4,
        text: "x",
        reason: "x",
      },
    ];

    expect(
      buildVercelConfigSummary({
        headers: [
          {
            source: "/(.*)",
            headers: [],
            line: 1,
            text: "headers",
          },
        ],
        redirects: [
          {
            source: "/old",
            destination: "/new",
            line: 2,
            text: "redirect",
          },
        ],
        rewrites: [
          {
            source: "/api",
            destination: "/api/internal",
            line: 3,
            text: "rewrite",
          },
        ],
        configuredSecurityHeaders: ["content-security-policy"],
        missingSecurityHeaders: ["x-frame-options"],
        risks,
      }),
    ).toEqual({
      headerRuleCount: 1,
      redirectRuleCount: 1,
      rewriteRuleCount: 1,
      configuredHeaderCount: 1,
      missingHeaderCount: 1,
      riskCount: 4,
      criticalRiskCount: 1,
      highRiskCount: 1,
      warningRiskCount: 1,
      infoRiskCount: 1,
    });
  });

  test("identifies vercel config file", () => {
    expect(isVercelConfigFile("vercel.json")).toBe(true);
    expect(isVercelConfigFile("./vercel.json")).toBe(true);
    expect(isVercelConfigFile("/vercel.json")).toBe(true);
    expect(isVercelConfigFile("next.config.ts")).toBe(false);
  });

  test("normalizes header key and path", () => {
    expect(normalizeHeaderKey(" Content-Security-Policy ")).toBe(
      "content-security-policy",
    );

    expect(normalizePath("./vercel.json")).toBe("vercel.json");
    expect(normalizePath("/vercel.json")).toBe("vercel.json");
    expect(normalizePath("config\\vercel.json")).toBe("config/vercel.json");
  });
});
