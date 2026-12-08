import { describe, expect, test } from "vitest";
import {
  buildRouteProbeRequest,
  buildRouteProbeRunReport,
  buildRouteProbeRunSummary,
  createSkippedProbeResult,
  evaluateExpectedOutcome,
  evaluateRouteProbeResponse,
  shouldSkipProbeInProduction,
  type RouteProbeResult,
  type RouteProbeResponseLike,
} from "@procli/audit/runtime/route-probe-model";
import type {
  RuntimeProbePlan,
  RuntimeProbePlanItem,
} from "@procli/audit/runtime/runtime-probe-plan";

describe("audit-v2 route probe model", () => {
  test("builds GET probe request", () => {
    const request = buildRouteProbeRequest(
      "http://localhost:3000",
      makeProbe({
        method: "GET",
        path: "/dashboard",
      }),
    );

    expect(request).toEqual({
      method: "GET",
      url: "http://localhost:3000/dashboard",
      headers: {},
      body: undefined,
    });
  });

  test("builds JSON probe request with default content-type", () => {
    const request = buildRouteProbeRequest(
      "http://localhost:3000/",
      makeProbe({
        method: "POST",
        path: "/api/users",
        request: {
          body: {
            role: "admin",
          },
        },
      }),
    );

    expect(request).toEqual({
      method: "POST",
      url: "http://localhost:3000/api/users",
      headers: {
        "content-type": "application/json",
      },
      body: {
        role: "admin",
      },
    });
  });

  test("preserves custom request headers", () => {
    const request = buildRouteProbeRequest(
      "http://localhost:3000",
      makeProbe({
        method: "OPTIONS",
        path: "/api/probe",
        request: {
          headers: {
            origin: "https://attacker.example",
            "access-control-request-method": "POST",
          },
        },
      }),
    );

    expect(request.headers).toEqual({
      origin: "https://attacker.example",
      "access-control-request-method": "POST",
    });
  });

  test("does not overwrite existing content-type header", () => {
    const request = buildRouteProbeRequest(
      "http://localhost:3000",
      makeProbe({
        method: "POST",
        path: "/api/users",
        request: {
          headers: {
            "Content-Type": "text/plain",
          },
          body: "bad input",
        },
      }),
    );

    expect(request.headers).toEqual({
      "Content-Type": "text/plain",
    });
  });

  test("passes 401_or_403 when response is 401", () => {
    const result = evaluateRouteProbeResponse(
      makeProbe({
        expectedOutcome: "401_or_403",
        launchBlockingIfFails: true,
      }),
      makeResponse({
        status: 401,
      }),
    );

    expect(result).toMatchObject({
      status: "pass",
      launchBlocking: false,
      actualStatus: 401,
      reason: expect.stringContaining("rejected"),
    });
  });

  test("passes 401_or_403 when response is 403", () => {
    const result = evaluateExpectedOutcome(
      makeProbe({
        expectedOutcome: "401_or_403",
      }),
      makeResponse({
        status: 403,
      }),
    );

    expect(result).toMatchObject({
      status: "pass",
      reason: expect.stringContaining("rejected"),
    });
  });

  test("passes 401_or_403 on login redirect", () => {
    const result = evaluateExpectedOutcome(
      makeProbe({
        expectedOutcome: "401_or_403",
      }),
      makeResponse({
        status: 302,
        headers: {
          location: "/login",
        },
        redirected: true,
      }),
    );

    expect(result).toMatchObject({
      status: "pass",
      reason: expect.stringContaining("login"),
    });
  });

  test("fails 401_or_403 when route returns success", () => {
    const result = evaluateRouteProbeResponse(
      makeProbe({
        expectedOutcome: "401_or_403",
        launchBlockingIfFails: true,
      }),
      makeResponse({
        status: 200,
      }),
    );

    expect(result).toMatchObject({
      status: "fail",
      launchBlocking: true,
      actualStatus: 200,
      reason: expect.stringContaining("successful response"),
    });
  });

  test("passes validation probe on 400", () => {
    const result = evaluateRouteProbeResponse(
      makeProbe({
        expectedOutcome: "400_validation_error",
      }),
      makeResponse({
        status: 400,
      }),
    );

    expect(result).toMatchObject({
      status: "pass",
      actualStatus: 400,
      reason: expect.stringContaining("rejected invalid input"),
    });
  });

  test("passes validation probe on 422", () => {
    const result = evaluateExpectedOutcome(
      makeProbe({
        expectedOutcome: "400_validation_error",
      }),
      makeResponse({
        status: 422,
      }),
    );

    expect(result.status).toBe("pass");
  });

  test("passes validation probe when auth blocks before validation", () => {
    const result = evaluateExpectedOutcome(
      makeProbe({
        expectedOutcome: "400_validation_error",
      }),
      makeResponse({
        status: 401,
      }),
    );

    expect(result).toMatchObject({
      status: "pass",
      reason: expect.stringContaining("auth is required"),
    });
  });

  test("fails validation probe when invalid input returns success", () => {
    const result = evaluateRouteProbeResponse(
      makeProbe({
        expectedOutcome: "400_validation_error",
        launchBlockingIfFails: true,
      }),
      makeResponse({
        status: 200,
      }),
    );

    expect(result).toMatchObject({
      status: "fail",
      launchBlocking: true,
      reason: expect.stringContaining("accepted invalid input"),
    });
  });

  test("passes IDOR probe on 404", () => {
    const result = evaluateRouteProbeResponse(
      makeProbe({
        expectedOutcome: "404_or_403_for_foreign_object",
      }),
      makeResponse({
        status: 404,
      }),
    );

    expect(result).toMatchObject({
      status: "pass",
      reason: expect.stringContaining("denied or hidden"),
    });
  });

  test("passes IDOR probe on 403", () => {
    const result = evaluateExpectedOutcome(
      makeProbe({
        expectedOutcome: "404_or_403_for_foreign_object",
      }),
      makeResponse({
        status: 403,
      }),
    );

    expect(result.status).toBe("pass");
  });

  test("fails IDOR probe when foreign object returns success", () => {
    const result = evaluateRouteProbeResponse(
      makeProbe({
        expectedOutcome: "404_or_403_for_foreign_object",
        launchBlockingIfFails: true,
      }),
      makeResponse({
        status: 200,
      }),
    );

    expect(result).toMatchObject({
      status: "fail",
      launchBlocking: true,
      reason: expect.stringContaining("foreign or fake object"),
    });
  });

  test("passes security header probe when all required headers exist", () => {
    const result = evaluateRouteProbeResponse(
      makeProbe({
        expectedOutcome: "security_header_present",
      }),
      makeResponse({
        status: 200,
        headers: {
          "content-security-policy": "default-src 'self'",
          "x-frame-options": "DENY",
          "x-content-type-options": "nosniff",
          "referrer-policy": "strict-origin-when-cross-origin",
          "permissions-policy": "camera=()",
        },
      }),
    );

    expect(result).toMatchObject({
      status: "pass",
      reason: expect.stringContaining("headers are present"),
    });

    expect(result.evidence).toEqual(
      expect.arrayContaining([expect.stringContaining("Present headers")]),
    );
  });

  test("fails security header probe when required headers are missing", () => {
    const result = evaluateRouteProbeResponse(
      makeProbe({
        expectedOutcome: "security_header_present",
        launchBlockingIfFails: true,
      }),
      makeResponse({
        status: 200,
        headers: {
          "x-frame-options": "DENY",
        },
      }),
    );

    expect(result).toMatchObject({
      status: "fail",
      launchBlocking: true,
      reason: expect.stringContaining("Missing runtime security headers"),
    });

    expect(result.reason).toContain("content-security-policy");
  });

  test("passes CORS probe when allow-origin is absent", () => {
    const result = evaluateExpectedOutcome(
      makeProbe({
        expectedOutcome: "cors_restricted",
      }),
      makeResponse({
        status: 204,
        headers: {},
      }),
    );

    expect(result).toMatchObject({
      status: "pass",
      reason: expect.stringContaining("not broadly open"),
    });
  });

  test("passes CORS probe when allow-origin is restricted", () => {
    const result = evaluateExpectedOutcome(
      makeProbe({
        expectedOutcome: "cors_restricted",
      }),
      makeResponse({
        status: 204,
        headers: {
          "access-control-allow-origin": "https://app.example.com",
        },
      }),
    );

    expect(result.status).toBe("pass");
  });

  test("fails CORS probe when allow-origin is wildcard", () => {
    const result = evaluateRouteProbeResponse(
      makeProbe({
        expectedOutcome: "cors_restricted",
        launchBlockingIfFails: true,
      }),
      makeResponse({
        status: 204,
        headers: {
          "access-control-allow-origin": "*",
        },
      }),
    );

    expect(result).toMatchObject({
      status: "fail",
      launchBlocking: true,
      reason: expect.stringContaining("allows every origin"),
    });
  });

  test("passes expensive endpoint probe on 429", () => {
    const result = evaluateExpectedOutcome(
      makeProbe({
        expectedOutcome: "rate_limited_or_auth_required",
      }),
      makeResponse({
        status: 429,
      }),
    );

    expect(result).toMatchObject({
      status: "pass",
      reason: expect.stringContaining("rate limiting"),
    });
  });

  test("passes expensive endpoint probe on auth denial", () => {
    const unauthorized = evaluateExpectedOutcome(
      makeProbe({
        expectedOutcome: "rate_limited_or_auth_required",
      }),
      makeResponse({
        status: 401,
      }),
    );

    const forbidden = evaluateExpectedOutcome(
      makeProbe({
        expectedOutcome: "rate_limited_or_auth_required",
      }),
      makeResponse({
        status: 403,
      }),
    );

    expect(unauthorized.status).toBe("pass");
    expect(forbidden.status).toBe("pass");
  });

  test("fails expensive endpoint probe on success", () => {
    const result = evaluateRouteProbeResponse(
      makeProbe({
        expectedOutcome: "rate_limited_or_auth_required",
        launchBlockingIfFails: true,
      }),
      makeResponse({
        status: 200,
      }),
    );

    expect(result).toMatchObject({
      status: "fail",
      launchBlocking: true,
      reason: expect.stringContaining("without visible auth or rate limiting"),
    });
  });

  test("passes redirect probe when no redirect occurs", () => {
    const result = evaluateExpectedOutcome(
      makeProbe({
        expectedOutcome: "safe_redirect_only",
      }),
      makeResponse({
        status: 404,
      }),
    );

    expect(result).toMatchObject({
      status: "pass",
      reason: expect.stringContaining("did not produce an external redirect"),
    });
  });

  test("passes redirect probe when redirect is internal", () => {
    const result = evaluateExpectedOutcome(
      makeProbe({
        expectedOutcome: "safe_redirect_only",
      }),
      makeResponse({
        status: 302,
        headers: {
          location: "/safe",
        },
      }),
    );

    expect(result).toMatchObject({
      status: "pass",
      reason: expect.stringContaining("within the application"),
    });
  });

  test("fails redirect probe when redirect is external", () => {
    const result = evaluateRouteProbeResponse(
      makeProbe({
        expectedOutcome: "safe_redirect_only",
        launchBlockingIfFails: true,
      }),
      makeResponse({
        status: 302,
        headers: {
          location: "https://attacker.example",
        },
      }),
    );

    expect(result).toMatchObject({
      status: "fail",
      launchBlocking: true,
      reason: expect.stringContaining("external destination"),
    });
  });

  test("returns inconclusive redirect probe when location header is absent", () => {
    const result = evaluateExpectedOutcome(
      makeProbe({
        expectedOutcome: "safe_redirect_only",
      }),
      makeResponse({
        status: 302,
        headers: {},
      }),
    );

    expect(result).toMatchObject({
      status: "inconclusive",
      reason: expect.stringContaining("Location header"),
    });
  });

  test("passes proxy probe when denied or not found", () => {
    const forbidden = evaluateExpectedOutcome(
      makeProbe({
        expectedOutcome: "no_external_proxy_abuse",
      }),
      makeResponse({
        status: 403,
      }),
    );

    const notFound = evaluateExpectedOutcome(
      makeProbe({
        expectedOutcome: "no_external_proxy_abuse",
      }),
      makeResponse({
        status: 404,
      }),
    );

    expect(forbidden.status).toBe("pass");
    expect(notFound.status).toBe("pass");
  });

  test("fails proxy probe when upstream evidence is exposed on success", () => {
    const result = evaluateRouteProbeResponse(
      makeProbe({
        expectedOutcome: "no_external_proxy_abuse",
        launchBlockingIfFails: true,
      }),
      makeResponse({
        status: 200,
        headers: {
          via: "external-upstream",
          server: "nginx",
        },
        bodyText: "proxied backend response",
      }),
    );

    expect(result).toMatchObject({
      status: "fail",
      launchBlocking: true,
      reason: expect.stringContaining("proxy arbitrary"),
    });

    expect(result.evidence).toEqual(
      expect.arrayContaining([
        expect.stringContaining("Via"),
        expect.stringContaining("Server"),
      ]),
    );
  });

  test("creates skipped probe result", () => {
    const probe = makeProbe({
      id: "probe:manual",
      safetyLevel: "manual_review_required",
    });

    const result = createSkippedProbeResult(probe, "Manual review required.");

    expect(result).toEqual({
      probeId: "probe:manual",
      riskKind: probe.riskKind,
      method: probe.method,
      path: probe.path,
      safetyLevel: "manual_review_required",
      expectedOutcome: probe.expectedOutcome,
      status: "skipped",
      launchBlocking: false,
      reason: "Manual review required.",
      evidence: [],
    });
  });

  test("builds route probe run summary", () => {
    const results: RouteProbeResult[] = [
      makeResult({
        status: "pass",
      }),
      makeResult({
        status: "fail",
        launchBlocking: true,
      }),
      makeResult({
        status: "inconclusive",
      }),
      makeResult({
        status: "skipped",
      }),
    ];

    expect(buildRouteProbeRunSummary(results)).toEqual({
      total: 4,
      passed: 1,
      failed: 1,
      inconclusive: 1,
      skipped: 1,
      launchBlockingFailures: 1,
    });
  });

  test("builds sorted route probe run report", () => {
    const plan: RuntimeProbePlan = {
      baseUrl: "http://localhost:3000",
      items: [],
      summary: {
        total: 0,
        safeReadOnly: 0,
        safeNegativeWrite: 0,
        requiresLocalOnly: 0,
        manualReviewRequired: 0,
        launchBlockingProbeCount: 0,
      },
    };

    const report = buildRouteProbeRunReport({
      plan,
      results: [
        makeResult({
          probeId: "pass",
          status: "pass",
          path: "/z",
        }),
        makeResult({
          probeId: "fail",
          status: "fail",
          path: "/a",
          launchBlocking: true,
        }),
        makeResult({
          probeId: "skipped",
          status: "skipped",
          path: "/b",
        }),
      ],
    });

    expect(report.baseUrl).toBe("http://localhost:3000");
    expect(report.results.map((result) => result.probeId)).toEqual([
      "fail",
      "skipped",
      "pass",
    ]);
    expect(report.summary).toMatchObject({
      total: 3,
      passed: 1,
      failed: 1,
      skipped: 1,
      launchBlockingFailures: 1,
    });
  });

  test("skips manual review probes in production", () => {
    expect(
      shouldSkipProbeInProduction(
        makeProbe({
          safetyLevel: "manual_review_required",
        }),
        "http://localhost:3000",
      ),
    ).toBe(true);
  });

  test("skips local-only probes on production URLs", () => {
    expect(
      shouldSkipProbeInProduction(
        makeProbe({
          safetyLevel: "requires_local_only",
        }),
        "https://app.example.com",
      ),
    ).toBe(true);
  });

  test("does not skip local-only probes on localhost or local URL", () => {
    expect(
      shouldSkipProbeInProduction(
        makeProbe({
          safetyLevel: "requires_local_only",
        }),
        "http://localhost:3000",
      ),
    ).toBe(false);

    expect(
      shouldSkipProbeInProduction(
        makeProbe({
          safetyLevel: "requires_local_only",
        }),
        "http://127.0.0.1:3000",
      ),
    ).toBe(false);

    expect(
      shouldSkipProbeInProduction(
        makeProbe({
          safetyLevel: "requires_local_only",
        }),
        "http://app.local",
      ),
    ).toBe(false);
  });

  test("does not skip safe probes on production URLs", () => {
    expect(
      shouldSkipProbeInProduction(
        makeProbe({
          safetyLevel: "safe_read_only",
        }),
        "https://app.example.com",
      ),
    ).toBe(false);

    expect(
      shouldSkipProbeInProduction(
        makeProbe({
          safetyLevel: "safe_negative_write",
        }),
        "https://app.example.com",
      ),
    ).toBe(false);
  });
});

function makeProbe(
  overrides: Partial<RuntimeProbePlanItem> = {},
): RuntimeProbePlanItem {
  return {
    id: overrides.id ?? "probe:test",
    riskKind: overrides.riskKind ?? "private_route_accessible_without_auth",
    method: overrides.method ?? "GET",
    path: overrides.path ?? "/dashboard",
    safetyLevel: overrides.safetyLevel ?? "safe_read_only",
    expectedOutcome: overrides.expectedOutcome ?? "401_or_403",
    launchBlockingIfFails: overrides.launchBlockingIfFails ?? false,
    reason: overrides.reason ?? "Test probe",
    request: overrides.request,
    evidenceSource: overrides.evidenceSource ?? {
      filePath: "src/app/dashboard/page.tsx",
      line: 10,
      patternId: "P04-V2",
      title: "Private route with no auth guard",
    },
  };
}

function makeResponse(
  overrides: Partial<RouteProbeResponseLike> = {},
): RouteProbeResponseLike {
  return {
    status: overrides.status ?? 200,
    headers: overrides.headers ?? {},
    bodyText: overrides.bodyText,
    redirected: overrides.redirected,
    url: overrides.url,
  };
}

function makeResult(
  overrides: Partial<RouteProbeResult> = {},
): RouteProbeResult {
  return {
    probeId: overrides.probeId ?? "probe:test",
    riskKind: overrides.riskKind ?? "private_route_accessible_without_auth",
    method: overrides.method ?? "GET",
    path: overrides.path ?? "/dashboard",
    safetyLevel: overrides.safetyLevel ?? "safe_read_only",
    expectedOutcome: overrides.expectedOutcome ?? "401_or_403",
    status: overrides.status ?? "pass",
    launchBlocking: overrides.launchBlocking ?? false,
    actualStatus: overrides.actualStatus,
    reason: overrides.reason ?? "ok",
    evidence: overrides.evidence ?? [],
  };
}
