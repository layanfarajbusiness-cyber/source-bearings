import type { Finding } from "./finding.types";
import {
  prioritizeFindings,
  type RankedFinding,
} from "./prioritize-findings";
const THRESHOLD_60 = 60;
const THRESHOLD_70 = 70;
const THRESHOLD_80 = 80;
const THRESHOLD_90 = 90;
const THRESHOLD_100 = 100;

const TYPE_SAFETY_TEXT = "Type Safety";
const TYPESAFETY_TEXT = "typeSafety";

export type FindingGroupSummary = {
  group: string;
  label: string;
  count: number;
  criticalCount: number;
  warningCount: number;
  infoCount: number;
  percentage: number;
};

export type QualityHealthSummary = {
  healthPercent: number;
  grade: string;
  status: string;
  totalFindings: number;
  groups: FindingGroupSummary[];
  weakestGroups: FindingGroupSummary[];
  topFindings: RankedFinding[];
};

export type SummarizeFindingGroupsOptions = {
  healthPercent: number;
  topGroups?: number;
  topFindings?: number;
};

const GROUP_LABELS: Record<string, string> = {
  architecture: "Architecture",
  typeSafety: TYPE_SAFETY_TEXT,
  typescript: TYPE_SAFETY_TEXT,
  "type-safety": TYPE_SAFETY_TEXT,
  maintainability: "Maintainability",
  testing: "Testing",
  ui: "UI Quality",
  accessibility: "UI Quality",
  api: "API/Data Handling",
  data: "API/Data Handling",
  performance: "Performance",
  configuration: "Configuration",
  structure: "Structure",
};

const GROUP_KEYS: Record<string, string> = {
  architecture: "architecture",
  typeSafety: TYPESAFETY_TEXT,
  typescript: TYPESAFETY_TEXT,
  "type-safety": TYPESAFETY_TEXT,
  maintainability: "maintainability",
  testing: "testing",
  ui: "ui",
  accessibility: "ui",
  api: "api",
  data: "api",
  performance: "performance",
  configuration: "configuration",
  structure: "structure",
};

export function summarizeFindingGroups(
  findings: readonly Finding[],
  options: SummarizeFindingGroupsOptions,
): QualityHealthSummary {
  const healthPercent = clampPercent(options.healthPercent);
  const topGroupsLimit = options.topGroups ?? 3;
  const topFindingsLimit = options.topFindings ?? 10;

  const groups = buildGroupSummaries(findings);
  const weakestGroups = [...groups]
    .sort(compareGroupsByWeakness)
    .slice(0, Math.max(0, topGroupsLimit));

  const topFindings = prioritizeFindings(findings, {
    maxFindings: topFindingsLimit,
    includeInfo: false,
    minConfidence: "possible",
  });

  return {
    healthPercent,
    grade: gradeFromHealthPercent(healthPercent),
    status: statusFromHealthPercent(healthPercent),
    totalFindings: findings.length,
    groups,
    weakestGroups,
    topFindings,
  };
}

export function buildGroupSummaries(
  findings: readonly Finding[],
): FindingGroupSummary[] {
  const total = findings.length;
  const byGroup = new Map<string, Finding[]>();

  for (const finding of findings) {
    const group = normalizeFindingGroup(finding.category);
    const existing = byGroup.get(group) ?? [];
    existing.push(finding);
    byGroup.set(group, existing);
  }

  return [...byGroup.entries()]
    .map(([group, groupFindings]) => {
      const criticalCount = groupFindings.filter(
        (finding) => finding.severity === "critical",
      ).length;
      const warningCount = groupFindings.filter(
        (finding) => finding.severity === "warning",
      ).length;
      const infoCount = groupFindings.filter(
        (finding) => finding.severity === "info",
      ).length;

      return {
        group,
        label: labelForGroup(group),
        count: groupFindings.length,
        criticalCount,
        warningCount,
        infoCount,
        percentage: total > 0 ? Math.round((groupFindings.length / total) * THRESHOLD_100) : 0,
      };
    })
    .sort(compareGroupsByWeakness);
}

export function normalizeFindingGroup(category: unknown): string {
  const raw = String(category ?? "other").trim();
  return GROUP_KEYS[raw] ?? (raw || "other");
}

export function labelForGroup(group: string): string {
  return GROUP_LABELS[group] ?? titleCase(group);
}

export function gradeFromHealthPercent(score: number): string {
  const value = clampPercent(score);

  if (value >= THRESHOLD_90) return "A";
  if (value >= THRESHOLD_80) return "B";
  if (value >= THRESHOLD_70) return "C";
  if (value >= THRESHOLD_60) return "D";
  return "F";
}

export function statusFromHealthPercent(score: number): string {
  const value = clampPercent(score);

  if (value >= THRESHOLD_90) return "Excellent";
  if (value >= THRESHOLD_80) return "Good";
  if (value >= THRESHOLD_70) return "Needs cleanup";
  if (value >= THRESHOLD_60) return "Risky";
  return "High risk";
}

function compareGroupsByWeakness(
  left: FindingGroupSummary,
  right: FindingGroupSummary,
): number {
  return (
    right.criticalCount - left.criticalCount ||
    right.warningCount - left.warningCount ||
    right.count - left.count ||
    left.label.localeCompare(right.label)
  );
}

function clampPercent(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.max(0, Math.min(THRESHOLD_100, Math.round(value)));
}

function titleCase(value: string): string {
  return value
    .replace(/[-_]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/\b\w/g, (letter) => letter.toUpperCase());
}
