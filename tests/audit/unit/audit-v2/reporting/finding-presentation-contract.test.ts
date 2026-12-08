import { describe, expect, it } from "vitest";
import {
  describeAuditFindingForUsers,
} from "@procli/audit/reporting/finding-presentation";
import type { DetectionResult } from "@procli/audit/types/pattern";

function finding(overrides: Partial<DetectionResult>): DetectionResult {
  return {
    patternId: "P07-V2",
    patternName: "write-validation-v2",
    status: "found",
    severity: "high",
    confidence: "high",
    title: "Write endpoint without validation",
    file: "src/app/api/projects/route.ts",
    line: 12,
    whatIsWrong: "request.json() reaches db.project.create before schema parsing.",
    whyThisHappened: "The route trusts runtime request data.",
    whatToDo: "Validate request input before writing.",
    launchBlocking: true,
    note: "Source: request.json(); Sink: db.project.create(); Missing: schema parse before write",
    ...overrides,
  };
}

describe("Audit V2 finding presentation contract", () => {
  it("explains confirmed findings with evidence, fix steps, and AI-ready instruction", () => {
    const presentation = describeAuditFindingForUsers(finding({}));

    expect(presentation.findingStatus).toBe("CONFIRMED");
    expect(presentation.scoreImpact).toBe("STRONG");
    expect(presentation.evidenceComplete).toBe(true);
    expect(presentation.whatProcliFound).toContain("src/app/api/projects/route.ts:12");
    expect(presentation.whyItMatters).toContain("Validation after the write");
    expect(presentation.whyProcliBelievesThisIsReal).toContain("complete local evidence");
    expect(presentation.missingControl).toContain("schema parsing before unsafe use");
    expect(presentation.fixSteps).toEqual(
      expect.arrayContaining([
        expect.stringContaining("Call `parse` or `safeParse` before any write"),
      ]),
    );
    expect(presentation.whatNotToDo).toContain("Do not validate after writing.");
    expect(presentation.aiFixInstruction).toContain("src/app/api/projects/route.ts:12");
    expect(presentation.aiFixInstruction).toContain("do not hide real findings");
  });

  it("keeps P16 as review wording instead of confirmed vulnerability language", () => {
    const presentation = describeAuditFindingForUsers(
      finding({
        patternId: "P16-V2",
        patternName: "security-headers-v2",
        severity: "warning",
        confidence: "medium",
        title: "Missing security headers",
        file: "next.config.ts",
        line: 1,
        whatIsWrong: "Security headers are not visible in next.config.",
        whatToDo: "Verify deployed headers.",
        launchBlocking: false,
      }),
    );

    expect(presentation.findingStatus).toBe("REVIEW");
    expect(presentation.scoreImpact).toBe("LIGHT");
    expect(presentation.whyThisIsOnlyReview).toContain("configuration review item");
    expect(presentation.whyThisIsOnlyReview).toContain("Local files did not prove");
    expect(presentation.whatProcliFound).toContain("not a confirmed vulnerability");
    expect(presentation.missingEvidence).toContain("Deployment, CDN, reverse-proxy");
  });

  it("explains likely findings with strong and missing evidence", () => {
    const presentation = describeAuditFindingForUsers(
      finding({
        patternId: "P12-V2",
        patternName: "expensive-rate-limit-v2",
        severity: "high",
        confidence: "medium",
        title: "AI call without rate limit",
        file: "src/app/api/chat/route.ts",
        line: 28,
        whatIsWrong: "AI provider call appears before quota guard.",
        whatToDo: "Add pre-call rate limiting.",
        launchBlocking: false,
      }),
    );

    expect(presentation.findingStatus).toBe("LIKELY");
    expect(presentation.scoreImpact).toBe("MODERATE");
    expect(presentation.strongEvidence).toContain("AI provider call");
    expect(presentation.missingEvidence).toContain("complete evidence contract");
    expect(presentation.fixSteps.join("\n")).toContain("pre-call auth");
    expect(presentation.whatNotToDo).toContain(
      "Do not add a rate limiter after the expensive AI/payment/provider call.",
    );
    expect(presentation.aiFixInstruction).toContain(
      "Move auth, rate-limit, quota, idempotency, or abuse checks before the expensive provider call.",
    );
    expect(presentation.aiFixInstruction).toContain(
      "blocked requests return before the provider is called",
    );
  });

  it("explains P18 source, sink, and missing redirect guard", () => {
    const presentation = describeAuditFindingForUsers(
      finding({
        patternId: "P18-V2",
        patternName: "open-redirect-v2",
        title: "Open redirect",
        file: "src/app/auth/callback/route.ts",
        line: 19,
        whatIsWrong: "searchParams.get('next') reaches NextResponse.redirect(next).",
      }),
    );

    expect(presentation.riskySource).toContain("query parameter");
    expect(presentation.dangerousSink).toContain("NextResponse.redirect");
    expect(presentation.missingControl).toContain("allowlist");
    expect(presentation.fixSteps.join("\n")).toContain("reject `//`");
  });

  it("explains P19 raw SQL with parameterized fix guidance", () => {
    const presentation = describeAuditFindingForUsers(
      finding({
        patternId: "P19-V2",
        patternName: "raw-sql-interpolation-v2",
        title: "Raw SQL interpolation",
        file: "src/app/api/search/route.ts",
        line: 33,
        whatIsWrong: "searchParams q reaches prisma.$queryRawUnsafe.",
      }),
    );

    expect(presentation.riskySource).toContain("request-controlled value");
    expect(presentation.dangerousSink).toContain("queryRawUnsafe");
    expect(presentation.fix).toContain("parameterized SQL");
    expect(presentation.whatNotToDo).toContain("Do not rely on manual escaping.");
  });

  it("explains P13 raw error leakage with generic-client-error guidance", () => {
    const presentation = describeAuditFindingForUsers(
      finding({
        patternId: "P13-V2",
        patternName: "Raw error returned",
        title: "Raw error returned",
        file: "src/app/api/dashboard/reports/[reportId]/route.ts",
        line: 18,
        whatIsWrong:
          "A catch block appears to return raw error details to the client.",
        whyThisHappened:
          "Detailed errors are useful during development but become information leaks in production.",
        whatToDo:
          "Log the full error server-side and return a generic error message to the client.",
        note: "Catch block appears to return raw error stack/details to the client",
      }),
    );

    expect(presentation.riskySource).toContain("caught error object");
    expect(presentation.dangerousSink).toContain("client");
    expect(presentation.missingControl).toContain("generic client error");
    expect(presentation.safePatternsChecked).toEqual(
      expect.arrayContaining([
        expect.stringContaining("generic client error response"),
      ]),
    );
    expect(presentation.fixSteps.join("\n")).toContain("error.stack");
    expect(presentation.whatNotToDo).toContain(
      "Do not return `error`, `err`, `error.message`, or `error.stack` in API JSON.",
    );
    expect(presentation.aiFixInstruction).toContain(
      "return a generic client error",
    );
    expect(presentation.aiFixInstruction).toContain("error.stack");
  });

  it("specializes P21 GitHub installation state guidance", () => {
    const presentation = describeAuditFindingForUsers(
      finding({
        patternId: "P21-V2",
        patternName: "SaaS access-control boundary gap",
        title: "SaaS access-control boundary gap",
        file: "src/app/api/github/installations/callback-sync/route.ts",
        line: 16,
        whatIsWrong:
          "A SaaS boundary trusts installation_id without the expected server-side control.",
        whyThisHappened:
          "The code treats a convenient request value as enough proof.",
        whatToDo:
          "Verify signed GitHub install state before using installation_id.",
        note:
          "GitHub installation callback reads installation_id and syncs repositories without visible signed, user-bound install-state verification.",
      }),
    );

    expect(presentation.title).toContain("installation_id");
    expect(presentation.riskySource).toContain("installation_id");
    expect(presentation.dangerousSink).toContain("repository");
    expect(presentation.missingControl).toContain("signed user-bound");
    expect(presentation.fixSteps.join("\n")).toContain("HMAC-signed");
    expect(presentation.aiFixInstruction).toContain(
      "Verify HMAC-signed GitHub install state",
    );
    expect(presentation.aiFixInstruction).toContain("Reject missing");
  });

  it("specializes P21 ownership-before-action guidance", () => {
    const presentation = describeAuditFindingForUsers(
      finding({
        patternId: "P21-V2",
        patternName: "SaaS access-control boundary gap",
        title: "SaaS access-control boundary gap",
        file: "src/app/api/dashboard/scans/[scanType]/route.ts",
        line: 32,
        whatIsWrong:
          "A SaaS boundary runs a sensitive action before the expected server-side control.",
        whyThisHappened:
          "Authentication is treated as ownership proof.",
        whatToDo:
          "Check ownership before token creation or scan execution.",
        note:
          "Sensitive scan, GitHub token, checkout, or repository sync action appears before a visible ownership or tenant authorization check for the requested resource.",
      }),
    );

    expect(presentation.riskySource).toContain("request-controlled project");
    expect(presentation.dangerousSink).toContain("GitHub token creation");
    expect(presentation.missingControl).toContain("ownership");
    expect(presentation.fixSteps.join("\n")).toContain("before any token creation");
    expect(presentation.aiFixInstruction).toContain(
      "Load the project, repository, scan, report, or installation",
    );
  });

  it("specializes P21 rootPath and admin guidance", () => {
    const rootPathPresentation = describeAuditFindingForUsers(
      finding({
        patternId: "P21-V2",
        patternName: "SaaS access-control boundary gap",
        file: "server/src/http/cloud-api.ts",
        line: 9,
        note:
          "API-key scan endpoint appears to accept project.rootPath/rootPath from the request and use it for server-side scanning instead of requiring uploaded file content.",
      }),
    );
    const adminPresentation = describeAuditFindingForUsers(
      finding({
        patternId: "P21-V2",
        patternName: "SaaS access-control boundary gap",
        file: "server/src/http/beta-users-api.ts",
        line: 5,
        note:
          "Admin or onboarding secret is compared with direct string equality instead of a centralized timing-safe verifier.",
      }),
    );

    expect(rootPathPresentation.riskySource).toContain("rootPath");
    expect(rootPathPresentation.fixSteps.join("\n")).toContain("Reject or ignore");
    expect(rootPathPresentation.aiFixInstruction).toContain("Reject or ignore");

    expect(adminPresentation.riskySource).toContain("admin/beta secret");
    expect(adminPresentation.missingControl).toContain("timing-safe");
    expect(adminPresentation.fixSteps.join("\n")).toContain("verifyAdminSecret");
    expect(adminPresentation.aiFixInstruction).toContain("verifyAdminSecret");
  });
});
