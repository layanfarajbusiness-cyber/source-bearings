import type { Finding } from "../findings/finding.types";
import { gradeScore, normalizeGradeInput } from "./grade-score";
import type {
  QualitySubscoreName,
  ScoringProfile,
} from "./scoring.types";

const CONFIRMED_TEXT = "confirmed";
const CRITICAL_TEXT = "critical";
const RULE_SCORE_0_5 = 0.5;
const RULE_SCORE_0_8 = 0.8;
const RULE_SCORE_12 = 12;
const RULE_SCORE_35 = 35;
const RULE_SCORE_70 = 70;
const RULE_SCORE_90 = 90;
const RULE_SCORE_100 = 100;

type Severity = "critical" | "warning" | "info";

type Confidence = "confirmed" | "likely" | "possible";

type PenaltyWeights = {
  critical: number;
  warning: number;
  info: number;
};

export type SubscoreBreakdown = {
  totalFiles: number;
  scannedFiles: number;
  erroredFiles: number;
  totalFindings: number;
  criticalFindings: number;
  warningFindings: number;
  infoFindings: number;
  confirmedFindings: number;
  likelyFindings: number;
  possibleFindings: number;
  removedDuplicateFindings: number;
  totalPenalty: number;
};

export type QualitySubscore = {
  name: string;
  category: string;
  categories?: string[];
  score: number;
  grade: "A" | "B" | "C" | "D" | "F";
  summary: string;
  breakdown: SubscoreBreakdown;
  findings: Finding[];
};

export type SubscoreInput = {
  name?: string;
  category?: string;
  categories?: string[];
  findings?: Finding[];
  totalFiles?: number;
  scannedFiles?: number;
  erroredFiles?: number;
  penaltyWeights?: Partial<PenaltyWeights>;
};

const DEFAULT_WEIGHTS: PenaltyWeights = {
  critical: RULE_SCORE_35,
  warning: RULE_SCORE_12,
  info: 3,
};

const CONFIDENCE_MULTIPLIER: Record<Confidence, number> = {
  confirmed: 1,
  likely: RULE_SCORE_0_8,
  possible: RULE_SCORE_0_5,
};

export function calculateCategorySubscore(
  input: SubscoreInput = {},
): QualitySubscore {
  const normalized = normalizeSubscoreInput({
    ...input,
    categories: [input.category ?? "general"],
  });

  return calculateSubscore(normalized);
}

export function calculateSubscore(input: SubscoreInput = {}): QualitySubscore {
  const normalized = normalizeSubscoreInput(input);
  const categories = normalized.categories.length
    ? normalized.categories
    : [normalized.category];

  const filtered = normalized.findings.filter((finding) =>
    categories.includes(cleanCategory(finding.category)),
  );

  const { uniqueFindings, removedDuplicateFindings } = dedupeFindings(filtered);
  const breakdown = buildBreakdown({
    findings: uniqueFindings,
    removedDuplicateFindings,
    totalFiles: normalized.totalFiles,
    scannedFiles: normalized.scannedFiles,
    erroredFiles: normalized.erroredFiles,
    penaltyWeights: normalized.penaltyWeights,
  });

  const score = normalizeGradeInput(RULE_SCORE_100 - breakdown.totalPenalty);
  const grade = gradeScore(score).grade;

  return normalizeSubscore({
    name: normalized.name,
    category: normalized.category,
    categories,
    score,
    grade,
    summary: createSubscoreSummary({
      name: normalized.name,
      category: normalized.category,
      score,
      totalFindings: breakdown.totalFindings,
      criticalFindings: breakdown.criticalFindings,
      erroredFiles: breakdown.erroredFiles,
    }),
    breakdown,
    findings: uniqueFindings.map(normalizeFindingForOutput),
  });
}

export function calculateSubscores(input: {
  categories?: string[];
  findings?: Finding[];
  penaltyWeights?: Partial<PenaltyWeights>;
} = {}): QualitySubscore[] {
  const findings = input.findings ?? [];
  const categories =
    input.categories && input.categories.length > 0
      ? input.categories.map(cleanCategory)
      : [...new Set(findings.map((finding) => cleanCategory(finding.category)))].filter(Boolean);

  return categories.map((category) =>
    calculateCategorySubscore({
      category,
      findings,
      penaltyWeights: input.penaltyWeights,
    }),
  );
}

export function createSubscore(input: Partial<QualitySubscore> = {}): QualitySubscore {
  return normalizeSubscore(input);
}

export function normalizeSubscore(input: Partial<QualitySubscore> = {}): QualitySubscore {
  const name = cleanString(input.name) || "Quality";
  const category = cleanCategory(input.category) || "general";
  const score = normalizeGradeInput(input.score ?? RULE_SCORE_100);
  const grade = gradeScore(score).grade;
  const breakdown = normalizeSubscoreBreakdown(input.breakdown ?? {});
  const summary =
    cleanString(input.summary) ||
    createSubscoreSummary({
      name,
      category,
      score,
      totalFindings: breakdown.totalFindings,
      criticalFindings: breakdown.criticalFindings,
      erroredFiles: breakdown.erroredFiles,
    });

  return {
    name,
    category,
    categories: input.categories?.map(cleanCategory).filter(Boolean) ?? [category],
    score,
    grade,
    summary,
    breakdown,
    findings: (input.findings ?? []).map(normalizeFindingForOutput),
  };
}

export function createSubscoreBreakdown(
  input: Partial<SubscoreBreakdown> = {},
): SubscoreBreakdown {
  return normalizeSubscoreBreakdown(input);
}

export function normalizeSubscoreBreakdown(
  input: Partial<SubscoreBreakdown> = {},
): SubscoreBreakdown {
  return {
    totalFiles: normalizeCount(input.totalFiles),
    scannedFiles: normalizeCount(input.scannedFiles),
    erroredFiles: normalizeCount(input.erroredFiles),
    totalFindings: normalizeCount(input.totalFindings),
    criticalFindings: normalizeCount(input.criticalFindings),
    warningFindings: normalizeCount(input.warningFindings),
    infoFindings: normalizeCount(input.infoFindings),
    confirmedFindings: normalizeCount(input.confirmedFindings),
    likelyFindings: normalizeCount(input.likelyFindings),
    possibleFindings: normalizeCount(input.possibleFindings),
    removedDuplicateFindings: normalizeCount(input.removedDuplicateFindings),
    totalPenalty: normalizeNonNegativeNumber(input.totalPenalty),
  };
}

export function createSubscoreGrade(score: number): QualitySubscore["grade"] {
  return gradeScore(score).grade;
}

export function normalizeSubscoreInput(input: SubscoreInput = {}): Required<SubscoreInput> & {
  penaltyWeights: PenaltyWeights;
} {
  const category = cleanCategory(input.category) || "general";
  const categories =
    input.categories && input.categories.length > 0
      ? input.categories.map(cleanCategory).filter(Boolean)
      : [category];

  return {
    name: cleanString(input.name) || categoryName(category),
    category,
    categories,
    findings: [...(input.findings ?? [])].map(normalizeFindingForOutput),
    totalFiles: normalizeCount(input.totalFiles),
    scannedFiles: normalizeCount(input.scannedFiles),
    erroredFiles: normalizeCount(input.erroredFiles),
    penaltyWeights: normalizePenaltyWeights(input.penaltyWeights),
  };
}

export type QualitySubscoreSummary = {
  name: string;
  category: string;
  score: number;
  grade: string;
  totalFindings: number;
  criticalFindings: number;
  warningFindings: number;
  infoFindings: number;
  hasCriticalFindings: boolean;
  hasWarnings: boolean;
  hasBlockingIssues: boolean;
};

export function getSubscoreSummary(subscore: QualitySubscore): QualitySubscoreSummary {
  const normalized = normalizeSubscore(subscore);

  return {
    name: normalized.name,
    category: normalized.category,
    score: normalized.score,
    grade: normalized.grade,
    totalFindings: normalized.breakdown.totalFindings,
    criticalFindings: normalized.breakdown.criticalFindings,
    warningFindings: normalized.breakdown.warningFindings,
    infoFindings: normalized.breakdown.infoFindings,
    hasCriticalFindings: normalized.breakdown.criticalFindings > 0,
    hasWarnings: normalized.breakdown.warningFindings > 0,
    hasBlockingIssues:
      normalized.breakdown.criticalFindings > 0 ||
      normalized.breakdown.erroredFiles > 0 ||
      normalized.score < RULE_SCORE_70,
  };
}

export function shouldPassSubscoreGate(
  subscore: QualitySubscore,
  threshold: number,
): boolean {
  return normalizeSubscore(subscore).score >= normalizeGradeInput(threshold);
}

export function calculateAllSubscores(input: {
  findings: Finding[];
  profile: ScoringProfile;
  projectSizeFactor: number;
}): Record<QualitySubscoreName, number> {
  return {
    architecture: calculateMappedSubscore({
      name: "architecture",
      findings: input.findings,
      profile: input.profile,
    }),
    typeSafety: calculateMappedSubscore({
      name: "typeSafety",
      findings: input.findings,
      profile: input.profile,
    }),
    maintainability: calculateMappedSubscore({
      name: "maintainability",
      findings: input.findings,
      profile: input.profile,
    }),
    testing: calculateMappedSubscore({
      name: "testing",
      findings: input.findings,
      profile: input.profile,
    }),
    uiQuality: calculateMappedSubscore({
      name: "uiQuality",
      findings: input.findings,
      profile: input.profile,
    }),
    dataApiQuality: calculateMappedSubscore({
      name: "dataApiQuality",
      findings: input.findings,
      profile: input.profile,
    }),
    performance: calculateMappedSubscore({
      name: "performance",
      findings: input.findings,
      profile: input.profile,
    }),
    configuration: calculateMappedSubscore({
      name: "configuration",
      findings: input.findings,
      profile: input.profile,
    }),
  };
}

function calculateMappedSubscore(input: {
  name: QualitySubscoreName;
  findings: Finding[];
  profile: ScoringProfile;
}): number {
  const categories = input.profile.subscoreCategoryMap[input.name] ?? [];

  return calculateSubscore({
    name: input.name,
    category: input.name,
    categories,
    findings: input.findings,
  }).score;
}

function buildBreakdown(input: {
  findings: Finding[];
  removedDuplicateFindings: number;
  totalFiles: number;
  scannedFiles: number;
  erroredFiles: number;
  penaltyWeights: PenaltyWeights;
}): SubscoreBreakdown {
  let totalPenalty = 0;

  let criticalFindings = 0;
  let warningFindings = 0;
  let infoFindings = 0;

  let confirmedFindings = 0;
  let likelyFindings = 0;
  let possibleFindings = 0;

  for (const finding of input.findings) {
    const severity = normalizeSeverity(finding.severity);
    const confidence = normalizeConfidence(finding.confidence);

    if (severity === CRITICAL_TEXT) criticalFindings += 1;
    if (severity === "warning") warningFindings += 1;
    if (severity === "info") infoFindings += 1;

    if (confidence === CONFIRMED_TEXT) confirmedFindings += 1;
    if (confidence === "likely") likelyFindings += 1;
    if (confidence === "possible") possibleFindings += 1;

    totalPenalty +=
      input.penaltyWeights[severity] * CONFIDENCE_MULTIPLIER[confidence];
  }

  totalPenalty += input.erroredFiles * 5;

  return createSubscoreBreakdown({
    totalFiles: input.totalFiles,
    scannedFiles: input.scannedFiles,
    erroredFiles: input.erroredFiles,
    totalFindings: input.findings.length,
    criticalFindings,
    warningFindings,
    infoFindings,
    confirmedFindings,
    likelyFindings,
    possibleFindings,
    removedDuplicateFindings: input.removedDuplicateFindings,
    totalPenalty: round(totalPenalty, 2),
  });
}

function dedupeFindings(findings: Finding[]): {
  uniqueFindings: Finding[];
  removedDuplicateFindings: number;
} {
  const seen = new Set<string>();
  const uniqueFindings: Finding[] = [];

  for (const finding of findings) {
    const compatibility = finding as Finding & {
      fingerprint?: string;
      dedupeKey?: string;
    };

    const key =
      compatibility.dedupeKey ??
      compatibility.fingerprint ??
      `${finding.ruleId}:${finding.filePath}:${(finding as Finding & { line?: number }).line ?? 1}:${finding.title}`;

    if (seen.has(key)) continue;

    seen.add(key);
    uniqueFindings.push(finding);
  }

  return {
    uniqueFindings,
    removedDuplicateFindings: findings.length - uniqueFindings.length,
  };
}

function normalizeFindingForOutput(finding: Finding): Finding {
  return {
    ...finding,
    category: cleanCategory(finding.category) as Finding["category"],
    filePath: normalizePath(finding.filePath ?? ""),
  };
}

function normalizePenaltyWeights(
  input: Partial<PenaltyWeights> = {},
): PenaltyWeights {
  return {
    critical: positiveOrDefault(input.critical, DEFAULT_WEIGHTS.critical),
    warning: positiveOrDefault(input.warning, DEFAULT_WEIGHTS.warning),
    info: positiveOrDefault(input.info, DEFAULT_WEIGHTS.info),
  };
}

function normalizeSeverity(value: unknown): Severity {
  if (value === CRITICAL_TEXT || value === "warning" || value === "info") {
    return value;
  }

  return "warning";
}

function normalizeConfidence(value: unknown): Confidence {
  if (value === CONFIRMED_TEXT || value === "likely" || value === "possible") {
    return value;
  }

  return "likely";
}

function categoryName(category: string): string {
  if (category === "general") return "Quality";
  return `${category.slice(0, 1).toUpperCase()}${category.slice(1)} Quality`;
}

function createSubscoreSummary(input: {
  name: string;
  category: string;
  score: number;
  totalFindings: number;
  criticalFindings: number;
  erroredFiles: number;
}): string {
  if (input.score >= RULE_SCORE_90 && input.totalFindings === 0 && input.erroredFiles === 0) {
    return `${input.name} is healthy.`;
  }

  if (input.criticalFindings > 0) {
    return `${input.name} has critical findings that should be reviewed first.`;
  }

  if (input.erroredFiles > 0) {
    return `${input.name} has files that could not be fully analyzed.`;
  }

  return `${input.name} has ${input.totalFindings} finding(s) affecting ${input.category}.`;
}

function cleanCategory(value: unknown): string {
  return String(value ?? "").trim().replace(/\\/g, "/");
}

function cleanString(value: unknown): string {
  return String(value ?? "").trim();
}

function normalizePath(value: string): string {
  return value.replace(/\\/g, "/").replace(/\/+/g, "/").replace(/^\.\//, "");
}

function normalizeCount(value: unknown): number {
  const numberValue = Number(value);
  if (!Number.isFinite(numberValue) || numberValue <= 0) return 0;
  return Math.floor(numberValue);
}

function normalizeNonNegativeNumber(value: unknown): number {
  const numberValue = Number(value);
  if (!Number.isFinite(numberValue) || numberValue <= 0) return 0;
  return round(numberValue, 2);
}

function positiveOrDefault(value: unknown, fallback: number): number {
  const numberValue = Number(value);
  if (!Number.isFinite(numberValue) || numberValue <= 0) return fallback;
  return numberValue;
}

function round(value: number, digits: number): number {
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
}
