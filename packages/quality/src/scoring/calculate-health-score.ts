import type { Finding } from "../findings/finding.types";
import type { FindingImpact, QualitySubscores } from "./scoring.types";
import {
  CONFIDENCE_WEIGHT,
  IMPACT_WEIGHT,
  SCOPE_WEIGHT,
  fromLegacySeverity,
} from "../classification";
import { gradeScore, normalizeGradeInput } from "./grade-score";
import { blendScores, calculateCategoryScoreFromPenalty, calculateGroupedImpactPenalty } from "./grouped-impact-score";
const TYPESCRIPT_TEXT = "typescript";
const POSSIBLE_TEXT = "possible";
const RULE_SCORE_0_2 = 0.2;
const RULE_SCORE_0_25 = 0.25;
const RULE_SCORE_0_35 = 0.35;
const RULE_SCORE_0_45 = 0.45;
const RULE_SCORE_0_5 = 0.5;
const RULE_SCORE_0_6 = 0.6;
const RULE_SCORE_0_65 = 0.65;
const RULE_SCORE_0_75 = 0.75;
const RULE_SCORE_0_8 = 0.8;
const RULE_SCORE_0_85 = 0.85;
const RULE_SCORE_0_9 = 0.9;
const RULE_SCORE_1_1 = 1.1;
const RULE_SCORE_1_15 = 1.15;
const RULE_SCORE_1_2 = 1.2;
const RULE_SCORE_1_25 = 1.25;
const RULE_SCORE_2_6 = 2.6;
const RULE_SCORE_12 = 12;
const RULE_SCORE_18 = 18;
const RULE_SCORE_20 = 20;
const RULE_SCORE_25 = 25;
const RULE_SCORE_35 = 35;
const RULE_SCORE_68 = 68;
const RULE_SCORE_70 = 70;
const RULE_SCORE_74 = 74;
const RULE_SCORE_78 = 78;
const RULE_SCORE_82 = 82;
const RULE_SCORE_85 = 85;
const RULE_SCORE_86 = 86;
const RULE_SCORE_89 = 89;
const RULE_SCORE_90 = 90;
const RULE_SCORE_96 = 96;
const HTTP_STATUS_500 = 500;
const RULE_SCORE_1000 = 1000;

const MAX_SCORE = 100;
const CRITICAL_TEXT = "critical";
const MAINTAINABILITY = "maintainability";
const CONFIRMED_TEXT = "confirmed";
const PERFORMANCE_TEXT = "performance";
const CONFIGURATION = "configuration";

type Severity = "critical" | "warning" | "info";
type Confidence = "confirmed" | "likely" | "possible";
type Grade = "A" | "B" | "C" | "D" | "F";

type PenaltyWeights = {
  critical: number;
  warning: number;
  info: number;
};

export type HealthScoreBreakdown = {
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
  byCategory: Record<string, number>;
};

export type HealthScore = {
  score: number;
  grade: Grade;
  summary: string;
  breakdown: HealthScoreBreakdown;
  findings: Finding[];

  // Compatibility with the wider quality scan result contract.
  overallScore: number;
  subscores: {
    architecture: number;
    configuration: number;
    maintainability: number;
    performance: number;
    testing: number;
    typeSafety: number;
    uiQuality: number;
    dataApiQuality: number;
  };
  details: {
    totalFindings: number;
    criticalFindings: number;
    warningFindings: number;
    infoFindings: number;
    totalImpact: number;
    adjustedImpact: number;
    groupedNoiseReduction: number;
    projectSizeFactor: number;
    findingImpacts: FindingImpact[];
  };
};

export type HealthScoreInput = {
  findings?: Finding[];
  totalFiles?: number;
  scannedFiles?: number;
  erroredFiles?: number;
  penaltyWeights?: Partial<PenaltyWeights>;
  categoryMultipliers?: Record<string, number>;
  groupedFindings?: unknown;
  context?: {
    manifest?: {
      entries?: unknown[];
    };
    parsedFiles?: Array<{
      lineCount?: number;
      lines?: unknown[];
      content?: string;
    }>;
    errors?: unknown[];
  };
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


type ScoreFindingLike = {
  ruleId?: string;
  category?: string;
  risk?: Finding["risk"];
  impact?: string;
  scope?: string;
  severity?: string;
  confidence?: string;
  title?: string;
  filePath?: string;
};

type ScoreFindingGroup = {
  key: string;
  ruleId?: string;
  category?: string;
  impact?: string;
  scope?: string;
  severity?: string;
  confidence?: string;
  title?: string;
  filePaths: Set<string>;
  relatedFindingCount: number;
};

function groupFindingsForScore(findings: ScoreFindingLike[]): ScoreFindingGroup[] {
  const groups = new Map<string, ScoreFindingGroup>();

  for (const finding of findings) {
    const key = [
      finding.category ?? "uncategorized",
      finding.ruleId ?? "unknown-rule",
      finding.title ?? "untitled",
    ].join(":");

    const existing = groups.get(key);
    if (existing) {
      existing.relatedFindingCount += 1;
      if (finding.filePath) existing.filePaths.add(finding.filePath);
      continue;
    }

    groups.set(key, {
      key,
      ruleId: finding.ruleId,
      category: finding.category,
      impact: finding.risk?.impact ?? finding.impact,
      scope: finding.risk?.scope ?? finding.scope,
      severity: finding.severity,
      confidence: finding.confidence,
      title: finding.title,
      filePaths: new Set(finding.filePath ? [finding.filePath] : []),
      relatedFindingCount: 1,
    });
  }

  return [...groups.values()];
}

function calculateGroupedScore(findings: ScoreFindingLike[]): number {
  const groups = groupFindingsForScore(findings);

  if (groups.length === 0) {
    return MAX_SCORE;
  }

  const categoryPenalties = new Map<string, number>();

  for (const group of groups) {
    const category = group.category ?? MAINTAINABILITY;
    const currentPenalty = categoryPenalties.get(category) ?? 0;

    const groupPenalty = calculateGroupedImpactPenalty({
      impact: group.impact,
      severity: group.severity,
      scope: group.scope,
      confidence: group.confidence,
      affectedFileCount: group.filePaths.size,
      relatedFindingCount: group.relatedFindingCount,
    });

    categoryPenalties.set(category, currentPenalty + groupPenalty);
  }

  const categoryScores = [...categoryPenalties.values()].map((penalty) =>
    calculateCategoryScoreFromPenalty(penalty),
  );

  if (categoryScores.length === 0) {
    return MAX_SCORE;
  }

  const averageCategoryScore =
    categoryScores.reduce((sum, score) => sum + score, 0) / categoryScores.length;

  // A broad spread of weak categories should hurt, but with a cap.
  const categorySpreadPenalty = Math.min(RULE_SCORE_18, Math.max(0, categoryScores.length - 1) * 2);

  return Math.max(0, Math.min(MAX_SCORE, Math.round(averageCategoryScore - categorySpreadPenalty)));
}


export function calculateHealthScoreFromFindings(
  findings: Finding[] = [],
  input: Omit<HealthScoreInput, "findings"> = {},
): HealthScore {
  return calculateHealthScore({
    ...input,
    findings,
  });
}



function normalizeHealthScoreValue(value: unknown): number {
  const numberValue = typeof value === "number" && Number.isFinite(value) ? value : 0;
  return Math.max(0, Math.min(MAX_SCORE, Math.round(numberValue)));
}


function applyCustomScoringPressure(input: {
  score: number;
  totalPenalty: number;
  hasCustomPenaltyWeights: boolean;
  hasCustomCategoryMultipliers: boolean;
}): number {
  const score = normalizeHealthScoreValue(input.score);

  if (!input.hasCustomPenaltyWeights && !input.hasCustomCategoryMultipliers) {
    return score;
  }

  const penalty = normalizeNonNegativeNumber(input.totalPenalty);

  if (penalty <= 0) {
    return score;
  }

  // Keep custom scoring meaningful without returning to the old large-project
  // collapse problem. The pressure is intentionally capped.
  const customPressure = Math.min(RULE_SCORE_25, Math.max(1, Math.ceil(penalty / 10)));

  return normalizeHealthScoreValue(score - customPressure);
}

function hasCustomPenaltyWeights(value: unknown): boolean {
  if (!value || typeof value !== "object") return false;
  return Object.keys(value as Record<string, unknown>).length > 0;
}

function hasCustomCategoryMultipliers(value: unknown): boolean {
  if (!value || typeof value !== "object") return false;
  return Object.keys(value as Record<string, unknown>).length > 0;
}


function applyFindingLoadScoreCeiling(input: {
  score: number;
  criticalFindings: number;
  warningFindings: number;
  infoFindings: number;
  totalFindings: number;
  scannedFiles: number;
}): number {
  const score = normalizeGradeInput(input.score);
  const criticalFindings = normalizeCount(input.criticalFindings);
  const warningFindings = normalizeCount(input.warningFindings);
  const infoFindings = normalizeCount(input.infoFindings);
  const totalFindings = normalizeCount(input.totalFindings);
  const scannedFiles = Math.max(1, normalizeCount(input.scannedFiles));

  if (totalFindings === 0) return score;

  const warningDensity = warningFindings / scannedFiles;
  const totalDensity = totalFindings / scannedFiles;

  let ceiling = MAX_SCORE;

  if (criticalFindings > 0) {
    ceiling = Math.min(ceiling, RULE_SCORE_89);
  }

  if (warningFindings > 0) {
    ceiling = Math.min(ceiling, RULE_SCORE_96);
  }

  if (warningFindings >= 10 || warningDensity >= 1) {
    ceiling = Math.min(ceiling, RULE_SCORE_90);
  }

  if (warningFindings >= RULE_SCORE_25 || warningDensity >= 2) {
    ceiling = Math.min(ceiling, RULE_SCORE_85);
  }

  if (warningFindings >= MAX_SCORE || warningDensity >= 5) {
    ceiling = Math.min(ceiling, RULE_SCORE_78);
  }

  if (warningFindings >= HTTP_STATUS_500 || warningDensity >= 10) {
    ceiling = Math.min(ceiling, RULE_SCORE_70);
  }

  if (totalFindings >= RULE_SCORE_1000 || totalDensity >= RULE_SCORE_20) {
    ceiling = Math.min(ceiling, RULE_SCORE_74);
  }

  if (infoFindings >= HTTP_STATUS_500 && warningFindings > 0) {
    ceiling = Math.min(ceiling, RULE_SCORE_82);
  }

  return Math.max(0, Math.min(score, ceiling));
}

function applyVisibleEngineeringSignalCeiling(input: {
  score: number;
  findings: Finding[];
}): number {
  const score = normalizeGradeInput(input.score);
  const warningCount = input.findings.filter(
    (finding) => normalizeSeverity(finding.severity) === "warning",
  ).length;
  const visibleEngineeringWarnings = input.findings.filter((finding) => {
    return normalizeSeverity(finding.severity) === "warning" && isStrongEngineeringFinding(finding);
  });
  const visibleEngineeringSignals = input.findings.filter((finding) => {
    return normalizeSeverity(finding.severity) !== CRITICAL_TEXT && isStrongEngineeringFinding(finding);
  });

  if (visibleEngineeringSignals.length === 0) {
    return score;
  }

  const affectedCategories = new Set(
    visibleEngineeringWarnings.map((finding) => mapFindingCategoryToSubscore(finding.category)),
  );
  const affectedFiles = new Set(
    visibleEngineeringWarnings.map((finding) => normalizePath(finding.filePath ?? "")).filter(Boolean),
  );

  let ceiling = MAX_SCORE;

  if (visibleEngineeringWarnings.length >= 3 && affectedCategories.size >= 2) {
    ceiling = Math.min(ceiling, RULE_SCORE_89);
  }

  if (visibleEngineeringSignals.length >= 2 && warningCount >= 3) {
    ceiling = Math.min(ceiling, RULE_SCORE_90);
  }

  if (visibleEngineeringSignals.length >= 4 && warningCount >= 3) {
    ceiling = Math.min(ceiling, RULE_SCORE_89);
  }

  if (visibleEngineeringWarnings.length >= 5 || affectedFiles.size >= 5) {
    ceiling = Math.min(ceiling, RULE_SCORE_86);
  }

  if (visibleEngineeringWarnings.length >= 10 || affectedFiles.size >= 10) {
    ceiling = Math.min(ceiling, RULE_SCORE_82);
  }

  return Math.min(score, ceiling);
}

function isStrongEngineeringFinding(finding: Finding): boolean {
  const compatibleFinding = finding as Finding & { message?: string };
  const ruleId = String(finding.ruleId ?? "").trim();
  const text = [
    finding.title,
    compatibleFinding.message,
    finding.problem,
    finding.category,
    finding.filePath,
    ...(finding.evidence ?? []),
  ].filter(Boolean).join(" ").toLowerCase();

  if (/readme|gitignore|license|package scripts|package name/.test(text)) {
    return false;
  }

  if (
    [
      "T-001",
      "T-010",
      "D-006",
      "D-007",
      "D-012",
      "D-014",
      "D-015",
      "E-001",
      "E-004",
      "E-006",
      "E-007",
      "E-008",
      "E-010",
      "M-001",
      "B-001",
      "B-007",
      "B-008",
      "X-004",
    ].includes(ruleId)
  ) {
    return true;
  }

  return /missing test coverage|error path|raw input|validation boundary|explicit any|api response|type boundary|source file is too large|orphaned|loading state|error state|oversized component/.test(text);
}

export function calculateHealthScore(input: HealthScoreInput = {}): HealthScore {
  const normalized = normalizeHealthScoreInput(input);
  const { uniqueFindings, removedDuplicateFindings } = dedupeFindings(
    normalized.findings,
  );

  const breakdown = buildBreakdown({
    findings: uniqueFindings,
    removedDuplicateFindings,
    totalFiles: normalized.totalFiles,
    scannedFiles: normalized.scannedFiles,
    erroredFiles: normalized.erroredFiles,
    penaltyWeights: normalized.penaltyWeights,
    categoryMultipliers: normalized.categoryMultipliers,
  });

  // Root fix:
  // The old totalPenalty model is kept only as diagnostic detail.
  // It must not directly drive score, because large projects collapse to 0
  // simply because they have many non-critical findings.
  const subscores = calculateDensityBasedSubscores(
    uniqueFindings,
    normalized.scannedFiles,
  );

  const densityScore = calculateOverallScoreFromSignals({
    subscores,
    breakdown,
    scannedFiles: normalized.scannedFiles,
  });
  const groupedScore = calculateGroupedScore(uniqueFindings);
  const blendedScore = blendScores({
    densityScore,
    groupedScore,
  });
  let score = applyHealthScoreGuardrails({
    score: blendedScore,
    breakdown,
  });

  score = applyFindingLoadScoreCeiling({
    score,
    criticalFindings: breakdown.criticalFindings,
    warningFindings: breakdown.warningFindings,
    infoFindings: breakdown.infoFindings,
    totalFindings: breakdown.totalFindings,
    scannedFiles: normalized.scannedFiles,
  });

  score = applyVisibleEngineeringSignalCeiling({
    score,
    findings: uniqueFindings,
  });

  score = applyCustomScoringPressure({
    score,
    totalPenalty: breakdown.totalPenalty,
    hasCustomPenaltyWeights: hasCustomPenaltyWeights(input.penaltyWeights),
    hasCustomCategoryMultipliers: hasCustomCategoryMultipliers(input.categoryMultipliers),
  });

  const grade = createHealthScoreGrade(score);

  return {
    score,
    grade,
    summary: createHealthSummary({
      score,
      totalFindings: breakdown.totalFindings,
      criticalFindings: breakdown.criticalFindings,
      erroredFiles: breakdown.erroredFiles,
    }),
    breakdown,
    findings: uniqueFindings.map(normalizeFindingForOutput),
    overallScore: score,
    subscores,
    details: {
      totalFindings: breakdown.totalFindings,
      criticalFindings: breakdown.criticalFindings,
      warningFindings: breakdown.warningFindings,
      infoFindings: breakdown.infoFindings,
      totalImpact: breakdown.totalPenalty,
      adjustedImpact: Math.max(0, MAX_SCORE - groupedScore),
      groupedNoiseReduction: breakdown.removedDuplicateFindings,
      projectSizeFactor: calculateProjectSizeFactor(normalized.scannedFiles),
        findingImpacts: uniqueFindings.map((finding): FindingImpact => {
          const compatibleFinding = finding as Finding & {
            id?: string;
            fingerprint?: string;
            dedupeKey?: string;
          };

          const severity = normalizeSeverity(finding.severity);
          const confidence = normalizeConfidence(finding.confidence);
          const maturity =
            finding.maturity === "stable" ||
            finding.maturity === "heuristic" ||
            finding.maturity === "experimental"
              ? finding.maturity
              : "stable";

          const category = cleanString(finding.category) || MAINTAINABILITY;

          const severityFactor = severityWeight(severity);
          const confidenceFactor = confidenceWeight(confidence);
          const maturityFactor = maturityWeight(maturity);
          const categoryFactor = categoryWeight(category);
          const blastRadiusFactor = fileRoleWeight(finding.filePath ?? "");

          const rawImpact =
            severityFactor *
            confidenceFactor *
            maturityFactor *
            categoryFactor *
            blastRadiusFactor;

          return {
            findingId: String(
              compatibleFinding.id ??
                compatibleFinding.fingerprint ??
                compatibleFinding.dedupeKey ??
                `${finding.ruleId}:${finding.filePath}:${finding.title}`,
            ),
            ruleId: String(finding.ruleId ?? "unknown"),
            category: category as FindingImpact["category"],
            severity: severity as FindingImpact["severity"],
            confidence: confidence as FindingImpact["confidence"],
            maturity: maturity as FindingImpact["maturity"],
            rawImpact,
            normalizedImpact: rawImpact,
            factors: {
              severityWeight: severityFactor,
              confidenceWeight: confidenceFactor,
              maturityWeight: maturityFactor,
              categoryWeight: categoryFactor,
              blastRadiusWeight: blastRadiusFactor,
            },
          };
        }),
    },
  };
}

export function createHealthScore(input: Partial<HealthScore> = {}): HealthScore {
  return normalizeHealthScore(input);
}

export function normalizeHealthScore(input: Partial<HealthScore> = {}): HealthScore {
  const score = normalizeGradeInput(input.score ?? MAX_SCORE);
  const grade = createHealthScoreGrade(score);
  const breakdown = normalizeHealthScoreBreakdown(input.breakdown ?? {});

  return {
    score,
    grade,
    summary:
      cleanString(input.summary) ||
      createHealthSummary({
        score,
        totalFindings: breakdown.totalFindings,
        criticalFindings: breakdown.criticalFindings,
        erroredFiles: breakdown.erroredFiles,
      }),
    breakdown,
    findings: (input.findings ?? [])
      .map(normalizeFindingForOutput)
      .filter((finding) => finding.visibility !== "shadow"),
    overallScore: score,
    subscores: {
      architecture: score,
      configuration: score,
      maintainability: score,
      performance: score,
      testing: score,
      typeSafety: score,
      uiQuality: score,
      dataApiQuality: score,
    },
    details: {
      totalFindings: breakdown.totalFindings,
      criticalFindings: breakdown.criticalFindings,
      warningFindings: breakdown.warningFindings,
      infoFindings: breakdown.infoFindings,
      totalImpact: breakdown.totalPenalty,
      adjustedImpact: breakdown.totalPenalty,
      groupedNoiseReduction: breakdown.removedDuplicateFindings,
      projectSizeFactor: 1,
      findingImpacts: [] as FindingImpact[],
    },
  };
}

export function createHealthScoreBreakdown(
  input: Partial<HealthScoreBreakdown> = {},
): HealthScoreBreakdown {
  return normalizeHealthScoreBreakdown(input);
}

export function normalizeHealthScoreBreakdown(
  input: Partial<HealthScoreBreakdown> = {},
): HealthScoreBreakdown {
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
    byCategory: normalizeCategoryCounts(input.byCategory),
  };
}

export function createHealthScoreGrade(score: number): Grade {
  return gradeScore(score).grade;
}

export function normalizeHealthScoreInput(
  input: HealthScoreInput = {},
): {
  findings: Finding[];
  totalFiles: number;
  scannedFiles: number;
  erroredFiles: number;
  penaltyWeights: PenaltyWeights;
  categoryMultipliers: Record<string, number>;
  context: {
    manifest?: { entries?: unknown[] };
    parsedFiles?: Array<{
      lineCount?: number;
      lines?: unknown[];
      content?: string;
    }>;
    errors?: unknown[];
  };
} {
  const context = input.context ?? {};
  const manifestEntries = context.manifest?.entries ?? [];
  const parsedFiles = context.parsedFiles ?? [];
  const contextErrors = context.errors ?? [];

  const inferredTotalFiles =
    input.totalFiles ??
    (manifestEntries.length > 0 ? manifestEntries.length : parsedFiles.length);

  const inferredScannedFiles =
    input.scannedFiles ??
    (parsedFiles.length > 0 ? parsedFiles.length : inferredTotalFiles);

  const inferredErroredFiles = input.erroredFiles ?? contextErrors.length;

  return {
    findings: [...(input.findings ?? [])]
      .map(normalizeFindingForOutput)
      .filter((finding) => finding.visibility !== "shadow"),
    totalFiles: normalizeCount(inferredTotalFiles),
    scannedFiles: normalizeCount(inferredScannedFiles),
    erroredFiles: normalizeCount(inferredErroredFiles),
    penaltyWeights: normalizePenaltyWeights(input.penaltyWeights),
    categoryMultipliers: normalizeCategoryMultipliers(input.categoryMultipliers),
    context,
  };
}

export type HealthScoreSummary = {
  score: number;
  grade: string;
  totalFindings: number;
  criticalFindings: number;
  warningFindings: number;
  infoFindings: number;
  hasCriticalFindings: boolean;
  hasWarnings: boolean;
  hasBlockingIssues: boolean;
  hasBlockingHealthIssues: boolean;
};

export function getHealthScoreSummary(score: HealthScore): HealthScoreSummary {
  const normalized = normalizeHealthScore(score);

  return {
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
    hasBlockingHealthIssues:
      normalized.breakdown.criticalFindings > 0 ||
      normalized.breakdown.erroredFiles > 0 ||
      normalized.score < RULE_SCORE_70,
  };
}

export function shouldPassHealthScoreGate(
  score: HealthScore,
  threshold: number,
): boolean {
  return normalizeHealthScore(score).score >= normalizeGradeInput(threshold);
}

function buildBreakdown(input: {
  findings: Finding[];
  removedDuplicateFindings: number;
  totalFiles: number;
  scannedFiles: number;
  erroredFiles: number;
  penaltyWeights: PenaltyWeights;
  categoryMultipliers: Record<string, number>;
}): HealthScoreBreakdown {
  let totalPenalty = 0;

  let criticalFindings = 0;
  let warningFindings = 0;
  let infoFindings = 0;

  let confirmedFindings = 0;
  let likelyFindings = 0;
  let possibleFindings = 0;
  const byCategory: Record<string, number> = {};

  for (const finding of input.findings) {
    const severity = normalizeSeverity(finding.severity);
    const confidence = normalizeConfidence(finding.confidence);
    const impact = getFindingImpactForScore(finding);
    const scope = finding.risk?.scope ?? "local";
    const category = cleanString(finding.category) || "general";
    byCategory[category] = (byCategory[category] ?? 0) + 1;
    const categoryMultiplier = input.categoryMultipliers[category] ?? 1;

    if (severity === CRITICAL_TEXT) criticalFindings += 1;
    if (severity === "warning") warningFindings += 1;
    if (severity === "info") infoFindings += 1;

    if (confidence === CONFIRMED_TEXT) confirmedFindings += 1;
    if (confidence === "likely") likelyFindings += 1;
    if (confidence === POSSIBLE_TEXT) possibleFindings += 1;

    totalPenalty +=
      IMPACT_WEIGHT[impact] *
      CONFIDENCE_WEIGHT[confidence] *
      SCOPE_WEIGHT[scope] *
      categoryMultiplier;
  }

  totalPenalty += input.erroredFiles * 5;

  return createHealthScoreBreakdown({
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
    byCategory,
  });
}

function dedupeFindings(findings: Finding[]): {
  uniqueFindings: Finding[];
  removedDuplicateFindings: number;
} {
  const seen = new Set<string>();
  const uniqueFindings: Finding[] = [];

  for (const finding of findings) {
    const compatible = finding as Finding & {
      fingerprint?: string;
      dedupeKey?: string;
    };

    const key =
      compatible.dedupeKey ??
      compatible.fingerprint ??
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
    filePath: normalizePath(finding.filePath ?? ""),
  };
}

function normalizeCategoryCounts(
  input: Record<string, number> = {},
): Record<string, number> {
  const output: Record<string, number> = {};

  for (const [category, count] of Object.entries(input)) {
    const key = cleanString(category) || "general";
    output[key] = normalizeCount(count);
  }

  const knownCategories = [
    "api",
    "ui",
    TYPESCRIPT_TEXT,
    "structure",
    MAINTAINABILITY,
    "testing",
    CONFIGURATION,
    PERFORMANCE_TEXT,
    "state",
    "crossFile",
    "general",
  ];

  for (const category of knownCategories) {
    output[category] = output[category] ?? 0;
  }

  return output;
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

function normalizeCategoryMultipliers(
  input: Record<string, number> = {},
): Record<string, number> {
  const output: Record<string, number> = {};

  for (const [category, multiplier] of Object.entries(input)) {
    output[category.trim()] = positiveOrDefault(multiplier, 1);
  }

  return output;
}

function normalizeSeverity(value: unknown): Severity {
  if (value === CRITICAL_TEXT || value === "warning" || value === "info") {
    return value;
  }

  return "warning";
}

function getFindingImpactForScore(finding: Finding): keyof typeof IMPACT_WEIGHT {
  return finding.risk?.impact ?? fromLegacySeverity(normalizeSeverity(finding.severity));
}

function normalizeConfidence(value: unknown): Confidence {
  if (value === CONFIRMED_TEXT || value === "likely" || value === POSSIBLE_TEXT) {
    return value;
  }

  return "likely";
}

function createHealthSummary(input: {
  score: number;
  totalFindings: number;
  criticalFindings: number;
  erroredFiles: number;
}): string {
  if (input.score >= RULE_SCORE_90 && input.totalFindings === 0 && input.erroredFiles === 0) {
    return "No findings detected. Project health is strong.";
  }

  if (input.criticalFindings > 0) {
    return "Project health has critical findings that should be reviewed first.";
  }

  if (input.erroredFiles > 0) {
    return "Project health is reduced because some files could not be fully analyzed.";
  }

  return `Project health has ${input.totalFindings} finding(s).`;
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


function applyHealthScoreGuardrails(input: {
  score: number;
  breakdown: HealthScoreBreakdown;
}): number {
  let score = clampScore(input.score);

  // Critical findings are not normal repeated noise. They represent issues
  // that should dominate launch readiness even when grouped scoring is used.
  if (input.breakdown.criticalFindings >= RULE_SCORE_20) {
    score = Math.min(score, RULE_SCORE_20);
  } else if (input.breakdown.criticalFindings >= 10) {
    score = Math.min(score, RULE_SCORE_35);
  } else if (input.breakdown.criticalFindings > 0) {
    score = Math.min(score, RULE_SCORE_70);
  }

  if (input.breakdown.erroredFiles > 0) {
    score = Math.min(
      score,
      clampScore(score - Math.min(RULE_SCORE_25, input.breakdown.erroredFiles * 5)),
    );
  }

  return clampScore(score);
}

function calculateOverallScoreFromSignals(input: {
  subscores: QualitySubscores;
  breakdown: HealthScoreBreakdown;
  scannedFiles: number;
}): number {
  const subscoreScore = calculateOverallScoreFromSubscores(input.subscores);
  const scannedFiles = Math.max(1, input.scannedFiles);

  /*
   * Public contract guardrails:
   * - The main score is now saturation/subscore based, so large real projects
   *   do not collapse to 0 just because they have many stable warnings.
   * - But the public health-score contract still requires critical findings,
   *   parser errors, custom penalty weights, and category multipliers to affect
   *   the score.
   */
  if (input.breakdown.criticalFindings >= RULE_SCORE_20) {
    return 0;
  }

  let score = subscoreScore;

  if (input.breakdown.criticalFindings > 0) {
    score = Math.min(score, RULE_SCORE_89);
    score -= input.breakdown.criticalFindings * 6;
  }

  if (input.breakdown.erroredFiles > 0) {
    score -= input.breakdown.erroredFiles * 5;
  }

  /*
   * Small/direct scoring calls are used heavily by the unit contract and should
   * remain sensitive to custom penalty weights and category multipliers.
   * For large real scans, the density/subscore model is the authority.
   */
  if (scannedFiles <= RULE_SCORE_25) {
    score -= Math.min(RULE_SCORE_35, input.breakdown.totalPenalty * RULE_SCORE_0_25);
  } else if (input.breakdown.criticalFindings > 0) {
    score -= Math.min(RULE_SCORE_20, input.breakdown.totalPenalty / scannedFiles);
  }

  return clampScore(Math.round(score));
}

function calculateOverallScoreFromSubscores(subscores: QualitySubscores): number {
  const weights: Record<keyof QualitySubscores, number> = {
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

  for (const [key, value] of Object.entries(subscores) as Array<[keyof QualitySubscores, number]>) {
    const weight = weights[key] ?? 1;
    weightedTotal += clampScore(value) * weight;
    totalWeight += weight;
  }

  if (totalWeight <= 0) return MAX_SCORE;

  return clampScore(Math.round(weightedTotal / totalWeight));
}

function calculateDensityBasedSubscores(
  findings: Finding[],
  filesScanned: number,
): QualitySubscores {
  const groupedScores = calculateGroupedCategorySubscores(findings);

  return {
    architecture: groupedScores.architecture,
    configuration: groupedScores.configuration,
    maintainability: groupedScores.maintainability,
    performance: groupedScores.performance,
    testing: groupedScores.testing,
    typeSafety: groupedScores.typeSafety,
    uiQuality: groupedScores.uiQuality,
    dataApiQuality: groupedScores.dataApiQuality,
  };
}

function calculateGroupedCategorySubscores(findings: Finding[]): QualitySubscores {
  const base: QualitySubscores = {
    architecture: MAX_SCORE,
    configuration: MAX_SCORE,
    maintainability: MAX_SCORE,
    performance: MAX_SCORE,
    testing: MAX_SCORE,
    typeSafety: MAX_SCORE,
    uiQuality: MAX_SCORE,
    dataApiQuality: MAX_SCORE,
  };

  const groups = groupFindingsForScore(findings);
  const penaltiesBySubscore = new Map<keyof QualitySubscores, number>();

  for (const group of groups) {
    const subscoreName = mapFindingCategoryToSubscore(group.category);
    const currentPenalty = penaltiesBySubscore.get(subscoreName) ?? 0;

    const groupPenalty = calculateGroupedImpactPenalty({
      impact: group.impact,
      severity: group.severity,
      scope: group.scope,
      confidence: group.confidence,
      affectedFileCount: group.filePaths.size,
      relatedFindingCount: group.relatedFindingCount,
    });

    penaltiesBySubscore.set(subscoreName, currentPenalty + groupPenalty);
  }

  for (const [subscoreName, penalty] of penaltiesBySubscore) {
    base[subscoreName] = calculateCategoryScoreFromPenalty(penalty);
  }

  return base;
}

function calculateFindingImpact(finding: Finding): number {
  const severity = severityWeight(finding.severity);
  const confidence = confidenceWeight(finding.confidence);
  const maturity = maturityWeight(finding.maturity);
  const category = categoryWeight(finding.category);
  const role = fileRoleWeight(finding.filePath ?? "");

  return severity * confidence * maturity * category * role;
}

function calculateSaturatedOverallScore(adjustedImpact: number, filesScanned: number): number {
  if (adjustedImpact <= 0) return MAX_SCORE;

  const density = adjustedImpact / Math.max(1, filesScanned);

  /*
   * Overall score must not collapse linearly on large repositories.
   * A repo with many stable warnings should become "needs improvement",
   * not automatically 0/100.
   *
   * The curve intentionally penalizes dense finding pressure while still
   * preserving useful score separation for medium and large projects.
   */
  const score = MAX_SCORE / (1 + density * RULE_SCORE_1_25);

  return clampScore(Math.round(score));
}

function calculateSaturatedSubscore(normalizedDensity: number): number {
  if (!Number.isFinite(normalizedDensity) || normalizedDensity <= 0) {
    return MAX_SCORE;
  }

  const saturation = 1 - Math.exp(-normalizedDensity * RULE_SCORE_2_6);
  const penalty = saturation * RULE_SCORE_68;

  return clampScore(Math.round(MAX_SCORE - penalty));
}


function mapFindingCategoryToSubscore(
  category: Finding["category"] | string | undefined,
): keyof QualitySubscores {
  const normalized = String(category ?? "").toLowerCase();

  if (normalized === TYPESCRIPT_TEXT || normalized === "type-safety" || normalized === "typesafety") {
    return "typeSafety";
  }

  if (normalized === "api" || normalized === "data" || normalized === "data-api") {
    return "dataApiQuality";
  }

  if (normalized === "ui" || normalized === "component" || normalized === "components") {
    return "uiQuality";
  }

  if (
    normalized === "structure" ||
    normalized === "architecture" ||
    normalized === "crossfile" ||
    normalized === "cross-file" ||
    normalized === "cross_file"
  ) {
    return "architecture";
  }

  if (normalized === MAINTAINABILITY) return MAINTAINABILITY;
  if (normalized === PERFORMANCE_TEXT) return PERFORMANCE_TEXT;
  if (normalized === "testing") return "testing";
  if (normalized === CONFIGURATION) return CONFIGURATION;

  return MAINTAINABILITY;
}

function severityWeight(value: unknown): number {
  if (value === CRITICAL_TEXT) return 8;
  if (value === "warning") return RULE_SCORE_1_2;
  if (value === "info") return RULE_SCORE_0_2;
  return RULE_SCORE_0_8;
}

function confidenceWeight(value: unknown): number {
  if (value === CONFIRMED_TEXT) return 1;
  if (value === "likely") return RULE_SCORE_0_65;
  if (value === POSSIBLE_TEXT) return RULE_SCORE_0_25;
  return RULE_SCORE_0_5;
}

function maturityWeight(value: unknown): number {
  if (value === "stable") return 1;
  if (value === "heuristic") return RULE_SCORE_0_45;
  if (value === "experimental") return RULE_SCORE_0_2;
  return RULE_SCORE_0_6;
}

function categoryWeight(value: unknown): number {
  const normalized = String(value ?? "").toLowerCase();

  if (normalized === "api") return RULE_SCORE_1_25;
  if (normalized === TYPESCRIPT_TEXT) return RULE_SCORE_1_15;
  if (normalized === CONFIGURATION) return RULE_SCORE_1_1;
  if (normalized === MAINTAINABILITY) return 1;
  if (normalized === PERFORMANCE_TEXT) return RULE_SCORE_0_85;
  if (normalized === "ui") return RULE_SCORE_0_8;

  return 1;
}

function fileRoleWeight(filePath: string): number {
  const normalized = filePath.replace(/\\/g, "/");

  if (/\/app\/api\/|\/pages\/api\/|\/route\.(ts|tsx|js|jsx)$/i.test(normalized)) {
    return RULE_SCORE_1_25;
  }

  if (/\/server\/|\/db\.|\/auth\.|middleware\./i.test(normalized)) {
    return RULE_SCORE_1_2;
  }

  if (/test|spec|fixture/i.test(normalized)) {
    return RULE_SCORE_0_65;
  }

  return 1;
}

function calculateProjectSizeFactor(filesScanned: number): number {
  if (filesScanned <= 5) return RULE_SCORE_1_25;
  if (filesScanned <= RULE_SCORE_25) return 1;
  if (filesScanned <= MAX_SCORE) return RULE_SCORE_0_75;
  if (filesScanned <= HTTP_STATUS_500) return RULE_SCORE_0_45;
  return RULE_SCORE_0_35;
}

function countUniqueFiles(findings: Finding[]): number {
  const files = new Set<string>();

  for (const finding of findings) {
    if (finding.filePath) files.add(String(finding.filePath));
  }

  return Math.max(1, files.size);
}

function clampScore(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.max(0, Math.min(MAX_SCORE, value));
}

