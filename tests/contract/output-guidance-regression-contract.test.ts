import { describe, expect, it } from "vitest";
import { describeAuditFindingForUsers } from "@procli/audit/reporting/finding-presentation";
import type { AuditCommandResult } from "@procli/analysis/commands/audit.command";
import type { DetectionResult } from "@procli/audit/types/pattern";
import { getPublicRuleGuidance } from "@procli/quality/reporting/public-rule-guidance-catalog";
import { renderPublicJsonReport } from "@procli/quality/renderers/public-json-report";
import { renderStrictQualityTerminalReport } from "@procli/quality/renderers/terminal-renderer";
import type { Finding } from "@procli/quality/findings/finding.types";
import type { QualityReport } from "@procli/quality/quality-result";
import { buildAgentAuditReport } from "@procli/analysis/reporting/agent-json-report";

function auditFinding(overrides: Partial<DetectionResult>): DetectionResult {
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

function qualityFinding(overrides: Partial<Finding>): Finding {
  return {
    id: "quality-confirmed",
    ruleId: "D-001",
    ruleName: "API request has no error handling",
    category: "api",
    severity: "critical",
    confidence: "confirmed",
    maturity: "stable",
    filePath: "src/app/api/orders/route.ts",
    startLine: 42,
    title: "API request has no error handling",
    problem: "fetch() has no visible handled failure path.",
    evidence: [
      {
        kind: "call-expression",
        message: "fetch('/api/orders') has no catch handler or typed error result.",
        filePath: "src/app/api/orders/route.ts",
        line: 42,
        column: 5,
      },
    ],
    whyItMatters:
      "Unhandled request failures create silent UI failures, unclear logs, and inconsistent recovery behavior.",
    recommendation:
      "Wrap the request in a typed success/error path and make callers handle the failure state.",
    impactAreas: ["reliability"],
    relatedFiles: [],
    tags: ["api"],
    dedupeKey: "D-001:src/app/api/orders/route.ts",
    ...overrides,
  };
}

function qualityReport(findings: Finding[]): QualityReport {
  return {
    tool: "procli-quality",
    version: "0.1.0",
    schemaVersion: "1.0.0",
    scannedAt: "2026-01-01T00:00:00.000Z",
    project: {
      rootPath: "/repo",
      packageName: "repo",
      framework: "next",
      language: "typescript",
      packageManager: "npm",
      isMonorepo: false,
      riskLevel: "medium",
      summary: "Output guidance regression fixture",
    } as never,
    summary: {
      overallScore: 62,
      grade: "D",
      criticalCount: findings.filter((item) => item.severity === "critical").length,
      warningCount: findings.filter((item) => item.severity === "warning").length,
      infoCount: findings.filter((item) => item.severity === "info").length,
      totalFindings: findings.length,
      filesScanned: 3,
      filesSkipped: 0,
      linesAnalyzed: 300,
      subscores: {
        architecture: 80,
        typeSafety: 65,
        maintainability: 72,
        testing: 85,
        uiQuality: 90,
        dataApiQuality: 60,
        performance: 90,
        configuration: 90,
      },
    },
    findings,
    groupedFindings: findings.map((finding) => ({
      key: `${finding.category}::${finding.ruleId}`,
      title: finding.title,
      severity: finding.severity,
      count: 1,
      relatedFindingIds: [finding.id],
      findings: [finding],
    })),
    skippedFiles: [],
    recommendations: [
      {
        id: "quality-rec-1",
        title: "Handle API request failures",
        action:
          "Wrap the API request in a typed success/error result and handle the error state at the caller.",
        reason:
          "Unhandled request failures create silent UI failures and inconsistent recovery behavior.",
        priority: 1,
        severity: "critical",
        category: "api",
        relatedFindingIds: ["quality-confirmed"],
        filePaths: ["src/app/api/orders/route.ts"],
        examples: [],
      } as never,
    ],
    metadata: {
      durationMs: 10,
      baselineUsed: false,
    },
  };
}

describe("output guidance regression contract", () => {
  it("preserves audit fix guidance for high-risk SaaS and security families", () => {
    const p21 = describeAuditFindingForUsers(
      auditFinding({
        patternId: "P21-V2",
        patternName: "SaaS access-control boundary gap",
        title: "SaaS access-control boundary gap",
        file: "src/app/api/github/installations/callback-sync/route.ts",
        line: 16,
        whatIsWrong:
          "A SaaS boundary trusts installation_id without the expected server-side control.",
        note:
          "GitHub installation callback reads installation_id and syncs repositories without visible signed, user-bound install-state verification.",
      }),
    );
    expect(p21.whyItMatters).toContain("multi-tenant SaaS boundaries");
    expect(p21.fixSteps.join("\n")).toContain("HMAC-signed");
    expect(p21.aiFixInstruction).toContain("Verify HMAC-signed GitHub install state");

    const p13 = describeAuditFindingForUsers(
      auditFinding({
        patternId: "P13-V2",
        patternName: "raw-error-returned-v2",
        title: "Raw error returned",
        file: "src/app/api/dashboard/reports/[reportId]/route.ts",
        whatIsWrong: "A catch block appears to return raw error details to the client.",
      }),
    );
    expect(p13.missingControl).toContain("generic client error");
    expect(p13.fixSteps.join("\n")).toContain("error.stack");
    expect(p13.whatNotToDo).toContain(
      "Do not return `error`, `err`, `error.message`, or `error.stack` in API JSON.",
    );

    const p18 = describeAuditFindingForUsers(auditFinding({}));
    expect(p18.riskySource).toContain("query parameter");
    expect(p18.dangerousSink).toContain("NextResponse.redirect");
    expect(p18.missingControl).toContain("same-origin validation");
    expect(p18.fixSteps.join("\n")).toContain("reject `//`");

    const p19 = describeAuditFindingForUsers(
      auditFinding({
        patternId: "P19-V2",
        patternName: "raw-sql-interpolation-v2",
        title: "Raw SQL interpolation",
        file: "src/app/api/search/route.ts",
        line: 33,
        whatIsWrong: "searchParams q reaches prisma.$queryRawUnsafe.",
      }),
    );
    expect(p19.riskySource).toContain("request-controlled value");
    expect(p19.dangerousSink).toContain("queryRawUnsafe");
    expect(p19.fixSteps.join("\n")).toContain("query builder");
    expect(p19.whatNotToDo).toContain("Do not rely on manual escaping.");

    const p12 = describeAuditFindingForUsers(
      auditFinding({
        patternId: "P12-V2",
        patternName: "expensive-rate-limit-v2",
        title: "Expensive AI call without rate limit",
        file: "src/app/api/chat/route.ts",
        line: 28,
        confidence: "medium",
        launchBlocking: false,
        whatIsWrong: "AI provider call appears before quota guard.",
      }),
    );
    expect(p12.fixSteps.join("\n")).toContain("pre-call auth");
    expect(p12.whatNotToDo).toContain(
      "Do not add a rate limiter after the expensive AI/payment/provider call.",
    );
    expect(p12.aiFixInstruction).toContain("before the expensive provider call");
  });

  it("preserves audit guidance fields in the agent JSON handoff", () => {
    const report = buildAgentAuditReport(auditResult([auditFinding({})]));
    const finding = report.findings[0] ?? {};

    expect(finding).toMatchObject({
      findingStatus: "CONFIRMED",
      userFacingGroup: "confirmed_issues",
      scoreImpact: "STRONG",
      evidenceComplete: true,
      evidence: expect.any(String),
      riskySource: expect.stringContaining("query parameter"),
      dangerousSink: expect.stringContaining("NextResponse.redirect"),
      missingControl: expect.stringContaining("allowlist"),
      fixSteps: expect.arrayContaining([
        expect.stringContaining("reject `//` protocol-relative values"),
      ]),
      whatNotToDo: expect.arrayContaining([
        expect.stringContaining("includes(domain)"),
      ]),
      aiFixInstruction: expect.stringContaining("src/app/auth/callback/route.ts:19"),
    });
  });

  it("preserves quality guidance in raw JSON and public rule guidance", () => {
    const findings = [
      qualityFinding({ id: "quality-confirmed" }),
      qualityFinding({
        id: "quality-likely",
        ruleId: "D-002",
        ruleName: "Response status is not checked",
        title: "Response status is not checked",
        severity: "warning",
        confidence: "likely",
        dedupeKey: "D-002:src/app/api/orders/route.ts",
      }),
      qualityFinding({
        id: "quality-review",
        ruleId: "E-013",
        ruleName: "Public function missing explicit types",
        category: "typescript",
        title: "Public function is missing explicit types",
        severity: "warning",
        confidence: "confirmed",
        filePath: "src/lib/public-api.ts",
        dedupeKey: "E-013:src/lib/public-api.ts",
      }),
    ];
    const payload = JSON.parse(
      renderPublicJsonReport(qualityReport(findings), {
        includeRawFindings: true,
      }),
    );

    expect(payload.rawFindings).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          ruleId: "D-001",
          confidence: "confirmed",
          evidence: expect.arrayContaining([
            expect.objectContaining({
              message: expect.stringContaining("no catch handler"),
            }),
          ]),
          whyItMatters: expect.stringContaining("Unhandled request failures"),
          recommendation: expect.stringContaining("typed success/error path"),
        }),
      ]),
    );
    expect(payload.metadata.findingStatus).toMatchObject({
      confirmed: 1,
      likely: 1,
      review: 1,
      actionable: 2,
    });

    const guidance = getPublicRuleGuidance({ ruleId: "D-001" });
    expect(guidance.recommendedFix).toContain("typed failure result");
    expect(guidance.safeFixOrder).toEqual(
      expect.arrayContaining([
        expect.stringContaining("Add try/catch or equivalent error handling"),
      ]),
    );
    expect(guidance.doNotDo).toEqual(
      expect.arrayContaining([
        "Do not swallow the error silently.",
        "Do not expose raw internal errors directly to users.",
      ]),
    );
  });

  it("keeps confirmed and likely quality work separate from review queue output", () => {
    const output = renderStrictQualityTerminalReport(
      qualityReport([
        qualityFinding({ id: "quality-confirmed" }),
        qualityFinding({
          id: "quality-likely",
          ruleId: "D-002",
          ruleName: "Response status is not checked",
          title: "Response status is not checked",
          severity: "warning",
          confidence: "likely",
          dedupeKey: "D-002:src/app/api/orders/route.ts",
        }),
        qualityFinding({
          id: "quality-review",
          ruleId: "E-013",
          ruleName: "Public function missing explicit types",
          category: "typescript",
          title: "Public function is missing explicit types",
          severity: "warning",
          confidence: "confirmed",
          filePath: "src/lib/public-api.ts",
          dedupeKey: "E-013:src/lib/public-api.ts",
        }),
      ]),
      { ci: true, useColor: false },
    );

    expect(output).toContain("2 actionable signals plus 1 review signal");
    expect(output).toContain("Review queue");
    expect(output).toContain(
      "lower-confidence or convention signal",
    );
    expect(output).toContain("Public function is missing explicit types");
  });
});
