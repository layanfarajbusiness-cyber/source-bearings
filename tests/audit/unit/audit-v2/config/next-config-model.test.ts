import { describe, expect, test } from "vitest";
import {
  analyzeNextConfig,
  buildNextConfigSummary,
  collectNextHeadersRules,
  collectSecurityHeadersFromHeaderArray,
  getConfiguredSecurityHeaders,
  getMissingSecurityHeaders,
  hasHeadersFunction,
  inferBuildConfigRisks,
  inferCspRisks,
  inferHeaderRisks,
  inferImageConfigRisks,
  inferServerActionRisks,
  isNextConfigFile,
  normalizeHeaderKey,
  normalizePath,
  type NextConfigSecurityRisk,
} from "@procli/audit/config/next-config-model";

describe("audit-v2 Next config model", () => {
  test("detects missing headers function", () => {
    const model = analyzeNextConfig({
      path: "next.config.ts",
      content: `
        const nextConfig = {
          reactStrictMode: true,
        };

        export default nextConfig;
      `,
    });

    expect(model).toMatchObject({
      filePath: "next.config.ts",
      hasHeadersFunction: false,
      configuredSecurityHeaders: [],
      missingSecurityHeaders: [
        "content-security-policy",
        "x-frame-options",
        "x-content-type-options",
        "referrer-policy",
        "permissions-policy",
      ],
    });

    expect(model.risks).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          kind: "missing_headers_function",
          severity: "high",
          confidence: "high",
        }),
      ]),
    );
  });

  test("collects headers from async headers function", () => {
    const rules = collectNextHeadersRules(`
      const nextConfig = {
        async headers() {
          return [
            {
              source: "/:path*",
              headers: [
                {
                  key: "Content-Security-Policy",
                  value: "default-src 'self'; object-src 'none'; frame-ancestors 'none';",
                },
                {
                  key: "X-Frame-Options",
                  value: "DENY",
                },
              ],
            },
          ];
        },
      };

      export default nextConfig;
    `);

    expect(rules).toHaveLength(1);
    expect(rules[0]).toMatchObject({
      source: "/:path*",
    });

    expect(rules[0]?.headers).toEqual([
      {
        key: "Content-Security-Policy",
        value: "default-src 'self'; object-src 'none'; frame-ancestors 'none';",
      },
      {
        key: "X-Frame-Options",
        value: "DENY",
      },
    ]);
  });

  test("collects headers from arrow headers config", () => {
    const rules = collectNextHeadersRules(`
      const nextConfig = {
        headers: async () => [
          {
            source: "/:path*",
            headers: [
              {
                key: "Referrer-Policy",
                value: "strict-origin-when-cross-origin",
              },
            ],
          },
        ],
      };
    `);

    expect(rules).toHaveLength(1);
    expect(rules[0]?.headers).toEqual([
      {
        key: "Referrer-Policy",
        value: "strict-origin-when-cross-origin",
      },
    ]);
  });

  test("collects security headers from raw header array", () => {
    const headers = collectSecurityHeadersFromHeaderArray(`
      {
        key: "Content-Security-Policy",
        value: "default-src 'self'",
      },
      {
        key: "X-Content-Type-Options",
        value: "nosniff",
      },
      {
        key: "X-Content-Type-Options",
        value: "nosniff",
      }
    `);

    expect(headers).toEqual([
      {
        key: "Content-Security-Policy",
        value: "default-src 'self'",
      },
      {
        key: "X-Content-Type-Options",
        value: "nosniff",
      },
    ]);
  });

  test("gets configured and missing security headers", () => {
    const rules = [
      {
        source: "/:path*",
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
    ];

    const configured = getConfiguredSecurityHeaders(rules);
    const missing = getMissingSecurityHeaders(configured);

    expect(configured).toEqual([
      "content-security-policy",
      "x-content-type-options",
      "x-frame-options",
    ]);

    expect(missing).toEqual(["referrer-policy", "permissions-policy"]);
  });

  test("does not flag secure complete security headers", () => {
    const model = analyzeNextConfig({
      path: "next.config.ts",
      content: `
        const nextConfig = {
          async headers() {
            return [
              {
                source: "/:path*",
                headers: [
                  { key: "Content-Security-Policy", value: "default-src 'self'; object-src 'none'; frame-ancestors 'none'; base-uri 'self';" },
                  { key: "X-Frame-Options", value: "DENY" },
                  { key: "X-Content-Type-Options", value: "nosniff" },
                  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
                  { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
                ],
              },
            ];
          },
        };

        export default nextConfig;
      `,
    });

    expect(model.hasHeadersFunction).toBe(true);
    expect(model.missingSecurityHeaders).toEqual([]);
    expect(model.risks).toEqual([]);
    expect(model.summary).toMatchObject({
      configuredHeaderCount: 5,
      missingHeaderCount: 0,
      riskCount: 0,
    });
  });

  test("detects missing individual security headers", () => {
    const risks = inferHeaderRisks({
      content: `
        const nextConfig = {
          async headers() {
            return [
              {
                source: "/:path*",
                headers: [
                  { key: "X-Frame-Options", value: "DENY" },
                ],
              },
            ];
          },
        };
      `,
      headersRules: [
        {
          source: "/:path*",
          line: 4,
          text: "rule",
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

  test("detects unsafe CSP tokens", () => {
    const risks = inferCspRisks(
      {
        key: "Content-Security-Policy",
        value:
          "default-src *; script-src 'self' 'unsafe-inline' 'unsafe-eval' http: data:",
      },
      5,
    );

    expect(risks).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          kind: "unsafe_csp",
          severity: "high",
          confidence: "high",
          line: 5,
        }),
      ]),
    );

    expect(risks[0]?.reason).toContain("unsafe");
  });

  test("detects CSP missing default-src", () => {
    const risks = inferCspRisks(
      {
        key: "Content-Security-Policy",
        value: "script-src 'self'; object-src 'none';",
      },
      3,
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

  test("detects powered-by header exposure", () => {
    const model = analyzeNextConfig({
      path: "next.config.ts",
      content: `
        const nextConfig = {
          async headers() {
            return [
              {
                source: "/:path*",
                headers: [
                  { key: "Content-Security-Policy", value: "default-src 'self'" },
                  { key: "X-Frame-Options", value: "DENY" },
                  { key: "X-Content-Type-Options", value: "nosniff" },
                  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
                  { key: "Permissions-Policy", value: "camera=()" },
                  { key: "X-Powered-By", value: "Next.js" },
                ],
              },
            ];
          },
        };
      `,
    });

    expect(model.risks).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          kind: "dangerous_powered_by_header",
          severity: "info",
          confidence: "medium",
        }),
      ]),
    );
  });

  test("detects TypeScript build errors ignored", () => {
    const risks = inferBuildConfigRisks(`
      const nextConfig = {
        typescript: {
          ignoreBuildErrors: true,
        },
      };
    `);

    expect(risks).toHaveLength(1);
    expect(risks[0]).toMatchObject({
      kind: "typescript_errors_ignored",
      severity: "high",
      confidence: "high",
    });
  });

  test("detects ESLint build errors ignored", () => {
    const risks = inferBuildConfigRisks(`
      const nextConfig = {
        eslint: {
          ignoreDuringBuilds: true,
        },
      };
    `);

    expect(risks).toHaveLength(1);
    expect(risks[0]).toMatchObject({
      kind: "eslint_ignored_during_build",
      severity: "warning",
      confidence: "high",
    });
  });

  test("detects permissive image config", () => {
    const risks = inferImageConfigRisks(`
      const nextConfig = {
        images: {
          dangerouslyAllowSVG: true,
          remotePatterns: [
            {
              protocol: "https",
              hostname: "**",
            },
          ],
        },
      };
    `);

    expect(risks.map((risk) => risk.kind)).toEqual([
      "dangerous_image_remote_pattern",
      "dangerous_image_remote_pattern",
    ]);
  });

  test("detects server actions body size too large", () => {
    const risks = inferServerActionRisks(`
      const nextConfig = {
        experimental: {
          serverActions: {
            bodySizeLimit: "25mb",
            allowedOrigins: ["https://example.com"],
          },
        },
      };
    `);

    expect(risks).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          kind: "server_actions_body_size_too_large",
          severity: "warning",
          confidence: "high",
        }),
      ]),
    );
  });

  test("detects server actions without allowed origins", () => {
    const risks = inferServerActionRisks(`
      const nextConfig = {
        experimental: {
          serverActions: {
            bodySizeLimit: "2mb",
          },
        },
      };
    `);

    expect(risks).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          kind: "experimental_server_actions_without_controls",
          severity: "warning",
          confidence: "medium",
        }),
      ]),
    );
  });

  test("builds full risk model for unsafe config", () => {
    const model = analyzeNextConfig({
      path: "./next.config.mjs",
      content: `
        const nextConfig = {
          async headers() {
            return [
              {
                source: "/:path*",
                headers: [
                  { key: "Content-Security-Policy", value: "script-src 'self' 'unsafe-eval'" },
                  { key: "X-Powered-By", value: "Next.js" },
                ],
              },
            ];
          },
          typescript: {
            ignoreBuildErrors: true,
          },
          eslint: {
            ignoreDuringBuilds: true,
          },
          images: {
            dangerouslyAllowSVG: true,
          },
          experimental: {
            serverActions: {
              bodySizeLimit: "10mb",
            },
          },
        };

        export default nextConfig;
      `,
    });

    expect(model.filePath).toBe("next.config.mjs");
    expect(model.hasHeadersFunction).toBe(true);

    expect(model.risks.map((risk) => risk.kind)).toEqual(
      expect.arrayContaining([
        "missing_security_header",
        "unsafe_csp",
        "typescript_errors_ignored",
        "eslint_ignored_during_build",
        "dangerous_image_remote_pattern",
        "server_actions_body_size_too_large",
        "experimental_server_actions_without_controls",
        "dangerous_powered_by_header",
      ]),
    );

    expect(model.summary.riskCount).toBe(model.risks.length);
    expect(model.summary.highRiskCount).toBeGreaterThanOrEqual(2);
  });

  test("builds Next config summary", () => {
    const risks: NextConfigSecurityRisk[] = [
      {
        kind: "typescript_errors_ignored",
        severity: "high",
        confidence: "high",
        line: 1,
        text: "x",
        reason: "x",
      },
      {
        kind: "unsafe_csp",
        severity: "warning",
        confidence: "high",
        line: 2,
        text: "x",
        reason: "x",
      },
      {
        kind: "dangerous_powered_by_header",
        severity: "info",
        confidence: "medium",
        line: 3,
        text: "x",
        reason: "x",
      },
    ];

    expect(
      buildNextConfigSummary({
        configuredSecurityHeaders: ["content-security-policy"],
        missingSecurityHeaders: ["x-frame-options"],
        risks,
      }),
    ).toEqual({
      configuredHeaderCount: 1,
      missingHeaderCount: 1,
      riskCount: 3,
      criticalRiskCount: 0,
      highRiskCount: 1,
      warningRiskCount: 1,
      infoRiskCount: 1,
    });
  });

  test("detects headers function presence", () => {
    expect(
      hasHeadersFunction(`
        const nextConfig = {
          async headers() {
            return [];
          },
        };
      `),
    ).toBe(true);

    expect(
      hasHeadersFunction(`
        const nextConfig = {
          images: {},
        };
      `),
    ).toBe(false);
  });

  test("identifies Next config file names", () => {
    expect(isNextConfigFile("next.config.js")).toBe(true);
    expect(isNextConfigFile("next.config.mjs")).toBe(true);
    expect(isNextConfigFile("next.config.ts")).toBe(true);
    expect(isNextConfigFile("next.config.cjs")).toBe(true);
    expect(isNextConfigFile("src/next.config.ts")).toBe(true);
    expect(isNextConfigFile("vercel.json")).toBe(false);
  });

  test("normalizes header keys and paths", () => {
    expect(normalizeHeaderKey(" Content-Security-Policy ")).toBe(
      "content-security-policy",
    );

    expect(normalizePath("./next.config.ts")).toBe("next.config.ts");
    expect(normalizePath("/next.config.ts")).toBe("next.config.ts");
    expect(normalizePath("src\\next.config.ts")).toBe("src/next.config.ts");
  });
});
