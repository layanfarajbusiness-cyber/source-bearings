import { describe, expect, it } from "vitest";
import { formatAuditCliReport } from "@procli/audit/reporting/cli-audit-report";
import type { AuditCommandResult } from "@procli/analysis/commands/audit.command";
import { expectedAuditV2PatternIds } from "@procli/audit/patterns/pattern-registry";

function stripAnsi(value: string): string {
  return value.replace(/\u001b\[[0-9;]*m/g, "");
}

describe("formatAuditCliReport", () => {
  it("prints a human-readable prioritized report", () => {
    const result: AuditCommandResult = {
      rootDir: "fixture",
      fileCount: 2,
      findingCount: 3,
      launchBlockingCount: 3,
      findingGroups: [
        {
          file: "src/app/api/admin/users/route.ts",
          totalFindings: 3,
          launchBlockingCount: 3,
          highestSeverity: "critical",
          highestConfidence: "high",
          patternIds: ["P04-V2", "P07-V2", "P08-V2"],
          lines: [1, 4],
          primaryFinding: {
            patternId: "P08-V2",
            patternName: "Admin no role check",
            severity: "critical",
            confidence: "high",
            title: "Admin no role check",
            line: 4,
            whatIsWrong: "Admin operation has no role check.",
            whatToDo: "Add admin role authorization.",
          },
          summary:
            "src/app/api/admin/users/route.ts has 3 risks across P04-V2, P07-V2, P08-V2. 3 launch-blocking.",
        },
      ],
      auditV2Contract: {
        patternsRun: expectedAuditV2PatternIds.length,
        patternIdsRun: ["P04-V2", "P07-V2", "P08-V2"],
        findingCount: 3,
      },
      findings: [],
    };

    const output = formatAuditCliReport(result);

    expect(output).toContain("PROCLI AUDIT REPORT");
    expect(output).toContain("Confirmed issues");
    expect(output).toContain("Likely issues");
    expect(output).toContain("Review items");
    expect(output).toContain("Top launch blockers");
    expect(output).toContain("Admin API route");
    expect(output).toContain("Fix order");
    expect(output).toContain("Add server-side authentication");
    expect(output).toContain("Add admin role authorization");
    expect(output).toContain("Checks:");
    expect(output).toContain("missing auth guard");
    expect(output).toContain("unvalidated input before write");
    expect(output).toContain("src/app/api/admin/users/route.ts line");
    expect(output).toContain("Severity/confidence:");
    expect(output).toContain("AI-assistant fix instruction:");
    expect(output).not.toContain("Checks: security-sensitive implementation review");
    expect(output).toContain("Full detail: run procli audit --json");
  });

  it("prints scan limitations when detector diagnostics are present", () => {
    const result: AuditCommandResult = {
      rootDir: "fixture",
      fileCount: 1,
      findingCount: 0,
      launchBlockingCount: 0,
      findingGroups: [],
      auditV2Contract: {
        patternsRun: expectedAuditV2PatternIds.length,
        patternIdsRun: expectedAuditV2PatternIds,
        findingCount: 0,
        detectorErrorCount: 1,
      },
      diagnostics: {
        rootDir: "fixture",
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
        scanLimitations: [
          "1 detector failure(s) were recorded; findings may be missing for affected audit rules.",
        ],
      },
      scanLimitations: [
        "1 detector failure(s) were recorded; findings may be missing for affected audit rules.",
      ],
      findings: [],
    };

    const output = stripAnsi(formatAuditCliReport(result));

    expect(output).toContain("Scan limitations");
    expect(output).toContain("detector failure");
    expect(output).toContain(
      "P01-V2 on src/app/api/projects/route.ts: Synthetic detector failure",
    );
    expect(output).toContain("No findings detected.");
  });

  it("groups confirmed, likely, and review items separately", () => {
    const result: AuditCommandResult = {
      rootDir: "fixture",
      fileCount: 3,
      findingCount: 3,
      launchBlockingCount: 1,
      findingGroups: [
        makeGroup({
          file: "src/app/api/projects/route.ts",
          patternIds: ["P07-V2"],
          launchBlockingCount: 1,
          primaryFinding: finding({
            patternId: "P07-V2",
            patternName: "Write validation",
            severity: "high",
            confidence: "high",
            title: "Write validation",
            line: 8,
            whatIsWrong: "Request body is written without validation.",
            whatToDo: "Validate request input with a runtime schema.",
          }),
        }),
        makeGroup({
          file: "src/app/api/ai/route.ts",
          patternIds: ["P12-V2"],
          launchBlockingCount: 0,
          primaryFinding: finding({
            patternId: "P12-V2",
            patternName: "Expensive provider action",
            severity: "high",
            confidence: "medium",
            title: "Expensive provider action",
            line: 12,
            whatIsWrong: "AI call appears before a quota guard.",
            whatToDo: "Add rate limiting before the provider call.",
          }),
        }),
        makeGroup({
          file: "next.config.ts",
          patternIds: ["P16-V2"],
          launchBlockingCount: 0,
          primaryFinding: finding({
            patternId: "P16-V2",
            patternName: "Missing security headers",
            severity: "warning",
            confidence: "medium",
            title: "Missing security headers",
            line: 1,
            whatIsWrong: "Security headers are not visible in next.config.",
            whatToDo: "Verify deployed headers and add baseline headers if missing.",
          }),
        }),
      ],
      findings: [
        fullFinding({
          patternId: "P07-V2",
          patternName: "Write validation",
          severity: "high",
          confidence: "high",
          file: "src/app/api/projects/route.ts",
          line: 8,
          whatIsWrong: "Request body is written without validation.",
          whatToDo: "Validate request input with a runtime schema.",
        }),
        fullFinding({
          patternId: "P12-V2",
          patternName: "Expensive provider action",
          severity: "high",
          confidence: "medium",
          file: "src/app/api/ai/route.ts",
          line: 12,
          whatIsWrong: "AI call appears before a quota guard.",
          whatToDo: "Add rate limiting before the provider call.",
          launchBlocking: false,
        }),
        fullFinding({
          patternId: "P16-V2",
          patternName: "Missing security headers",
          severity: "warning",
          confidence: "medium",
          file: "next.config.ts",
          line: 1,
          whatIsWrong: "Security headers are not visible in next.config.",
          whatToDo: "Verify deployed headers and add baseline headers if missing.",
          launchBlocking: false,
        }),
      ],
    };

    const output = formatAuditCliReport(result);

    expect(output).toContain("User-facing groups: 1 confirmed issue(s), 1 likely issue(s), 1 review item(s).");
    expect(output).toMatch(/Confirmed issues[\s\S]*src\/app\/api\/projects\/route\.ts[\s\S]*Confirmed issue/);
    expect(output).toMatch(/Likely issues[\s\S]*src\/app\/api\/ai\/route\.ts[\s\S]*Likely issue/);
    expect(output).toMatch(/Review items[\s\S]*next\.config\.ts[\s\S]*Review\/configuration item/);
    expect(output).toContain("not confirmed vulnerabilities from local files alone");
    expect(output).toContain("configuration review item");
    expect(output).toContain("Local files did not prove");
    expect(output).toContain("rate-limit, quota, auth, or idempotency checks before the expensive call");
    expect(output).toContain("blocked requests return before the provider is called");
    expect(output).toContain("does not carry the same impact as a confirmed issue");
    expect(output).not.toContain("config..");
    expect(output).not.toContain("evaluated..");
  });

  it("prints a clean result clearly", () => {
    const result: AuditCommandResult = {
      rootDir: "fixture",
      fileCount: 16,
      findingCount: 0,
      launchBlockingCount: 0,
      findingGroups: [],
      auditV2Contract: {
        patternsRun: expectedAuditV2PatternIds.length,
        patternIdsRun: [],
        findingCount: 0,
      },
      findings: [],
    };

    const output = formatAuditCliReport(result);

    expect(output).toContain("No findings detected.");
    expect(output).toContain("No audit checks failed for this repo in the patterns that ran.");
    expect(output).toContain("Files scanned:");
    expect(output).not.toContain("security-sensitive implementation review");
  });

  it("renders different check content for different finding groups", () => {
    const authOutput = formatAuditCliReport(makeReportWithGroups([
      {
        file: "src/app/api/projects/route.ts",
        patternIds: ["P07-V2"],
        primaryFinding: {
          patternId: "P07-V2",
          patternName: "Write validation",
          severity: "high",
          confidence: "high",
          title: "Write validation",
          line: 8,
          whatIsWrong: "Request body is written without validation.",
          whatToDo: "Validate request input with a runtime schema.",
        },
      },
    ]));

    const headersOutput = formatAuditCliReport(makeReportWithGroups([
      {
        file: "next.config.js",
        patternIds: ["P16-V2"],
        primaryFinding: {
          patternId: "P16-V2",
          patternName: "Missing security headers",
          severity: "high",
          confidence: "high",
          title: "Missing security headers",
          line: 1,
          whatIsWrong: "Security headers are missing.",
          whatToDo: "Add browser security headers in next.config.",
        },
      },
    ]));

    expect(authOutput).toContain("unvalidated input before write");
    expect(authOutput).toContain("Validate request input with a runtime schema");
    expect(authOutput).not.toContain("missing security headers");

    expect(headersOutput).toContain("security header configuration review");
    expect(headersOutput).toContain("Verify deployed security headers");
    expect(headersOutput).not.toContain("unvalidated input before write");
  });

  it("does not reuse check content across repeated report renders", () => {
    const firstOutput = formatAuditCliReport(makeReportWithGroups([
      {
        file: "src/app/api/admin/users/route.ts",
        patternIds: ["P08-V2"],
        primaryFinding: {
          patternId: "P08-V2",
          patternName: "Admin no role check",
          severity: "critical",
          confidence: "high",
          title: "Admin no role check",
          line: 4,
          whatIsWrong: "Admin operation has no role check.",
          whatToDo: "Add admin role authorization.",
        },
      },
    ]));

    const secondOutput = formatAuditCliReport(makeReportWithGroups([
      {
        file: "src/app/api/upload/route.ts",
        patternIds: ["P11-V2"],
        primaryFinding: {
          patternId: "P11-V2",
          patternName: "Upload validation",
          severity: "high",
          confidence: "high",
          title: "Upload validation",
          line: 9,
          whatIsWrong: "Upload accepts files without validation.",
          whatToDo: "Validate file type and file size before accepting the upload.",
        },
      },
    ]));

    expect(firstOutput).toContain("missing admin role check");
    expect(firstOutput).not.toContain("upload without type or size validation");

    expect(secondOutput).toContain("upload without type or size validation");
    expect(secondOutput).not.toContain("missing admin role check");
  });
});

type GroupInput = {
  file: string;
  patternIds: string[];
  primaryFinding: {
    patternId: string;
    patternName: string;
    severity: "critical" | "high" | "warning" | "info";
    confidence: "high" | "medium" | "low";
    title: string;
    line: number;
    whatIsWrong: string;
    whatToDo: string;
  };
};

function makeReportWithGroups(groups: GroupInput[]): AuditCommandResult {
  return {
    rootDir: "fixture",
    fileCount: groups.length,
    findingCount: groups.length,
    launchBlockingCount: groups.length,
    findingGroups: groups.map((group) => ({
      file: group.file,
      totalFindings: 1,
      launchBlockingCount: 1,
      highestSeverity: group.primaryFinding.severity,
      highestConfidence: group.primaryFinding.confidence,
      patternIds: group.patternIds,
      lines: [group.primaryFinding.line],
      primaryFinding: group.primaryFinding,
      summary: `${group.file} has 1 risk across ${group.patternIds.join(", ")}. 1 launch-blocking.`,
    })),
    auditV2Contract: {
      patternsRun: expectedAuditV2PatternIds.length,
      patternIdsRun: groups.flatMap((group) => group.patternIds),
      findingCount: groups.length,
    },
    findings: [],
  };
}

function makeGroup(input: {
  file: string;
  patternIds: string[];
  launchBlockingCount: number;
  primaryFinding: GroupInput["primaryFinding"];
}): AuditCommandResult["findingGroups"][number] {
  return {
    file: input.file,
    totalFindings: 1,
    launchBlockingCount: input.launchBlockingCount,
    highestSeverity: input.primaryFinding.severity,
    highestConfidence: input.primaryFinding.confidence,
    patternIds: input.patternIds,
    lines: [input.primaryFinding.line],
    primaryFinding: input.primaryFinding,
    summary: `${input.file} has 1 risk across ${input.patternIds.join(", ")}. ${input.launchBlockingCount} launch-blocking.`,
  };
}

function finding(input: GroupInput["primaryFinding"]): GroupInput["primaryFinding"] {
  return input;
}

function fullFinding(input: {
  patternId: string;
  patternName: string;
  severity: "critical" | "high" | "warning" | "info";
  confidence: "high" | "medium" | "low";
  file: string;
  line: number;
  whatIsWrong: string;
  whatToDo: string;
  launchBlocking?: boolean;
}) {
  return {
    patternId: input.patternId,
    patternName: input.patternName,
    status: "found" as const,
    severity: input.severity,
    confidence: input.confidence,
    title: input.patternName,
    file: input.file,
    line: input.line,
    whatIsWrong: input.whatIsWrong,
    whyThisHappened: "The implementation does not show the expected server-side control.",
    whatToDo: input.whatToDo,
    launchBlocking:
      input.launchBlocking ??
      (input.confidence === "high" &&
        (input.severity === "critical" || input.severity === "high")),
    note: "Evidence summary",
  };
}
