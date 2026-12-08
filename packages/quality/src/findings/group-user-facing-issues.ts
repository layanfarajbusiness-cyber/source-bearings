import type { Finding, FindingSeverity } from "./finding.types";

export type UserFacingIssuePriority =
  | "highest"
  | "high"
  | "medium"
  | "low";

export type UserFacingIssueGroup = {
  id: string;
  title: string;
  category: string;
  priority: UserFacingIssuePriority;
  severity: FindingSeverity;
  relatedFindingCount: number;
  rawFindingIds: string[];
  ruleIds: string[];
  filePaths: string[];
  sampleLocations: string[];
  severityCounts: {
    critical: number;
    warning: number;
    info: number;
  };
};

export type GroupUserFacingIssuesOptions = {
  maxGroups?: number;
  maxSampleLocations?: number;
  includeInfo?: boolean;
};

type FindingWithOptionalRuntimeFields = Finding & {
  message?: unknown;
  fingerprint?: unknown;
  line?: unknown;
  column?: unknown;
};

const DEFAULT_MAX_GROUPS = 50;
const DEFAULT_MAX_SAMPLE_LOCATIONS = 5;

function buildUserFacingIssueGroups(
  findings: Finding[],
  options: GroupUserFacingIssuesOptions = {},
): UserFacingIssueGroup[] {
  const includeInfo = options.includeInfo ?? true;
  const groups = new Map<string, UserFacingIssueGroup>();

  for (const finding of Array.isArray(findings) ? findings : []) {
    if (!includeInfo && finding.severity === "info") continue;

    const title = normalizeUserFacingIssueTitle(finding);
    const category = normalizeCategory(finding.category);
    const key = createIssueGroupKey(finding, title, category);

    const existing =
      groups.get(key) ??
      createEmptyIssueGroup({
        id: key,
        title,
        category,
        severity: finding.severity,
        priority: priorityFromFinding(finding),
      });

    addFindingToIssueGroup(existing, finding, options);
    groups.set(key, existing);
  }

  return [...groups.values()].map(finalizeIssueGroup).sort(sortUserFacingIssueGroups);
}

export function groupUserFacingIssues(
  findings: Finding[],
  options: GroupUserFacingIssuesOptions = {},
): UserFacingIssueGroup[] {
  return buildUserFacingIssueGroups(findings, options).slice(
    0,
    Math.max(1, options.maxGroups ?? DEFAULT_MAX_GROUPS),
  );
}

/**
 * Returns the true number of distinct user-facing issue groups, ignoring any
 * display cap. Use this for the "N grouped issue(s)" summary line so the count
 * reflects reality instead of saturating at the display limit (previously 50).
 */
export function countUserFacingIssues(
  findings: Finding[],
  options: Pick<GroupUserFacingIssuesOptions, "includeInfo"> = {},
): number {
  return buildUserFacingIssueGroups(findings, options).length;
}

export function normalizeUserFacingIssueTitle(finding: Finding): string {
  const runtimeFinding = finding as FindingWithOptionalRuntimeFields;
  const rawTitle = stringValue(
    finding.title || finding.problem || runtimeFinding.message,
  );

  const lower = rawTitle.toLowerCase();

  if (
    lower.includes("api request has no visible error handling") ||
    lower.includes("api request has no error handling") ||
    lower.includes("fetch without") ||
    lower.includes("external request without timeout")
  ) {
    return "Add visible error handling to API requests";
  }

  if (
    lower.includes("explicit any") ||
    lower.includes("inline any") ||
    lower.includes("unsafe any")
  ) {
    return "Reduce unsafe TypeScript usage";
  }

  if (
    lower.includes("duplicate inline type") ||
    lower.includes("inline typescript object shape")
  ) {
    return "Extract repeated TypeScript shapes into named types";
  }

  if (
    lower.includes("source file is too large") ||
    lower.includes("overly large source file")
  ) {
    return "Split oversized source files";
  }

  if (
    lower.includes("too many imports") ||
    lower.includes("file has too many imports")
  ) {
    return "Reduce oversized module dependencies";
  }

  if (
    lower.includes("too many exports") ||
    lower.includes("module exposes too many exports")
  ) {
    return "Split modules with too many exports";
  }

  if (lower.includes("missing readme")) {
    return "Add a clear project README";
  }

  if (lower.includes("missing .gitignore") || lower.includes("missing gitignore")) {
    return "Add a project .gitignore";
  }

  if (lower.includes("missing tsconfig")) {
    return "Add TypeScript configuration";
  }

  return toSentenceCase(rawTitle || "Review grouped quality issue");
}

export function createIssueGroupKey(
  finding: Finding,
  title: string = normalizeUserFacingIssueTitle(finding),
  category: string = normalizeCategory(finding.category),
): string {
  return `${category}:${slugify(title)}:${finding.severity}`;
}

function createEmptyIssueGroup(input: {
  id: string;
  title: string;
  category: string;
  severity: FindingSeverity;
  priority: UserFacingIssuePriority;
}): UserFacingIssueGroup {
  return {
    id: input.id,
    title: input.title,
    category: input.category,
    priority: input.priority,
    severity: input.severity,
    relatedFindingCount: 0,
    rawFindingIds: [],
    ruleIds: [],
    filePaths: [],
    sampleLocations: [],
    severityCounts: {
      critical: 0,
      warning: 0,
      info: 0,
    },
  };
}

function addFindingToIssueGroup(
  group: UserFacingIssueGroup,
  finding: Finding,
  options: GroupUserFacingIssuesOptions,
): void {
  group.relatedFindingCount += 1;
  group.severityCounts[finding.severity] += 1;

  group.severity = strongestSeverity(group.severity, finding.severity);
  group.priority = strongestPriority(group.priority, priorityFromFinding(finding));

  const runtimeFinding = finding as FindingWithOptionalRuntimeFields;
  addUnique(
    group.rawFindingIds,
    stringValue(finding.id || runtimeFinding.fingerprint),
  );
  addUnique(group.ruleIds, stringValue(finding.ruleId));
  addUnique(group.filePaths, normalizePath(stringValue(finding.filePath)));

  const maxSampleLocations = Math.max(
    1,
    options.maxSampleLocations ?? DEFAULT_MAX_SAMPLE_LOCATIONS,
  );

  if (group.sampleLocations.length < maxSampleLocations) {
    addUnique(group.sampleLocations, formatFindingLocation(finding));
  }
}

function finalizeIssueGroup(group: UserFacingIssueGroup): UserFacingIssueGroup {
  return {
    ...group,
    rawFindingIds: group.rawFindingIds.sort(),
    ruleIds: group.ruleIds.sort(),
    filePaths: group.filePaths.sort(),
  };
}

function priorityFromFinding(finding: Finding): UserFacingIssuePriority {
  if (finding.severity === "critical") return "highest";

  const confidence = stringValue(finding.confidence);

  if (finding.severity === "warning" && confidence === "confirmed") return "high";
  if (finding.severity === "warning") return "high";
  if (finding.severity === "info" && confidence === "confirmed") return "medium";

  return "low";
}

function sortUserFacingIssueGroups(
  left: UserFacingIssueGroup,
  right: UserFacingIssueGroup,
): number {
  return (
    priorityRank(right.priority) - priorityRank(left.priority) ||
    severityRank(right.severity) - severityRank(left.severity) ||
    right.relatedFindingCount - left.relatedFindingCount ||
    left.title.localeCompare(right.title)
  );
}

function strongestSeverity(
  left: FindingSeverity,
  right: FindingSeverity,
): FindingSeverity {
  return severityRank(right) > severityRank(left) ? right : left;
}

function strongestPriority(
  left: UserFacingIssuePriority,
  right: UserFacingIssuePriority,
): UserFacingIssuePriority {
  return priorityRank(right) > priorityRank(left) ? right : left;
}

function severityRank(severity: FindingSeverity): number {
  switch (severity) {
    case "critical":
      return 3;
    case "warning":
      return 2;
    case "info":
      return 1;
  }
}

function priorityRank(priority: UserFacingIssuePriority): number {
  switch (priority) {
    case "highest":
      return 4;
    case "high":
      return 3;
    case "medium":
      return 2;
    case "low":
      return 1;
  }
}

function formatFindingLocation(finding: Finding): string {
  const filePath = normalizePath(stringValue(finding.filePath));
  const runtimeFinding = finding as FindingWithOptionalRuntimeFields;
  const line = Number(runtimeFinding.line ?? finding.startLine ?? 0);

  if (line > 0) return `${filePath}:${line}`;
  return filePath || "project";
}

function normalizePath(value: string): string {
  return value.replace(/\\/g, "/").replace(/^\.?\//, "");
}

function normalizeCategory(value: unknown): string {
  const raw = stringValue(value) || "other";

  switch (raw) {
    case "api":
      return "api";
    case "typescript":
      return "typescript";
    case "maintainability":
      return "maintainability";
    case "structure":
      return "structure";
    case "configuration":
      return "configuration";
    case "ui":
      return "ui";
    case "state":
      return "state";
    case "performance":
      return "performance";
    case "testing":
      return "testing";
    case "crossFile":
      return "crossFile";
    case "codeQuality":
      return "codeQuality";
    default:
      return raw;
  }
}

function addUnique(target: string[], value: string): void {
  const normalized = value.trim();
  if (!normalized) return;
  if (!target.includes(normalized)) target.push(normalized);
}

function stringValue(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function slugify(value: string): string {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 80);
}

function toSentenceCase(value: string): string {
  const trimmed = value.trim();
  if (!trimmed) return trimmed;

  return `${trimmed.charAt(0).toUpperCase()}${trimmed.slice(1)}`;
}
