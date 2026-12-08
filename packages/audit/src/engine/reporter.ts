import { promises as fs } from "node:fs";
import path from "node:path";
import type { Finding } from "../types/finding";
import type { AuditReport } from "../types/report";
import { totalFindings } from "../types/report";
const CRITICAL_TEXT = "critical";

const THIS_IS_A_PATTERN = "This is a pattern scan — not a complete security audit.";

export function printAuditReport(report: AuditReport): void {
  console.log("");

  if (report.findings.length === 0) {
    printCleanReport(report);
    return;
  }

  printSummary(report);
  printFindings(report.findings);
  printFooter(report);
}

export async function writeAuditReports(
  rootDir: string,
  report: AuditReport,
): Promise<void> {
  const reportsDir = path.join(rootDir, ".procli", "reports");

  await fs.mkdir(reportsDir, { recursive: true });

  await fs.writeFile(
    path.join(reportsDir, "security-report.json"),
    `${JSON.stringify(report, null, 2)}\n`,
    "utf8",
  );

  await fs.writeFile(
    path.join(reportsDir, "security-report.md"),
    renderMarkdownReport(report),
    "utf8",
  );

  console.log("");
  console.log("Reports written:");
  console.log("  .procli/reports/security-report.json");
  console.log("  .procli/reports/security-report.md");
}

function printSummary(report: AuditReport): void {
  const total = totalFindings(report.summary);

  console.log("─────────────────────────────────────────────────────");
  console.log(
    `Found ${total} security issue${total === 1 ? "" : "s"} in your project`,
  );
  console.log("─────────────────────────────────────────────────────");

  if (report.summary.critical > 0) {
    console.log(
      `CRITICAL ${report.summary.critical} must fix before going public`,
    );
  }

  if (report.summary.high > 0) {
    console.log(
      `HIGH     ${report.summary.high} should fix before real users arrive`,
    );
  }

  if (report.summary.warning > 0) {
    console.log(`WARNING  ${report.summary.warning} fix before you scale`);
  }

  if (report.summary.info > 0) {
    console.log(`INFO     ${report.summary.info} review manually`);
  }

  console.log("─────────────────────────────────────────────────────");
}

function printFindings(findings: Finding[]): void {
  const grouped = groupFindingsBySeverity(findings);

  printSeverityGroup(CRITICAL_TEXT, grouped.critical);
  printSeverityGroup("high", grouped.high);
  printSeverityGroup("warning", grouped.warning);
  printSeverityGroup("info", grouped.info);
}

function printSeverityGroup(
  severity: Finding["severity"],
  findings: Finding[],
): void {
  if (findings.length === 0) {
    return;
  }

  console.log("");

  const label = severity.toUpperCase();
  console.log(`── ${label} ──────────────────────────────────────────`);

  findings.forEach((finding, index) => {
    console.log(`[${index + 1}/${findings.length}] ${finding.title}`);
    console.log(`${finding.file} line ${finding.line}`);

    if (finding.confidence !== "high") {
      console.log(`Confidence: ${finding.confidence}`);
    }

    console.log("");
    console.log("What is wrong:");
    console.log(indentWrapped(finding.whatIsWrong));
    console.log("");
    console.log("Why this happened:");
    console.log(indentWrapped(finding.whyThisHappened));
    console.log("");
    console.log("What to do:");
    console.log(indentWrapped(finding.whatToDo));
    console.log("──────────────────────────────────────────────────────");
  });
}

function printFooter(report: AuditReport): void {
  console.log("");
  console.log("─────────────────────────────────────────────────────");

  if (report.summary.critical > 0) {
    console.log(
      `Fix the ${report.summary.critical} critical issue${report.summary.critical === 1 ? "" : "s"} first.`,
    );
  } else if (report.summary.high > 0) {
    console.log(
      `Fix the ${report.summary.high} high issue${report.summary.high === 1 ? "" : "s"} before real users arrive.`,
    );
  } else {
    console.log("Review the warnings and info findings before you scale.");
  }

  console.log("");
  console.log("What procli did NOT check:");

  for (const limitation of report.limitations) {
    console.log(`· ${limitation}`);
  }

  console.log("");
  console.log(THIS_IS_A_PATTERN);
  console.log("─────────────────────────────────────────────────────");
}

function printCleanReport(report: AuditReport): void {
  console.log("─────────────────────────────────────────────────────");
  console.log("No security issues found in this scan.");
  console.log(
    `procli checked ${report.patternsRun} patterns across ${report.filesScanned} files.`,
  );
  console.log("No critical, high, warning, or info patterns were detected.");
  console.log("");
  console.log("This does not mean the product is fully secure —");
  console.log("it means none of the patterns procli knows about");
  console.log("were found.");
  console.log("");
  console.log("What procli did NOT check:");

  for (const limitation of report.limitations) {
    console.log(`· ${limitation}`);
  }

  console.log("");
  console.log(THIS_IS_A_PATTERN);
  console.log("─────────────────────────────────────────────────────");
}

function renderMarkdownReport(report: AuditReport): string {
  const lines: string[] = [];

  lines.push("# procli audit security report");
  lines.push("");
  lines.push(`Scanned at: ${report.scannedAt}`);
  lines.push(`Files scanned: ${report.filesScanned}`);
  lines.push(`Patterns run: ${report.patternsRun}`);
  lines.push(`Duration: ${(report.elapsedMs / 1000).toFixed(1)}s`);
  lines.push("");

  lines.push("## Summary");
  lines.push("");
  lines.push(`- Critical: ${report.summary.critical}`);
  lines.push(`- High: ${report.summary.high}`);
  lines.push(`- Warning: ${report.summary.warning}`);
  lines.push(`- Info: ${report.summary.info}`);
  lines.push("");

  if (report.findings.length === 0) {
    lines.push("## Result");
    lines.push("");
    lines.push("No known procli audit patterns were detected.");
    lines.push("");
  } else {
    lines.push("## Findings");
    lines.push("");

    const grouped = groupFindingsBySeverity(report.findings);

    appendMarkdownSeverityGroup(lines, CRITICAL_TEXT, grouped.critical);
    appendMarkdownSeverityGroup(lines, "high", grouped.high);
    appendMarkdownSeverityGroup(lines, "warning", grouped.warning);
    appendMarkdownSeverityGroup(lines, "info", grouped.info);
  }

  lines.push("## What procli did not check");
  lines.push("");

  for (const limitation of report.limitations) {
    lines.push(`- ${limitation}`);
  }

  lines.push("");
  lines.push(THIS_IS_A_PATTERN);
  lines.push("");

  return `${lines.join("\n")}\n`;
}

function appendMarkdownSeverityGroup(
  lines: string[],
  severity: Finding["severity"],
  findings: Finding[],
): void {
  if (findings.length === 0) {
    return;
  }

  lines.push(`### ${severity.toUpperCase()}`);
  lines.push("");

  for (const finding of findings) {
    lines.push(`#### ${finding.id} — ${finding.title}`);
    lines.push("");
    lines.push(`- Severity: ${finding.severity}`);
    lines.push(`- Confidence: ${finding.confidence}`);
    lines.push(`- File: \`${finding.file}\``);
    lines.push(`- Line: ${finding.line}`);
    lines.push(`- Launch blocking: ${finding.launchBlocking ? "yes" : "no"}`);
    lines.push("");
    lines.push("**What is wrong:**");
    lines.push("");
    lines.push(finding.whatIsWrong);
    lines.push("");
    lines.push("**Why this happened:**");
    lines.push("");
    lines.push(finding.whyThisHappened);
    lines.push("");
    lines.push("**What to do:**");
    lines.push("");
    lines.push(finding.whatToDo);
    lines.push("");
  }
}

function groupFindingsBySeverity(
  findings: Finding[],
): Record<Finding["severity"], Finding[]> {
  return {
    critical: findings.filter((finding) => finding.severity === CRITICAL_TEXT),
    high: findings.filter((finding) => finding.severity === "high"),
    warning: findings.filter((finding) => finding.severity === "warning"),
    info: findings.filter((finding) => finding.severity === "info"),
  };
}

function indentWrapped(text: string): string {
  return text
    .split("\n")
    .map((line) => `  ${line}`)
    .join("\n");
}
