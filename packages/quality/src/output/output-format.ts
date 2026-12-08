import type { Finding, FindingSeverity } from "./finding.types";
import type { FindingGroup } from "./finding.types";
import { groupFindings } from "./group-findings";
import { normalizeFindings } from "./normalize-findings";
import { evidenceItemToText } from "../findings/format-finding-evidence-text";

const NO_QUALITY_FINDINGS_DETECTED_TEXT = "No quality findings detected.";
const TERMINAL_TEXT = "terminal";
const MARKDOWN_TEXT = "markdown";
const SEVERITY_FIELD = "severity";

export type QualityOutputFormat =
  | "terminal"
  | "json"
  | "markdown"
  | "compact"
  | "summary"
  | "debug";

export type QualityOutputOptions = {
  format?: QualityOutputFormat;
  title?: string;
  includeSummary?: boolean;
  includeEvidence?: boolean;
  includeRecommendation?: boolean;
  includeWhyItMatters?: boolean;
  includeRelatedFiles?: boolean;
  includeTags?: boolean;
  includeGroups?: boolean;
  maxFindings?: number;
  groupMode?: "severity" | "confidence" | "file" | "rule" | "category";
  useColors?: boolean;
};

export type QualityOutputResult = {
  format: QualityOutputFormat;
  text: string;
  findingCount: number;
  generatedAt: string;
};

const SEVERITY_ICON: Record<FindingSeverity, string> = { critical: "✖", warning: "!", info: "i" };

const SEVERITY_LABEL: Record<FindingSeverity, string> = { critical: "CRITICAL", warning: "WARNING", info: "INFO" };

const SEVERITY_COLOR: Record<FindingSeverity, string> = { critical: "\x1b[31m", warning: "\x1b[33m", info: "\x1b[36m" };

const RESET_COLOR = "\x1b[0m";
const BOLD = "\x1b[1m";
const DIM = "\x1b[2m";

export function formatQualityOutput(
  findings: Finding[],
  options: QualityOutputOptions = {},
): QualityOutputResult {
  const format = options.format ?? TERMINAL_TEXT;
  const normalized = normalizeFindings(findings, {
    dedupe: true,
    sort: true,
    maxFindings: options.maxFindings,
  });

  const generatedAt = new Date().toISOString();

  const text = formatOutputByType({
    findings: normalized.findings,
    format,
    generatedAt,
    options,
  });

  return {
    format,
    text,
    findingCount: normalized.findings.length,
    generatedAt,
  };
}

export function formatFindingsForTerminal(
  findings: Finding[],
  options: QualityOutputOptions = {},
): string {
  return formatQualityOutput(findings, {
    ...options,
    format: TERMINAL_TEXT,
  }).text;
}

export function formatFindingsAsJson(
  findings: Finding[],
  options: QualityOutputOptions = {},
): string {
  return formatQualityOutput(findings, {
    ...options,
    format: "json",
  }).text;
}

export function formatFindingsAsMarkdown(
  findings: Finding[],
  options: QualityOutputOptions = {},
): string {
  return formatQualityOutput(findings, {
    ...options,
    format: MARKDOWN_TEXT,
  }).text;
}

export function formatFindingsCompact(
  findings: Finding[],
  options: QualityOutputOptions = {},
): string {
  return formatQualityOutput(findings, {
    ...options,
    format: "compact",
  }).text;
}

export function formatFindingsSummary(
  findings: Finding[],
  options: QualityOutputOptions = {},
): string {
  return formatQualityOutput(findings, {
    ...options,
    format: "summary",
  }).text;
}

function formatOutputByType(input: {
  findings: Finding[];
  format: QualityOutputFormat;
  generatedAt: string;
  options: QualityOutputOptions;
}): string {
  switch (input.format) {
    case "json":
      return formatJsonOutput(input.findings, input.generatedAt);

    case MARKDOWN_TEXT:
      return formatMarkdownOutput(input.findings, input.options, input.generatedAt);

    case "compact":
      return formatCompactOutput(input.findings, input.options);

    case "summary":
      return formatSummaryOutput(input.findings, input.options);

    case "debug":
      return formatDebugOutput(input.findings, input.options, input.generatedAt);

    case TERMINAL_TEXT:
    default:
      return formatTerminalOutput(input.findings, input.options, input.generatedAt);
  }
}

function formatTerminalOutput(
  findings: Finding[],
  options: QualityOutputOptions,
  generatedAt: string,
): string {
  const title = options.title ?? "Procli Quality Report";
  const includeSummary = options.includeSummary !== false;
  const includeEvidence = options.includeEvidence !== false;
  const includeRecommendation = options.includeRecommendation !== false;
  const includeWhyItMatters = options.includeWhyItMatters === true;
  const includeRelatedFiles = options.includeRelatedFiles === true;
  const includeTags = options.includeTags === true;
  const includeGroups = options.includeGroups !== false;
  const useColors = options.useColors === true;

  const lines: string[] = [];

  lines.push(colorize(title, BOLD, useColors));
  lines.push("=".repeat(title.length));
  lines.push("");

  if (includeSummary) {
    lines.push(...formatTerminalSummary(findings, useColors));
    lines.push("");
  }

  if (findings.length === 0) {
    lines.push(NO_QUALITY_FINDINGS_DETECTED_TEXT);
    return lines.join("\n");
  }

  if (includeGroups) {
    const groups = groupFindings(findings, {
      mode: options.groupMode ?? SEVERITY_FIELD,
    });

    for (const group of groups) {
      lines.push(formatGroupHeader(group, useColors));

      for (const finding of group.findings) {
        lines.push(...formatTerminalFinding(finding, {
          includeEvidence,
          includeRecommendation,
          includeWhyItMatters,
          includeRelatedFiles,
          includeTags,
          useColors,
        }));
      }

      lines.push("");
    }
  } else {
    for (const finding of findings) {
      lines.push(...formatTerminalFinding(finding, {
        includeEvidence,
        includeRecommendation,
        includeWhyItMatters,
        includeRelatedFiles,
        includeTags,
        useColors,
      }));
    }
  }

  lines.push(colorize(`Generated at: ${generatedAt}`, DIM, useColors));

  return trimTrailingBlankLines(lines).join("\n");
}

function formatTerminalFinding(
  finding: Finding,
  options: {
    includeEvidence: boolean;
    includeRecommendation: boolean;
    includeWhyItMatters: boolean;
    includeRelatedFiles: boolean;
    includeTags: boolean;
    useColors: boolean;
  },
): string[] {
  const severity = formatSeverity(finding.severity, options.useColors);
  const location = formatLocation(finding);
  const lines: string[] = [];

  lines.push(`${severity} ${finding.ruleId} ${finding.title}`);
  lines.push(`  File: ${location}`);
  lines.push(`  Problem: ${finding.problem}`);

  if (options.includeEvidence && finding.evidence.length > 0) {
    lines.push("  Evidence:");
    for (const evidence of finding.evidence.slice(0, 6)) {
      lines.push(`    - ${evidence}`);
    }

    if (finding.evidence.length > 6) {
      lines.push(`    - ...${finding.evidence.length - 6} more evidence item(s)`);
    }
  }

  if (options.includeWhyItMatters && finding.whyItMatters) {
    lines.push(`  Why it matters: ${finding.whyItMatters}`);
  }

  if (options.includeRecommendation && finding.recommendation) {
    lines.push(`  Recommendation: ${finding.recommendation}`);
  }

  if (options.includeRelatedFiles && finding.relatedFiles.length > 0) {
    lines.push(`  Related files: ${finding.relatedFiles.join(", ")}`);
  }

  if (options.includeTags && finding.tags.length > 0) {
    lines.push(`  Tags: ${finding.tags.join(", ")}`);
  }

  lines.push("");

  return lines;
}

function formatTerminalSummary(
  findings: Finding[],
  useColors: boolean,
): string[] {
  const summary = normalizeFindings(findings, {
    dedupe: false,
    sort: false,
  }).summary;

  return [
    `Total findings: ${summary.total}`,
    `Errors: ${colorize(String(summary.bySeverity.critical), SEVERITY_COLOR.critical, useColors)} | Warnings: ${colorize(String(summary.bySeverity.warning), SEVERITY_COLOR.warning, useColors)} | Info: ${colorize(String(summary.bySeverity.info), SEVERITY_COLOR.info, useColors)}`,
    `Confirmed: ${summary.byConfidence.confirmed} | Likely: ${summary.byConfidence.likely} | Possible: ${summary.byConfidence.possible}`,
  ];
}

function formatMarkdownOutput(
  findings: Finding[],
  options: QualityOutputOptions,
  generatedAt: string,
): string {
  const title = options.title ?? "Procli Quality Report";
  const includeSummary = options.includeSummary !== false;

  const lines: string[] = [];

  lines.push(`# ${escapeMarkdown(title)}`);
  lines.push("");

  if (includeSummary) {
    lines.push(...formatMarkdownSummary(findings));
    lines.push("");
  }

  if (findings.length === 0) {
    lines.push(NO_QUALITY_FINDINGS_DETECTED_TEXT);
    return lines.join("\n");
  }

  const groups = getMarkdownGroups(findings, options);

  for (const group of groups) {
    lines.push(`## ${escapeMarkdown(group.title)}`);
    lines.push("");

    for (const finding of group.findings) {
      appendMarkdownFinding(lines, finding, options);
    }
  }

  lines.push(`_Generated at: ${generatedAt}_`);

  return trimTrailingBlankLines(lines).join("\n");
}

function getMarkdownGroups(
  findings: Finding[],
  options: QualityOutputOptions,
): Array<Pick<FindingGroup, "title" | "findings">> {
  if (options.includeGroups === false) {
    return [
      {
        title: "Findings",
        findings,
      },
    ];
  }

  return groupFindings(findings, {
    mode: options.groupMode ?? SEVERITY_FIELD,
  });
}

function appendMarkdownFinding(
  lines: string[],
  finding: Finding,
  options: QualityOutputOptions,
): void {
  lines.push(`### ${escapeMarkdown(finding.ruleId)} — ${escapeMarkdown(finding.title)}`);
  lines.push("");
  lines.push(`**Severity:** ${finding.severity}`);
  lines.push(`**Confidence:** ${finding.confidence}`);
  lines.push(`**File:** \`${finding.filePath}${formatLineSuffix(finding)}\``);
  lines.push("");
  lines.push(`**Problem:** ${escapeMarkdown(finding.problem)}`);
  lines.push("");

  appendMarkdownEvidence(lines, finding, options);
  appendMarkdownTextSection(lines, "Why it matters", finding.whyItMatters, {
    enabled: options.includeWhyItMatters !== false,
  });
  appendMarkdownTextSection(lines, "Recommendation", finding.recommendation, {
    enabled: options.includeRecommendation !== false,
  });
  appendMarkdownListSection(lines, "Related files", finding.relatedFiles, {
    enabled: options.includeRelatedFiles === true,
  });
  appendMarkdownListSection(lines, "Tags", finding.tags, {
    enabled: options.includeTags === true,
  });
}

function appendMarkdownEvidence(
  lines: string[],
  finding: Finding,
  options: QualityOutputOptions,
): void {
  if (options.includeEvidence === false || finding.evidence.length === 0) {
    return;
  }

  lines.push("**Evidence:**");
  for (const evidence of finding.evidence) {
    lines.push(`- ${escapeMarkdown(evidenceItemToText(evidence))}`);
  }
  lines.push("");
}

function appendMarkdownTextSection(
  lines: string[],
  label: string,
  value: string,
  options: { enabled: boolean },
): void {
  if (!options.enabled || !value) {
    return;
  }

  lines.push(`**${label}:** ${escapeMarkdown(value)}`);
  lines.push("");
}

function appendMarkdownListSection(
  lines: string[],
  label: string,
  values: string[],
  options: { enabled: boolean },
): void {
  if (!options.enabled || values.length === 0) {
    return;
  }

  const renderedValues = values.map((value) => `\`${value}\``);
  lines.push(`**${label}:** ${renderedValues.join(", ")}`);
  lines.push("");
}

function formatMarkdownSummary(findings: Finding[]): string[] {
  const summary = normalizeFindings(findings, {
    dedupe: false,
    sort: false,
  }).summary;

  return [
    "## Summary",
    "",
    `- Total findings: **${summary.total}**`,
    `- Errors: **${summary.bySeverity.critical}**`,
    `- Warnings: **${summary.bySeverity.warning}**`,
    `- Info: **${summary.bySeverity.info}**`,
    `- Confirmed: **${summary.byConfidence.confirmed}**`,
    `- Likely: **${summary.byConfidence.likely}**`,
    `- Possible: **${summary.byConfidence.possible}**`,
  ];
}

function formatJsonOutput(findings: Finding[], generatedAt: string): string {
  const normalized = normalizeFindings(findings, {
    dedupe: false,
    sort: false,
  });

  return JSON.stringify(
    {
      generatedAt,
      summary: normalized.summary,
      findings,
    },
    null,
    2,
  );
}

function formatCompactOutput(
  findings: Finding[],
  options: QualityOutputOptions,
): string {
  if (findings.length === 0) {
    return NO_QUALITY_FINDINGS_DETECTED_TEXT;
  }

  return findings
    .map((finding) => {
      const severity = options.useColors === true
        ? formatSeverity(finding.severity, true)
        : SEVERITY_LABEL[finding.severity];

      return [
        severity,
        finding.ruleId,
        finding.filePath + formatLineSuffix(finding),
        finding.title,
      ].join(" | ");
    })
    .join("\n");
}

function formatSummaryOutput(
  findings: Finding[],
  options: QualityOutputOptions,
): string {
  const summary = normalizeFindings(findings, {
    dedupe: false,
    sort: false,
  }).summary;

  const useColors = options.useColors === true;

  return [
    options.title ?? "Procli Quality Summary",
    `Total: ${summary.total}`,
    `Errors: ${colorize(String(summary.bySeverity.critical), SEVERITY_COLOR.critical, useColors)}`,
    `Warnings: ${colorize(String(summary.bySeverity.warning), SEVERITY_COLOR.warning, useColors)}`,
    `Info: ${colorize(String(summary.bySeverity.info), SEVERITY_COLOR.info, useColors)}`,
    `Confirmed: ${summary.byConfidence.confirmed}`,
    `Likely: ${summary.byConfidence.likely}`,
    `Possible: ${summary.byConfidence.possible}`,
  ].join("\n");
}

function formatDebugOutput(
  findings: Finding[],
  options: QualityOutputOptions,
  generatedAt: string,
): string {
  const normalized = normalizeFindings(findings, {
    dedupe: false,
    sort: false,
  });

  return JSON.stringify(
    {
      generatedAt,
      options,
      summary: normalized.summary,
      findingCount: findings.length,
      findings,
    },
    null,
    2,
  );
}

function formatGroupHeader(group: FindingGroup, useColors: boolean): string {
  const severity = formatSeverity(group.severity, useColors);

  return `${severity} ${group.title} (${group.count})`;
}

function formatSeverity(severity: FindingSeverity, useColors: boolean): string {
  const value = `${SEVERITY_ICON[severity]} ${SEVERITY_LABEL[severity]}`;

  return colorize(value, SEVERITY_COLOR[severity], useColors);
}

function formatLocation(finding: Finding): string {
  return `${finding.filePath}${formatLineSuffix(finding)}`;
}

function formatLineSuffix(finding: Finding): string {
  if (!finding.startLine) {
    return "";
  }

  if (finding.startColumn) {
    return `:${finding.startLine}:${finding.startColumn}`;
  }

  return `:${finding.startLine}`;
}

function colorize(value: string, color: string, enabled: boolean): string {
  if (!enabled) {
    return value;
  }

  return `${color}${value}${RESET_COLOR}`;
}

function escapeMarkdown(value: string): string {
  return value.replace(/([\\`*_{}[\]()#+.!|-])/g, "\\$1");
}

function trimTrailingBlankLines(lines: string[]): string[] {
  const output = [...lines];

  while (output.length > 0 && output[output.length - 1] === "") {
    output.pop();
  }

  return output;
}
