import { describe, expect, it } from "vitest";
import {
  buildAgentAuditReport,
} from "@procli/analysis/reporting/agent-json-report";
import type { AuditCommandResult } from "@procli/analysis/commands/audit.command";
import type { DetectionResult } from "@procli/audit/types/pattern";

function finding(overrides: Partial<DetectionResult>): DetectionResult {
  return {
    patternId: "P18-V2",
    patternName: "open-redirect-v2",
    status: "found",
    severity: "high",
    confidence: "high",
    title: "Unsafe redirect target",
    file: "src/app/auth/callback/route.ts",
    line: 19,
    whatIsWrong: "searchParams.get('next') reaches NextResponse.redirect(next).",
    whyThisHappened: "A request-controlled redirect target is trusted.",
    whatToDo: "Add an allowlist or internal-only redirect constraint.",
    launchBlocking: true,
    note: "Source: searchParams.get('next'); Sink: NextResponse.redirect(next); Missing: allowlist",
    ...overrides,
  };
}

function auditResult(findings: DetectionResult[]): AuditCommandResult {
  return {
    rootDir: process.cwd(),
    fileCount: 2,
    findingCount: findings.length,
    launchBlockingCount: findings.filter((item) => item.launchBlocking).length,
    findingGroups: [],
    findings,
    summary: {
      securityScore: 50,
      grade: "F",
      launchReadiness: "Needs fixes before launch",
      fileCount: 2,
      findingCount: findings.length,
      launchBlockingCount: findings.filter((item) => item.launchBlocking).length,
      criticalCount: 0,
      highCount: findings.length,
      warningCount: 0,
      infoCount: 0,
      mainRiskAreaCount: 0,
    },
  };
}

describe("agent audit JSON report", () => {
  it("includes explanation contract fields while preserving existing fields", () => {
    const report = buildAgentAuditReport(
      auditResult([finding({ fingerprint: "audit-stable-fingerprint" })]),
    );
    const first = report.findings[0] ?? {};

    expect(first).toMatchObject({
      id: "SEC-001",
      fingerprint: "audit-stable-fingerprint",
      findingStatus: "CONFIRMED",
      userFacingGroup: "confirmed_issues",
      scoreImpact: "STRONG",
      evidenceComplete: true,
      riskySource: expect.stringContaining("query parameter"),
      dangerousSink: expect.stringContaining("NextResponse.redirect"),
      missingControl: expect.stringContaining("allowlist"),
      safePatternsChecked: expect.arrayContaining([
        expect.stringContaining("same-origin redirect enforcement"),
      ]),
      whyProcliBelievesThisIsReal: expect.stringContaining("complete local evidence"),
      fix: expect.stringContaining("known-safe destinations"),
      fixSteps: expect.arrayContaining([
        expect.stringContaining("reject `//` protocol-relative values"),
      ]),
      whatNotToDo: expect.arrayContaining([
        expect.stringContaining("includes(domain)"),
      ]),
      aiFixInstruction: expect.stringContaining("src/app/auth/callback/route.ts:19"),
    });

    expect(first).toHaveProperty("problem");
    expect(first).toHaveProperty("evidence");
    expect(first).toHaveProperty("impact");
    expect(first).toHaveProperty("recommendation");
    expect(first).toHaveProperty("verification");
  });

  it("reports detector diagnostics as audit scan limitations", () => {
    const result = auditResult([]);
    result.scanLimitations = [
      "1 detector failure(s) were recorded; findings may be missing for affected audit rules.",
    ];
    result.diagnostics = {
      rootDir: result.rootDir,
      includeCrossFileTaint: false,
      crossFileTaintFlowCount: 0,
      detectorErrorCount: 1,
      failedDetectorIds: ["P01-V2"],
      detectorErrors: [
        {
          patternId: "P01-V2",
          file: "src/app/api/projects/route.ts",
          message: "Synthetic detector failure",
        },
      ],
      scanLimitations: result.scanLimitations,
    };

    const report = buildAgentAuditReport(result);

    expect(report.scan).toMatchObject({
      type: "audit",
      complete: false,
      detectorErrorCount: 1,
      failedDetectorIds: ["P01-V2"],
    });
    expect(report.scan.limitations).toEqual(
      expect.arrayContaining([
        expect.stringContaining("detector failure"),
        expect.stringContaining("P01-V2 failed on src/app/api/projects/route.ts"),
      ]),
    );
  });

  it("keeps review findings out of confirmed counts", () => {
    const report = buildAgentAuditReport(
      auditResult([
        finding({
          patternId: "P16-V2",
          patternName: "security-headers-v2",
          severity: "warning",
          confidence: "medium",
          launchBlocking: false,
          title: "Missing security headers",
          file: "next.config.ts",
          line: 1,
          whatIsWrong: "Security headers are not visible in next.config.",
          whatToDo: "Verify deployed headers.",
        }),
      ]),
    );

    expect(report.summary.confirmedFindingCount).toBe(0);
    expect(report.summary.reviewFindingCount).toBe(1);
    expect(report.findings[0]).toMatchObject({
      findingStatus: "REVIEW",
      userFacingGroup: "review_items",
      scoreImpact: "LIGHT",
      whyThisIsOnlyReview: expect.stringContaining("configuration review item"),
    });
  });

  it("keeps likely P12 JSON actionable without broken sentence fragments", () => {
    const report = buildAgentAuditReport(
      auditResult([
        finding({
          patternId: "P12-V2",
          patternName: "expensive-rate-limit-v2",
          severity: "high",
          confidence: "medium",
          launchBlocking: false,
          title: "AI call without rate limit",
          file: "src/app/api/chat/route.ts",
          line: 28,
          whatIsWrong: "AI provider call appears before quota guard.",
          whatToDo: "Add pre-call rate limiting.",
        }),
      ]),
    );

    const first = report.findings[0] ?? {};

    expect(first).toMatchObject({
      findingStatus: "LIKELY",
      userFacingGroup: "likely_issues",
      scoreImpact: "MODERATE",
      fixSteps: expect.arrayContaining([
        expect.stringContaining("pre-call auth"),
      ]),
      whatNotToDo: expect.arrayContaining([
        expect.stringContaining("after the expensive AI/payment/provider call"),
      ]),
      aiFixInstruction: expect.stringContaining("before the expensive provider call"),
    });
    expect(String(first.whyProcliBelievesThisIsReal)).not.toContain("one part of.");
  });

  it("does not classify client-trusted role findings as hardcoded secrets", () => {
    const report = buildAgentAuditReport(
      auditResult([
        finding({
          patternId: "P10-V2",
          patternName: "client-trusted-role-v2",
          severity: "critical",
          confidence: "high",
          title: "Client-trusted role",
          file: "src/app/api/admin/route.ts",
          line: 8,
          whatIsWrong:
            "The code grants access based on a role sent by the client.",
          whatToDo:
            "Fetch role, plan, and subscription from trusted server-side state.",
        }),
      ]),
    );

    expect(report.findings[0]).toMatchObject({
      name: "Client-trusted role or plan",
      category: "authorization",
      problem: expect.stringContaining("client-controlled role"),
      impact: expect.stringContaining("forge a role"),
      fix: expect.stringContaining("trusted server-side state"),
    });
    expect(report.findings[0]?.name).not.toBe("Hardcoded secret");
  });

  it("does not classify SaaS access-control boundary findings as hardcoded secrets", () => {
    const report = buildAgentAuditReport(
      auditResult([
        finding({
          patternId: "P21-V2",
          patternName: "SaaS access-control boundary gap",
          severity: "high",
          confidence: "high",
          title: "SaaS access-control boundary gap",
          file: "src/app/api/github/installations/callback-sync/route.ts",
          line: 12,
          whatIsWrong:
            "A SaaS boundary trusts installation_id, projectId, rootPath, admin secret, or raw report data without the expected server-side control.",
          whyThisHappened:
            "The code treats login, route flow, or a convenient request value as enough proof for a sensitive SaaS action.",
          whatToDo:
            "Verify signed state, same-origin, ownership, safe DTO mapping, uploaded-file-only scans, and timing-safe admin verification.",
          note: "Admin secret and installation token evidence are present, but this is an access-control boundary issue.",
        }),
      ]),
    );

    expect(report.findings[0]).toMatchObject({
      name: "SaaS access-control boundary gap",
      category: "saas-access-control",
      problem: expect.stringContaining("SaaS boundary trusts"),
      impact: expect.stringContaining("bind another installation"),
      missingControl: expect.stringContaining("timing-safe"),
      aiFixInstruction: expect.stringContaining("verifyAdminSecret"),
    });
    expect(report.findings[0]?.name).not.toBe("Hardcoded secret");
  });

  it("does not group different P21 root causes under one fix instruction", () => {
    const report = buildAgentAuditReport(
      auditResult([
        finding({
          patternId: "P21-V2",
          patternName: "SaaS access-control boundary gap",
          severity: "high",
          confidence: "high",
          title: "SaaS access-control boundary gap",
          file: "src/app/api/github/installations/callback-sync/route.ts",
          line: 12,
          whatIsWrong:
            "A SaaS boundary trusts installation_id without the expected server-side control.",
          whatToDo:
            "Verify signed GitHub install state before using installation_id.",
          note:
            "GitHub installation callback reads installation_id and syncs repositories without visible signed, user-bound install-state verification.",
        }),
        finding({
          patternId: "P21-V2",
          patternName: "SaaS access-control boundary gap",
          severity: "high",
          confidence: "high",
          title: "SaaS access-control boundary gap",
          file: "src/app/api/dashboard/scans/[scanType]/route.ts",
          line: 32,
          whatIsWrong:
            "A SaaS boundary runs a sensitive action before the expected server-side control.",
          whatToDo:
            "Check ownership before token creation or scan execution.",
          note:
            "Sensitive scan, GitHub token, checkout, or repository sync action appears before a visible ownership or tenant authorization check for the requested resource.",
        }),
      ]),
    );

    expect(report.findings).toHaveLength(2);
    expect(report.findings[0]).toMatchObject({
      missingControl: expect.stringContaining("signed user-bound"),
      aiFixInstruction: expect.stringContaining("HMAC-signed"),
    });
    expect(report.findings[1]).toMatchObject({
      missingControl: expect.stringContaining("ownership"),
      aiFixInstruction: expect.stringContaining("Load the project"),
    });
  });

  it("collapses overlapping authorization findings on one route to the most specific", () => {
    const file = "src/app/api/admin/users/route.ts";
    const report = buildAgentAuditReport(
      auditResult([
        finding({
          patternId: "P04-V2",
          patternName: "Private route no auth",
          severity: "high",
          confidence: "high",
          file,
          line: 1,
          whatIsWrong: "A private route lacks a visible auth guard.",
          note: "private route path; no auth guard before handler",
        }),
        finding({
          patternId: "P10-V2",
          patternName: "Client-trusted roles",
          severity: "critical",
          confidence: "high",
          file,
          line: 5,
          whatIsWrong: "The route trusts a client-supplied role.",
          note: "body.role controls an admin decision",
        }),
        finding({
          patternId: "P08-V2",
          patternName: "Admin no role check",
          severity: "critical",
          confidence: "high",
          file,
          line: 8,
          whatIsWrong: "An admin route lacks a trusted role check.",
          note: "admin route reaches privileged action without requireAdmin",
        }),
        // Distinct problems on the same file must be kept.
        finding({
          patternId: "P06-V2",
          patternName: "IDOR / no ownership check",
          severity: "critical",
          confidence: "high",
          file,
          line: 12,
          whatIsWrong: "A request id is used without an ownership scope.",
          note: "findUnique({ where: { id: params.id } }) without owner scope",
        }),
      ]),
    );

    // The three route-authorization findings (P04/P08/P10) collapse to the most
    // specific one (P08 admin role check); the distinct IDOR finding stays.
    expect(report.findings).toHaveLength(2);
    const names = report.findings.map((item) => item.name);
    expect(names).toContain("Authorization weakness");
    expect(
      report.findings.some((item) => item.category === "authorization"),
    ).toBe(true);
  });
});
