import type {
  Finding,
  FindingSeverity,
} from "./finding.types";
const SEVERITY_FIELD_2 = "severity";

const SEVERITY_FIELD = SEVERITY_FIELD_2;

const ROOTCAUSE_TEXT = "rootCause";
const SEVERITY_TEXT = SEVERITY_FIELD;
const CONFIDENCE_TEXT = "confidence";
const CATEGORY_TEXT = "category";

export type FindingGroupMode =
  | "rootCause"
  | "severity"
  | "confidence"
  | "category"
  | "rule"
  | "file";

export type FindingGroupSortBy = "default" | "key" | "count" | "severity";

export type GroupFindingsOptions = {
  by?: FindingGroupMode;
  mode?: FindingGroupMode;
  sortBy?: FindingGroupSortBy;
  direction?: "asc" | "desc";
};

export type FindingGroup = {
  key: string;
  label: string;
  title: string;
  severity: FindingSeverity;
  highestSeverity: FindingSeverity;
  count: number;
  criticalCount: number;
  warningCount: number;
  infoCount: number;
  confirmedCount: number;
  likelyCount: number;
  possibleCount: number;
  topSeverity: FindingSeverity;
  findings: Finding[];
};

const SEVERITY_ORDER: Record<string, number> = {
  critical: 3,
  warning: 2,
  info: 1,
};

export function groupFindings(
  findings: Finding[],
  options: GroupFindingsOptions = {},
): FindingGroup[] {
  const mode = normalizeFindingGroupMode(options.by ?? options.mode);

  if (mode === ROOTCAUSE_TEXT) return groupFindingsByRootCause(findings, options);
  if (mode === CONFIDENCE_TEXT) return groupFindingsByConfidence(findings, options);
  if (mode === CATEGORY_TEXT) return groupFindingsByCategory(findings, options);
  if (mode === "rule") return groupFindingsByRule(findings, options);
  if (mode === "file") return groupFindingsByFile(findings, options);

  return groupFindingsBySeverity(findings, options);
}

export function groupFindingsByRootCause(
  findings: Finding[],
  options: GroupFindingsOptions = {},
): FindingGroup[] {
  return groupBy(findings, ROOTCAUSE_TEXT, options);
}

function normalizeFindingGroupMode(value: unknown): FindingGroupMode {
  if (
    value === ROOTCAUSE_TEXT ||
    value === SEVERITY_TEXT ||
    value === CONFIDENCE_TEXT ||
    value === CATEGORY_TEXT ||
    value === "rule" ||
    value === "file"
  ) {
    return value;
  }

  return ROOTCAUSE_TEXT;
}

export function groupFindingsBySeverity(
  findings: Finding[],
  options: GroupFindingsOptions = {},
): FindingGroup[] {
  return groupBy(findings, SEVERITY_TEXT, options);
}

export function groupFindingsByConfidence(
  findings: Finding[],
  options: GroupFindingsOptions = {},
): FindingGroup[] {
  return groupBy(findings, CONFIDENCE_TEXT, options);
}

export function groupFindingsByCategory(
  findings: Finding[],
  options: GroupFindingsOptions = {},
): FindingGroup[] {
  return groupBy(findings, CATEGORY_TEXT, options);
}

export function groupFindingsByRule(
  findings: Finding[],
  options: GroupFindingsOptions = {},
): FindingGroup[] {
  return groupBy(findings, "rule", options);
}

export function groupFindingsByFile(
  findings: Finding[],
  options: GroupFindingsOptions = {},
): FindingGroup[] {
  return groupBy(findings, "file", options);
}

export function createFindingGroup(input: {
  key: string;
  label?: string;
  title?: string;
  findings?: Finding[];
  count?: number;
  severity?: FindingSeverity;
  highestSeverity?: FindingSeverity;
}): FindingGroup {
  const findings = input.findings ?? [];
  const criticalCount = findings.filter((finding) => finding.severity === "critical").length;
  const warningCount = findings.filter((finding) => finding.severity === "warning").length;
  const infoCount = findings.filter((finding) => finding.severity === "info").length;
  const confirmedCount = findings.filter((finding) => finding.confidence === "confirmed").length;
  const likelyCount = findings.filter((finding) => finding.confidence === "likely").length;
  const possibleCount = findings.filter((finding) => finding.confidence === "possible").length;
  const topSeverity = getHighestSeverity(findings);
  const highestSeverity =
    input.highestSeverity ?? input.severity ?? getHighestSeverity(findings);

  return {
    key: clean(input.key),
    label: clean(input.label ?? input.title ?? input.key),
    title: clean(input.title ?? input.label ?? input.key),
    severity: input.severity ?? highestSeverity,
    highestSeverity,
    count: input.count ?? findings.length,
    criticalCount,
    warningCount,
    infoCount,
    confirmedCount,
    likelyCount,
    possibleCount,
    topSeverity,
    findings,
  };
}

export function getFindingGroupByKey(
  groups: FindingGroup[],
  key: string,
): FindingGroup | undefined {
  return groups.find((group) => group.key === key);
}

export function sortFindingGroups(
  groups: FindingGroup[],
  options: Pick<GroupFindingsOptions, "sortBy" | "direction"> = {},
): FindingGroup[] {
  const sortBy = options.sortBy ?? "default";

  if (sortBy === "key") {
    const direction = options.direction ?? "asc";
    return [...groups].sort((left, right) =>
      left.key.localeCompare(right.key) * (direction === "asc" ? 1 : -1),
    );
  }

  const direction = options.direction ?? "desc";
  const multiplier = direction === "asc" ? 1 : -1;

  return [...groups].sort((left, right) => {
    if (sortBy === "count") {
      return (
        (left.count - right.count) * multiplier ||
        left.key.localeCompare(right.key)
      );
    }

    if (sortBy === SEVERITY_TEXT) {
      return (
        (severityRank(left.highestSeverity) - severityRank(right.highestSeverity)) *
          multiplier ||
        left.key.localeCompare(right.key)
      );
    }

    return (
      severityRank(right.highestSeverity) - severityRank(left.highestSeverity) ||
      right.count - left.count ||
      left.key.localeCompare(right.key)
    );
  });
}

export function flattenFindingGroups(groups: FindingGroup[]): Finding[] {
  return groups.flatMap((group) => group.findings);
}

export function getFindingGroupSummary(groups: FindingGroup[]): {
  totalGroups: number;
  totalFindings: number;
  criticalFindings: number;
  warningFindings: number;
  infoFindings: number;
  bySeverity: Record<string, number>;
  largestGroupKey: string | undefined;
  largestGroupCount: number;
} {
  let criticalFindings = 0;
  let warningFindings = 0;
  let infoFindings = 0;
  let largestGroupKey: string | undefined = undefined;
  let largestGroupCount = 0;

  for (const group of groups) {
    criticalFindings += group.criticalCount;
    warningFindings += group.warningCount;
    infoFindings += group.infoCount;

    if (group.count > largestGroupCount) {
      largestGroupKey = group.key;
      largestGroupCount = group.count;
    }
  }

  return {
    totalGroups: groups.length,
    totalFindings: groups.reduce((sum, group) => sum + group.count, 0),
    criticalFindings,
    warningFindings,
    infoFindings,
    bySeverity: {
      critical: criticalFindings,
      warning: warningFindings,
      info: infoFindings,
    },
    largestGroupKey,
    largestGroupCount,
  };
}

export function getHighestSeverity(findings: Finding[]): FindingSeverity {
  return findings.reduce<FindingSeverity>(
    (highest, finding) => getHigherSeverity(highest, finding.severity),
    "info" as FindingSeverity,
  );
}

export function getHigherSeverity(
  left: FindingSeverity,
  right: FindingSeverity,
): FindingSeverity {
  return severityRank(left) >= severityRank(right) ? left : right;
}

export function sortFindings(findings: Finding[]): Finding[] {
  return [...findings].sort((left, right) => {
    const leftRecord = left as Record<string, unknown>;
    const rightRecord = right as Record<string, unknown>;

    return (
      severityRank(right.severity) - severityRank(left.severity) ||
      clean(left.filePath).localeCompare(clean(right.filePath)) ||
      Number(leftRecord.line ?? 0) - Number(rightRecord.line ?? 0)
    );
  });
}

function groupBy(
  findings: Finding[],
  mode: FindingGroupMode,
  options: GroupFindingsOptions,
): FindingGroup[] {
  const map = new Map<string, Finding[]>();

  for (const finding of findings) {
    const key = getGroupKey(finding, mode);
    const group = map.get(key) ?? [];
    group.push(finding);
    map.set(key, group);
  }

  const groups = [...map.entries()].map(([key, groupedFindings]) => {
    const first = groupedFindings[0];

    return createFindingGroup({
      key,
      label: getGroupLabel(first, mode, key),
      title: getGroupLabel(first, mode, key),
      findings: sortFindings(groupedFindings),
    });
  });

  return sortFindingGroups(groups, options);
}

function buildRootCauseGroupKey(finding: Finding): string {
  const category = normalizeGroupPart(finding.category, "unknown-category");
  const ruleId = normalizeGroupPart(finding.ruleId, "unknown-rule");
  const title = normalizeGroupPart(finding.title, "untitled");
  const recommendation = normalizeGroupPart(finding.recommendation, "");

  // Root-cause grouping should merge repeated instances of the same problem,
  // but must not collapse unrelated rules into severity-only buckets.
  return [category, ruleId, title, recommendation].filter(Boolean).join("::");
}

function getRootCauseGroupLabel(
  finding: Finding | undefined,
  fallback: string,
): string {
  if (!finding) return fallback;

  const title = clean(finding.title);
  const ruleId = clean(finding.ruleId);
  const category = clean(finding.category);

  if (title && ruleId) return `${title} (${ruleId})`;
  if (title) return title;
  if (ruleId && category) return `${category}: ${ruleId}`;
  if (ruleId) return ruleId;

  return fallback;
}

function normalizeGroupPart(value: unknown, fallback: string): string {
  const normalized = clean(value)
    .toLowerCase()
    .replace(/\s+/g, " ")
    .replace(/\d+(:\d+)?/g, "#")
    .trim();

  return normalized || fallback;
}

function getGroupKey(finding: Finding, mode: FindingGroupMode): string {
  if (mode === ROOTCAUSE_TEXT) {
    // Use the number-normalizing root-cause key so repeated instances of the
    // same problem that differ only by embedded line numbers or counts
    // (e.g. "Function with 45 lines" vs "Function with 78 lines") collapse into
    // one issue instead of surfacing as many near-duplicate findings.
    return buildRootCauseGroupKey(finding);
  }

  if (mode === CONFIDENCE_TEXT) return clean(finding.confidence) || "unknown";
  if (mode === CATEGORY_TEXT) return clean(finding.category) || "unknown";
  if (mode === "rule") return clean(finding.ruleId) || "unknown";
  if (mode === "file") return normalizePath(finding.filePath) || "unknown";
  return clean(finding.severity) || "unknown";
}

function getGroupLabel(
  finding: Finding | undefined,
  mode: FindingGroupMode,
  fallback: string,
): string {
  if (mode === ROOTCAUSE_TEXT) return getRootCauseGroupLabel(finding, fallback);

  if (!finding) return fallback;

  if (mode === "rule") {
    const ruleId = clean(finding.ruleId);
    const ruleName = clean(finding.ruleName);
    return ruleName ? `${ruleId} — ${ruleName}` : ruleId || fallback;
  }

  if (mode === "file") return normalizePath(finding.filePath) || fallback;

  return toTitleCase(fallback);
}

function normalizePath(value: unknown): string {
  return clean(value)
    .replace(/\\/g, "/")
    .replace(/^\.\//, "")
    .replace(/\/+/g, "/");
}

function clean(value: unknown): string {
  return String(value ?? "").trim();
}

function toTitleCase(value: string): string {
  return value
    .split(/[-_\s]+/)
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(" ");
}

function severityRank(severity: unknown): number {
  return SEVERITY_ORDER[String(severity ?? "").trim()] ?? 0;
}
