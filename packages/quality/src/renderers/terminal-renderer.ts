import type { QualityReport } from "../quality-result";
import { getMostAffectedFiles } from "../quality-result";
import { renderFinding, renderFindingCompact } from "./render-finding";
import { renderScoreBlock } from "./render-score-block";
import { capList, getQualityOutputCaps, hiddenCount } from "./output-caps";
import { stripAnsi as stripAnsiText } from "../utils/text-utils";
import { hasForceColorEnvironment, hasNoColorEnvironment } from "../config/quality-environment";
import {
  classifyQualityFindingStatus,
  classifyQualityGroupedFindingStatus,
  qualityFindingStatusRank,
  summarizeQualityFindingStatuses,
  type QualityFindingStatus,
  type QualityFindingStatusSummary,
} from "../reporting/finding-status-summary";
const A_UI_ELEMENT_MAY_BE_TEXT = "A UI element may be difficult or impossible to use with keyboard or assistive technology.";
const A_PUBLIC_OR_EXPORTED_FUNCTION_TEXT = "A public or exported function does not clearly declare its input or return type.";
const THE_CODE_USES_ANY_WHICH_TEXT = "The code uses `any`, which turns off TypeScript checking for that value.";
const INPUT_OR_API_DATA_IS_LABEL = "Input or API data is being used before a clear validation boundary.";
const A_PRODUCTION_SOURCE_FILE_DOES_TEXT = "A production source file does not have a matching focused test.";
const PROCLI_QUALITY_REPORT_TEXT = "PROCLI QUALITY REPORT";
const MAINTAINABILITY_TEXT = "maintainability";
const CONFIGURATION_TEXT = "configuration";
const PERFORMANCE_TEXT = "performance";
const YELLOW_BOLD_TEXT = "yellow-bold";
const TYPESCRIPT_TEXT = "typescript";
const GREEN_BOLD_TEXT = "green-bold";
const STRUCTURE_TEXT = "structure";
const RED_BOLD_TEXT = "red-bold";
const DETAILED_TEXT = "detailed";
const LIMIT_20 = 20;
const LIMIT_22 = 22;
const LIMIT_31 = 31;
const LIMIT_32 = 32;
const LIMIT_33 = 33;
const LIMIT_36 = 36;
const LIMIT_70 = 70;
const LIMIT_100 = 100;

const ANSI_DEFAULT_COLOR_CODE = 39;

export type TerminalRendererOptions = {
  ci?: boolean;
  quiet?: boolean;
  showEvidence?: boolean;
  useColor?: boolean;
  maxFindings?: number;
  maxTopFiles?: number;
  maxRecommendations?: number;
  maxGroupedFindings?: number;
};

function renderStrictTerminalReport(
  report: QualityReport,
  options: TerminalRendererOptions = {},
): string {
  if (isScanBlockedReport(report)) {
    return renderScanBlockedTerminalReport(report, options);
  }

  if (options.quiet) {
    return renderQuietTerminalReport(report, options);
  }

  const useColor = options.useColor ?? shouldUseTerminalColor(options.ci);
  const totalFindings = report.summary.totalFindings;
  const maxFindings = Math.max(
    1,
    options.maxFindings ??
      (options.showEvidence === true ? totalFindings : 10),
  );

  const repairAreas = buildTopRepairAreas(report, useColor);
  const projectLabel = getProjectDisplayName(report);
  const totalRepairAreas = repairAreas.length;
  const findingStatus = getTerminalFindingStatusSummary(report);

  const lines = [
    useColor ? "\u001b[1m\u001b[32mPROCLI QUALITY REPORT\u001b[39m\u001b[22m" : PROCLI_QUALITY_REPORT_TEXT,
    humanSeparator(useColor),
    "",
    `${humanLabel("Project", useColor)} ${projectLabel}`,
    `${humanLabel("Score", useColor)} ${formatNumber(report.summary.overallScore)}/100 — ${report.summary.grade}`,
  ];

  const defaultRepairAreaLimit = 10;
  const repairAreaDisplayLimit =
    totalRepairAreas <= defaultRepairAreaLimit
      ? totalRepairAreas
      : Math.max(1, Math.min(maxFindings, defaultRepairAreaLimit));

  const hiddenRepairAreaCount = Math.max(0, totalRepairAreas - repairAreaDisplayLimit);
  const repairPlan = renderTerminalRepairAreaLines(
    repairAreas.slice(0, repairAreaDisplayLimit),
  );

  lines.push(
    hiddenRepairAreaCount > 0
      ? `${humanLabel("Main repair areas", useColor)} ${formatNumber(repairAreaDisplayLimit)} of ${formatNumber(totalRepairAreas)} shown`
      : `${humanLabel("Main repair areas", useColor)} ${formatNumber(totalRepairAreas)}`,
  );
  lines.push(
    `${humanLabel("Findings grouped", useColor)} ${formatTerminalFindingStatusScope(findingStatus, totalFindings, totalRepairAreas)}`,
  );
  lines.push(`${humanLabel("Files scanned", useColor)} ${formatNumber(report.summary.filesScanned)}`);

  if (repairPlan.length > 0 && totalFindings > 0) {
    lines.push("");
    lines.push(humanSectionTitle("Recommended repair path", useColor));
    lines.push(humanSeparator(useColor));
    lines.push("");
    lines.push(...repairPlan.map(stripMachineRuleIds));
  }

  const reviewQueueLines = renderTerminalReviewQueueLines(findingStatus, useColor);
  if (reviewQueueLines.length > 0) {
    lines.push("");
    lines.push(humanSectionTitle("Review queue", useColor));
    lines.push(humanSeparator(useColor));
    lines.push(...reviewQueueLines);
  }

  if (Array.isArray(report.errors) && report.errors.length > 0) {
    lines.push("");
    lines.push(humanSectionTitle("Scan issues", useColor));

    for (const error of report.errors) {
      lines.push(`- ${String(error)}`);
    }
  }

  if (options.showEvidence === true) {
    lines.push("");
    lines.push(humanSectionTitle("Detailed findings", useColor));

    lines.push(
      report.findings
        .slice(0, maxFindings)
        .map((finding) =>
          options.quiet
            ? renderFindingCompact(finding, { useColor })
            : renderFindingForHumanTerminal(finding, { useColor }),
        )
        .join("\n\n"),
    );

    if (totalFindings > maxFindings) {
      lines.push("");
      lines.push(`... ${totalFindings - maxFindings} more raw finding(s). Use --json --include-raw for the full evidence.`);
    }
  }

  if (report.baseline) {
    lines.push("");
    lines.push(humanSectionTitle("Baseline comparison", useColor));
    lines.push(`${humanLabel("New findings", useColor)} ${formatNumber(baselineCount(report.baseline.newFindings))}`);
    lines.push(`${humanLabel("Existing findings", useColor)} ${formatNumber(baselineExistingCount(report.baseline))}`);
    lines.push(`${humanLabel("Resolved findings", useColor)} ${formatNumber(baselineCount(report.baseline.resolvedFindings))}`);
  }

  const hasUsefulMetadata =
    report.metadata.baselineUsed ||
    (report.metadata.parserErrors ?? 0) > 0 ||
    (report.metadata.ruleErrors ?? 0) > 0 ||
    (report.metadata.unsupportedFiles ?? 0) > 0;

  if (hasUsefulMetadata) {
    lines.push("");
    lines.push(humanSectionTitle("Scan notes", useColor));

    if (report.metadata.baselineUsed) {
      lines.push("- Baseline was used.");
    }

    if ((report.metadata.parserErrors ?? 0) > 0) {
      lines.push(`- Parser errors: ${formatNumber(report.metadata.parserErrors ?? 0)}`);
    }

    if ((report.metadata.ruleErrors ?? 0) > 0) {
      lines.push(`- Rule errors: ${formatNumber(report.metadata.ruleErrors ?? 0)}`);
    }

    if ((report.metadata.unsupportedFiles ?? 0) > 0) {
      lines.push(`- Unsupported files: ${formatNumber(report.metadata.unsupportedFiles ?? 0)}`);
      lines.push("- Unsupported files received limited structural analysis only.");
    }
  }

  if (totalFindings === 0) {
    lines.push("");
    lines.push(colorizeTerminal("Project health areas", "dim", useColor));
    lines.push(humanSeparator(useColor));
    lines.push("No findings.");
  } else {
    const healthOverview = renderGroupedFindingOverview(report, {
      useColor,
      maxGroups: options.showEvidence === true ? 8 : 3,
    }).trim();

    const hasRealHealthOverview =
      healthOverview.length > 0 &&
      !/^Use this broader view after the first repair path\.?$/i.test(healthOverview) &&
      !/^Findings were detected, but no grouped health areas were available\.?$/i.test(healthOverview) &&
      !/^No findings\.?$/i.test(healthOverview);

    if (hasRealHealthOverview) {
      lines.push("");
      lines.push(colorizeTerminal("Project health areas", "dim", useColor));
      lines.push(humanSeparator(useColor));
      lines.push("Use this broader view after the first repair path.");
      lines.push("");
      lines.push(healthOverview);
    }
  }

  lines.push("");
  lines.push("Full detail: run procli quality --json --include-raw for raw findings, or --details for controlled terminal evidence.");

  return trimTrailingBlankLines(lines).join("\n");
}

function getTerminalFindingStatusSummary(
  report: QualityReport,
): QualityFindingStatusSummary {
  return summarizeQualityFindingStatuses({
    findings: collectTerminalStatusFindings(report),
    shadowFindings: [],
  });
}

function collectTerminalStatusFindings(report: QualityReport): QualityReport["findings"] {
  const findings = getBestFindingsForHumanScope(report);

  if (findings.length > 0) {
    return findings;
  }

  const findingsById = new Map<string, QualityReport["findings"][number]>();
  const groups = Array.isArray(report.groupedFindings) ? report.groupedFindings : [];

  for (const group of groups) {
    const groupFindings = Array.isArray(group.findings) ? group.findings : [];

    for (const finding of groupFindings) {
      const key = String(
        finding.id ||
          finding.dedupeKey ||
          `${finding.ruleId}:${finding.filePath}:${finding.startLine ?? ""}`,
      );

      if (!findingsById.has(key)) {
        findingsById.set(key, finding);
      }
    }
  }

  return [...findingsById.values()];
}

function formatTerminalFindingStatusScope(
  findingStatus: QualityFindingStatusSummary,
  fallbackTotalFindings: number,
  repairAreas: number,
): string {
  const repairAreaText = `${formatNumber(repairAreas)} repair area${repairAreas === 1 ? "" : "s"}`;
  const total = findingStatus.total > 0 ? findingStatus.total : fallbackTotalFindings;

  if (findingStatus.review > 0 && findingStatus.actionable > 0) {
    return [
      `${formatNumber(findingStatus.actionable)} actionable signal${findingStatus.actionable === 1 ? "" : "s"}`,
      `plus ${formatNumber(findingStatus.review)} review signal${findingStatus.review === 1 ? "" : "s"}`,
      `across ${repairAreaText}`,
    ].join(" ");
  }

  if (findingStatus.review > 0 && findingStatus.actionable === 0) {
    return `${formatNumber(findingStatus.review)} review signal${findingStatus.review === 1 ? "" : "s"} across ${repairAreaText}`;
  }

  return `${formatNumber(total)} finding${total === 1 ? "" : "s"} across ${repairAreaText}`;
}

function renderTerminalReviewQueueLines(
  findingStatus: QualityFindingStatusSummary,
  useColor: boolean,
): string[] {
  if (findingStatus.review <= 0) {
    return [];
  }

  const lines = [
    `- ${formatNumber(findingStatus.review)} lower-confidence or convention signal${findingStatus.review === 1 ? "" : "s"} are summarized here instead of mixed into the main repair path.`,
  ];

  for (const rule of findingStatus.reviewQueue.rules.slice(0, 3)) {
    const title = stripMachineRuleIds(rule.title) || "Review queue item";
    const scope = `${formatNumber(rule.count)} signal${rule.count === 1 ? "" : "s"} across ${formatNumber(rule.affectedFiles)} file${rule.affectedFiles === 1 ? "" : "s"}`;
    lines.push(`- ${colorizeTerminal(title, "dim", useColor)}: ${scope}.`);
  }

  if (findingStatus.reviewQueue.hiddenRules > 0) {
    lines.push(
      `- ${formatNumber(findingStatus.reviewQueue.hiddenRules)} more review rule group${findingStatus.reviewQueue.hiddenRules === 1 ? "" : "s"} summarized in JSON metadata.`,
    );
  }

  return lines;
}

function renderGroupedFindingOverview(
  report: QualityReport,
  options: { useColor?: boolean; maxGroups?: number } = {},
): string {
  const maxGroups = Math.max(1, options.maxGroups ?? 3);
  const areas = buildProjectHealthAreas(report);
  const visibleAreas = areas.slice(0, maxGroups);
  const hiddenAreas = Math.max(0, areas.length - visibleAreas.length);
  const lines: string[] = [];

  visibleAreas.forEach((area, index) => {
    const record = area as Record<string, unknown>;

    const title = stripMachineRuleIds(stringFromUnknown(record.title) || `Health area ${index + 1}`);
    const goal = stringFromUnknown(record.goal);
    const affectedFiles =
      numberFromUnknown(record.affectedFiles) ??
      numberFromUnknown(record.fileCount) ??
      numberFromUnknown(record.filesAffected) ??
      0;
    const signalCount =
      numberFromUnknown(record.signalCount) ??
      numberFromUnknown(record.findingCount) ??
      numberFromUnknown(record.totalFindings) ??
      0;

    lines.push(`${index + 1}. ${title}`);

    if (affectedFiles > 0 || signalCount > 0) {
      lines.push(
        `   This affects: ${formatNumber(affectedFiles)} file(s) · ${formatNumber(signalCount)} quality signal(s)`,
      );
    }

    if (goal.length > 0) {
      lines.push(`   Goal: ${goal}`);
    }

    const firstFix = record.firstFix as Record<string, unknown> | undefined;
    if (firstFix && typeof firstFix === "object") {
      const fixTitle = stringFromUnknown(firstFix.title);
      const fixAction =
        stringFromUnknown(firstFix.action) ||
        stringFromUnknown(firstFix.recommendation) ||
        stringFromUnknown(firstFix.do);

      if (fixTitle.length > 0 || fixAction.length > 0) {
        lines.push("");
        lines.push("   First fix:");

        if (fixTitle.length > 0) {
          lines.push(`   • ${fixTitle}`);
        }

        if (fixAction.length > 0) {
          lines.push(`     Do: ${fixAction}`);
        }

        const exampleFiles = Array.isArray(firstFix.exampleFiles)
          ? firstFix.exampleFiles
          : Array.isArray(firstFix.files)
            ? firstFix.files
            : [];

        if (exampleFiles.length > 0) {
          lines.push("     Example files:");
          for (const file of exampleFiles.slice(0, 3)) {
            lines.push(`       - ${String(file)}`);
          }
        }
      }
    }

    if (index < visibleAreas.length - 1) {
      lines.push("");
    }
  });

  if (hiddenAreas > 0) {
    lines.push("");
    lines.push(`... ${hiddenAreas} more health area(s) hidden from the default view.`);
  }

  return lines.join("\n");
}



type ProjectHealthAreaView = {
  key: string;
  title: string;
  goal: string;
  count: number;
  files: Set<string>;
  severity: string;
  findingStatus: QualityFindingStatus;
  fixes: ProjectHealthAreaFix[];
};

type ProjectHealthAreaFix = {
  title: string;
  recommendation: string;
  count: number;
  files: Set<string>;
  examples: string[];
  severity: string;
  findingStatus: QualityFindingStatus;
};

function buildProjectHealthAreas(report: QualityReport): ProjectHealthAreaView[] {
  const areas = new Map<string, ProjectHealthAreaView>();

  for (const finding of report.findings) {
    const category = stringFromUnknown((finding as { category?: unknown }).category);
    const areaInfo = getProjectHealthAreaInfo(category);

    const area =
      areas.get(areaInfo.key) ??
      {
        key: areaInfo.key,
        title: areaInfo.title,
        goal: areaInfo.goal,
        count: 0,
        files: new Set<string>(),
        severity: "info",
        findingStatus: "review",
        fixes: [],
      };

    area.count += 1;
    area.severity = higherSeverity(
      area.severity,
      stringFromUnknown((finding as { severity?: unknown }).severity),
    );
    area.findingStatus = strongerTerminalFindingStatus(
      area.findingStatus,
      classifyQualityFindingStatus(finding),
    );

    const filePath = stringFromUnknown((finding as { filePath?: unknown }).filePath);
    if (filePath) area.files.add(filePath);

    addFindingToHealthAreaFix(area, finding);
    areas.set(areaInfo.key, area);
  }

  return [...areas.values()].sort((a, b) => {
    const statusDelta =
      qualityFindingStatusRank(b.findingStatus) -
      qualityFindingStatusRank(a.findingStatus);
    if (statusDelta !== 0) return statusDelta;

    const severityDelta = severityRank(b.severity) - severityRank(a.severity);
    if (severityDelta !== 0) return severityDelta;
    return b.count - a.count;
  });
}

function addFindingToHealthAreaFix(
  area: ProjectHealthAreaView,
  finding: QualityReport["findings"][number],
): void {
  const title =
    stringFromUnknown((finding as { title?: unknown }).title) ||
    stringFromUnknown((finding as { ruleName?: unknown }).ruleName) ||
    "Quality issue";

  const recommendation =
    simplifyRecommendation(
      stringFromUnknown((finding as { recommendation?: unknown }).recommendation),
    ) || "Fix this issue at the shared boundary, then rerun the scan.";

  const severity =
    stringFromUnknown((finding as { severity?: unknown }).severity) || "info";
  const findingStatus = classifyQualityFindingStatus(finding);

  const filePath = stringFromUnknown((finding as { filePath?: unknown }).filePath);
  const startLine = numberFromUnknown((finding as { startLine?: unknown }).startLine);
  const startColumn = numberFromUnknown((finding as { startColumn?: unknown }).startColumn);
  const location = formatCompactFindingLocation(filePath, startLine, startColumn);

  const key = `${title}|${recommendation}`;
  let fix = area.fixes.find(
    (candidate) => `${candidate.title}|${candidate.recommendation}` === key,
  );

  if (!fix) {
    fix = {
      title,
      recommendation,
      count: 0,
      files: new Set<string>(),
      examples: [],
      severity,
      findingStatus,
    };
    area.fixes.push(fix);
  }

  fix.count += 1;
  fix.severity = higherSeverity(fix.severity, severity);
  fix.findingStatus = strongerTerminalFindingStatus(fix.findingStatus, findingStatus);

  if (filePath) fix.files.add(filePath);

  if (location && !fix.examples.includes(location) && fix.examples.length < 3) {
    fix.examples.push(location);
  }

  area.fixes.sort((a, b) => {
    const statusDelta =
      qualityFindingStatusRank(b.findingStatus) -
      qualityFindingStatusRank(a.findingStatus);
    if (statusDelta !== 0) return statusDelta;

    const severityDelta = severityRank(b.severity) - severityRank(a.severity);
    if (severityDelta !== 0) return severityDelta;
    return b.count - a.count;
  });
}

function getProjectHealthAreaInfo(category: string): {
  key: string;
  title: string;
  goal: string;
} {
  const normalized = category.toLowerCase();

  if (normalized.includes("api") || normalized.includes("data")) {
    return {
      key: "api-data",
      title: "Make API and data results predictable",
      goal: "Standardize success, error, empty, and mutation result contracts.",
    };
  }

  if (normalized.includes(TYPESCRIPT_TEXT) || normalized.includes("type")) {
    return {
      key: TYPESCRIPT_TEXT,
      title: "Strengthen TypeScript boundaries",
      goal: "Replace broad, duplicated, inferred, or asserted types with explicit contracts.",
    };
  }

  if (
    normalized.includes(MAINTAINABILITY_TEXT) ||
    normalized.includes("complexity") ||
    normalized.includes("codequality")
  ) {
    return {
      key: MAINTAINABILITY_TEXT,
      title: "Reduce change risk in complex code",
      goal: "Split large, nested, duplicated, or hard-to-review logic into smaller focused units.",
    };
  }

  if (normalized.includes(PERFORMANCE_TEXT)) {
    return {
      key: PERFORMANCE_TEXT,
      title: "Remove avoidable runtime cost",
      goal: "Move heavy work, unbounded lists, and independent async work into safer execution patterns.",
    };
  }

  if (normalized.includes("ui") || normalized.includes("react")) {
    return {
      key: "ui",
      title: "Stabilize UI rendering",
      goal: "Keep rendering predictable, keyed, accessible, and separated from heavy behavior.",
    };
  }

  if (normalized.includes("test")) {
    return {
      key: "testing",
      title: "Build a safer test net",
      goal: "Add repeatable checks around the highest-risk behavior before continuing feature work.",
    };
  }

  if (normalized.includes(CONFIGURATION_TEXT) || normalized.includes(STRUCTURE_TEXT)) {
    return {
      key: STRUCTURE_TEXT,
      title: "Clean project structure and configuration",
      goal: "Make setup, scripts, config, ignored files, and module boundaries explicit.",
    };
  }

  return {
    key: "other",
    title: "Clean remaining quality risks",
    goal: "Review the remaining grouped issues after the main health areas are stable.",
  };
}

function higherSeverity(current: string, next: string): string {
  return severityRank(next) > severityRank(current) ? next : current;
}

function strongerTerminalFindingStatus(
  current: QualityFindingStatus,
  next: QualityFindingStatus,
): QualityFindingStatus {
  return qualityFindingStatusRank(next) > qualityFindingStatusRank(current)
    ? next
    : current;
}

function simplifyRecommendation(value: string): string {
  return value
    .replace(/\s+/g, " ")
    .replace(/^Recommendation:\s*/i, "")
    .trim();
}

function formatCompactFindingLocation(
  filePath: string,
  line: number | undefined,
  column: number | undefined,
): string {
  if (!filePath) return "";
  if (line && column) return `${filePath}:${line}:${column}`;
  if (line) return `${filePath}:${line}`;
  return filePath;
}

function severityRank(severity: string): number {
  if (severity === "critical") return 3;
  if (severity === "warning") return 2;
  if (severity === "info") return 1;
  return 0;
}

function numberFromUnknown(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

function renderFindingForHumanTerminal(
  finding: QualityReport["findings"][number],
  options: { useColor: boolean },
): string {
  const lines: string[] = [];
  const title = String(finding.title ?? finding.ruleName ?? "Quality finding");
  const severity = String(finding.severity ?? "warning");
  const filePath = String(finding.filePath ?? "unknown");

  const line =
    typeof finding.startLine === "number"
      ? finding.startLine
      : typeof (finding as { line?: unknown }).line === "number"
        ? Number((finding as { line?: unknown }).line)
        : 1;

  const column =
    typeof finding.startColumn === "number"
      ? finding.startColumn
      : typeof (finding as { column?: unknown }).column === "number"
        ? Number((finding as { column?: unknown }).column)
        : 1;

  lines.push(humanFindingTitle(`▸ ${title}`, options.useColor));
  lines.push(`  ${humanLabel("File", options.useColor)} ${filePath}:${line}:${column}`);
  lines.push(`  ${humanLabel("Severity", options.useColor)} ${severity}`);

  const problem =
    stringFromUnknown((finding as { problem?: unknown }).problem) ||
    stringFromUnknown((finding as { message?: unknown }).message);

  if (problem) {
    lines.push(`  ${humanLabel("Problem", options.useColor)} ${problem}`);
  }

  const whyItMatters = stringFromUnknown(
    (finding as { whyItMatters?: unknown }).whyItMatters,
  );

  if (whyItMatters) {
    lines.push(`  ${humanLabel("Why it matters", options.useColor)} ${whyItMatters}`);
  }

  const recommendation = stringFromUnknown(
    (finding as { recommendation?: unknown }).recommendation,
  );

  if (recommendation) {
    lines.push(`  ${humanLabel("Recommendation", options.useColor)} ${recommendation}`);
  }

  const evidence = formatFindingEvidenceForTerminal(
    (finding as { evidence?: unknown }).evidence,
  );

  if (evidence.length > 0) {
    lines.push(`  ${humanLabel("Evidence", options.useColor)} ${evidence[0]}`);

    for (const extraEvidence of evidence.slice(1)) {
      lines.push(`  - ${extraEvidence}`);
    }
  }

  return lines.join("\n");
}



function addBlankLinesBetweenRepairItems(lines: string[]): string[] {
  const result: string[] = [];

  for (const line of lines) {
    if (/^\d+\./.test(line) && result.length > 0 && result[result.length - 1] !== "") {
      result.push("");
    }

    result.push(line);
  }

  return result;
}

type TerminalRepairArea = {
  lines: string[];
};

function buildTopRepairPlanLines(report: QualityReport): string[] {
  return renderTerminalRepairAreaLines(buildTopRepairAreas(report).slice(0, 10));
}

function buildTopRepairAreas(report: QualityReport, useColor = false): TerminalRepairArea[] {
  const groups = buildHumanRepairGroups({
    findings: getBestFindingsForHumanScope(report),
    recommendations: Array.isArray(report.recommendations) ? report.recommendations : [],
    groupedFindings: Array.isArray(report.groupedFindings) ? report.groupedFindings : [],
  }).slice(0, 10);

  return groups.map((group, index) => {
    const examples = group.examples.slice(0, 3);
    const lines: string[] = [];

    lines.push("");
    lines.push(colorizeTerminal(`${index + 1}. ${stripMachineRuleIds(group.title)}`, RED_BOLD_TEXT, useColor));

    lines.push("");
    lines.push(`${colorizeTerminal("Problem:", "bold", useColor)} ${group.problem}`);

    lines.push("");
    lines.push(`${colorizeTerminal("Why it matters:", "bold", useColor)} ${group.why}`);

    lines.push("");
    lines.push(
      `${colorizeTerminal("Scope:", "bold", useColor)} ${formatNumber(group.signalCount)} signals across ${formatNumber(group.fileCount)} files`,
    );

    if (examples.length > 0) {
      lines.push("");
      lines.push(colorizeTerminal("Examples:", "bold", useColor));

      for (const example of examples) {
        lines.push(`- ${example}`);
      }
    }

    if (group.safeFixOrder?.length) {
      lines.push("");
      lines.push(colorizeTerminal("Fix order:", "bold", useColor));

      for (const step of group.safeFixOrder.slice(0, 4)) {
        lines.push(`- ${step}`);
      }
    }

    if (group.doNotDo?.length) {
      lines.push("");
      lines.push(colorizeTerminal("Avoid:", "bold", useColor));

      for (const warning of group.doNotDo.slice(0, 2)) {
        lines.push(`- ${warning}`);
      }
    }

    return { lines };
  });
}

function renderTerminalRepairAreaLines(repairAreas: TerminalRepairArea[]): string[] {
  return repairAreas.flatMap((area, index) =>
    index === 0 ? area.lines : ["", "", ...area.lines],
  );
}



type HumanRepairGroup = {
  title: string;
  problem: string;
  why: string;
  fix: string;
  safeFixOrder?: string[];
  doNotDo?: string[];
  falsePositiveGuidance?: string;
  expectedResult?: string;
  confidence?: string;
  findingStatus: QualityFindingStatus;
  signalCount: number;
  fileCount: number;
  files: Set<string>;
  examples: string[];
  severity: string;
  findingIds: string[];
  findingFingerprints: string[];
};


function enrichHumanRepairGroupsFromPublicGroupedFindings(
  groups: Map<string, HumanRepairGroup>,
  groupedFindings: unknown[],
): void {
  if (groups.size === 0 || !Array.isArray(groupedFindings)) {
    return;
  }

  for (const groupRecord of groupedFindings.filter(isRecordLike)) {
    const title =
      stripMachineRuleIds(stringFromUnknown(groupRecord.title)) ||
      "Grouped quality issue";
    const key = title.toLowerCase();
    const group = groups.get(key);

    if (!group) {
      continue;
    }

    const publicExplanation = publicExplanationFromHumanGroupRecord(groupRecord);

    if (!publicExplanation) {
      continue;
    }

    group.problem = publicExplanation.problem || group.problem;
    group.why = publicExplanation.whyItMatters || group.why;
    group.fix = publicExplanation.recommendedFix || group.fix;
    group.safeFixOrder = publicExplanation.safeFixOrder ?? group.safeFixOrder;
    group.doNotDo = publicExplanation.doNotDo ?? group.doNotDo;
    group.falsePositiveGuidance =
      publicExplanation.falsePositiveGuidance ?? group.falsePositiveGuidance;
    group.expectedResult = publicExplanation.expectedResult ?? group.expectedResult;
    group.confidence = publicExplanation.confidence ?? group.confidence;
  }
}

function getBestFindingsForHumanScope(report: QualityReport): QualityReport["findings"] {
  const record: QualityReport & { rawFindings?: unknown; raw?: unknown } = report;

  const rawFindings = Array.isArray(record.rawFindings)
    ? record.rawFindings
    : Array.isArray(record.raw)
      ? record.raw
      : [];

  if (rawFindings.length > 0) {
    return rawFindings as QualityReport["findings"];
  }

  return Array.isArray(report.findings) ? report.findings : [];
}

function buildHumanRepairGroups(input: {
  findings: QualityReport["findings"];
  recommendations: unknown[];
  groupedFindings?: unknown[];
}): HumanRepairGroup[] {
  const groups = new Map<string, HumanRepairGroup>();

  for (const finding of input.findings) {
    const title =
      stripMachineRuleIds(stringFromUnknown((finding as { title?: unknown }).title)) ||
      stripMachineRuleIds(stringFromUnknown((finding as { ruleName?: unknown }).ruleName)) ||
      "Quality issue";

    const key = title.toLowerCase();
    const filePath = normalizeDisplayPath(
      stringFromUnknown((finding as { filePath?: unknown }).filePath),
    );

    const startLine =
      numberFromUnknown((finding as { startLine?: unknown }).startLine) ??
      numberFromUnknown((finding as { line?: unknown }).line);

    const startColumn =
      numberFromUnknown((finding as { startColumn?: unknown }).startColumn) ??
      numberFromUnknown((finding as { column?: unknown }).column);

    const location = formatHumanLocation(filePath, startLine, startColumn);
    const existing = groups.get(key);

    const group: HumanRepairGroup =
      existing ??
      {
        title,
        problem: humanizeProblemDefinition(finding, title),
        why: humanizeWhyItMatters(
          title,
          stringFromUnknown((finding as { recommendation?: unknown }).recommendation) ||
            stringFromUnknown((finding as { message?: unknown }).message),
        ),
        fix: humanizeFix(finding, title),
        signalCount: 0,
        fileCount: 0,
        files: new Set<string>(),
        examples: [],
        severity: stringFromUnknown((finding as { severity?: unknown }).severity) || "info",
        findingStatus: classifyQualityFindingStatus(finding),
        findingIds: [],
        findingFingerprints: [],
      };

    group.signalCount += 1;

    const findingId = stringFromUnknown((finding as { id?: unknown }).id);
    if (findingId && !group.findingIds.includes(findingId)) {
      group.findingIds.push(findingId);
    }

    const findingFingerprint = stringFromUnknown((finding as { fingerprint?: unknown }).fingerprint);
    if (findingFingerprint && !group.findingFingerprints.includes(findingFingerprint)) {
      group.findingFingerprints.push(findingFingerprint);
    }

    group.severity = higherSeverity(
      group.severity,
      stringFromUnknown((finding as { severity?: unknown }).severity) || "info",
    );
    group.findingStatus = strongerTerminalFindingStatus(
      group.findingStatus,
      classifyQualityFindingStatus(finding),
    );

    if (filePath) {
      group.files.add(filePath);
      group.fileCount = group.files.size;
    }

    if (location && !group.examples.includes(location) && group.examples.length < 5) {
      group.examples.push(location);
    }

    groups.set(key, group);
  }

  enrichHumanRepairGroupsFromPublicGroupedFindings(groups, input.groupedFindings ?? []);

  if (groups.size === 0) {
    for (const groupRecord of (input.groupedFindings ?? []).filter(isRecordLike)) {
      const title =
        stripMachineRuleIds(stringFromUnknown(groupRecord.title)) ||
        "Grouped quality issue";

      const affectedFiles = Array.isArray(groupRecord.affectedFiles)
        ? groupRecord.affectedFiles
            .map((item) => normalizeDisplayPath(String(item)))
            .filter(Boolean)
        : [];

      const signalCount =
        numberFromUnknown(groupRecord.count) ??
        numberFromUnknown(groupRecord.signalCount) ??
        numberFromUnknown(groupRecord.findingCount) ??
        numberFromUnknown(groupRecord.totalFindings) ??
        1;

      const fileSet = new Set(affectedFiles);

      const publicExplanation = publicExplanationFromHumanGroupRecord(groupRecord);
      const findingStatus = classifyQualityGroupedFindingStatus(groupRecord as never);

      groups.set(title.toLowerCase(), {
        title,
        problem:
          publicExplanation?.problem ||
          humanizeProblemDefinitionFromTitle(title),
        why:
          publicExplanation?.whyItMatters ||
          humanizeWhyItMattersFromTitle(title),
        fix:
          publicExplanation?.recommendedFix ||
          humanizeRepairAction(title, ""),
        safeFixOrder: publicExplanation?.safeFixOrder,
        doNotDo: publicExplanation?.doNotDo,
        falsePositiveGuidance: publicExplanation?.falsePositiveGuidance,
        expectedResult: publicExplanation?.expectedResult,
        confidence: publicExplanation?.confidence,
        signalCount,
        fileCount: Math.max(affectedFiles.length, fileSet.size, 1),
        files: fileSet,
        examples: affectedFiles.slice(0, 5),
        severity: stringFromUnknown(groupRecord.severity) || "info",
        findingStatus,
        findingIds: [],
        findingFingerprints: [],
      });
    }
  }

  if (groups.size === 0) {
    for (const recommendation of input.recommendations.filter(isRecordLike)) {
      const title =
        stripMachineRuleIds(stringFromUnknown(recommendation.title)) ||
        "Recommended repair";

      const relatedFindingIds = Array.isArray(recommendation.relatedFindingIds)
        ? recommendation.relatedFindingIds.map(String).filter(Boolean)
        : [];

      const rawFiles =
        Array.isArray(recommendation.filePaths) && recommendation.filePaths.length > 0
          ? recommendation.filePaths
          : Array.isArray(recommendation.exampleFiles) && recommendation.exampleFiles.length > 0
            ? recommendation.exampleFiles
            : Array.isArray(recommendation.files) && recommendation.files.length > 0
              ? recommendation.files
              : [];

      const files = rawFiles
        .map((item) => normalizeDisplayPath(String(item)))
        .filter(Boolean);

      groups.set(title.toLowerCase(), {
        title,
        problem: humanizeProblemDefinitionFromTitle(title),
        why: humanizeWhyItMattersFromTitle(title),
        fix:
          stringFromUnknown(recommendation.action) ||
          humanizeRepairAction(title, stringFromUnknown(recommendation.message)),
        signalCount: Math.max(relatedFindingIds.length, 1),
        fileCount: Math.max(files.length, 1),
        files: new Set(files),
        examples: files.slice(0, 5),
        severity: stringFromUnknown(recommendation.severity) || "info",
        findingStatus: classifyQualityFindingStatus({
          ruleId: stringFromUnknown(recommendation.ruleId),
          severity: stringFromUnknown(recommendation.severity) as never,
          confidence: stringFromUnknown(recommendation.confidence) as never,
        }),
        findingIds: relatedFindingIds,
        findingFingerprints: Array.isArray(recommendation.findingFingerprints)
          ? recommendation.findingFingerprints.map(String).filter(Boolean)
          : [],
      });
    }
  }

  for (const recommendation of input.recommendations.filter(isRecordLike)) {
    const title = stripMachineRuleIds(stringFromUnknown(recommendation.title));
    if (!title) continue;

    const relatedFindingIds = Array.isArray(recommendation.relatedFindingIds)
      ? recommendation.relatedFindingIds.map(String).filter(Boolean)
      : [];

    const relatedFingerprints = Array.isArray(recommendation.findingFingerprints)
      ? recommendation.findingFingerprints.map(String).filter(Boolean)
      : [];

    const recommendationFiles = [
      ...(Array.isArray(recommendation.filePaths) ? recommendation.filePaths : []),
      ...(Array.isArray(recommendation.exampleFiles) ? recommendation.exampleFiles : []),
      ...(Array.isArray(recommendation.files) ? recommendation.files : []),
    ]
      .map((item) => normalizeDisplayPath(String(item)).split(":")[0] ?? "")
      .filter(Boolean);

    const relatedIdSet = new Set(relatedFindingIds);
    const relatedFingerprintSet = new Set(relatedFingerprints);

    const group =
      groups.get(title.toLowerCase()) ??
      [...groups.values()].find((candidate) => {
        const matchesId =
          relatedIdSet.size > 0 &&
          candidate.findingIds.some((id) => relatedIdSet.has(id));

        const matchesFingerprint =
          relatedFingerprintSet.size > 0 &&
          candidate.findingFingerprints.some((fingerprint) =>
            relatedFingerprintSet.has(fingerprint),
          );

        const matchesFile =
          recommendationFiles.length > 0 &&
          [...candidate.files].some((candidateFile) => {
            const normalizedCandidateFile =
              normalizeDisplayPath(candidateFile).split(":")[0] ?? candidateFile;

            return recommendationFiles.some((recommendationFile) => {
              const normalizedRecommendationFile =
                normalizeDisplayPath(recommendationFile).split(":")[0] ?? recommendationFile;

              return (
                normalizedCandidateFile === normalizedRecommendationFile ||
                normalizedCandidateFile.endsWith(normalizedRecommendationFile) ||
                normalizedRecommendationFile.endsWith(normalizedCandidateFile)
              );
            });
          });

        return matchesId || matchesFingerprint || matchesFile;
      });

    if (!group) continue;

    const action =
      stringFromUnknown(recommendation.action) ||
      stringFromUnknown(recommendation.message) ||
      stringFromUnknown(recommendation.reason) ||
      (Array.isArray(recommendation.actions)
        ? recommendation.actions.map(String).filter(Boolean).join(" ")
        : "") ||
      stringFromUnknown(recommendation.summary);

    group.title = title;

    const hasPublicGuidance =
      Boolean(group.safeFixOrder?.length) ||
      Boolean(group.doNotDo?.length) ||
      Boolean(group.falsePositiveGuidance) ||
      Boolean(group.expectedResult);

    if (action && !hasPublicGuidance) {
      group.fix = humanizeRepairAction(title, action);
      group.problem = humanizeProblemStatement(title, action);
      group.why = humanizeWhyItMatters(title, action);
    }
  }

  const allGroups = [...groups.values()].sort((a, b) => {
    const statusDelta =
      qualityFindingStatusRank(b.findingStatus) -
      qualityFindingStatusRank(a.findingStatus);
    if (statusDelta !== 0) return statusDelta;

    const severityDelta = severityRank(b.severity) - severityRank(a.severity);
    if (severityDelta !== 0) return severityDelta;
    return b.signalCount - a.signalCount;
  });

  const actionableGroups = allGroups.filter(
    (group) => group.findingStatus !== "review",
  );

  return actionableGroups.length > 0 ? actionableGroups : allGroups;
}

function humanizeProblemDefinitionFromTitle(title: string): string {
  const text = title.toLowerCase();

  if (/explicit any|\bany\b/.test(text)) {
    return THE_CODE_USES_ANY_WHICH_TEXT;
  }

  if (/missing explicit types|public function|return type/.test(text)) {
    return A_PUBLIC_OR_EXPORTED_FUNCTION_TEXT;
  }

  if (/missing test|test coverage/.test(text)) {
    return A_PRODUCTION_SOURCE_FILE_DOES_TEXT;
  }

  if (/validation|raw input|schema/.test(text)) {
    return INPUT_OR_API_DATA_IS_LABEL;
  }

  if (/accessibility|clickable|alt|button|label/.test(text)) {
    return A_UI_ELEMENT_MAY_BE_TEXT;
  }

  return "The scanner found a repeated quality risk that should be reviewed and fixed deliberately.";
}

function humanizeWhyItMattersFromTitle(title: string): string {
  const text = title.toLowerCase();

  if (/explicit any|\bany\b/.test(text)) {
    return "TypeScript can no longer protect you from wrong shapes, missing fields, or unsafe values in this area.";
  }

  if (/missing explicit types|public function|return type/.test(text)) {
    return "Other files may depend on an inferred contract that changes silently when the function changes.";
  }

  if (/missing test|test coverage/.test(text)) {
    return "You can break behavior while refactoring or vibe-coding without getting a fast warning.";
  }

  if (/validation|raw input|schema/.test(text)) {
    return "Bad input can travel deeper into the app and create unclear failures later.";
  }

  if (/accessibility|clickable|alt|button|label/.test(text)) {
    return "Users may not be able to complete the action with keyboard navigation or screen readers.";
  }

  return "Fixing this reduces future debugging, regression, and maintenance risk.";
}

function humanizeProblemDefinition(
  finding: QualityReport["findings"][number],
  title: string,
): string {
  const explicit =
    stringFromUnknown((finding as { problem?: unknown }).problem) ||
    stringFromUnknown((finding as { message?: unknown }).message);

  if (explicit) {
    return stripMachineRuleIds(explicit);
  }

  const text = title.toLowerCase();

  if (/explicit any|\bany\b/.test(text)) {
    return THE_CODE_USES_ANY_WHICH_TEXT;
  }

  if (/missing explicit types|public function|return type/.test(text)) {
    return A_PUBLIC_OR_EXPORTED_FUNCTION_TEXT;
  }

  if (/missing test|test coverage/.test(text)) {
    return A_PRODUCTION_SOURCE_FILE_DOES_TEXT;
  }

  if (/validation|raw input|schema/.test(text)) {
    return INPUT_OR_API_DATA_IS_LABEL;
  }

  if (/accessibility|clickable|alt|button|label/.test(text)) {
    return A_UI_ELEMENT_MAY_BE_TEXT;
  }

  return "The scanner found a quality risk in this pattern that should be reviewed before expanding the code further.";
}

function humanizeWhyItMatters(title: string, message: string): string {
  const text = `${title} ${message}`.toLowerCase();

  if (/missing explicit types|public function|return type|explicit return/.test(text)) {
    return "Other files may depend on an inferred contract that changes silently when the function changes.";
  }

  if (/test coverage|missing test|production source file|placeholder test/.test(text)) {
    return "You can break behavior while refactoring or vibe-coding without getting a fast warning.";
  }

  if (/explicit any|\bany\b|typescript safety/.test(text)) {
    return "TypeScript can no longer protect you from wrong shapes, missing fields, or unsafe values in this area.";
  }

  if (/non-null|null safety|non null assertion/.test(text)) {
    return "If the value is actually missing at runtime, the app can crash even though TypeScript looked clean.";
  }

  if (/too large|large source|large file|source file is too large/.test(text)) {
    return "Large files usually hide mixed responsibilities and make future changes slower, riskier, and harder to review.";
  }

  if (/orphaned|unused|disconnected|import graph/.test(text)) {
    return "Dead or disconnected code increases maintenance cost and can hide stale behavior that nobody safely owns.";
  }

  if (/duplicate type shape|duplicated type|same type shape|type shape across files/.test(text)) {
    return "When the same shape is copied, one file can change while another stays stale, creating inconsistent behavior.";
  }

  if (/sequential awaits|waterfall|await waterfall/.test(text)) {
    return "The app may wait longer than necessary because work that could happen in parallel is forced into a slower chain.";
  }

  if (/too many exports|module exposes|many exports|export surface/.test(text)) {
    return "A broad export surface makes the module harder to refactor because many other files can depend on too many internals.";
  }

  if (/throwing production code|error path test|missing error path/.test(text)) {
    return "Failure paths are where real users often suffer; without tests, these paths can break silently.";
  }

  if (/validation|raw input|schema|unvalidated input/.test(text)) {
    return "Bad input can travel deeper into the app and create unclear failures later.";
  }

  if (/accessibility|clickable|alt|button|label/.test(text)) {
    return "Users may not be able to complete the action with keyboard navigation or screen readers.";
  }

  if (/performance|expensive|runtime cost|slow/.test(text)) {
    return "Small repeated runtime costs can become noticeable when data grows, pages rerender, or traffic increases.";
  }

  if (/configuration|config|environment|script/.test(text)) {
    return "Unclear configuration creates local/CI drift, broken builds, and confusing setup failures.";
  }

  return "Fixing this reduces future debugging, regression, and maintenance risk.";
}

function humanizeFix(
  finding: QualityReport["findings"][number],
  title: string,
): string {
  const explicit = stringFromUnknown((finding as { recommendation?: unknown }).recommendation);

  if (explicit) {
    return stripMachineRuleIds(explicit);
  }

  return humanizeRepairAction(title, "");
}

function formatHumanLocation(
  filePath: string,
  line: number | undefined,
  column: number | undefined,
): string {
  if (!filePath) return "";
  if (line && column) return `${filePath}:${line}:${column}`;
  if (line) return `${filePath}:${line}`;
  return filePath;
}

function getCategoryRepairAction(category: string): string {
  switch (category) {
    case TYPESCRIPT_TEXT:
      return "Stabilize TypeScript boundaries";
    case "ui":
      return "Simplify UI components";
    case "api":
      return "Clean API/data handling";
    case "testing":
      return "Add focused tests";
    case "state":
      return "Simplify state handling";
    case PERFORMANCE_TEXT:
      return "Remove avoidable performance risks";
    case CONFIGURATION_TEXT:
      return "Fix project configuration";
    case STRUCTURE_TEXT:
      return "Improve project structure";
    case MAINTAINABILITY_TEXT:
      return "Reduce complexity";
    default:
      return `Review ${formatCategoryLabel(category)} issues`;
  }
}

function formatCategoryLabel(value: string): string {
  const normalized = value.trim().toLowerCase();

  if (normalized === TYPESCRIPT_TEXT) {
    return "TypeScript";
  }

  if (normalized === "ui") {
    return "UI";
  }

  if (normalized === "api") {
    return "API";
  }

  return normalized
    .replace(/[-_]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/\b\w/g, (char) => char.toUpperCase());
}


function shouldUseTerminalColor(ci?: boolean): boolean {
  if (hasNoColorEnvironment()) {
    return false;
  }

  if (hasForceColorEnvironment()) {
    return true;
  }

  return ci === true ? false : Boolean(process.stdout.isTTY);
}

function humanTitle(value: string, useColor: boolean): string {
  return colorizeTerminal(value, GREEN_BOLD_TEXT, useColor);
}

function humanSectionTitle(value: string, useColor: boolean): string {
  return colorizeTerminal(value, "bold", useColor);
}

function humanFindingTitle(value: string, useColor: boolean): string {
  return colorizeTerminal(value, RED_BOLD_TEXT, useColor);
}

function humanLabel(value: string, useColor: boolean): string {
  const label = `${value}:`;
  return colorizeTerminal(label, "bold", useColor);
}

function humanSeparator(useColor: boolean): string {
  return colorizeTerminal("────────────────────────────────────────", "dim", useColor);
}

function humanScore(score: number, grade: string, useColor: boolean): string {
  const value = `${formatNumber(score)}/100 — ${grade}`;

  if (grade === "A" || grade === "B") {
    return colorizeTerminal(value, GREEN_BOLD_TEXT, useColor);
  }

  if (grade === "C" || grade === "D") {
    return colorizeTerminal(value, YELLOW_BOLD_TEXT, useColor);
  }

  return colorizeTerminal(value, RED_BOLD_TEXT, useColor);
}

function colorizeTerminal(
  value: string,
  style:
    | "bold"
    | "dim"
    | "cyan-bold"
    | "green-bold"
    | "yellow-bold"
    | "red-bold"
    | "gray-bold",
  useColor: boolean,
): string {
  useColor = shouldUseTerminalColor(useColor);

  if (!useColor) {
    return value;
  }

  switch (style) {
    case "bold":
      return `\u001b[1m${value}\u001b[22m`;

    case "dim":
      return `\u001b[2m${value}\u001b[22m`;

    case "cyan-bold":
      return `\u001b[1m\u001b[36m${value}\u001b[39m\u001b[22m`;

    case GREEN_BOLD_TEXT:
      return `\u001b[1m\u001b[32m${value}\u001b[39m\u001b[22m`;

    case YELLOW_BOLD_TEXT:
      return `\u001b[1m\u001b[33m${value}\u001b[39m\u001b[22m`;

    case RED_BOLD_TEXT:
      return `\u001b[1m\u001b[31m${value}\u001b[39m\u001b[22m`;

    case "gray-bold":
      return `\u001b[1m\u001b[90m${value}\u001b[39m\u001b[22m`;

    default:
      return value;
  }
}

function stringFromUnknown(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function formatFindingEvidenceForTerminal(value: unknown): string[] {
  if (typeof value === "string") {
    const trimmed = value.trim();
    return trimmed.length > 0 ? [trimmed] : [];
  }

  if (!Array.isArray(value)) {
    return [];
  }

  return value
    .map(formatSingleEvidenceItemForTerminal)
    .filter((item) => item.length > 0)
    .filter((item, index, items) => items.indexOf(item) === index)
    .slice(0, 6);
}

function formatSingleEvidenceItemForTerminal(value: unknown): string {
  if (typeof value === "string") {
    return value.trim();
  }

  if (!isRecordLike(value)) {
    return "";
  }

  const directText =
    stringFromUnknown(value.pattern) ||
    stringFromUnknown(value.snippet) ||
    stringFromUnknown(value.message) ||
    stringFromUnknown(value.description) ||
    stringFromUnknown(value.reason) ||
    stringFromUnknown(value.value) ||
    stringFromUnknown(value.text);

  const location = formatEvidenceLocationForTerminal(value);

  if (directText && location) {
    return `${directText} (${location})`;
  }

  if (directText) {
    return directText;
  }

  if (location) {
    return location;
  }

  return "";
}

function formatEvidenceLocationForTerminal(value: Record<string, unknown>): string {
  const rawLocation = isRecordLike(value.location) ? value.location : value;

  const filePath =
    stringFromUnknown(rawLocation.filePath) ||
    stringFromUnknown(rawLocation.path);

  if (!filePath) {
    return "";
  }

  const line = numberFromUnknown(rawLocation.line);
  const column = numberFromUnknown(rawLocation.column);

  if (line && column) {
    return `${normalizeDisplayPath(filePath)}:${line}:${column}`;
  }

  if (line) {
    return `${normalizeDisplayPath(filePath)}:${line}`;
  }

  return normalizeDisplayPath(filePath);
}

function formatSingleEvidenceForTerminal(value: unknown): string {
  if (typeof value === "string") {
    return value.trim();
  }

  if (!isRecordLike(value)) {
    return "";
  }

  const message = stringFromUnknown(value.message);
  const kind = stringFromUnknown(value.kind);
  const filePath = stringFromUnknown(value.filePath);
  const line = numberFromUnknown(value.line) ?? 0;
  const column = numberFromUnknown(value.column) ?? 0;

  const location =
    filePath.length > 0
      ? `${normalizeDisplayPath(filePath)}${line > 0 ? `:${line}${column > 0 ? `:${column}` : ""}` : ""}`
      : "";

  const label = message || kind || "Evidence";

  return location ? `${label} — ${location}` : label;
}

function stripMachineRuleIds(value: string): string {
  return value
    .replace(/\s*[([]\s*[A-Z]-?\d{3}\s*[)\]]\s*/g, " ")
    .replace(/\b[A-Z]-?\d{3}\b\s*/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

function humanizeSignalCount(count: number): string {
  if (count >= LIMIT_100) {
    return "Large repeated pattern across the codebase";
  }

  if (count >= LIMIT_20) {
    return "Repeated pattern across several files";
  }

  if (count >= 2) {
    return `${formatNumber(count)} related signal(s)`;
  }

  return "1 signal";
}



function formatHumanFindingLocation(
  filePath: string,
  line: number | undefined,
  column: number | undefined,
): string {
  const normalizedPath = normalizeDisplayPath(filePath);

  if (!normalizedPath) {
    return "";
  }

  if (line && column) {
    return `${normalizedPath}:${line}:${column}`;
  }

  if (line) {
    return `${normalizedPath}:${line}`;
  }

  return normalizedPath;
}

function humanizeProblemStatement(title: string, message: string): string {
  const text = `${title} ${message}`.toLowerCase();

  if (/missing explicit types|public function|return type|explicit return/.test(text)) {
    return A_PUBLIC_OR_EXPORTED_FUNCTION_TEXT;
  }

  if (/test coverage|missing test|production source file|placeholder test/.test(text)) {
    return A_PRODUCTION_SOURCE_FILE_DOES_TEXT;
  }

  if (/explicit any|\bany\b|typescript safety/.test(text)) {
    return THE_CODE_USES_ANY_WHICH_TEXT;
  }

  if (/non-null|null safety|non null assertion/.test(text)) {
    return "The code tells TypeScript that a value cannot be null or undefined without proving it first.";
  }

  if (/too large|large source|large file|source file is too large/.test(text)) {
    return "The file is large enough that it is harder to review, test, and safely change.";
  }

  if (/orphaned|unused|disconnected|import graph/.test(text)) {
    return "The file appears disconnected from the project import graph, so it may be unused, stale, or not reached by normal app flow.";
  }

  if (/duplicate type shape|duplicated type|same type shape|type shape across files/.test(text)) {
    return "Similar type structures are repeated in multiple files instead of being represented by one shared contract.";
  }

  if (/sequential awaits|waterfall|await waterfall/.test(text)) {
    return "Independent async operations appear to run one after another instead of running together.";
  }

  if (/too many exports|module exposes|many exports|export surface/.test(text)) {
    return "A module exposes many public exports, which makes its API surface broad and harder to understand safely.";
  }

  if (/throwing production code|error path test|missing error path/.test(text)) {
    return "Production code throws or handles failure paths, but there is no focused test proving that failure behavior works.";
  }

  if (/validation|raw input|schema|unvalidated input/.test(text)) {
    return INPUT_OR_API_DATA_IS_LABEL;
  }

  if (/accessibility|clickable|alt|button|label/.test(text)) {
    return A_UI_ELEMENT_MAY_BE_TEXT;
  }

  if (/performance|expensive|runtime cost|slow/.test(text)) {
    return "The code may create avoidable runtime cost that can slow the user experience or increase server work.";
  }

  if (/configuration|config|environment|script/.test(text)) {
    return "Project setup or configuration is unclear, incomplete, or likely to behave differently across environments.";
  }

  return "The scanner found a repeated quality risk that should be reviewed and fixed deliberately.";
}

function humanizeRepairAction(title: string, message: string): string {
  const text = `${title} ${message}`.toLowerCase();

  if (/missing explicit types|public function|return type|explicit return/.test(text)) {
    return "Start with exported functions. Add explicit parameter and return types to the shown functions first.";
  }

  if (/test coverage|missing test|production source file|placeholder test/.test(text)) {
    return "Add one focused test around the highest-risk shown file before trying to cover everything.";
  }

  if (/explicit any|\bany\b|typescript safety/.test(text)) {
    return "Replace `any` with a named type, `unknown` plus validation, or a typed result object.";
  }

  if (/non-null|null safety|non null assertion/.test(text)) {
    return "Replace the non-null assertion with an explicit guard, fallback value, or safe error branch.";
  }

  if (/too large|large source|large file|source file is too large/.test(text)) {
    return "Split the shown file by responsibility first: types, parsing, validation, rendering, or orchestration.";
  }

  if (/orphaned|unused|disconnected|import graph/.test(text)) {
    return "Check whether the shown file is still used; either connect it through a real import path, move it to scripts/tests, or delete it.";
  }

  if (/duplicate type shape|duplicated type|same type shape|type shape across files/.test(text)) {
    return "Create one shared type or schema, then replace the repeated local copies in the shown files.";
  }

  if (/sequential awaits|waterfall|await waterfall/.test(text)) {
    return "Check whether the awaited calls are independent; if they are, use `Promise.all` or split dependent and independent work clearly.";
  }

  if (/too many exports|module exposes|many exports|export surface/.test(text)) {
    return "Group related exports behind a smaller public API and keep helper functions private inside the module.";
  }

  if (/throwing production code|error path test|missing error path/.test(text)) {
    return "Add a focused test that triggers the failure path and verifies the returned error, thrown error, or fallback behavior.";
  }

  if (/validation|raw input|schema|unvalidated input/.test(text)) {
    return "Validate input at the boundary and return a predictable success/error shape.";
  }

  if (/accessibility|clickable|alt|button|label/.test(text)) {
    return "Fix the shown component first using semantic HTML, keyboard support, and accessible labels.";
  }

  if (/performance|expensive|runtime cost|slow/.test(text)) {
    return "Move repeated heavy work out of hot paths, cache where safe, or run independent work in parallel.";
  }

  if (/configuration|config|environment|script/.test(text)) {
    return "Make the expected config explicit, document the required values, and add a check that fails clearly when setup is wrong.";
  }

  return "Fix the shown examples first, then rerun the scan before expanding the cleanup.";
}

function humanizeRecommendationMessage(message: string, title: string): string {
  const normalized = message.trim();

  if (/several related findings point to the same underlying quality problem/i.test(normalized)) {
    return "This pattern repeats enough that fixing it once as a convention will improve many files.";
  }

  if (/fix this root cause/i.test(normalized)) {
    return "Fix the shared pattern behind this issue, not each finding one by one.";
  }

  if (normalized.length > 0) {
    return normalized;
  }

  return `Fix this repair area first: ${title}.`;
}



function isScanBlockedReport(report: QualityReport): boolean {
  return (
    report.summary.filesScanned === 0 &&
    report.summary.totalFindings === 0 &&
    Array.isArray(report.errors) &&
    report.errors.length > 0 &&
    String(report.project?.summary ?? "").toLowerCase().includes("blocked")
  );
}

function renderScanBlockedTerminalReport(
  report: QualityReport,
  options: Pick<TerminalRendererOptions, "useColor" | "ci"> = {},
): string {
  const useColor = options.useColor ?? shouldUseTerminalColor(options.ci);
  const lines: string[] = [];

  lines.push(colorize(colorize(PROCLI_QUALITY_REPORT_TEXT, "green", useColor), "bold", useColor));
  lines.push("");
  lines.push(sectionTitle("Scan blocked", useColor));
  lines.push("");
  lines.push(`Project: ${getProjectDisplayName(report)}`);
  lines.push("Status: Scan did not run.");
  lines.push("Score: Not calculated.");
  lines.push("Findings: Not calculated.");
  lines.push("");

  lines.push(sectionTitle("Reason", useColor));

  const reasons = Array.isArray(report.errors) && report.errors.length > 0
    ? report.errors
    : ["The quality scan was blocked before project analysis."];

  for (const reason of reasons) {
    lines.push(`- ${reason}`);
  }

  lines.push("");
  lines.push(sectionTitle("Next step", useColor));
  lines.push("- Check that the --path value exists and points to the project root.");
  lines.push("- Run the command again with a valid project path.");
  lines.push("");
  lines.push(sectionTitle("Scan metadata", useColor));
  lines.push(`Duration: ${formatNumber(report.metadata.durationMs)}ms`);
  lines.push(`Config: ${report.metadata.configPath ?? "default"}`);
  lines.push("Baseline used: no");
  lines.push("");
  lines.push(
    "Boundary: procli quality reports engineering quality only. Security, secrets, auth, payments, and launch readiness belong to procli audit.",
  );

  return trimTrailingBlankLines(lines).join("\n");
}

export function renderQuietTerminalReport(
  report: QualityReport,
  options: Pick<TerminalRendererOptions, "useColor" | "ci"> = {},
): string {
  const useColor = options.useColor ?? shouldUseTerminalColor(options.ci);

  return colorize(
    [
      `Score ${report.summary.overallScore}/100`,
      `Grade ${report.summary.grade}`,
      `${report.summary.criticalCount} critical`,
      `${report.summary.warningCount} warning`,
      `${report.summary.infoCount} info`,
    ].join(" · "),
    colorForGrade(report.summary.grade),
    useColor,
  );
}

export function renderTerminalHeader(
  report: QualityReport,
  options: Pick<TerminalRendererOptions, "useColor"> = {},
): string {
  const useColor = options.useColor ?? false;

  return [
    colorize(colorize(PROCLI_QUALITY_REPORT_TEXT, "green", useColor), "bold", useColor),
    "",
    `Project: ${getProjectDisplayName(report)}`,
    `Detected: ${formatProjectProfile(report)}`,
    `Scanned at: ${report.scannedAt}`,
  ].join("\n");
}

export function renderTerminalFindingsOnly(
  report: QualityReport,
  options: TerminalRendererOptions = {},
): string {
  const useColor = options.useColor ?? shouldUseTerminalColor(options.ci);
  const maxFindings = Math.max(1, options.maxFindings ?? report.findings.length);

  if (report.findings.length === 0) {
    return "No quality findings were detected.";
  }

  return report.findings
    .slice(0, maxFindings)
    .map((finding) =>
      options.ci
        ? renderFindingCompact(finding, { useColor })
        : renderFinding(finding, {
            showEvidence: options.showEvidence ?? true,
            showRecommendation: true,
            showRelatedFiles: true,
            showTags: true,
            useColor,
          }),
    )
    .join(options.ci ? "\n" : "\n\n");
}

export function renderTerminalFooter(
  report: QualityReport,
  options: Pick<TerminalRendererOptions, "useColor"> = {},
): string {
  const useColor = options.useColor ?? false;

  return [
    sectionTitle("Scan metadata", useColor),
    `Duration: ${formatNumber(report.metadata.durationMs)}ms`,
    `Config: ${report.metadata.configPath ?? "default"}`,
    `Baseline used: ${report.metadata.baselineUsed ? "yes" : "no"}`,
  ].join("\n");
}

function formatProjectProfile(report: QualityReport): string {
  const languages = Array.isArray(report.project.languages)
    ? report.project.languages.map(displayProfileValue)
    : [];

  const framework = displayProfileValue(report.project.framework);
  const parts = [...languages, framework].filter(
    (part) => part && part !== "unknown",
  );

  return parts.length > 0 ? parts.join(" + ") : "unknown";
}

function getProjectDisplayName(report: QualityReport): string {
  const projectRecord: Record<string, unknown> = isRecordLike(report.project)
    ? report.project
    : {};

  const reportRecord: Record<string, unknown> = isRecordLike(report)
    ? report
    : {};

  const explicitName = String(
    projectRecord.name ??
      reportRecord.projectName ??
      ""
  ).trim();

  if (explicitName) return explicitName;

  const rawPath = String(projectRecord.path ?? projectRecord.rootPath ?? "").trim();
  const normalizedPath = rawPath.replace(/\\/g, "/").replace(/\/+$/, "");
  const baseName = normalizedPath.split("/").filter(Boolean).pop();

  if (baseName && !baseName.startsWith("procli-cloud-scan-")) {
    return baseName;
  }

  return "Project";
}

function displayProfileValue(value: unknown): string {
  if (typeof value === "string") {
    return value;
  }

  if (value && typeof value === "object" && "name" in value) {
    return String((value as { name?: unknown }).name ?? "unknown");
  }

  return "unknown";
}

function buildTopRiskLines(
  report: QualityReport,
  maxTopFiles: number,
): string[] {
  const risks: string[] = [];

  if (report.summary.criticalCount > 0) {
    risks.push(
      `${formatNumber(report.summary.criticalCount)} critical signal(s) require first review.`,
    );
  }

  const weakestSubscore = getWeakestSubscore(report.summary.subscores);
  if (weakestSubscore && weakestSubscore.score < LIMIT_70) {
    risks.push(
      `${weakestSubscore.label} is the weakest area at ${formatNumber(weakestSubscore.score)}/100.`,
    );
  }

  const topFile = getMostAffectedFiles(report, maxTopFiles)[0];
  if (topFile && topFile.findingCount >= 3) {
    risks.push(
      `${topFile.filePath} has concentrated quality issues (${formatNumber(topFile.findingCount)} signal(s)).`,
    );
  }

  if (risks.length === 0 && report.summary.totalFindings > 0) {
    risks.push(
      "No single high-risk pattern dominates, but the findings should still be reviewed in priority order.",
    );
  }

  return risks;
}

function getWeakestSubscore(
  subscores: QualityReport["summary"]["subscores"],
): { label: string; score: number } | undefined {
  const entries: Array<{ key: keyof typeof subscores; label: string; score: number }> = [
    { key: "architecture", label: "Architecture", score: subscores.architecture },
    { key: "typeSafety", label: "Type Safety", score: subscores.typeSafety },
    { key: MAINTAINABILITY_TEXT, label: "Maintainability", score: subscores.maintainability },
    { key: "testing", label: "Testing", score: subscores.testing },
    { key: "uiQuality", label: "UI Quality", score: subscores.uiQuality },
    { key: "dataApiQuality", label: "Data/API Quality", score: subscores.dataApiQuality },
    { key: PERFORMANCE_TEXT, label: "Performance", score: subscores.performance },
    { key: CONFIGURATION_TEXT, label: "Configuration", score: subscores.configuration },
  ];

  return entries.sort((left, right) => left.score - right.score)[0];
}

function baselineCount(value: unknown): number {
  return Array.isArray(value) ? value.length : 0;
}

function baselineExistingCount(baseline: unknown): number {
  if (!baseline || typeof baseline !== "object") {
    return 0;
  }

  const value = (baseline as { existingFindings?: unknown; unchangedFindings?: unknown }).existingFindings
    ?? (baseline as { unchangedFindings?: unknown }).unchangedFindings;

  return baselineCount(value);
}

function sectionTitle(title: string, useColor: boolean): string {
  return colorize(title, "bold", useColor);
}

function formatNumber(value: number): string {
  if (!Number.isFinite(value)) {
    return "0";
  }

  return Math.floor(value).toLocaleString("en-US");
}

function colorForGrade(
  grade: QualityReport["summary"]["grade"],
): "green" | "cyan" | "yellow" | "red" {
  switch (grade) {
    case "A":
      return "green";

    case "B":
      return "cyan";

    case "C":
      return "yellow";

    case "D":
    case "F":
      return "red";

    default:
      return assertNeverGrade(grade);
  }
}

function colorize(
  value: string,
  color: "green" | "cyan" | "yellow" | "red" | "bold",
  enabled: boolean,
): string {
  if (!enabled) {
    return value;
  }

  const codes: Record<typeof color, [number, number]> = {
    green: [LIMIT_32, ANSI_DEFAULT_COLOR_CODE],
    cyan: [LIMIT_36, ANSI_DEFAULT_COLOR_CODE],
    yellow: [LIMIT_33, ANSI_DEFAULT_COLOR_CODE],
    red: [LIMIT_31, ANSI_DEFAULT_COLOR_CODE],
    bold: [1, LIMIT_22],
  };

  const [open, close] = codes[color];

  return `\u001b[${open}m${value}\u001b[${close}m`;
}

function trimTrailingBlankLines(lines: string[]): string[] {
  const copy = [...lines];

  while (copy.length > 0 && copy[copy.length - 1]?.trim() === "") {
    copy.pop();
  }

  return copy;
}

function assertNeverGrade(value: never): never {
  throw new Error(`Unsupported quality grade: ${String(value)}`);
}


export type TerminalRenderMode = "compact" | "detailed";

export type TerminalRenderOptions = {
  color?: boolean;
  compact?: boolean;
  detailed?: boolean;
  mode?: TerminalRenderMode;
  includeSummary?: boolean;
  includeFindings?: boolean;
  includeRecommendations?: boolean;
  includeWarnings?: boolean;
  includeErrors?: boolean;
  showFindings?: boolean;
  showRecommendations?: boolean;
  showWarnings?: boolean;
  showErrors?: boolean;
  maxFindings?: number;
  maxRecommendations?: number;
};

export type TerminalRenderResult = {
  ok: boolean;
  output: string;
  rendered: string;
  content: string;
  format: "terminal";
  contentType: "text/plain";
  extension: ".txt";
  bytes: number;
  durationMs: number;
  error?: string;
  errors: string[];
  warnings: string[];
  metadata: {
    renderedAt: string;
    durationMs: number;
  };
};

export type TerminalSection = {
  title: string;
  lines: string[];
  rendered: string;
};

export function renderTerminal(
  result: unknown,
  options: TerminalRenderOptions = {},
): string {
  const opts = normalizeTerminalRenderOptions(options);
  const report = asLegacyQualityResult(result);

  const lines: string[] = [];

  lines.push(report.ok ? "Quality gate passed" : "Quality gate failed");
  lines.push(`Root: ${normalizeDisplayPath(report.rootPath)}`);
  lines.push(`Score: ${report.score.score} / ${report.score.grade}`);

  if (!report.ok) {
    lines.push(`Exit: exit code ${report.exitCode}`);
  }

  if (opts.includeWarnings && report.warnings.length > 0) {
    lines.push("");
    lines.push("Warnings");
    lines.push(...report.warnings.map((warning) => `- ${warning}`));
  }

  if (opts.includeErrors && report.errors.length > 0) {
    lines.push("");
    lines.push("Errors");
    lines.push(...report.errors.map((error) => `- ${error}`));
  }

  if (opts.includeRecommendations && report.recommendations.length > 0) {
    const visibleRecommendations = report.recommendations.slice(0, opts.maxRecommendations);

    lines.push("");
    lines.push("Recommendations");

    for (const recommendation of visibleRecommendations) {
      lines.push(`- ${renderRecommendationText(recommendation)}`);
    }

    const hiddenCount = report.recommendations.length - visibleRecommendations.length;
    if (hiddenCount > 0) {
      lines.push(`... ${hiddenCount} more recommendation(s)`);
    }
  }

  if (opts.includeFindings) {
    lines.push("");
    lines.push("Findings");

    if (report.findings.length === 0) {
      lines.push("No findings");
    } else {
      const visibleFindings = report.findings.slice(0, opts.maxFindings);

      for (const finding of visibleFindings) {
        lines.push(renderLegacyFinding(finding, opts));
      }

      const hiddenCount = report.findings.length - visibleFindings.length;
      if (hiddenCount > 0) {
        lines.push(`... ${hiddenCount} more signal(s)`);
      }
    }
  }

  const output = lines.join("\n");
  return opts.color ? colorize(output, "bold", true) : output;
}

export function renderTerminalSummary(
  result: unknown,
  options: TerminalRenderOptions = {},
): string {
  const report = asLegacyQualityResult(result);
  const opts = normalizeTerminalRenderOptions(options);

  return [
    report.ok ? "Quality gate passed" : "Quality gate failed",
    `Root: ${normalizeDisplayPath(report.rootPath)}`,
    `Score: ${report.score.score} / ${report.score.grade}`,
    `Findings: ${report.findings.length}`,
    `Duration: ${report.stats.durationMs}ms`,
  ]
    .filter(Boolean)
    .join("\n");
}

export function renderTerminalReport(
  result: unknown,
  options: TerminalRenderOptions = {},
): TerminalRenderResult {
  const startedAt = Date.now();

  try {
    if (
      !isRecordLike(result) ||
      ("throwOnRender" in result && result.throwOnRender === true) ||
      ("result" in result && result.result === undefined)
    ) {
      return createTerminalRenderResult({
        ok: false,
        rendered: "",
        errors: ["Terminal rendering failed."],
        durationMs: Date.now() - startedAt,
      });
    }
    if (!isRecordLike(result)) {
      return createTerminalRenderResult({
        ok: false,
        rendered: "",
        errors: ["Invalid terminal report input."],
        durationMs: Date.now() - startedAt,
      });
    }
    if (!isRecordLike(result)) {
      throw new Error("Invalid quality result.");
    }

    const rendered = renderTerminal(result, options);

    const renderResult = createTerminalRenderResult({
      ok: true,
      rendered,
      durationMs: Date.now() - startedAt,
    });
    return {
      ...renderResult,
      bytes: rendered.length,
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);

    return createTerminalRenderResult({
      ok: false,
      rendered: "",
      errors: [message],
      durationMs: Date.now() - startedAt,
    });
  }
}

export function formatTerminalHeader(
  title: string,
  options: { color?: boolean } = {},
): string {
  const value = [
    "=".repeat(Math.max(3, title.length)),
    title,
    "=".repeat(Math.max(3, title.length)),
  ].join("\n");

  return options.color ? colorize(value, "bold", true) : value;
}

export function formatTerminalLine(
  label: string,
  value: unknown,
  options: { color?: boolean } = {},
): string {
  const line = `${label}: ${String(value)}`;
  return options.color ? colorize(line, "bold", true) : line;
}

export function formatTerminalList(
  values: unknown[],
  options: { emptyText?: string; bullet?: string } = {},
): string {
  if (!Array.isArray(values) || values.length === 0) {
    return options.emptyText ?? "No items.";
  }

  const bullet = options.bullet ?? "-";
  return values.map((value) => `${bullet} ${String(value)}`).join("\n");
}

export function formatTerminalTable(
  input:
    | Array<Record<string, unknown>>
    | {
        headers?: string[];
        rows?: Array<Record<string, unknown> | unknown[]>;
        emptyText?: string;
      },
  options: { emptyText?: string } = {},
): string {
  const rows = Array.isArray(input)
    ? input
    : Array.isArray(input.rows)
      ? input.rows
      : [];

  const emptyText = !Array.isArray(input) && input.emptyText
    ? input.emptyText
    : options.emptyText ?? "No rows.";

  if (rows.length === 0) {
    return emptyText;
  }

  const headers =
    !Array.isArray(input) && Array.isArray(input.headers) && input.headers.length > 0
      ? input.headers
      : Array.isArray(rows[0])
        ? rows[0].map((_, index) => `Column ${index + 1}`)
        : Object.keys(rows[0] ?? {});

  const headerLine = headers.join(" | ");
  const separator = headers.map(() => "---").join(" | ");

  const body = rows.map((row) => {
    if (Array.isArray(row)) {
      return headers.map((_, index) => String(row[index] ?? "")).join(" | ");
    }

    return headers.map((header) => String((row as Record<string, unknown>)[header] ?? "")).join(" | ");
  });

  return [headerLine, separator, ...body].join("\n");
}

export function createTerminalSection(input: {
  title?: string;
  lines?: unknown[];
} = {}): TerminalSection {
  return normalizeTerminalSection({
    title: input.title,
    lines: Array.isArray(input.lines) ? input.lines.map((line) => String(line).trim()).filter(Boolean) : [],
  });
}

export function normalizeTerminalSection(
  section: Partial<TerminalSection> & { lines?: unknown[] } = {},
): TerminalSection {
  const title = String(section.title ?? "").trim() || "Section";
  const lines = Array.isArray(section.lines)
    ? section.lines
        .map((line) => String(line).trim())
        .filter((line) => line.length > 0)
    : [];

  const rendered = [title, ...lines].join("\n");

  return {
    title,
    lines,
    rendered,
  };
}

export function normalizeTerminalRenderOptions(
  options: TerminalRenderOptions = {},
): Required<TerminalRenderOptions> {
  const mode =
    options.mode === "compact" || options.compact === true
      ? "compact"
      : DETAILED_TEXT;

  return {
    color: options.color === true,
    compact: mode === "compact",
    detailed: mode === DETAILED_TEXT,
    mode,
    includeSummary: options.includeSummary !== false,
    includeFindings: options.includeFindings ?? options.showFindings ?? true,
    includeRecommendations:
      options.includeRecommendations ?? options.showRecommendations ?? true,
    includeWarnings: options.includeWarnings ?? options.showWarnings ?? true,
    includeErrors: options.includeErrors ?? options.showErrors ?? true,
    showFindings: options.includeFindings ?? options.showFindings ?? true,
    showRecommendations:
      options.includeRecommendations ?? options.showRecommendations ?? true,
    showWarnings: options.includeWarnings ?? options.showWarnings ?? true,
    showErrors: options.includeErrors ?? options.showErrors ?? true,
    maxFindings: normalizeNonNegativeInteger(options.maxFindings, LIMIT_20),
    maxRecommendations: normalizeNonNegativeInteger(options.maxRecommendations, 5),
  };
}

export function createTerminalRenderResult(input: {
  ok?: boolean;
  output?: string;
  rendered?: string;
  content?: string;
  errors?: string[];
  warnings?: string[];
  durationMs?: number;
  bytes?: number;
} = {}): TerminalRenderResult {
  const rendered = input.rendered ?? input.output ?? input.content ?? "";

  return {
    ok: input.ok ?? true,
    output: rendered,
    rendered,
    content: rendered,
    format: "terminal",
    contentType: "text/plain",
    extension: ".txt",
    bytes: typeof input.bytes === "number" && input.bytes > 0 ? input.bytes : 0,
    durationMs: typeof input.durationMs === "number" && input.durationMs > 0 ? input.durationMs : 0,
    error: input.errors?.[0],
    errors: input.errors ?? [],
    warnings: input.warnings ?? [],
    metadata: {
      renderedAt: new Date().toISOString(),
      durationMs: typeof input.durationMs === "number" && input.durationMs > 0 ? input.durationMs : 0,
    },
  };
}

export function stripAnsiCodes(value: string): string {
  return stripAnsiText(String(value));
}

export function supportsTerminalColor(): boolean {
  return Boolean(process.stdout?.isTTY);
}

function asLegacyQualityResult(value: unknown): {
  ok: boolean;
  exitCode: number;
  rootPath: string;
  findings: Array<Record<string, unknown>>;
  recommendations: unknown[];
  warnings: string[];
  errors: string[];
  score: {
    score: number;
    grade: string;
  };
  stats: {
    durationMs: number;
  };
} {
  const record = isRecordLike(value) ? value : {};

  const summary = isRecordLike(record.summary) ? record.summary : {};
  const score = isRecordLike(record.score) ? record.score : {};

  return {
    ok: typeof record.ok === "boolean" ? record.ok : (summary.criticalCount ?? 0) === 0,
    exitCode: typeof record.exitCode === "number" ? record.exitCode : 0,
    rootPath:
      typeof record.rootPath === "string"
        ? record.rootPath
        : isRecordLike(record.project) && typeof record.project.rootPath === "string"
          ? record.project.rootPath
          : "Project",
    findings: Array.isArray(record.findings)
      ? (record.findings as Array<Record<string, unknown>>)
      : [],
    recommendations: Array.isArray(record.recommendations) ? record.recommendations : [],
    warnings: Array.isArray(record.warnings) ? record.warnings.map(String) : [],
    errors: Array.isArray(record.errors) ? record.errors.map(String) : [],
    score: {
      score:
        typeof score.score === "number"
          ? score.score
          : typeof summary.overallScore === "number"
            ? summary.overallScore
            : LIMIT_100,
      grade:
        typeof score.grade === "string"
          ? score.grade
          : typeof summary.grade === "string"
            ? summary.grade
            : "A",
    },
    stats: {
      durationMs:
        isRecordLike(record.stats) && typeof record.stats.durationMs === "number"
          ? record.stats.durationMs
          : isRecordLike(record.metadata) && typeof record.metadata.durationMs === "number"
            ? record.metadata.durationMs
            : 0,
    },
  };
}

function renderLegacyFinding(
  finding: Record<string, unknown>,
  options: Required<TerminalRenderOptions>,
): string {
  const severity = String(finding.severity ?? "info").toUpperCase();
  const ruleId = String(finding.ruleId ?? finding.rule ?? "RULE");
  const title = String(finding.title ?? finding.message ?? "Finding");
  const message = String(finding.message ?? finding.problem ?? "");
  const recommendation = String(finding.recommendation ?? "");
  const filePath = normalizeDisplayPath(String(finding.filePath ?? finding.path ?? "unknown"));
  const line = typeof finding.line === "number" ? finding.line : finding.startLine ?? 1;
  const column = typeof finding.column === "number" ? finding.column : finding.startColumn ?? 1;

  const firstLine = `${severity} ${ruleId} ${filePath}:${line}:${column} ${title}`;

  if (options.mode === "compact") {
    return firstLine;
  }

  return [
    firstLine,
    message ? `Message: ${message}` : "",
    recommendation ? `Recommendation: ${recommendation}` : "",
  ]
    .filter(Boolean)
    .join("\n");
}

function renderRecommendationText(recommendation: unknown): string {
  if (isRecordLike(recommendation)) {
    const parts = [
      recommendation.title,
      recommendation.message,
      recommendation.description,
      recommendation.action,
      recommendation.recommendation,
    ]
      .filter((value): value is string => typeof value === "string" && value.trim().length > 0)
      .map((value) => value.trim());

    return Array.from(new Set(parts)).join(" — ");
  }

  return String(recommendation);
}

function normalizeDisplayPath(value: string): string {
  return value.replace(/\\/g, "/").replace(/\/+/g, "/");
}

function normalizePositiveInteger(value: unknown, fallback: number): number {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    return fallback;
  }

  return Math.max(1, Math.floor(value));
}

function normalizeNonNegativeInteger(value: unknown, fallback: number): number {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    return fallback;
  }

  return Math.max(0, Math.floor(value));
}


type HumanPublicExplanation = {
  problem: string;
  whyItMatters: string;
  recommendedFix: string;
  safeFixOrder: string[];
  doNotDo: string[];
  falsePositiveGuidance: string;
  expectedResult: string;
  confidence: string;
};

function publicExplanationFromHumanGroupRecord(
  record: Record<string, unknown>,
): HumanPublicExplanation | undefined {
  const value = record.publicExplanation;

  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return undefined;
  }

  const explanation = value as Record<string, unknown>;

  const problem = stringFromUnknown(explanation.problem);
  const whyItMatters = stringFromUnknown(explanation.whyItMatters);
  const recommendedFix = stringFromUnknown(explanation.recommendedFix);

  if (!problem || !whyItMatters || !recommendedFix) {
    return undefined;
  }

  return {
    problem,
    whyItMatters,
    recommendedFix,
    safeFixOrder: stringsFromUnknownList(explanation.safeFixOrder),
    doNotDo: stringsFromUnknownList(explanation.doNotDo),
    falsePositiveGuidance: stringFromUnknown(explanation.falsePositiveGuidance),
    expectedResult: stringFromUnknown(explanation.expectedResult),
    confidence: stringFromUnknown(explanation.confidence),
  };
}

function stringsFromUnknownList(value: unknown): string[] {
  if (!Array.isArray(value)) {
    return [];
  }

  return value
    .map((item) => stringFromUnknown(item))
    .filter(Boolean);
}

function isRecordLike(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

export const renderStrictQualityTerminalReport = renderStrictTerminalReport;


function getTerminalOutputCaps(options: {
  details?: boolean;
  showEvidence?: boolean;
} = {}) {
  return getQualityOutputCaps({
    details: options.details,
    showEvidence: options.showEvidence,
  });
}

function formatHiddenLine(input: {
  hidden: number;
  noun: string;
  detailsHint?: string;
}): string | undefined {
  if (input.hidden <= 0) return undefined;

  const hint = input.detailsHint ?? "Use --details for a longer controlled view.";
  return `... ${input.hidden.toLocaleString("en-US")} more ${input.noun} hidden. ${hint}`;
}

