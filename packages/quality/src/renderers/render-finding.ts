import type { Finding } from "../findings/finding.types";
import { sortFindings } from "../findings/sort-findings";
const SEVERITY_FIELD_2 = "severity";

const CONFIRMED_TEXT = "confirmed";
const SEVERITY_FIELD = SEVERITY_FIELD_2;
const CRITICAL_TEXT = "critical";
const POSSIBLE_TEXT = "possible";

const DETAILED_TEXT = "detailed";
const UNKNOWN_RULE = "unknown-rule";

export type RenderFindingMode = "compact" | "detailed";

export type RenderFindingOptions = {
  mode?: RenderFindingMode;
  showEvidence?: boolean;
  includeEvidence?: boolean;
  showRecommendation?: boolean;
  showRelatedFiles?: boolean;
  showTags?: boolean;
  hideRuleId?: boolean;
  hideRuleName?: boolean;
  hideConfidence?: boolean;
  hideMaturity?: boolean;
  hideCategory?: boolean;
  useColor?: boolean;
  maxFindings?: number;
  preserveOrder?: boolean;
  sort?: boolean;
  groupBy?: "severity" | "category";
};

export type RenderedFinding = {
  finding: Finding;
  index: number;
  rendered: string;
  mode: RenderFindingMode;
  severity: string;
  confidence: string;
  category: string;
  ruleId: string;
  ruleName: string;
  title: string;
  filePath: string;
};

export type RenderedFindingGroup = {
  key: string;
  label: string;
  count: number;
  findings: RenderedFinding[];
  rendered: string;
};

export type RenderedFindingSummary = {
  totalRendered: number;
  criticalRendered: number;
  warningRendered: number;
  infoRendered: number;
  confirmedRendered: number;
  likelyRendered: number;
  possibleRendered: number;
  bySeverity: Record<string, number>;
  byConfidence: Record<string, number>;
  byCategory: Record<string, number>;
};

function safeString(value: unknown, fallback = ""): string {
  return typeof value === "string" && value.trim().length > 0
    ? value
    : fallback;
}

function safeNumber(value: unknown, fallback = 1): number {
  return typeof value === "number" && Number.isFinite(value) && value > 0
    ? value
    : fallback;
}

function normalizePath(value: unknown): string {
  return safeString(value, "<unknown>")
    .replace(/\\/g, "/")
    .replace(/^\.\/+/, "")
    .replace(/\/+/g, "/");
}

function titleCase(value: string): string {
  return value
    .replace(/[-_]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/\b\w/g, (char) => char.toUpperCase());
}

function normalizeSeverity(value: unknown): "critical" | "warning" | "info" {
  if (value === CRITICAL_TEXT || value === "warning" || value === "info") {
    return value;
  }

  return "warning";
}

function normalizeConfidence(value: unknown): "confirmed" | "likely" | "possible" {
  if (value === CONFIRMED_TEXT || value === "likely" || value === POSSIBLE_TEXT) {
    return value;
  }

  return POSSIBLE_TEXT;
}

export function formatFindingSeverity(value: unknown): string {
  return normalizeSeverity(value);
}

export function formatFindingConfidence(value: unknown): string {
  return normalizeConfidence(value);
}

export function formatFindingLocation(finding: Partial<Finding>): string {
  const filePath = normalizePath(
    finding.filePath ?? (finding as Record<string, unknown>).path,
  );
  const findingRecord = finding as Record<string, unknown>;
  const line = safeNumber(findingRecord.line, 1);
  const column = safeNumber(findingRecord.column, 1);

  return `${filePath}:${line}:${column}`;
}

export function formatFindingEvidence(
  evidence?: Finding["evidence"],
): string {
  if (!Array.isArray(evidence) || evidence.length === 0) {
    return "";
  }

  return evidence
    .map((item) => {
      const record = item as unknown as Record<string, unknown>;
      const parts: string[] = [];

      const kind = safeString(record.kind, "evidence");
      const message = safeString(
        record.message ?? record.description ?? record.value,
      );

      if (message) {
        parts.push(`${kind}: ${message}`);
      }

      const filePath = safeString(record.filePath ?? record.path);
      if (filePath) {
        const location = formatFindingLocation({
          filePath,
          ...(record.line !== undefined ? { line: record.line as number } : {}),
          ...(record.column !== undefined ? { column: record.column as number } : {}),
        } as Partial<Finding>);
        parts.push(location);
      }

      const snippet = safeString(
        record.snippet ?? record.code ?? record.source ?? record.text,
      );

      if (snippet && snippet !== message) {
        parts.push(snippet);
      }

      return parts.join("\n");
    })
    .filter(Boolean)
    .join("\n");
}

export function formatFindingRecommendation(
  recommendation?: string,
): string {
  const value = safeString(recommendation);
  return value ? `Recommendation: ${value}` : "";
}

export function renderFinding(
  finding: Finding,
  options: RenderFindingOptions = {},
): string {
  const mode = options.mode ?? DETAILED_TEXT;
  const severity = formatFindingSeverity(finding.severity);
  const confidence = formatFindingConfidence(finding.confidence);
  const ruleId = safeString(finding.ruleId, UNKNOWN_RULE);
  const ruleName = safeString(finding.ruleName, titleCase(ruleId));
  const title = safeString(finding.title, ruleName);
  const category = safeString(finding.category, "general");
  const findingRecord = finding as Record<string, unknown>;
  const message = safeString(findingRecord.message);
  const maturity = safeString((finding as Record<string, unknown>).maturity, "unknown");
  const location = formatFindingLocation(finding);
  const risk = finding.risk;
  const riskLabel = risk
    ? `[${risk.priority}] ${risk.impact.toUpperCase()} | ${risk.confidence.toUpperCase()} | ${risk.scope.toUpperCase()}`
    : "";

  if (mode === "compact") {
    return riskLabel
      ? `${riskLabel} ${ruleId} ${title} - ${location}`
      : `[${severity}] ${ruleId} ${title} - ${location}`;
  }

  const lines: string[] = [
    title,
  ];

  if (!options.hideRuleId) {
    lines.push(`Rule: ${ruleId}`);
  }

  if (!options.hideRuleName) {
    lines.push(`Rule name: ${ruleName}`);
  }

  lines.push(`Severity: ${severity}`);

  if (riskLabel) {
    lines.push(`Risk: ${riskLabel}`);
  }

  if (!options.hideConfidence) {
    lines.push(`Confidence: ${confidence}`);
  }

  if (!options.hideMaturity) {
    lines.push(`Maturity: ${maturity}`);
  }

  if (!options.hideCategory) {
    lines.push(`Category: ${category}`);
  }

  lines.push(`File: ${location}`);

  const problem = safeString(finding.problem);
  if (problem) {
    lines.push("Problem:");
    lines.push(problem);
  } else if (message) {
    lines.push("Problem:");
    lines.push(message);
  }

  const shouldShowEvidence = options.showEvidence ?? options.includeEvidence ?? true;

  if (shouldShowEvidence) {
    const evidence = formatFindingEvidence(finding.evidence);
    if (evidence) {
      lines.push("Evidence:");
      lines.push(evidence);
    }
  }

  const whyItMatters = safeString(finding.whyItMatters);
  if (whyItMatters) {
    lines.push("Why this matters:");
    lines.push(whyItMatters);
  }

  if (options.showRecommendation !== false) {
    const recommendation = formatFindingRecommendation(finding.recommendation);
    if (recommendation) {
      lines.push(recommendation);
    }
  }

  return lines.join("\n");
}

export function renderFindingCompact(
  finding: Finding,
  options: RenderFindingOptions = {},
): string {
  return renderFinding(finding, { ...options, mode: "compact" });
}

export function renderFindingDetailed(
  finding: Finding,
  options: RenderFindingOptions = {},
): string {
  return renderFinding(finding, { ...options, mode: DETAILED_TEXT });
}

export function createRenderedFinding(input: {
  finding: Finding;
  index?: number;
  rendered?: string;
  options?: RenderFindingOptions;
}): RenderedFinding {
  const index = Math.max(0, input.index ?? 0);
  const finding = input.finding;

  const mode = input.options?.mode ?? DETAILED_TEXT;
  const ruleId = safeString(finding.ruleId, UNKNOWN_RULE);
  const ruleName = safeString(finding.ruleName, titleCase(ruleId));
  const title = safeString(finding.title, ruleName);

  return {
    finding,
    index,
    rendered: (input.rendered ?? renderFinding(finding, input.options)).trim(),
    mode,
    severity: formatFindingSeverity(finding.severity),
    confidence: formatFindingConfidence(finding.confidence),
    category: safeString(finding.category, "general"),
    ruleId,
    ruleName,
    title,
    filePath: normalizePath(safeString(normalizePath(finding.filePath))),
  };
}

export function normalizeRenderedFinding(
  input: Partial<RenderedFinding> & { finding: Finding },
): RenderedFinding {
  const finding = input.finding;

  const ruleId = safeString(input.ruleId ?? finding.ruleId, UNKNOWN_RULE).trim();
  const ruleName = safeString(input.ruleName ?? finding.ruleName, titleCase(ruleId)).trim();
  const title = safeString(input.title ?? finding.title, ruleName).trim();

  return {
    finding,
    index: Math.max(0, input.index ?? 0),
    rendered: safeString(input.rendered ?? renderFinding(finding)).trim(),
    mode:
      input.mode === "compact" || input.mode === DETAILED_TEXT
        ? input.mode
        : DETAILED_TEXT,
    severity: formatFindingSeverity(input.severity ?? finding.severity),
    confidence: formatFindingConfidence(input.confidence ?? finding.confidence),
    category: safeString(input.category ?? finding.category, "general").trim(),
    ruleId,
    ruleName,
    title,
    filePath: normalizePath(safeString(input.filePath ?? finding.filePath).trim()),
  };
}

export function createRenderedFindingGroup(input: {
  key: string;
  label: string;
  findings: Array<Finding | RenderedFinding>;
  rendered?: string;
  options?: RenderFindingOptions;
}): RenderedFindingGroup {
  const findings = input.findings.map((item, index) => {
    const maybeRendered = item as Partial<RenderedFinding>;

    if (maybeRendered.finding && typeof maybeRendered.rendered === "string") {
      return normalizeRenderedFinding(maybeRendered as RenderedFinding);
    }

    return createRenderedFinding({
      finding: item as Finding,
      index,
      options: input.options,
    });
  });

  return {
    key: input.key,
    label: input.label,
    count: findings.length,
    findings,
    rendered:
      input.rendered ??
      `${input.label} (${findings.length})\n${findings
        .map((finding) => finding.rendered)
        .join("\n\n")}`,
  };
}

export function renderFindingGroup(
  group: RenderedFindingGroup | {
    key: string;
    label: string;
    findings: Array<Finding | RenderedFinding>;
    rendered?: string;
    options?: RenderFindingOptions;
  },
): string {
  if (typeof (group as RenderedFindingGroup).rendered === "string") {
    return (group as RenderedFindingGroup).rendered;
  }

  return createRenderedFindingGroup(group).rendered;
}

function groupFindings(
  findings: Finding[],
  groupBy: "severity" | "category",
  options: RenderFindingOptions,
): string {
  const groups = new Map<string, Finding[]>();

  for (const finding of findings) {
    const key =
      groupBy === SEVERITY_FIELD
        ? formatFindingSeverity(finding.severity)
        : safeString(finding.category, "general");

    groups.set(key, [...(groups.get(key) ?? []), finding]);
  }

  return Array.from(groups.entries())
    .map(([key, groupItems]) => {
      const group = createRenderedFindingGroup({
        key,
        label: key,
        findings: groupItems,
        options,
      });

      return renderFindingGroup(group);
    })
    .join("\n\n");
}

export function renderFindings(
  findings: Finding[],
  options: RenderFindingOptions = {},
): string {
  if (!Array.isArray(findings) || findings.length === 0) {
    return "No findings";
  }

  const ordered = options.preserveOrder || options.sort === false
    ? [...findings]
    : sortFindings([...findings]);

  const maxFindings =
    typeof options.maxFindings === "number" && options.maxFindings > 0
      ? Math.floor(options.maxFindings)
      : ordered.length;

  const visible = ordered.slice(0, maxFindings);
  const remaining = Math.max(0, ordered.length - visible.length);

  const body = options.groupBy
    ? groupFindings(visible, options.groupBy, options)
    : visible.map((finding) => renderFinding(finding, options)).join("\n\n");

  if (remaining > 0) {
    return `${body}\n\n${remaining} more finding${remaining === 1 ? "" : "s"} not shown`;
  }

  return body;
}

export function renderFindingsCompact(
  findings: Finding[],
  options: RenderFindingOptions = {},
): string {
  return renderFindings(findings, { ...options, mode: "compact" });
}

export function renderFindingsDetailed(
  findings: Finding[],
  options: RenderFindingOptions = {},
): string {
  return renderFindings(findings, { ...options, mode: DETAILED_TEXT });
}

export function getRenderedFindingSummary(
  findings: RenderedFinding[],
): RenderedFindingSummary {
  const summary: RenderedFindingSummary = {
    totalRendered: findings.length,
    criticalRendered: 0,
    warningRendered: 0,
    infoRendered: 0,
    confirmedRendered: 0,
    likelyRendered: 0,
    possibleRendered: 0,
    bySeverity: {},
    byConfidence: {},
    byCategory: {},
  };

  for (const finding of findings) {
    const severity = formatFindingSeverity(finding.severity);
    const confidence = formatFindingConfidence(finding.confidence);
    const category = safeString(finding.category, "general");

    summary.bySeverity[severity] = (summary.bySeverity[severity] ?? 0) + 1;
    summary.byConfidence[confidence] = (summary.byConfidence[confidence] ?? 0) + 1;
    summary.byCategory[category] = (summary.byCategory[category] ?? 0) + 1;

    if (severity === CRITICAL_TEXT) summary.criticalRendered += 1;
    if (severity === "warning") summary.warningRendered += 1;
    if (severity === "info") summary.infoRendered += 1;

    if (confidence === CONFIRMED_TEXT) summary.confirmedRendered += 1;
    if (confidence === "likely") summary.likelyRendered += 1;
    if (confidence === POSSIBLE_TEXT) summary.possibleRendered += 1;
  }

  return summary;
}
