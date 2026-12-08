import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import {
  printAuditReport,
  writeAuditReports,
} from "@procli/audit/engine/reporter";
import { expectedAuditV2PatternIds } from "@procli/audit/patterns/pattern-registry";
import type { Finding } from "@procli/audit/types/finding";
import type { AuditReport } from "@procli/audit/types/report";

let tempDir: string;

beforeEach(async () => {
  tempDir = await fs.mkdtemp(path.join(os.tmpdir(), "procli-reporter-"));
  vi.spyOn(console, "log").mockImplementation(() => {});
});

afterEach(async () => {
  vi.restoreAllMocks();
  await fs.rm(tempDir, { recursive: true, force: true });
});

describe("printAuditReport", () => {
  test("prints clean report when there are no findings", () => {
    const report = makeReport({
      findings: [],
      summary: {
        critical: 0,
        high: 0,
        warning: 0,
        info: 0,
      },
    });

    printAuditReport(report);

    const output = getConsoleOutput();

    expect(output).toContain("No security issues found in this scan.");
    expect(output).toContain(
      `procli checked ${expectedAuditV2PatternIds.length} patterns across 3 files.`,
    );
    expect(output).toContain("This does not mean the product is fully secure");
    expect(output).toContain("What procli did NOT check:");
    expect(output).toContain("This is a pattern scan");
  });

  test("prints summary when findings exist", () => {
    const report = makeReport({
      findings: [
        makeFinding({
          severity: "critical",
          title: "Secret hardcoded in source code",
        }),
        makeFinding({
          severity: "high",
          title: "Write route with no input validation",
        }),
        makeFinding({ severity: "warning", title: "Missing security headers" }),
        makeFinding({ severity: "info", title: "Review manually" }),
      ],
      summary: {
        critical: 1,
        high: 1,
        warning: 1,
        info: 1,
      },
    });

    printAuditReport(report);

    const output = getConsoleOutput();

    expect(output).toContain("Found 4 security issues in your project");
    expect(output).toContain("CRITICAL 1 must fix before going public");
    expect(output).toContain("HIGH     1 should fix before real users arrive");
    expect(output).toContain("WARNING  1 fix before you scale");
    expect(output).toContain("INFO     1 review manually");
  });

  test("prints findings grouped by severity", () => {
    const report = makeReport({
      findings: [
        makeFinding({
          severity: "critical",
          title: "Secret hardcoded in source code",
          file: "src/lib/stripe.ts",
          line: 12,
        }),
        makeFinding({
          severity: "high",
          title: "Server action with no auth check",
          file: "src/app/actions.ts",
          line: 5,
        }),
      ],
      summary: {
        critical: 1,
        high: 1,
        warning: 0,
        info: 0,
      },
    });

    printAuditReport(report);

    const output = getConsoleOutput();

    expect(output).toContain("── CRITICAL");
    expect(output).toContain("[1/1] Secret hardcoded in source code");
    expect(output).toContain("src/lib/stripe.ts line 12");

    expect(output).toContain("── HIGH");
    expect(output).toContain("[1/1] Server action with no auth check");
    expect(output).toContain("src/app/actions.ts line 5");
  });

  test("prints finding explanation sections", () => {
    const report = makeReport({
      findings: [
        makeFinding({
          whatIsWrong: "A secret is written directly in source code.",
          whyThisHappened: "The builder treated the key like configuration.",
          whatToDo: "Move the value to .env.local.",
        }),
      ],
      summary: {
        critical: 1,
        high: 0,
        warning: 0,
        info: 0,
      },
    });

    printAuditReport(report);

    const output = getConsoleOutput();

    expect(output).toContain("What is wrong:");
    expect(output).toContain("A secret is written directly in source code.");
    expect(output).toContain("Why this happened:");
    expect(output).toContain("The builder treated the key like configuration.");
    expect(output).toContain("What to do:");
    expect(output).toContain("Move the value to .env.local.");
  });

  test("prints confidence when finding is not high confidence", () => {
    const report = makeReport({
      findings: [
        makeFinding({
          confidence: "medium",
          severity: "high",
        }),
      ],
      summary: {
        critical: 0,
        high: 1,
        warning: 0,
        info: 0,
      },
    });

    printAuditReport(report);

    const output = getConsoleOutput();

    expect(output).toContain("Confidence: medium");
  });

  test("prints footer limitations and critical-first guidance", () => {
    const report = makeReport({
      findings: [makeFinding({ severity: "critical" })],
      summary: {
        critical: 1,
        high: 0,
        warning: 0,
        info: 0,
      },
      limitations: [
        "Runtime behaviour or actual HTTP requests",
        "Third-party library internals",
      ],
    });

    printAuditReport(report);

    const output = getConsoleOutput();

    expect(output).toContain("Fix the 1 critical issue first.");
    expect(output).toContain("Runtime behaviour or actual HTTP requests");
    expect(output).toContain("Third-party library internals");
    expect(output).toContain(
      "This is a pattern scan — not a complete security audit.",
    );
  });
});

describe("writeAuditReports", () => {
  test("writes JSON and Markdown reports to .procli/reports", async () => {
    const report = makeReport({
      findings: [
        makeFinding({
          id: "P01-001",
          title: "Secret hardcoded in source code",
          file: "src/lib/stripe.ts",
          line: 12,
        }),
      ],
      summary: {
        critical: 1,
        high: 0,
        warning: 0,
        info: 0,
      },
    });

    await writeAuditReports(tempDir, report);

    const jsonPath = path.join(
      tempDir,
      ".procli",
      "reports",
      "security-report.json",
    );
    const markdownPath = path.join(
      tempDir,
      ".procli",
      "reports",
      "security-report.md",
    );

    const json = JSON.parse(await fs.readFile(jsonPath, "utf8")) as AuditReport;
    const markdown = await fs.readFile(markdownPath, "utf8");

    expect(json.findings).toHaveLength(1);
    expect(json.findings[0].id).toBe("P01-001");

    expect(markdown).toContain("# procli audit security report");
    expect(markdown).toContain("## Summary");
    expect(markdown).toContain("Critical: 1");
    expect(markdown).toContain("P01-001 — Secret hardcoded in source code");
    expect(markdown).toContain("`src/lib/stripe.ts`");
  });

  test("writes clean markdown report when there are no findings", async () => {
    const report = makeReport({
      findings: [],
      summary: {
        critical: 0,
        high: 0,
        warning: 0,
        info: 0,
      },
    });

    await writeAuditReports(tempDir, report);

    const markdownPath = path.join(
      tempDir,
      ".procli",
      "reports",
      "security-report.md",
    );
    const markdown = await fs.readFile(markdownPath, "utf8");

    expect(markdown).toContain("No known procli audit patterns were detected.");
    expect(markdown).toContain(
      "This is a pattern scan — not a complete security audit.",
    );
  });

  test("prints report output locations after writing files", async () => {
    const report = makeReport();

    await writeAuditReports(tempDir, report);

    const output = getConsoleOutput();

    expect(output).toContain("Reports written:");
    expect(output).toContain(".procli/reports/security-report.json");
    expect(output).toContain(".procli/reports/security-report.md");
  });
});

function makeReport(overrides: Partial<AuditReport> = {}): AuditReport {
  return {
    scannedAt: "2026-01-01T00:00:00.000Z",
    filesScanned: 3,
    patternsRun: expectedAuditV2PatternIds.length,
    elapsedMs: 1400,
    summary: {
      critical: 1,
      high: 0,
      warning: 0,
      info: 0,
    },
    findings: [makeFinding()],
    limitations: [
      "Runtime behaviour or actual HTTP requests",
      "Your Supabase, Stripe, or Vercel dashboard settings",
      "Third-party library internals",
      "Issues specific to your business logic",
      "Complete OWASP or compliance coverage",
    ],
    ...overrides,
  };
}

function makeFinding(overrides: Partial<Finding> = {}): Finding {
  return {
    id: "P01-001",
    pattern: "secret-in-source",
    severity: "critical",
    confidence: "high",
    title: "Secret hardcoded in source code",
    file: "src/lib/stripe.ts",
    line: 12,
    whatIsWrong: "A secret is written directly in source code.",
    whyThisHappened:
      "The builder treated the key like configuration instead of a password.",
    whatToDo: "Move the value to .env.local and read it with process.env.",
    launchBlocking: true,
    ...overrides,
  };
}

function getConsoleOutput(): string {
  return vi
    .mocked(console.log)
    .mock.calls.map((call) => call.join(" "))
    .join("\n");
}
