import type { QualitySubscores, QualitySubscoreName } from "./scoring.types";
const RULE_SCORE_0_8 = 0.8;
const RULE_SCORE_0_85 = 0.85;
const RULE_SCORE_0_9 = 0.9;
const RULE_SCORE_1_1 = 1.1;
const RULE_SCORE_1_15 = 1.15;
const RULE_SCORE_1_2 = 1.2;
const RULE_SCORE_4_2 = 4.2;
const RULE_SCORE_24 = 24;
const RULE_SCORE_30 = 30;
const RULE_SCORE_42 = 42;
const RULE_SCORE_70 = 70;
const RULE_SCORE_72 = 72;
const RULE_SCORE_98 = 98;

const MAX_SCORE = 100;
const ARCHITECTURE = "architecture";
const MAINTAINABILITY = "maintainability";
const PERFORMANCE_TEXT = "performance";
const CONFIGURATION = "configuration";

export type PublicScoreGroup = {
  key?: string;
  title?: string;
  severity?: string;
  category?: string;
  count?: number;
};

export function adjustPublicSubscoresForGroups(input: {
  subscores: QualitySubscores;
  groups: PublicScoreGroup[];
}): QualitySubscores {
  const result: QualitySubscores = { ...input.subscores };
  const areaKeys = Object.keys(result) as QualitySubscoreName[];

  for (const area of areaKeys) {
    const areaGroups = input.groups.filter((group) => groupBelongsToPublicScoreArea(group, area));
    result[area] = adjustPublicAreaScoreForGroups(result[area], areaGroups);
  }

  return result;
}

export function calculateOverallPublicScoreFromSubscores(
  subscores: QualitySubscores,
): number {
  const weights: Record<QualitySubscoreName, number> = {
    architecture: RULE_SCORE_1_1,
    configuration: RULE_SCORE_0_9,
    maintainability: RULE_SCORE_1_15,
    performance: RULE_SCORE_0_85,
    testing: RULE_SCORE_0_85,
    typeSafety: RULE_SCORE_1_2,
    uiQuality: RULE_SCORE_0_8,
    dataApiQuality: RULE_SCORE_1_15,
  };

  let weightedTotal = 0;
  let totalWeight = 0;

  for (const [key, value] of Object.entries(subscores) as Array<[QualitySubscoreName, number]>) {
    const weight = weights[key] ?? 1;
    weightedTotal += clampScore(value) * weight;
    totalWeight += weight;
  }

  if (totalWeight <= 0) return MAX_SCORE;

  return clampScore(Math.round(weightedTotal / totalWeight));
}

export function adjustPublicAreaScoreForGroups(
  baseScore: number,
  groups: PublicScoreGroup[],
): number {
  const score = clampScore(baseScore);

  const warningSignals = groups
    .filter((group) => group.severity === "warning")
    .reduce((sum, group) => sum + Math.max(1, normalizeCount(group.count)), 0);

  const criticalSignals = groups
    .filter((group) => group.severity === "critical")
    .reduce((sum, group) => sum + Math.max(1, normalizeCount(group.count)), 0);

  if (criticalSignals > 0) {
    const criticalPenalty = Math.min(RULE_SCORE_30, Math.sqrt(criticalSignals) * 7);
    return Math.min(score, Math.max(RULE_SCORE_42, Math.round(RULE_SCORE_72 - criticalPenalty)));
  }

  if (warningSignals > 0) {
    const warningPenalty = Math.min(RULE_SCORE_24, Math.log1p(warningSignals) * RULE_SCORE_4_2);
    return Math.min(score, Math.max(RULE_SCORE_70, Math.round(RULE_SCORE_98 - warningPenalty)));
  }

  return score;
}

export function groupBelongsToPublicScoreArea(
  group: PublicScoreGroup,
  area: string,
): boolean {
  const categoryArea = publicScoreAreaFromCategory(group.category);

  // If the group has a real category, trust it. Do not let filenames,
  // titles, or rule text bleed one finding into unrelated subscores.
  if (categoryArea) {
    return categoryArea === area;
  }

  const haystack = `${group.key ?? ""} ${group.title ?? ""}`.toLowerCase();

  if (area === ARCHITECTURE) {
    return /\b(circular|barrel|orphan|duplicate type shape|duplicate utility)\b/.test(haystack);
  }

  if (area === MAINTAINABILITY) {
    return /\b(maintain|large|complex|duplicate utility|too many imports|too many exports)\b/.test(haystack);
  }

  if (area === "typeSafety") {
    return /\b(typescript|type safety|ts-ignore|type boundary|explicit type|any)\b/.test(haystack);
  }

  if (area === "dataApiQuality") {
    return /\b(api|data|fetch|database|response|result)\b/.test(haystack);
  }

  if (area === "uiQuality") {
    return /\b(ui|jsx|component|accessibility|button|image|alt)\b/.test(haystack);
  }

  if (area === PERFORMANCE_TEXT) {
    return /\b(performance|await|cache|render|waterfall|image optimization)\b/.test(haystack);
  }

  if (area === CONFIGURATION) {
    return /\b(config|configuration|env|package|tsconfig)\b/.test(haystack);
  }

  if (area === "testing") {
    return /\b(test|coverage|spec|suppressed)\b/.test(haystack);
  }

  return false;
}

function publicScoreAreaFromCategory(category: unknown): QualitySubscoreName | undefined {
  const normalized = String(category ?? "")
    .trim()
    .toLowerCase()
    .replace(/[_\s]+/g, "-");

  if (!normalized) return undefined;

  if (
    normalized === ARCHITECTURE ||
    normalized === "crossfile" ||
    normalized === "cross-file"
  ) {
    return ARCHITECTURE;
  }

  if (
    normalized === MAINTAINABILITY ||
    normalized === "code-quality" ||
    normalized === "structure"
  ) {
    return MAINTAINABILITY;
  }

  if (normalized === "typescript" || normalized === "type-safety") {
    return "typeSafety";
  }

  if (normalized === "api" || normalized === "data" || normalized === "data-api") {
    return "dataApiQuality";
  }

  if (normalized === "ui" || normalized === "accessibility") {
    return "uiQuality";
  }

  if (normalized === PERFORMANCE_TEXT) {
    return PERFORMANCE_TEXT;
  }

  if (normalized === CONFIGURATION || normalized === "config") {
    return CONFIGURATION;
  }

  if (normalized === "testing" || normalized === "tests") {
    return "testing";
  }

  return undefined;
}

function clampScore(value: unknown): number {
  if (typeof value !== "number" || !Number.isFinite(value)) return MAX_SCORE;
  return Math.max(0, Math.min(MAX_SCORE, Math.round(value)));
}

function normalizeCount(value: unknown): number {
  if (typeof value !== "number" || !Number.isFinite(value)) return 0;
  return Math.max(0, Math.floor(value));
}
