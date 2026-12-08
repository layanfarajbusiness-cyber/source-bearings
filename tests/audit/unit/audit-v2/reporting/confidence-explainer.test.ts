import { describe, expect, test } from "vitest";
import {
  buildConfidenceExplanationFromEvidenceBundle,
  buildConfidenceExplanationFromFinding,
  buildConfidenceExplanationsFromFindings,
  formatConfidenceExplanationMarkdown,
  inferConfidenceFamily,
} from "@procli/audit/findings/confidence-explainer";
import { buildEvidenceBundleFromFinding } from "@procli/audit/findings/audit-evidence";
import type { DetectionResult } from "@procli/audit/types/pattern";

describe("audit-v2 confidence explainer", () => {
  test("builds high-confidence explanation for taint finding", () => {
    const explanation = buildConfidenceExplanationFromFinding(
      makeFinding({
        patternId: "P10-V2",
        patternName: "client-trusted-role-v2",
        title: "Client trusted role reaches admin decision",
        confidence: "high",
        severity: "critical",
        note: [
          "Source line 4: const body = await request.json()",
          "Sink line 9: if (body.role === 'admin')",
        ].join("\n"),
      }),
    );

    expect(explanation).toMatchObject({
      patternId: "P10-V2",
      patternName: "client-trusted-role-v2",
      title: "Client trusted role reaches admin decision",
      confidence: "high",
      severity: "critical",
      confidenceLabel: "High confidence",
      falsePositiveRisk: "low",
    });

    expect(explanation.shortExplanation).toContain("High confidence");
    expect(explanation.whyThisConfidence).toContain("concrete");
    expect(explanation.factors.map((factor) => factor.title)).toEqual(
      expect.arrayContaining([
        "Direct evidence",
        "Evidence note present",
        "Source-to-sink evidence",
      ]),
    );
    expect(explanation.recommendedNextStep).toContain("Fix first");
  });

  test("builds medium-confidence explanation with ambiguity", () => {
    const explanation = buildConfidenceExplanationFromFinding(
      makeFinding({
        patternId: "P07-V2",
        patternName: "write-validation-v2",
        title: "Write endpoint without validation",
        confidence: "medium",
        severity: "high",
        whatIsWrong:
          "request.json() reaches db.user.update without visible validation.",
      }),
    );

    expect(explanation).toMatchObject({
      confidence: "medium",
      confidenceLabel: "Medium confidence",
      falsePositiveRisk: "high",
    });

    expect(explanation.shortExplanation).toContain("credible");
    expect(explanation.factors).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          title: "Some ambiguity remains",
          effect: "lowers_confidence",
        }),
      ]),
    );
    expect(explanation.recommendedNextStep).toContain("Manually review");
  });

  test("builds low-confidence explanation as review hint", () => {
    const explanation = buildConfidenceExplanationFromFinding(
      makeFinding({
        patternId: "P19-V2",
        patternName: "dependency-risk-v2",
        title: "Security-sensitive dependency present: jsonwebtoken",
        confidence: "low",
        severity: "info",
        launchBlocking: false,
        whatIsWrong:
          "jsonwebtoken is security-sensitive but no advisory was found.",
      }),
    );

    expect(explanation).toMatchObject({
      confidence: "low",
      confidenceLabel: "Low confidence",
      severity: "info",
      falsePositiveRisk: "high",
    });

    expect(explanation.shortExplanation).toContain("weak");
    expect(explanation.auditorInterpretation).toContain("weak signal");
    expect(explanation.recommendedNextStep).toContain(
      "informational review item",
    );
  });

  test("builds explanation from evidence bundle", () => {
    const finding = makeFinding({
      patternId: "P06-V2",
      patternName: "idor-ownership-v2",
      title: "IDOR ownership risk",
      file: "src/app/api/posts/[id]/route.ts",
      line: 18,
      severity: "critical",
      confidence: "high",
      whatIsWrong: "Object lookup uses params.id without owner scope.",
      whyThisHappened: "The query is not scoped by currentUser.id.",
      whatToDo: "Add ownerId/currentUser.id to the database query.",
    });

    const bundle = buildEvidenceBundleFromFinding(finding);
    const explanation = buildConfidenceExplanationFromEvidenceBundle(bundle);

    expect(explanation).toMatchObject({
      patternId: "P06-V2",
      patternName: "idor-ownership-v2",
      title: "IDOR ownership risk",
      confidence: "high",
      severity: "critical",
    });

    expect(explanation.shortExplanation).toContain("ownership/IDOR");
  });

  test("builds and sorts confidence explanations from findings", () => {
    const explanations = buildConfidenceExplanationsFromFindings([
      makeFinding({
        patternId: "P07-V2",
        patternName: "write-validation-v2",
        title: "Validation issue",
        severity: "warning",
        confidence: "medium",
        file: "src/app/api/users/route.ts",
        line: 20,
      }),
      makeFinding({
        patternId: "P06-V2",
        patternName: "idor-ownership-v2",
        title: "IDOR issue",
        severity: "critical",
        confidence: "high",
        file: "src/app/api/posts/[id]/route.ts",
        line: 10,
      }),
      makeFinding({
        patternId: "P04-V2",
        patternName: "private-route-auth-v2",
        title: "Ignored clean result",
        status: "clean",
        severity: "high",
        confidence: "high",
        file: "src/app/dashboard/page.tsx",
      }),
    ]);

    expect(explanations).toHaveLength(2);
    expect(explanations.map((item) => item.patternId)).toEqual([
      "P06-V2",
      "P07-V2",
    ]);
  });

  test("infers confidence families", () => {
    expect(
      inferConfidenceFamily(
        makeFinding({
          patternId: "P10-V2",
          title: "Source line and sink line taint flow",
          note: "Source line 1\nSink line 2",
        }),
      ),
    ).toBe("taint");

    expect(
      inferConfidenceFamily(
        makeFinding({
          patternId: "P04-V2",
          title: "Private route auth missing",
        }),
      ),
    ).toBe("auth");

    expect(
      inferConfidenceFamily(
        makeFinding({
          patternId: "P07-V2",
          title: "Validation schema missing",
        }),
      ),
    ).toBe("validation");

    expect(
      inferConfidenceFamily(
        makeFinding({
          patternId: "P06-V2",
          title: "IDOR ownership issue",
        }),
      ),
    ).toBe("ownership");

    expect(
      inferConfidenceFamily(
        makeFinding({
          patternId: "P15-V2",
          title: "Client boundary service role issue",
          note: "Import chain: a -> b",
        }),
      ),
    ).toBe("import_boundary");

    expect(
      inferConfidenceFamily(
        makeFinding({
          patternId: "P12-V2",
          title: "Expensive endpoint without rate limit",
        }),
      ),
    ).toBe("rate_limit");

    expect(
      inferConfidenceFamily(
        makeFinding({
          patternId: "P18-V2",
          title: "Supabase RLS policy risk",
        }),
      ),
    ).toBe("rls");

    expect(
      inferConfidenceFamily(
        makeFinding({
          patternId: "P19-V2",
          title: "Dependency npm audit advisory",
        }),
      ),
    ).toBe("dependency");

    expect(
      inferConfidenceFamily(
        makeFinding({
          patternId: "P20-V2",
          title: "Security config headers missing",
        }),
      ),
    ).toBe("config");

    expect(
      inferConfidenceFamily(
        makeFinding({
          patternId: "P99",
          title: "Runtime probe failed",
          note: "Runtime probe evidence",
        }),
      ),
    ).toBe("runtime");

    expect(
      inferConfidenceFamily(
        makeFinding({
          patternId: "P99",
          title: "Unknown static issue",
        }),
      ),
    ).toBe("generic");
  });

  test("adds import graph factor for boundary findings", () => {
    const explanation = buildConfidenceExplanationFromFinding(
      makeFinding({
        patternId: "P15-V2",
        patternName: "supabase-client-boundary-v2",
        title: "Client component imports server admin client",
        confidence: "high",
        severity: "critical",
        note: "Import chain: src/components/AdminPanel.tsx -> src/lib/server-admin-client.ts",
      }),
    );

    expect(explanation.factors).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          title: "Import graph evidence",
          effect: "raises_confidence",
        }),
      ]),
    );

    expect(explanation.whatWouldIncreaseConfidence).toEqual(
      expect.arrayContaining([
        expect.stringContaining("full client-to-server/admin import chain"),
      ]),
    );

    expect(explanation.whatWouldDecreaseConfidence).toEqual(
      expect.arrayContaining([expect.stringContaining("type-only")]),
    );
  });

  test("adds SQL policy factor for RLS findings", () => {
    const explanation = buildConfidenceExplanationFromFinding(
      makeFinding({
        patternId: "P18-V2",
        patternName: "supabase-rls-v2",
        title: "Supabase Row Level Security risk",
        confidence: "high",
        severity: "critical",
        note: "SQL/RLS evidence: create policy unsafe on posts using (true)",
      }),
    );

    expect(explanation.factors).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          title: "SQL policy evidence",
          effect: "raises_confidence",
        }),
      ]),
    );

    expect(explanation.whatWouldIncreaseConfidence).toEqual(
      expect.arrayContaining([expect.stringContaining("CREATE POLICY")]),
    );
  });

  test("adds dependency advisory factor for dependency findings", () => {
    const explanation = buildConfidenceExplanationFromFinding(
      makeFinding({
        patternId: "P19-V2",
        patternName: "dependency-risk-v2",
        title: "Critical vulnerable dependency: lodash",
        confidence: "high",
        severity: "critical",
        note: "Dependency evidence: npm audit advisory. Patched versions: >=4.17.21",
      }),
    );

    expect(explanation.factors).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          title: "Dependency advisory evidence",
          effect: "raises_confidence",
        }),
      ]),
    );

    expect(explanation.whatWouldIncreaseConfidence).toEqual(
      expect.arrayContaining([expect.stringContaining("advisory URL")]),
    );
  });

  test("adds config confidence guidance for security config findings", () => {
    const explanation = buildConfidenceExplanationFromFinding(
      makeFinding({
        patternId: "P20-V2",
        patternName: "security-config-v2",
        title: "Next.js config missing security header",
        confidence: "medium",
        severity: "high",
        note: "Next.js config evidence: Missing security header: content-security-policy",
      }),
    );

    expect(explanation.shortExplanation).toContain("security configuration");

    expect(explanation.whatWouldIncreaseConfidence).toEqual(
      expect.arrayContaining([expect.stringContaining("runtime headers")]),
    );

    expect(explanation.whatWouldDecreaseConfidence).toEqual(
      expect.arrayContaining([expect.stringContaining("hosting/CDN")]),
    );
  });

  test("gives launch-blocking high-confidence findings a fix-first recommendation", () => {
    const explanation = buildConfidenceExplanationFromFinding(
      makeFinding({
        patternId: "P06-V2",
        patternName: "idor-ownership-v2",
        title: "IDOR ownership risk",
        confidence: "high",
        severity: "critical",
        launchBlocking: true,
        note: "Ownership evidence: request id without owner scope.",
      }),
    );

    expect(explanation.recommendedNextStep).toBe(
      "Fix first, then add a regression test proving the unsafe path fails.",
    );
    expect(explanation.auditorInterpretation).toContain("strong audit finding");
  });

  test("formats confidence explanation as markdown", () => {
    const explanation = buildConfidenceExplanationFromFinding(
      makeFinding({
        patternId: "P04-V2",
        patternName: "private-route-auth-v2",
        title: "Private route without auth",
        confidence: "high",
        severity: "high",
        file: "src/app/dashboard/page.tsx",
      }),
    );

    const markdown = formatConfidenceExplanationMarkdown(explanation);

    expect(markdown).toContain("### Private route without auth");
    expect(markdown).toContain("Pattern: P04-V2");
    expect(markdown).toContain("Confidence: High confidence");
    expect(markdown).toContain("False-positive risk:");
    expect(markdown).toContain("Factors:");
    expect(markdown).toContain("What would increase confidence:");
    expect(markdown).toContain("What would decrease confidence:");
    expect(markdown).toContain("Auditor interpretation:");
    expect(markdown).toContain("Recommended next step:");
  });

  test("explanation structure is complete for auditor use", () => {
    const explanation = buildConfidenceExplanationFromFinding(
      makeFinding({
        patternId: "P06-V2",
        patternName: "idor-ownership-v2",
        title: "IDOR ownership risk",
        severity: "critical",
        confidence: "high",
      }),
    );

    expect(explanation.id).toContain("confidence");
    expect(explanation.patternId).toBeTruthy();
    expect(explanation.patternName).toBeTruthy();
    expect(explanation.title).toBeTruthy();
    expect(explanation.confidenceLabel).toBeTruthy();
    expect(explanation.shortExplanation).toBeTruthy();
    expect(explanation.whyThisConfidence).toBeTruthy();
    expect(explanation.factors.length).toBeGreaterThan(0);
    expect(explanation.whatWouldIncreaseConfidence.length).toBeGreaterThan(0);
    expect(explanation.whatWouldDecreaseConfidence.length).toBeGreaterThan(0);
    expect(explanation.auditorInterpretation).toBeTruthy();
    expect(explanation.falsePositiveRisk).toBeTruthy();
    expect(explanation.recommendedNextStep).toBeTruthy();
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
