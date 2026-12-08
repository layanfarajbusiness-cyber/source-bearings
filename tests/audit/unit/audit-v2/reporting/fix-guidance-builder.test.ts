import { describe, expect, test } from "vitest";
import {
  buildFixGuidanceFromFinding,
  buildFixGuidanceFromFindings,
  buildFixGuidanceFromScenario,
  formatFixGuidanceMarkdown,
  inferFixFamily,
  type FixGuidance,
} from "@procli/audit/findings/fix-guidance-builder";
import { buildExploitScenarioFromFinding } from "@procli/audit/findings/exploit-scenario-builder";
import type { DetectionResult } from "@procli/audit/types/pattern";

describe("audit-v2 fix guidance builder", () => {
  test("builds client-trusted role fix guidance", () => {
    const guidance = buildFixGuidanceFromFinding(
      makeFinding({
        patternId: "P10-V2",
        patternName: "client-trusted-role-v2",
        title: "Client trusted role reaches admin decision",
        file: "src/app/api/admin/route.ts",
        line: 9,
        severity: "critical",
        whatIsWrong: "body.role is used for admin authorization.",
      }),
    );

    expect(guidance).toMatchObject({
      patternId: "P10-V2",
      patternName: "client-trusted-role-v2",
      title: "Fix client-trusted role or plan decision",
      filePath: "src/app/api/admin/route.ts",
      line: 9,
      priority: "must_fix",
      estimatedEffort: "medium",
      changeRisk: "medium",
    });

    expect(guidance.objective).toContain("trusted server-side state");
    expect(guidance.safeFixStrategy).toContain(
      "Remove client-controlled privilege fields",
    );
    expect(guidance.doNotDo).toEqual(
      expect.arrayContaining([
        expect.stringContaining("Do not validate role=admin"),
      ]),
    );
    expect(guidance.regressionTests).toEqual(
      expect.arrayContaining([expect.stringContaining("role=admin")]),
    );
  });

  test("builds IDOR fix guidance", () => {
    const guidance = buildFixGuidanceFromFinding(
      makeFinding({
        patternId: "P06-V2",
        patternName: "idor-ownership-v2",
        title: "IDOR no ownership scope",
        file: "src/app/api/posts/[id]/route.ts",
        line: 18,
        severity: "critical",
        whatIsWrong: "params.id is used without ownerId scope.",
      }),
    );

    expect(guidance).toMatchObject({
      title: "Fix missing ownership scope / IDOR",
      priority: "must_fix",
      estimatedEffort: "medium",
      changeRisk: "medium",
    });

    expect(guidance.steps.map((step) => step.title)).toEqual([
      "Identify object lookup",
      "Add trusted ownership predicate",
      "Fail closed",
      "Add cross-user test",
    ]);

    expect(guidance.validation).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          commandOrCheck:
            "npm run test -- tests/audit/unit/audit-v2/idor-ownership-detector-v2.test.ts",
        }),
      ]),
    );
  });

  test("builds write validation fix guidance", () => {
    const guidance = buildFixGuidanceFromFinding(
      makeFinding({
        patternId: "P07-V2",
        patternName: "write-validation-v2",
        title: "Write endpoint without validation",
        file: "src/app/api/users/route.ts",
        line: 21,
        severity: "high",
        whatIsWrong: "request.json() reaches db.user.update without safeParse.",
      }),
    );

    expect(guidance).toMatchObject({
      title: "Fix write endpoint without validation",
      priority: "must_fix",
    });

    expect(guidance.steps.map((step) => step.title)).toEqual([
      "Find untrusted input source",
      "Create schema",
      "Validate before use",
      "Use parsed data only",
    ]);

    expect(guidance.doNotDo).toEqual(
      expect.arrayContaining([
        "Do not validate after writing.",
        "Do not validate but still write the original body.",
      ]),
    );
  });

  test("builds private route auth fix guidance", () => {
    const guidance = buildFixGuidanceFromFinding(
      makeFinding({
        patternId: "P04-V2",
        patternName: "private-route-auth-v2",
        title: "Private route has no auth guard",
        file: "src/app/dashboard/page.tsx",
        line: 5,
        severity: "high",
      }),
    );

    expect(guidance).toMatchObject({
      title: "Fix private route without authentication",
      priority: "must_fix",
      estimatedEffort: "small",
      changeRisk: "medium",
    });

    expect(guidance.safeFixStrategy).toContain("server-side auth guard");
    expect(guidance.regressionTests).toContain(
      "Unauthenticated request is denied.",
    );
  });

  test("builds admin role fix guidance", () => {
    const guidance = buildFixGuidanceFromFinding(
      makeFinding({
        patternId: "P08",
        patternName: "admin-no-role-check",
        title: "Admin operation without role check",
        file: "src/app/api/admin/users/route.ts",
        line: 14,
        severity: "critical",
      }),
    );

    expect(guidance).toMatchObject({
      title: "Fix admin operation without role check",
      priority: "must_fix",
      estimatedEffort: "medium",
      changeRisk: "high",
    });

    expect(guidance.objective).toContain("trusted server-side role");
    expect(guidance.doNotDo).toEqual(
      expect.arrayContaining([
        "Do not trust role from request body.",
        "Do not perform admin checks only in the UI.",
      ]),
    );
  });

  test("builds expensive rate-limit fix guidance", () => {
    const guidance = buildFixGuidanceFromFinding(
      makeFinding({
        patternId: "P12-V2",
        patternName: "expensive-rate-limit-v2",
        title: "AI endpoint without rate limit",
        file: "src/app/api/ai/route.ts",
        line: 30,
        severity: "high",
      }),
    );

    expect(guidance).toMatchObject({
      title: "Fix expensive endpoint without pre-call rate limiting",
      priority: "must_fix",
    });

    expect(guidance.steps.map((step) => step.title)).toEqual([
      "Identify expensive sink",
      "Add pre-call controls",
      "Choose stable key",
      "Mock provider in tests",
    ]);

    expect(guidance.notes).toEqual(
      expect.arrayContaining([
        "The ordering matters: check first, call provider second.",
      ]),
    );
  });

  test("builds client secret boundary fix guidance", () => {
    const guidance = buildFixGuidanceFromFinding(
      makeFinding({
        patternId: "P15-V2",
        patternName: "supabase-client-boundary-v2",
        title: "Client component imports server admin client",
        file: "src/components/AdminPanel.tsx",
        line: 1,
        severity: "critical",
        note: "Import chain: src/components/AdminPanel.tsx -> src/lib/server-admin-client.ts",
      }),
    );

    expect(guidance).toMatchObject({
      title: "Fix client-to-server secret boundary",
      priority: "must_fix",
      estimatedEffort: "medium",
      changeRisk: "high",
    });

    expect(guidance.doNotDo).toEqual(
      expect.arrayContaining([
        "Do not prefix server secrets with NEXT_PUBLIC.",
        "Do not import admin SDK clients into 'use client' files.",
      ]),
    );
  });

  test("builds AI prompt injection fix guidance", () => {
    const guidance = buildFixGuidanceFromFinding(
      makeFinding({
        patternId: "P17",
        patternName: "ai-prompt-injection",
        title: "User input reaches AI prompt",
        file: "src/app/api/ai/route.ts",
        line: 19,
        severity: "warning",
      }),
    );

    expect(guidance).toMatchObject({
      title: "Fix AI prompt injection boundary",
      priority: "should_fix",
      estimatedEffort: "medium",
      changeRisk: "medium",
    });

    expect(guidance.safeFixStrategy).toContain(
      "Keep system instructions separate",
    );
    expect(guidance.doNotDo).toEqual(
      expect.arrayContaining([
        "Do not concatenate untrusted user input into system instructions.",
      ]),
    );
  });

  test("builds open redirect fix guidance", () => {
    const guidance = buildFixGuidanceFromFinding(
      makeFinding({
        patternId: "P18-V2",
        patternName: "open-redirect-v2",
        title: "User-controlled redirect",
        file: "src/app/auth/callback/route.ts",
        line: 19,
        severity: "high",
        note: "Source: searchParams.get('next'); Sink: NextResponse.redirect(next)",
      }),
    );

    expect(guidance).toMatchObject({
      title: "Fix unsafe user-controlled redirect",
      priority: "must_fix",
      estimatedEffort: "small",
      changeRisk: "medium",
    });

    expect(guidance.doNotDo).toContain(
      "Do not use startsWith('/') without rejecting '//evil.com'.",
    );
    expect(guidance.safeFixStrategy).toContain("same-origin validation");
  });

  test("builds raw SQL fix guidance", () => {
    const guidance = buildFixGuidanceFromFinding(
      makeFinding({
        patternId: "P19-V2",
        patternName: "raw-sql-interpolation-v2",
        title: "Raw SQL interpolation",
        file: "src/app/api/search/route.ts",
        line: 33,
        severity: "critical",
        note: "Source: request.nextUrl.searchParams.get('q'); Sink: prisma.$queryRawUnsafe(sql)",
      }),
    );

    expect(guidance).toMatchObject({
      title: "Fix raw SQL interpolation",
      priority: "must_fix",
      estimatedEffort: "medium",
      changeRisk: "medium",
    });

    expect(guidance.safeFixStrategy).toContain("parameterized queries");
    expect(guidance.doNotDo).toContain(
      "Do not rely on manual escaping.",
    );
  });

  test("still builds dependency guidance by dependency evidence", () => {
    const guidance = buildFixGuidanceFromFinding(
      makeFinding({
        patternId: "D-001",
        patternName: "dependency-risk-v2",
        title: "Breaking security fix required: vite",
        file: "package.json",
        line: 8,
        severity: "high",
        note: "Breaking fix: yes",
      }),
    );

    expect(guidance).toMatchObject({
      title: "Fix dependency security risk",
      estimatedEffort: "large",
      changeRisk: "high",
    });
  });

  test("builds security config fix guidance", () => {
    const guidance = buildFixGuidanceFromFinding(
      makeFinding({
        patternId: "P20-V2",
        patternName: "security-config-v2",
        title: "Next.js config missing security header",
        file: "next.config.ts",
        line: 1,
        severity: "high",
        note: "Next.js config evidence: missing content-security-policy",
      }),
    );

    expect(guidance).toMatchObject({
      title: "Fix security configuration risk",
      priority: "must_fix",
      estimatedEffort: "medium",
      changeRisk: "medium",
    });

    expect(guidance.steps.map((step) => step.title)).toEqual([
      "Identify config risk",
      "Apply minimal safe hardening",
      "Validate runtime behavior",
      "Add static regression test",
    ]);
  });

  test("builds generic guidance for unknown finding", () => {
    const guidance = buildFixGuidanceFromFinding(
      makeFinding({
        patternId: "P99-V2",
        patternName: "unknown-risk",
        title: "Unknown static risk",
        file: "src/app/api/example/route.ts",
        line: 3,
        severity: "warning",
        launchBlocking: false,
      }),
    );

    expect(guidance).toMatchObject({
      title: "Fix Unknown static risk",
      priority: "should_fix",
      estimatedEffort: "medium",
      changeRisk: "medium",
    });

    expect(guidance.doNotDo).toEqual(
      expect.arrayContaining([
        "Do not suppress the finding without fixing the root cause.",
      ]),
    );
  });

  test("builds fix guidance from exploit scenario", () => {
    const scenario = buildExploitScenarioFromFinding(
      makeFinding({
        patternId: "P06-V2",
        patternName: "idor-ownership-v2",
        title: "IDOR ownership risk",
        file: "src/app/api/posts/[id]/route.ts",
        line: 18,
        severity: "critical",
      }),
    );

    const guidance = buildFixGuidanceFromScenario(scenario);

    expect(guidance).toMatchObject({
      patternId: "P06-V2",
      patternName: "idor-ownership-v2",
      title: "Fix missing ownership scope / IDOR",
      filePath: "src/app/api/posts/[id]/route.ts",
      line: 18,
      priority: "must_fix",
    });
  });

  test("builds and sorts guidance from findings", () => {
    const guidance = buildFixGuidanceFromFindings([
      makeFinding({
        patternId: "P07-V2",
        patternName: "write-validation-v2",
        title: "Validation issue",
        severity: "warning",
        file: "src/app/api/users/route.ts",
        line: 20,
        launchBlocking: false,
      }),
      makeFinding({
        patternId: "P06-V2",
        patternName: "idor-ownership-v2",
        title: "IDOR issue",
        severity: "critical",
        file: "src/app/api/posts/[id]/route.ts",
        line: 10,
        launchBlocking: true,
      }),
      makeFinding({
        patternId: "P04-V2",
        patternName: "private-route-auth-v2",
        title: "Ignored clean result",
        status: "clean",
        severity: "high",
        file: "src/app/dashboard/page.tsx",
      }),
    ]);

    expect(guidance).toHaveLength(2);
    expect(guidance.map((item) => item.patternId)).toEqual([
      "P06-V2",
      "P07-V2",
    ]);
  });

  test("infers fix families", () => {
    expect(
      inferFixFamily(
        makeFinding({ patternId: "P10-V2", title: "trusted role" }),
      ),
    ).toBe("client_trusted_role");
    expect(
      inferFixFamily(
        makeFinding({ patternId: "P06-V2", title: "ownership issue" }),
      ),
    ).toBe("idor");
    expect(
      inferFixFamily(
        makeFinding({ patternId: "P07-V2", title: "validation missing" }),
      ),
    ).toBe("write_without_validation");
    expect(
      inferFixFamily(
        makeFinding({ patternId: "P04-V2", title: "private route" }),
      ),
    ).toBe("private_route_no_auth");
    expect(
      inferFixFamily(
        makeFinding({ patternId: "P08", title: "admin role check missing" }),
      ),
    ).toBe("admin_no_role_check");
    expect(
      inferFixFamily(
        makeFinding({ patternId: "P12-V2", title: "expensive no rate limit" }),
      ),
    ).toBe("expensive_no_rate_limit");
    expect(
      inferFixFamily(
        makeFinding({
          patternId: "P15-V2",
          title: "service role client boundary",
        }),
      ),
    ).toBe("client_secret_boundary");
    expect(
      inferFixFamily(
        makeFinding({ patternId: "P17", title: "prompt injection" }),
      ),
    ).toBe("ai_prompt_injection");
    expect(
      inferFixFamily(makeFinding({ patternId: "P18-V2", title: "RLS policy" })),
    ).toBe("open_redirect");
    expect(
      inferFixFamily(
        makeFinding({ patternId: "P19-V2", title: "dependency npm audit" }),
      ),
    ).toBe("raw_sql");
    expect(
      inferFixFamily(
        makeFinding({ patternId: "P20-V2", title: "security config headers" }),
      ),
    ).toBe("security_config");
    expect(
      inferFixFamily(makeFinding({ patternId: "P99", title: "unknown" })),
    ).toBe("generic");
  });

  test("formats fix guidance markdown", () => {
    const guidance = buildFixGuidanceFromFinding(
      makeFinding({
        patternId: "P04-V2",
        patternName: "private-route-auth-v2",
        title: "Private route without auth",
        file: "src/app/dashboard/page.tsx",
        line: 5,
        severity: "high",
      }),
    );

    const markdown = formatFixGuidanceMarkdown(guidance);

    expect(markdown).toContain("### Fix private route without authentication");
    expect(markdown).toContain("Pattern: P04-V2");
    expect(markdown).toContain("Priority: must_fix");
    expect(markdown).toContain("src/app/dashboard/page.tsx:5");
    expect(markdown).toContain("Fix steps:");
    expect(markdown).toContain("Validation:");
    expect(markdown).toContain("Do not do:");
    expect(markdown).toContain("Regression tests:");
  });

  test("guidance structure is complete for auditor use", () => {
    const guidance = buildFixGuidanceFromFinding(
      makeFinding({
        patternId: "P06-V2",
        patternName: "idor-ownership-v2",
        title: "IDOR ownership risk",
        severity: "critical",
      }),
    );

    assertGuidanceComplete(guidance);
  });
});

function makeFinding(
  overrides: Partial<DetectionResult> = {},
): DetectionResult {
  return {
    patternId: overrides.patternId ?? "P04-V2",
    patternName: overrides.patternName ?? "private-route-auth-v2",
    title: overrides.title ?? "Private route without auth",
    severity: overrides.severity ?? "high",
    confidence: overrides.confidence ?? "high",
    status: overrides.status ?? "found",
    file: overrides.file ?? "src/app/dashboard/page.tsx",
    line: overrides.line ?? 10,
    launchBlocking: overrides.launchBlocking ?? true,
    whatIsWrong: overrides.whatIsWrong ?? "Missing auth guard.",
    whyThisHappened:
      overrides.whyThisHappened ?? "No server-side auth check was found.",
    whatToDo: overrides.whatToDo ?? "Add a server-side auth guard.",
    note: overrides.note,
  };
}

function assertGuidanceComplete(guidance: FixGuidance): void {
  expect(guidance.id).toContain("fix");
  expect(guidance.patternId).toBeTruthy();
  expect(guidance.patternName).toBeTruthy();
  expect(guidance.title).toBeTruthy();
  expect(guidance.filePath).toBeTruthy();
  expect(guidance.line).toBeGreaterThan(0);
  expect(guidance.priority).toBeTruthy();
  expect(guidance.estimatedEffort).toBeTruthy();
  expect(guidance.changeRisk).toBeTruthy();
  expect(guidance.objective).toBeTruthy();
  expect(guidance.safeFixStrategy).toBeTruthy();
  expect(guidance.steps.length).toBeGreaterThan(0);
  expect(guidance.steps.map((step) => step.order)).toEqual(
    guidance.steps.map((_, index) => index + 1),
  );
  expect(guidance.validation.length).toBeGreaterThan(0);
  expect(guidance.doNotDo.length).toBeGreaterThan(0);
  expect(guidance.regressionTests.length).toBeGreaterThan(0);
  expect(guidance.notes.length).toBeGreaterThan(0);
}
