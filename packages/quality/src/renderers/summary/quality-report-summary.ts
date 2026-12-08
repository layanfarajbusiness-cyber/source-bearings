import type { QualityReport } from "../../quality-result";
import {
  countUserFacingIssues,
  groupUserFacingIssues,
} from "../../findings/group-user-facing-issues";
import { summarizeFindingGroups } from "../../findings/summarize-finding-groups";
import type { NormalizedSummaryOptions } from "./summary-renderer.types";
import { appendLimitedCoverageSummaryMessage } from "./source-file-coverage";

const MS_PER_SECOND = 1000;
const MS_PER_MINUTE = 60000;
const SUMMARY_MAX_GROUPS = 50;
const SUMMARY_TOP_GROUPS = 3;

export function renderQualityReportSummary(
  report: QualityReport,
  options: NormalizedSummaryOptions,
): string {
  const lines: string[] = [];

  const issueGroups = groupUserFacingIssues(report.findings, {
    maxGroups: SUMMARY_MAX_GROUPS,
    includeInfo: true,
  });

  // True grouped-issue count, uncapped, so the summary line reflects reality
  // instead of saturating at the display limit.
  const groupedIssueCount = countUserFacingIssues(report.findings, {
    includeInfo: true,
  });

  const health = summarizeFindingGroups(report.findings ?? [], {
    healthPercent: report.summary.overallScore,
    topGroups: SUMMARY_TOP_GROUPS,
    topFindings: options.maxRecommendations,
  });

  lines.push("Quality Summary");
  appendQualityReportHealth(lines, report, health);
  appendQualityReportScanCounts(lines, report, groupedIssueCount);
  appendWeakestIssueAreas(lines, issueGroups);
  appendRecommendedFirstActions(lines, health.topFindings, options);
  appendQualityReportMetadata(lines, report, options);

  return lines.join("\n");
}

function appendQualityReportHealth(
  lines: string[],
  report: QualityReport,
  health: {
    healthPercent: number;
    grade: string;
    status: string;
  },
): void {
  const projectName = getQualityReportProjectName(report);
  const summaryRootPath =
    typeof report.project.rootPath === "string" && report.project.rootPath.trim().length > 0
      ? report.project.rootPath
      : process.cwd();

  const hasLimitedCoverage = appendLimitedCoverageSummaryMessage(
    lines,
    summaryRootPath,
  );

  if (hasLimitedCoverage) {
    lines.push("- Project Health: not evaluated — limited coverage");
  } else {
    lines.push(
      `- Project Health: ${health.healthPercent}/100 (${health.grade}) — ${health.status}`,
    );
  }
  lines.push(`- Project: ${projectName}`);
}

function appendQualityReportScanCounts(
  lines: string[],
  report: QualityReport,
  groupedIssueCount: number,
): void {
  lines.push(
    `- Scan: ${report.summary.filesScanned.toLocaleString("en-US")} files, ` +
      `${report.summary.filesSkipped.toLocaleString("en-US")} skipped, ` +
      `${report.summary.linesAnalyzed.toLocaleString("en-US")} lines analyzed`,
  );
  lines.push(
    `- Issues: ${groupedIssueCount.toLocaleString("en-US")} grouped issue(s) from ${report.summary.totalFindings.toLocaleString("en-US")} raw detection(s)`,
  );
}

function appendWeakestIssueAreas(
  lines: string[],
  issueGroups: Array<{
    category: string;
    relatedFindingCount: number;
  }>,
): void {
  const weakestIssueAreas = buildWeakestIssueAreas(issueGroups).slice(0, 3);

  if (weakestIssueAreas.length > 0) {
    lines.push("");
    lines.push("Weakest Areas");

    for (const area of weakestIssueAreas) {
      lines.push(
        `- ${area.label}: ${area.groupedIssues.toLocaleString("en-US")} grouped issue(s) ` +
          `from ${area.rawDetections.toLocaleString("en-US")} raw detection(s)`,
      );
    }
  }
}

function appendRecommendedFirstActions(
  lines: string[],
  topFindings: Array<{
    title?: string;
    priorityBand: string;
    filePath?: string;
    startLine?: number;
    line?: number;
  }>,
  options: NormalizedSummaryOptions,
): void {
  if (options.includeRecommendations && topFindings.length > 0) {
    lines.push("");
    lines.push("Recommended First Actions");

    const visibleFindings = dedupeSummaryTopFindings(
      topFindings,
    ).slice(0, options.maxRecommendations);

    const visibleActions = groupSummaryTopActions(visibleFindings);

    for (const action of visibleActions) {
      const suffix =
        action.count > 1
          ? ` (${action.count.toLocaleString("en-US")} related detections)`
          : "";

      lines.push(
        `- [${formatSummaryPriorityBand(action.priorityBand)}] ` +
          `${action.title}${suffix}`,
      );
    }
  }
}

function appendQualityReportMetadata(
  lines: string[],
  report: QualityReport,
  options: NormalizedSummaryOptions,
): void {
  if (options.showMetadata) {
    lines.push("");
    lines.push("Metadata");
    lines.push(`- Duration: ${formatSummaryDuration(report.metadata.durationMs)}`);
    lines.push(`- Baseline used: ${report.metadata.baselineUsed ? "yes" : "no"}`);
  }
}

function groupSummaryTopActions<T extends {
  title?: string;
  priorityBand: string;
}>(findings: T[]): Array<{
  title: string;
  priorityBand: string;
  count: number;
}> {
  const byTitle = new Map<string, {
    title: string;
    priorityBand: string;
    count: number;
  }>();

  for (const finding of findings) {
    const title = formatSummaryUserActionTitle(finding.title);
    const existing = byTitle.get(title);

    if (!existing) {
      byTitle.set(title, {
        title,
        priorityBand: finding.priorityBand,
        count: 1,
      });
      continue;
    }

    existing.count += 1;
    existing.priorityBand = chooseHigherSummaryPriorityBand(
      existing.priorityBand,
      finding.priorityBand,
    );
  }

  return [...byTitle.values()];
}

function chooseHigherSummaryPriorityBand(left: string, right: string): string {
  return summaryPriorityBandRank(right) > summaryPriorityBandRank(left)
    ? right
    : left;
}

function summaryPriorityBandRank(priorityBand: string): number {
  switch (priorityBand) {
    case "critical":
      return 4;
    case "high":
      return 3;
    case "medium":
      return 2;
    case "low":
      return 1;
    default:
      return 0;
  }
}

function formatSummaryUserActionTitle(title: string | undefined): string {
  const normalized = String(title ?? "Review this finding").trim();

  const replacements: Array<[RegExp, string]> = [
    [/API request has no visible error handling/i, "Add visible error handling to API requests"],
    [/API request has no error handling/i, "Add error handling to API requests"],
    [/External request has no timeout/i, "Add timeout handling to external requests"],
    [/fetch\(\) call has no status check/i, "Check API response status before using the result"],
    [/Explicit any weakens TypeScript safety/i, "Replace unsafe any types with safer types"],
    [/Inline TypeScript object shape is duplicated/i, "Extract repeated TypeScript shapes into named types"],
    [/Source file is too large/i, "Split oversized source files into smaller modules"],
    [/Source file is approaching risky size/i, "Monitor the file and split it only when responsibilities are mixed or review becomes unsafe"],
    [/File has too many imports/i, "Reduce module coupling and split responsibilities"],
    [/Module exposes too many exports/i, "Reduce exports and split the module boundary"],
    [/TypeScript project is missing tsconfig\.json/i, "Add a TypeScript configuration file"],
    [/Project is missing a root \.gitignore/i, "Add a root .gitignore file"],
    [/Project is missing a root README/i, "Add a root README file"],
  ];

  for (const [pattern, replacement] of replacements) {
    if (pattern.test(normalized)) {
      return replacement;
    }
  }

  return normalizeSummaryActionText(normalized);
}

function normalizeSummaryActionText(title: string): string {
  return title
    .replace(/\bD-?\d+\b/gi, "")
    .replace(/\bA-?\d+\b/gi, "")
    .replace(/\bB-?\d+\b/gi, "")
    .replace(/\bC-?\d+\b/gi, "")
    .replace(/\bE-?\d+\b/gi, "")
    .replace(/\bG-?\d+\b/gi, "")
    .replace(/\bM-?\d+\b/gi, "")
    .replace(/\bP-?\d+\b/gi, "")
    .replace(/\bT-?\d+\b/gi, "")
    .replace(/\bU-?\d+\b/gi, "")
    .replace(/\bX-?\d+\b/gi, "")
    .replace(/\s+/g, " ")
    .trim();
}

function dedupeSummaryTopFindings<T extends {
  title?: string;
  filePath?: string;
  startLine?: number;
  line?: number;
}>(findings: T[]): T[] {
  const seen = new Set<string>();
  const result: T[] = [];

  for (const finding of findings) {
    const key = [
      finding.title ?? "",
      finding.filePath ?? "",
      finding.startLine ?? finding.line ?? "",
    ].join(":");

    if (seen.has(key)) {
      continue;
    }

    seen.add(key);
    result.push(finding);
  }

  return result;
}

function formatSummaryPriorityBand(priorityBand: string): string {
  switch (priorityBand) {
    case "critical":
      return "highest priority";
    case "high":
      return "high priority";
    case "medium":
      return "medium priority";
    case "low":
      return "low priority";
    default:
      return "priority";
  }
}

function formatSummaryFindingLocation(finding: {
  filePath?: string;
  startLine?: number;
  line?: number;
}): string {
  const filePath = finding.filePath ?? "unknown-file";
  const line = finding.startLine ?? finding.line;

  if (typeof line === "number" && line > 0) {
    return `${filePath}:${line}`;
  }

  return filePath;
}

type SummaryIssueArea = {
  label: string;
  groupedIssues: number;
  rawDetections: number;
};

function buildWeakestIssueAreas(
  issueGroups: Array<{
    category: string;
    relatedFindingCount: number;
  }>,
): SummaryIssueArea[] {
  const byCategory = new Map<string, SummaryIssueArea>();

  for (const issue of issueGroups) {
    const label = formatSummaryIssueCategory(issue.category);
    const current =
      byCategory.get(label) ??
      {
        label,
        groupedIssues: 0,
        rawDetections: 0,
      };

    current.groupedIssues += 1;
    current.rawDetections += issue.relatedFindingCount;
    byCategory.set(label, current);
  }

  return [...byCategory.values()].sort(
    (left, right) =>
      right.rawDetections - left.rawDetections ||
      right.groupedIssues - left.groupedIssues ||
      left.label.localeCompare(right.label),
  );
}

function formatSummaryIssueCategory(category: string): string {
  switch (category) {
    case "api":
      return "API/Data Handling";
    case "typescript":
      return "Type Safety";
    case "maintainability":
      return "Maintainability";
    case "structure":
      return "Structure";
    case "configuration":
      return "Configuration";
    case "ui":
      return "UI Quality";
    case "state":
      return "State Management";
    case "performance":
      return "Performance";
    case "testing":
      return "Testing";
    case "crossFile":
      return "Architecture";
    case "codeQuality":
      return "Code Quality";
    default:
      return category
        .replace(/([a-z])([A-Z])/g, "$1 $2")
        .replace(/^./, (letter) => letter.toUpperCase());
  }
}

function buildQualityReportSummaryRisks(report: QualityReport): string[] {
  const risks: string[] = [];

  if (report.summary.criticalCount > 0) {
    risks.push(`${report.summary.criticalCount} critical finding(s) need first review.`);
  }

  const weakest = getWeakestQualityReportSubscore(report);
  if (weakest && weakest.score < 70) {
    risks.push(`${weakest.label} is the weakest area at ${weakest.score}/100.`);
  }

  if (risks.length === 0 && report.summary.totalFindings > 0) {
    risks.push("Findings exist, but no single high-risk area dominates.");
  }

  return risks.slice(0, 3);
}

function getWeakestQualityReportSubscore(
  report: QualityReport,
): { label: string; score: number } | undefined {
  const subscores = report.summary.subscores;
  const entries = [
    { label: "Architecture", score: subscores.architecture },
    { label: "Type Safety", score: subscores.typeSafety },
    { label: "Maintainability", score: subscores.maintainability },
    { label: "Testing", score: subscores.testing },
    { label: "UI Quality", score: subscores.uiQuality },
    { label: "Data/API Quality", score: subscores.dataApiQuality },
    { label: "Performance", score: subscores.performance },
    { label: "Configuration", score: subscores.configuration },
  ];

  return entries.sort((left, right) => left.score - right.score)[0];
}

function getQualityReportProjectName(report: QualityReport): string {
  return (
    stringOr((report.project as { projectName?: unknown }).projectName, "") ||
    stringOr((report.project as { rootPath?: unknown }).rootPath, "Project")
  );
}

function getRecommendationTitle(value: unknown): string {
  const recommendation = asRecord(value);
  return (
    stringOr(recommendation.title, "") ||
    stringOr(recommendation.message, "") ||
    "Review recommended quality improvement"
  );
}

export function isQualityReportLike(value: unknown): value is QualityReport {
  const report = asRecord(value);

  return (
    report.tool === "procli-quality" &&
    report.schemaVersion === "1.0.0" &&
    Array.isArray(report.findings) &&
    typeof report.summary === "object" &&
    report.summary !== null &&
    typeof report.project === "object" &&
    report.project !== null
  );
}

function formatSummaryDuration(value: unknown): string {
  const ms = Math.max(0, Math.round(Number(value) || 0));

  if (ms < MS_PER_SECOND) {
    return `${ms}ms`;
  }

  if (ms < MS_PER_MINUTE) {
    return `${trimNumber(ms / MS_PER_SECOND)}s`;
  }

  const minutes = Math.floor(ms / MS_PER_MINUTE);
  const seconds = Math.round((ms % MS_PER_MINUTE) / MS_PER_SECOND);
  return seconds > 0 ? `${minutes}m ${seconds}s` : `${minutes}m`;
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function stringOr(value: unknown, fallback: string): string {
  return typeof value === "string" && value.trim() ? value.trim() : fallback;
}

function trimNumber(value: number): string {
  return Number.isInteger(value) ? String(value) : value.toFixed(2).replace(/0+$/, "").replace(/\.$/, "");
}
