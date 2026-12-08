import { describe, expect, test } from "vitest";
import {
  buildEvidenceBundleFromFinding,
  buildEvidenceBundleSummary,
  buildEvidenceItemsFromFinding,
  extractRelatedLocations,
  formatEvidenceBundleMarkdown,
  inferEvidenceKind,
  inferEvidenceTags,
  parseStructuredNoteEvidence,
  type AuditEvidenceItem,
} from "@procli/audit/findings/audit-evidence";
import type { DetectionResult } from "@procli/audit/types/pattern";

describe("audit-v2 audit evidence", () => {
  test("builds evidence bundle from finding", () => {
    const finding = makeFinding({
      patternId: "P06-V2",
      patternName: "idor-ownership-v2",
      title: "IDOR ownership risk",
      file: "src/app/api/posts/[id]/route.ts",
      line: 18,
      severity: "critical",
      confidence: "high",
      launchBlocking: true,
      whatIsWrong: "Object lookup uses params.id without owner scope.",
      whyThisHappened: "The query is not scoped by currentUser.id.",
      whatToDo: "Add ownerId/currentUser.id to the database query.",
      note: "Ownership evidence: params.id used without ownerId scope.",
    });

    const bundle = buildEvidenceBundleFromFinding(finding);

    expect(bundle).toMatchObject({
      patternId: "P06-V2",
      patternName: "idor-ownership-v2",
      title: "IDOR ownership risk",
      severity: "critical",
      confidence: "high",
      launchBlocking: true,
      primaryLocation: {
        filePath: "src/app/api/posts/[id]/route.ts",
        line: 18,
      },
    });

    expect(bundle.findingId).toContain("p06-v2");
    expect(bundle.items.length).toBeGreaterThanOrEqual(1);
    expect(bundle.summary).toMatchObject({
      evidenceCount: bundle.items.length,
      highConfidenceCount: bundle.items.length,
      strongestSeverity: "critical",
    });
  });

  test("builds base evidence item from finding", () => {
    const finding = makeFinding({
      patternId: "P07-V2",
      patternName: "write-validation-v2",
      title: "Write endpoint without validation",
      file: "src/app/api/users/route.ts",
      line: 22,
      severity: "high",
      confidence: "medium",
      whatIsWrong: "request.json() reaches db.user.update without validation.",
      whyThisHappened:
        "No safeParse or validation guard is visible before write.",
      whatToDo: "Validate request body before writing.",
    });

    const items = buildEvidenceItemsFromFinding(finding);

    expect(items[0]).toMatchObject({
      kind: "validation_model",
      title: "Write endpoint without validation",
      severity: "high",
      confidence: "medium",
      location: {
        filePath: "src/app/api/users/route.ts",
        line: 22,
      },
      summary: "request.json() reaches db.user.update without validation.",
      reason: "No safeParse or validation guard is visible before write.",
      remediation: "Validate request body before writing.",
      patternId: "P07-V2",
      patternName: "write-validation-v2",
    });

    expect(items[0]?.id).toContain("evidence-p07-v2");
    expect(items[0]?.tags).toEqual(
      expect.arrayContaining(["p07-v2", "validation"]),
    );
  });

  test("parses source and sink evidence from structured note", () => {
    const finding = makeFinding({
      patternId: "P10-V2",
      patternName: "client-trusted-role-v2",
      title: "Client trusted role reaches admin decision",
      file: "src/app/api/admin/route.ts",
      line: 10,
      note: [
        "Source line 4: const body = await request.json()",
        "Sink line 9: if (body.role === 'admin')",
      ].join("\n"),
    });

    const items = parseStructuredNoteEvidence(finding);

    expect(items).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          kind: "ast_taint",
          title: "Tainted source evidence",
          location: {
            filePath: "src/app/api/admin/route.ts",
            line: 4,
          },
          tags: expect.arrayContaining(["source", "taint", "p10-v2"]),
        }),
        expect.objectContaining({
          kind: "ast_taint",
          title: "Risky sink evidence",
          location: {
            filePath: "src/app/api/admin/route.ts",
            line: 9,
          },
          tags: expect.arrayContaining(["sink", "taint", "p10-v2"]),
        }),
      ]),
    );
  });

  test("parses import boundary evidence from structured note", () => {
    const finding = makeFinding({
      patternId: "P15-V2",
      patternName: "supabase-client-boundary-v2",
      title: "Client component imports server admin client",
      file: "src/components/AdminPanel.tsx",
      line: 1,
      note: "Import chain: src/components/AdminPanel.tsx -> src/lib/supabase-server.ts",
    });

    const items = parseStructuredNoteEvidence(finding);

    expect(items).toEqual([
      expect.objectContaining({
        kind: "import_boundary",
        title: "Import boundary evidence",
        summary:
          "Import chain: src/components/AdminPanel.tsx -> src/lib/supabase-server.ts",
        tags: expect.arrayContaining(["import-graph", "client-boundary"]),
      }),
    ]);
  });

  test("parses validation ownership and runtime evidence from structured note", () => {
    const finding = makeFinding({
      patternId: "P20-V2",
      patternName: "security-config-v2",
      title: "Runtime security header issue",
      note: [
        "Validation evidence: no schema before write",
        "Ownership evidence: missing ownerId scope",
        "Runtime probe evidence: missing x-frame-options",
      ].join("\n"),
    });

    const items = parseStructuredNoteEvidence(finding);

    expect(items.map((item) => item.kind)).toEqual([
      "validation_model",
      "ownership_model",
      "runtime_probe",
    ]);

    expect(items.map((item) => item.title)).toEqual([
      "Validation evidence",
      "Ownership evidence",
      "Runtime probe evidence",
    ]);
  });

  test("returns no structured evidence when note is empty", () => {
    const finding = makeFinding({
      note: "",
    });

    expect(parseStructuredNoteEvidence(finding)).toEqual([]);
  });

  test("extracts related source sink and import-chain locations", () => {
    const finding = makeFinding({
      file: "src/app/api/admin/route.ts",
      note: [
        "Source line 4: const body = await request.json()",
        "Sink line 9: if (body.role === 'admin')",
        "Import chain: src/components/AdminPanel.tsx -> src/lib/server-admin-client.ts",
      ].join("\n"),
    });

    const locations = extractRelatedLocations(finding);

    expect(locations).toEqual([
      {
        filePath: "src/app/api/admin/route.ts",
        line: 4,
        symbolName: "source",
      },
      {
        filePath: "src/app/api/admin/route.ts",
        line: 9,
        symbolName: "sink",
      },
      {
        filePath: "src/components/AdminPanel.tsx",
        line: 1,
        symbolName: "import-chain",
      },
      {
        filePath: "src/lib/server-admin-client.ts",
        line: 1,
        symbolName: "import-chain",
      },
    ]);
  });

  test("infers evidence kind for major finding families", () => {
    expect(
      inferEvidenceKind(
        makeFinding({
          patternId: "P18-V2",
          patternName: "supabase-rls-v2",
          title: "Supabase Row Level Security risk",
        }),
      ),
    ).toBe("database_policy");

    expect(
      inferEvidenceKind(
        makeFinding({
          patternId: "P19-V2",
          patternName: "dependency-risk-v2",
          title: "Dependency security risk",
        }),
      ),
    ).toBe("dependency_audit");

    expect(
      inferEvidenceKind(
        makeFinding({
          patternId: "P20-V2",
          patternName: "security-config-v2",
          title: "Security configuration header risk",
        }),
      ),
    ).toBe("config_model");

    expect(
      inferEvidenceKind(
        makeFinding({
          patternId: "P15-V2",
          patternName: "supabase-client-boundary-v2",
          title: "Client boundary issue",
          note: "Import chain: a -> b",
        }),
      ),
    ).toBe("import_boundary");

    expect(
      inferEvidenceKind(
        makeFinding({
          patternId: "P06-V2",
          patternName: "idor-ownership-v2",
          title: "IDOR ownership risk",
        }),
      ),
    ).toBe("ownership_model");

    expect(
      inferEvidenceKind(
        makeFinding({
          patternId: "P07-V2",
          patternName: "write-validation-v2",
          title: "Input validation missing",
        }),
      ),
    ).toBe("validation_model");

    expect(
      inferEvidenceKind(
        makeFinding({
          patternId: "P04-V2",
          patternName: "private-route-auth-v2",
          title: "Private route auth missing",
        }),
      ),
    ).toBe("auth_model");

    expect(
      inferEvidenceKind(
        makeFinding({
          patternId: "P10-V2",
          patternName: "client-trusted-role-v2",
          title: "Client trusted role",
          note: "Source line 1\nSink line 2",
        }),
      ),
    ).toBe("ast_taint");
  });

  test("infers evidence tags", () => {
    const tags = inferEvidenceTags(
      makeFinding({
        patternId: "P12-V2",
        patternName: "expensive-rate-limit-v2",
        title: "AI endpoint without rate limit",
        whatIsWrong:
          "Expensive provider call reaches OpenAI without auth, rate limit, or quota.",
        note: "Runtime probe and HTTP evidence available.",
        launchBlocking: true,
      }),
    );

    expect(tags).toEqual(
      expect.arrayContaining([
        "p12-v2",
        "expensive-rate-limit-v2",
        "launch-blocking",
        "auth",
        "rate-limit",
        "runtime",
      ]),
    );
  });

  test("builds evidence bundle summary", () => {
    const items: AuditEvidenceItem[] = [
      makeEvidenceItem({
        kind: "static_pattern",
        severity: "warning",
        confidence: "low",
        location: {
          filePath: "a.ts",
          line: 1,
        },
      }),
      makeEvidenceItem({
        kind: "ast_taint",
        severity: "critical",
        confidence: "high",
        location: {
          filePath: "b.ts",
          line: 2,
        },
      }),
      makeEvidenceItem({
        kind: "ast_taint",
        severity: "high",
        confidence: "medium",
        location: {
          filePath: "b.ts",
          line: 3,
        },
      }),
    ];

    const summary = buildEvidenceBundleSummary(items, "info");

    expect(summary).toEqual({
      evidenceCount: 3,
      highConfidenceCount: 1,
      mediumConfidenceCount: 1,
      lowConfidenceCount: 1,
      kinds: ["static_pattern", "ast_taint"],
      files: ["a.ts", "b.ts"],
      strongestSeverity: "critical",
    });
  });

  test("uses fallback severity when evidence items are empty", () => {
    const summary = buildEvidenceBundleSummary([], "high");

    expect(summary).toEqual({
      evidenceCount: 0,
      highConfidenceCount: 0,
      mediumConfidenceCount: 0,
      lowConfidenceCount: 0,
      kinds: [],
      files: [],
      strongestSeverity: "high",
    });
  });

  test("formats evidence bundle as markdown", () => {
    const bundle = buildEvidenceBundleFromFinding(
      makeFinding({
        patternId: "P04-V2",
        patternName: "private-route-auth-v2",
        title: "Private route without auth",
        file: "src/app/dashboard/page.tsx",
        line: 5,
        severity: "high",
        confidence: "high",
        launchBlocking: true,
        whatIsWrong: "Dashboard route has no auth guard.",
      }),
    );

    const markdown = formatEvidenceBundleMarkdown(bundle);

    expect(markdown).toContain("### Private route without auth");
    expect(markdown).toContain("Pattern: P04-V2");
    expect(markdown).toContain("Severity: high");
    expect(markdown).toContain("Launch blocking: yes");
    expect(markdown).toContain("src/app/dashboard/page.tsx:5");
    expect(markdown).toContain("Evidence:");
  });

  test("dedupes duplicate structured evidence items", () => {
    const finding = makeFinding({
      patternId: "P10-V2",
      note: [
        "Source line 4: const body = await request.json()",
        "Source line 4: const body = await request.json()",
      ].join("\n"),
    });

    const items = buildEvidenceItemsFromFinding(finding);

    const sourceItems = items.filter(
      (item) => item.title === "Tainted source evidence",
    );

    expect(sourceItems).toHaveLength(1);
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

function makeEvidenceItem(
  overrides: Partial<AuditEvidenceItem> = {},
): AuditEvidenceItem {
  return {
    id: overrides.id ?? "evidence:test",
    kind: overrides.kind ?? "static_pattern",
    title: overrides.title ?? "Evidence item",
    severity: overrides.severity ?? "high",
    confidence: overrides.confidence ?? "high",
    location: overrides.location ?? {
      filePath: "src/app/page.tsx",
      line: 1,
    },
    summary: overrides.summary ?? "Evidence summary",
    sourceText: overrides.sourceText,
    reason: overrides.reason ?? "Evidence reason",
    remediation: overrides.remediation,
    patternId: overrides.patternId,
    patternName: overrides.patternName,
    relatedLocations: overrides.relatedLocations,
    tags: overrides.tags ?? [],
  };
}
