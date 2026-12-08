import type { Finding } from "./finding.types";
import { compareFindingRisk } from "../classification";

export type SortFindingsMode =
  | "default"
  | "severity"
  | "confidence"
  | "category"
  | "rule"
  | "file"
  | "location";

export type SortFindingsOptions = {
  mode?: SortFindingsMode;
  limit?: number;
};

const SEVERITY_RANK: Record<string, number> = {
  critical: 0,
  warning: 1,
  info: 2,
};

const CONFIDENCE_RANK: Record<string, number> = {
  confirmed: 0,
  likely: 1,
  possible: 2,
};

export function sortFindings(
  findings: Finding[] = [],
  options: SortFindingsOptions = {},
): Finding[] {
  const sorted = [...findings].sort((left, right) =>
    compareByMode(left, right, options.mode ?? "default"),
  );

  if (typeof options.limit === "number") {
    return sorted.slice(0, Math.max(0, options.limit));
  }

  return sorted;
}

export function sortFindingsBySeverity(findings: Finding[]): Finding[] {
  return [...findings].sort(compareFindingsBySeverity);
}

export function sortFindingsByConfidence(findings: Finding[]): Finding[] {
  return [...findings].sort(compareFindingsByConfidence);
}

export function sortFindingsByCategory(findings: Finding[]): Finding[] {
  return [...findings].sort(compareFindingsByCategory);
}

export function sortFindingsByRule(findings: Finding[]): Finding[] {
  return [...findings].sort(compareFindingsByRule);
}

export function sortFindingsByFile(findings: Finding[]): Finding[] {
  return [...findings].sort(compareFindingsByFile);
}

export function sortFindingsByLocation(findings: Finding[]): Finding[] {
  return [...findings].sort(compareFindingsByLocation);
}

export function getTopFindings(findings: Finding[], limit: number): Finding[] {
  if (limit <= 0) return [];
  return sortFindings(findings).slice(0, limit);
}

export function compareFindings(left: Finding, right: Finding): number {
  return (
    compareFindingRisk(left, right) ||
    compareFindingsByFile(left, right) ||
    compareLocationOnly(left, right) ||
    compareFindingsByRule(left, right) ||
    compareText(getOptionalText(left, "message"), getOptionalText(right, "message")) ||
    compareText(getOptionalText(left, "fingerprint"), getOptionalText(right, "fingerprint")) ||
    compareText(left.id, right.id)
  );
}

export function compareByDefaultPriority(left: Finding, right: Finding): number {
  return compareFindings(left, right);
}

export function compareFindingsBySeverity(left: Finding, right: Finding): number {
  return compareFindingRisk(left, right);
}

export function compareFindingsByConfidence(left: Finding, right: Finding): number {
  return getConfidenceRank(left.confidence) - getConfidenceRank(right.confidence);
}

export function compareFindingsByCategory(left: Finding, right: Finding): number {
  return compareText(left.category, right.category);
}

export function compareFindingsByRule(left: Finding, right: Finding): number {
  return compareText(left.ruleId, right.ruleId);
}

export function compareFindingsByFile(left: Finding, right: Finding): number {
  return compareText(normalizePath(left.filePath), normalizePath(right.filePath));
}

export function compareFindingsByLocation(left: Finding, right: Finding): number {
  return compareFindingsByFile(left, right) || compareLocationOnly(left, right);
}

export function compareBySeverity(left: Finding, right: Finding): number {
  return compareFindingsBySeverity(left, right);
}

export function compareByConfidence(left: Finding, right: Finding): number {
  return compareFindingsByConfidence(left, right);
}

export function compareByCategory(left: Finding, right: Finding): number {
  return compareFindingsByCategory(left, right);
}

export function compareByRule(left: Finding, right: Finding): number {
  return compareFindingsByRule(left, right);
}

export function compareByFile(left: Finding, right: Finding): number {
  return compareFindingsByFile(left, right);
}

export function compareByLocation(left: Finding, right: Finding): number {
  return compareFindingsByLocation(left, right);
}

export function compareByTitle(left: Finding, right: Finding): number {
  return compareText(left.title, right.title);
}

export function getSeverityRank(severity: unknown): number {
  return SEVERITY_RANK[String(severity)] ?? 99;
}

export function getConfidenceRank(confidence: unknown): number {
  return CONFIDENCE_RANK[String(confidence)] ?? 99;
}

function compareByMode(
  left: Finding,
  right: Finding,
  mode: SortFindingsMode,
): number {
  switch (mode) {
    case "severity":
      return compareFindingsBySeverity(left, right) || compareFindings(left, right);

    case "confidence":
      return compareFindingsByConfidence(left, right) || compareFindings(left, right);

    case "category":
      return compareFindingsByCategory(left, right) || compareFindings(left, right);

    case "rule":
      return compareFindingsByRule(left, right) || compareFindings(left, right);

    case "file":
      return compareFindingsByFile(left, right) || compareFindings(left, right);

    case "location":
      return compareFindingsByLocation(left, right) || compareFindings(left, right);

    case "default":
    default:
      return compareFindings(left, right);
  }
}

function compareLocationOnly(left: Finding, right: Finding): number {
  return (
    getOptionalNumber(left, "line") - getOptionalNumber(right, "line") ||
    getOptionalNumber(left, "column") - getOptionalNumber(right, "column")
  );
}


function getOptionalText(finding: Finding, key: string): string {
  const value = (finding as unknown as Record<string, unknown>)[key];
  return typeof value === "string" ? value : "";
}

function getOptionalNumber(finding: Finding, key: string): number {
  const value = (finding as unknown as Record<string, unknown>)[key];
  return typeof value === "number" && Number.isFinite(value)
    ? value
    : Number.MAX_SAFE_INTEGER;
}

function normalizeNumber(value: unknown): number {
  if (typeof value !== "number" || !Number.isFinite(value)) return Number.MAX_SAFE_INTEGER;
  return value;
}

function compareText(left: unknown, right: unknown): number {
  return String(left ?? "").localeCompare(String(right ?? ""));
}

function normalizePath(filePath: unknown): string {
  return String(filePath ?? "")
    .replace(/\\/g, "/")
    .replace(/^\.\/+/, "")
    .replace(/\/+/g, "/")
    .trim();
}
