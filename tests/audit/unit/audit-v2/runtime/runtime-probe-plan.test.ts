import { describe, expect, test } from "vitest";
import {
  buildExpensiveEndpointProbes,
  buildIdorProbes,
  buildInvalidInputProbes,
  buildPrivateRouteProbes,
  buildProbeItemsForFinding,
  buildRuntimeProbePlan,
  buildRuntimeProbePlanSummary,
  inferMethodFromRouteFile,
  inferRuntimePathFromFilePath,
  normalizeBaseUrl,
  normalizeProjectPath,
  type RuntimeProbeFindingLike,
  type RuntimeProbePlanItem,
} from "@procli/audit/runtime/runtime-probe-plan";

describe("audit-v2 runtime probe plan", () => {
  test("builds private route probe from P04 finding", () => {
    const finding = makeFinding({
      patternId: "P04-V2",
      title: "Private route with no auth guard",
      file: "src/app/dashboard/page.tsx",
      line: 12,
      launchBlocking: true,
    });

    const probes = buildProbeItemsForFinding(finding);

    expect(probes).toHaveLength(1);
    expect(probes[0]).toMatchObject({
      riskKind: "private_route_accessible_without_auth",
      method: "GET",
      path: "/dashboard",
      safetyLevel: "safe_read_only",
      expectedOutcome: "401_or_403",
      launchBlockingIfFails: true,
      evidenceSource: {
        filePath: "src/app/dashboard/page.tsx",
        line: 12,
        patternId: "P04-V2",
      },
    });
  });

  test("builds private route probe for API route", () => {
    const finding = makeFinding({
      patternId: "P04-V2",
      file: "src/app/api/account/route.ts",
      title: "Private API route with no auth guard",
    });

    const probes = buildPrivateRouteProbes(finding, finding.file);

    expect(probes).toHaveLength(1);
    expect(probes[0]).toMatchObject({
      method: "GET",
      path: "/api/account",
      expectedOutcome: "401_or_403",
    });
  });

  test("builds admin route probe from admin role finding", () => {
    const finding = makeFinding({
      patternId: "P08",
      title: "Admin operation without role check",
      file: "src/app/api/admin/users/route.ts",
      launchBlocking: true,
    });

    const probes = buildProbeItemsForFinding(finding);

    expect(probes).toHaveLength(1);
    expect(probes[0]).toMatchObject({
      riskKind: "admin_route_accessible_without_role",
      method: "GET",
      path: "/api/admin/users",
      safetyLevel: "safe_read_only",
      expectedOutcome: "401_or_403",
      launchBlockingIfFails: true,
    });
  });

  test("builds invalid input probe from P07 finding", () => {
    const finding = makeFinding({
      patternId: "P07-V2",
      title: "Write route with no input validation",
      file: "src/app/api/users/route.ts",
      launchBlocking: true,
    });

    const probes = buildInvalidInputProbes(finding, finding.file);

    expect(probes).toHaveLength(1);
    expect(probes[0]).toMatchObject({
      riskKind: "write_endpoint_accepts_invalid_input",
      method: "POST",
      path: "/api/users",
      safetyLevel: "safe_negative_write",
      expectedOutcome: "400_validation_error",
      launchBlockingIfFails: true,
      request: {
        headers: {
          "content-type": "application/json",
        },
      },
    });

    expect(probes[0]?.request?.body).toMatchObject({
      __procli_invalid_probe: true,
      role: "admin",
    });
  });

  test("builds IDOR probe and replaces dynamic route segment", () => {
    const finding = makeFinding({
      patternId: "P06-V2",
      title: "IDOR no ownership check",
      file: "src/app/api/posts/[id]/route.ts",
      launchBlocking: true,
    });

    const probes = buildIdorProbes(finding, finding.file);

    expect(probes).toHaveLength(1);
    expect(probes[0]).toMatchObject({
      riskKind: "idor_probe_possible",
      method: "GET",
      path: "/api/posts/procli-foreign-object-id",
      safetyLevel: "safe_read_only",
      expectedOutcome: "404_or_403_for_foreign_object",
      launchBlockingIfFails: true,
    });
  });

  test("builds expensive endpoint probe as local-only", () => {
    const finding = makeFinding({
      patternId: "P12-V2",
      title: "Expensive action without rate limiting",
      file: "src/app/api/ai/route.ts",
      launchBlocking: true,
    });

    const probes = buildExpensiveEndpointProbes(finding, finding.file);

    expect(probes).toHaveLength(1);
    expect(probes[0]).toMatchObject({
      riskKind: "expensive_endpoint_probe",
      method: "POST",
      path: "/api/ai",
      safetyLevel: "requires_local_only",
      expectedOutcome: "rate_limited_or_auth_required",
      launchBlockingIfFails: true,
    });

    expect(probes[0]?.request?.body).toMatchObject({
      message: expect.stringContaining("do not call paid provider"),
    });
  });

  test("builds security header runtime probe from P20 finding", () => {
    const finding = makeFinding({
      patternId: "P20-V2",
      title: "Next.js config missing security header: content-security-policy",
      file: "next.config.ts",
      severity: "high",
      launchBlocking: true,
      note: "Next.js config evidence: Missing security header",
    });

    const probes = buildProbeItemsForFinding(finding);

    expect(probes).toHaveLength(1);
    expect(probes[0]).toMatchObject({
      riskKind: "missing_security_header_runtime",
      method: "GET",
      path: "/",
      safetyLevel: "safe_read_only",
      expectedOutcome: "security_header_present",
      launchBlockingIfFails: true,
    });
  });

  test("builds CORS runtime probe from P20 finding", () => {
    const finding = makeFinding({
      patternId: "P20-V2",
      title: "Vercel config allows broad CORS access",
      file: "vercel.json",
      severity: "warning",
      launchBlocking: false,
      note: "Access-Control-Allow-Origin: *",
    });

    const probes = buildProbeItemsForFinding(finding);

    expect(probes).toHaveLength(1);
    expect(probes[0]).toMatchObject({
      riskKind: "overbroad_cors_runtime",
      method: "OPTIONS",
      path: "/api/procli-probe",
      expectedOutcome: "cors_restricted",
      request: {
        headers: {
          origin: "https://attacker.example",
          "access-control-request-method": "POST",
        },
      },
    });
  });

  test("builds redirect runtime probe from P20 finding", () => {
    const finding = makeFinding({
      patternId: "P20-V2",
      title: "Vercel config contains unsafe redirect",
      file: "vercel.json",
      severity: "high",
      launchBlocking: true,
    });

    const probes = buildProbeItemsForFinding(finding);

    expect(probes).toHaveLength(1);
    expect(probes[0]).toMatchObject({
      riskKind: "redirect_probe",
      method: "GET",
      path: "/go/https://attacker.example",
      expectedOutcome: "safe_redirect_only",
      launchBlockingIfFails: true,
    });
  });

  test("builds external rewrite runtime probe from P20 finding", () => {
    const finding = makeFinding({
      patternId: "P20-V2",
      title: "Vercel config proxies traffic to external destination",
      file: "vercel.json",
      severity: "high",
      launchBlocking: true,
      note: "external rewrite/proxy",
    });

    const probes = buildProbeItemsForFinding(finding);

    expect(probes).toHaveLength(1);
    expect(probes[0]).toMatchObject({
      riskKind: "external_rewrite_probe",
      method: "GET",
      path: "/api/proxy/procli-probe",
      expectedOutcome: "no_external_proxy_abuse",
    });
  });

  test("creates manual review probe for unsupported finding when enabled", () => {
    const finding = makeFinding({
      patternId: "P99-V2",
      title: "Unknown static risk",
      file: "src/app/api/users/route.ts",
      launchBlocking: false,
    });

    const probes = buildProbeItemsForFinding(finding, {
      includeManualReview: true,
    });

    expect(probes).toHaveLength(1);
    expect(probes[0]).toMatchObject({
      safetyLevel: "manual_review_required",
      method: "GET",
      path: "/api/users",
      launchBlockingIfFails: false,
    });
  });

  test("does not create manual review probe when disabled", () => {
    const finding = makeFinding({
      patternId: "P99-V2",
      title: "Unknown static risk",
      file: "src/app/api/users/route.ts",
    });

    const probes = buildProbeItemsForFinding(finding, {
      includeManualReview: false,
    });

    expect(probes).toEqual([]);
  });

  test("builds full runtime probe plan and summary", () => {
    const findings: RuntimeProbeFindingLike[] = [
      makeFinding({
        patternId: "P04-V2",
        title: "Private route with no auth guard",
        file: "src/app/dashboard/page.tsx",
        launchBlocking: true,
      }),
      makeFinding({
        patternId: "P07-V2",
        title: "Write route with no validation",
        file: "src/app/api/users/route.ts",
        launchBlocking: true,
      }),
      makeFinding({
        patternId: "P12-V2",
        title: "Expensive action without rate limiting",
        file: "src/app/api/ai/route.ts",
        launchBlocking: true,
      }),
      makeFinding({
        patternId: "P20-V2",
        title: "Next.js config missing security header: x-frame-options",
        file: "next.config.ts",
        severity: "warning",
        launchBlocking: false,
      }),
    ];

    const plan = buildRuntimeProbePlan(findings, {
      baseUrl: "http://localhost:4000/",
    });

    expect(plan.baseUrl).toBe("http://localhost:4000");
    expect(plan.items).toHaveLength(4);

    expect(plan.summary).toEqual({
      total: 4,
      safeReadOnly: 2,
      safeNegativeWrite: 1,
      requiresLocalOnly: 1,
      manualReviewRequired: 0,
      launchBlockingProbeCount: 3,
    });
  });

  test("dedupes equivalent probe items", () => {
    const findings: RuntimeProbeFindingLike[] = [
      makeFinding({
        patternId: "P04-V2",
        title: "Private route with no auth guard",
        file: "src/app/dashboard/page.tsx",
        line: 10,
      }),
      makeFinding({
        patternId: "P04-V2",
        title: "Private route with no auth guard",
        file: "src/app/dashboard/page.tsx",
        line: 10,
      }),
    ];

    const plan = buildRuntimeProbePlan(findings);

    expect(plan.items).toHaveLength(1);
  });

  test("infers runtime path from app API route", () => {
    expect(inferRuntimePathFromFilePath("src/app/api/users/route.ts")).toBe(
      "/api/users",
    );

    expect(
      inferRuntimePathFromFilePath("src/app/api/posts/[id]/route.ts"),
    ).toBe("/api/posts/[id]");

    expect(
      inferRuntimePathFromFilePath("src/app/api/admin/users/route.ts"),
    ).toBe("/api/admin/users");
  });

  test("infers runtime path from app page route", () => {
    expect(inferRuntimePathFromFilePath("src/app/dashboard/page.tsx")).toBe(
      "/dashboard",
    );

    expect(inferRuntimePathFromFilePath("src/app/admin/users/page.tsx")).toBe(
      "/admin/users",
    );

    expect(
      inferRuntimePathFromFilePath("src/app/(marketing)/pricing/page.tsx"),
    ).toBe("/pricing");
  });

  test("infers root path for middleware and unknown files", () => {
    expect(inferRuntimePathFromFilePath("middleware.ts")).toBe("/");
    expect(inferRuntimePathFromFilePath("next.config.ts")).toBe("/");
  });

  test("infers route method fallback", () => {
    expect(inferMethodFromRouteFile("src/app/api/users/route.ts", "POST")).toBe(
      "POST",
    );

    expect(inferMethodFromRouteFile("src/app/dashboard/page.tsx", "POST")).toBe(
      "GET",
    );
  });

  test("builds runtime probe plan summary directly", () => {
    const items: RuntimeProbePlanItem[] = [
      makeProbeItem({
        safetyLevel: "safe_read_only",
        launchBlockingIfFails: true,
      }),
      makeProbeItem({
        safetyLevel: "safe_negative_write",
        launchBlockingIfFails: true,
      }),
      makeProbeItem({
        safetyLevel: "requires_local_only",
        launchBlockingIfFails: false,
      }),
      makeProbeItem({
        safetyLevel: "manual_review_required",
        launchBlockingIfFails: false,
      }),
    ];

    expect(buildRuntimeProbePlanSummary(items)).toEqual({
      total: 4,
      safeReadOnly: 1,
      safeNegativeWrite: 1,
      requiresLocalOnly: 1,
      manualReviewRequired: 1,
      launchBlockingProbeCount: 2,
    });
  });

  test("normalizes base URLs and project paths", () => {
    expect(normalizeBaseUrl("http://localhost:3000/")).toBe(
      "http://localhost:3000",
    );

    expect(normalizeBaseUrl("http://localhost:3000///")).toBe(
      "http://localhost:3000",
    );

    expect(normalizeProjectPath("./src\\app\\api\\users\\route.ts")).toBe(
      "src/app/api/users/route.ts",
    );

    expect(normalizeProjectPath("/src/app/api/users/route.ts")).toBe(
      "src/app/api/users/route.ts",
    );
  });
});

function makeFinding(
  overrides: Partial<RuntimeProbeFindingLike> = {},
): RuntimeProbeFindingLike {
  return {
    patternId: overrides.patternId ?? "P04-V2",
    title: overrides.title ?? "Private route with no auth guard",
    file: overrides.file ?? "src/app/dashboard/page.tsx",
    line: overrides.line ?? 10,
    severity: overrides.severity ?? "high",
    confidence: overrides.confidence ?? "high",
    launchBlocking: overrides.launchBlocking ?? true,
    note: overrides.note,
    whatIsWrong: overrides.whatIsWrong,
  };
}

function makeProbeItem(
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
    evidenceSource: overrides.evidenceSource,
  };
}
