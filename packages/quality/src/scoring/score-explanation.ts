import type { Finding } from "../findings/finding.types";
import type { QualityFindingStatusSummary } from "../reporting/finding-status-summary";
import type { QualityGrade, QualitySubscores } from "./scoring.types";
import type { PublicScoreLoadAdjustment } from "./public-score-load";

const RULE_SCORE_90 = 90;
const RULE_SCORE_100 = 100;

export type QualityScoreDriver = {
  ruleId: string;
  title: string;
  category: string;
  severity: string;
  confidence: string;
  count: number;
  affectedFiles: number;
};

export type QualityCategoryPenalty = {
  category: keyof QualitySubscores;
  score: number;
  penalty: number;
};

export type QualityScoreExplanation = {
  score: number;
  grade: QualityGrade;
  warningCount: number;
  infoCount: number;
  confirmedCount: number;
  likelyCount: number;
  reviewCount: number;
  scoreDrivers: QualityScoreDriver[];
  loadPenalty: {
    points: number;
    softCap: number;
    weightedWarningCount: number;
    warningDensity: number;
    totalDensity: number;
    appliedLimits: string[];
  };
  categoryPenalties: QualityCategoryPenalty[];
  nextScoreImprovements: string[];
  summary: string;
};

export function buildQualityScoreExplanation(input: {
  score: number;
  grade: QualityGrade;
  findings: Finding[];
  subscores: QualitySubscores;
  loadAdjustment: PublicScoreLoadAdjustment;
  findingStatus?: QualityFindingStatusSummary;
}): QualityScoreExplanation {
  const scoreDrivers = buildScoreDrivers(input.findings).slice(0, 5);
  const categoryPenalties = buildCategoryPenalties(input.subscores);
  const nextScoreImprovements = buildNextScoreImprovements({
    loadAdjustment: input.loadAdjustment,
    categoryPenalties,
    scoreDrivers,
  });
  const confirmedCount =
    input.findingStatus?.confirmed ??
    input.findings.filter((finding) => finding.confidence === "confirmed").length;
  const likelyCount =
    input.findingStatus?.likely ??
    input.findings.filter((finding) => finding.confidence === "likely").length;
  const reviewCount =
    input.findingStatus?.review ??
    input.findings.filter((finding) => finding.confidence === "possible").length;
  const warningCount = input.loadAdjustment.warningCount;
  const infoCount = input.loadAdjustment.infoCount;

  return {
    score: input.score,
    grade: input.grade,
    warningCount,
    infoCount,
    confirmedCount,
    likelyCount,
    reviewCount,
    scoreDrivers,
    loadPenalty: {
      points: input.loadAdjustment.loadPenalty,
      softCap: input.loadAdjustment.softCap,
      weightedWarningCount: input.loadAdjustment.weightedWarningCount,
      warningDensity: input.loadAdjustment.warningDensity,
      totalDensity: input.loadAdjustment.totalDensity,
      appliedLimits: input.loadAdjustment.appliedLimits,
    },
    categoryPenalties,
    nextScoreImprovements,
    summary: createScoreExplanationSummary({
      score: input.score,
      warningCount,
      categoryPenalties,
      scoreDrivers,
    }),
  };
}

function buildScoreDrivers(findings: Finding[]): QualityScoreDriver[] {
  const groups = new Map<string, {
    ruleId: string;
    title: string;
    category: string;
    severity: string;
    confidence: string;
    count: number;
    files: Set<string>;
  }>();

  for (const finding of findings) {
    const ruleId = stringValue(finding.ruleId, "unknown");
    const title = stringValue(finding.title || finding.ruleName, "Quality finding");
    const category = stringValue(finding.category, "maintainability");
    const severity = stringValue(finding.severity, "warning");
    const confidence = stringValue(finding.confidence, "likely");
    const key = `${category}:${ruleId}:${title}:${severity}:${confidence}`;
    const group = groups.get(key) ?? {
      ruleId,
      title,
      category,
      severity,
      confidence,
      count: 0,
      files: new Set<string>(),
    };

    group.count += 1;
    if (finding.filePath) {
      group.files.add(String(finding.filePath));
    }
    groups.set(key, group);
  }

  return [...groups.values()]
    .map((group) => ({
      ruleId: group.ruleId,
      title: group.title,
      category: group.category,
      severity: group.severity,
      confidence: group.confidence,
      count: group.count,
      affectedFiles: group.files.size,
    }))
    .sort((left, right) => {
      const severityDelta = severityRank(right.severity) - severityRank(left.severity);
      if (severityDelta !== 0) return severityDelta;

      const confidenceDelta = confidenceRank(right.confidence) - confidenceRank(left.confidence);
      if (confidenceDelta !== 0) return confidenceDelta;

      return right.count - left.count || left.title.localeCompare(right.title);
    });
}

function buildCategoryPenalties(
  subscores: QualitySubscores,
): QualityCategoryPenalty[] {
  return (Object.entries(subscores) as Array<[keyof QualitySubscores, number]>)
    .map(([category, score]) => ({
      category,
      score: normalizeScore(score),
      penalty: RULE_SCORE_100 - normalizeScore(score),
    }))
    .filter((item) => item.penalty > 0)
    .sort((left, right) => right.penalty - left.penalty || left.category.localeCompare(right.category));
}

function buildNextScoreImprovements(input: {
  loadAdjustment: PublicScoreLoadAdjustment;
  categoryPenalties: QualityCategoryPenalty[];
  scoreDrivers: QualityScoreDriver[];
}): string[] {
  const improvements: string[] = [];

  if (input.loadAdjustment.criticalCount > 0) {
    improvements.push("Resolve confirmed critical findings before optimizing lower-severity score movement.");
  }

  if (input.loadAdjustment.nextWarningTarget) {
    improvements.push(
      `Reduce weighted warning load below ${input.loadAdjustment.nextWarningTarget.weightedWarningCountBelow.toLocaleString("en-US")} to reach the next load band.`,
    );
  }

  const weakestCategory = input.categoryPenalties[0];
  if (weakestCategory) {
    improvements.push(
      `Improve ${formatCategoryName(weakestCategory.category)} from ${weakestCategory.score}/100 by fixing its largest confirmed or likely warning groups.`,
    );
  }

  const topDriver = input.scoreDrivers[0];
  if (topDriver) {
    improvements.push(
      `Start with ${topDriver.title}, which accounts for ${topDriver.count.toLocaleString("en-US")} finding(s).`,
    );
  }

  return [...new Set(improvements)].slice(0, 4);
}

function createScoreExplanationSummary(input: {
  score: number;
  warningCount: number;
  categoryPenalties: QualityCategoryPenalty[];
  scoreDrivers: QualityScoreDriver[];
}): string {
  const weakest = input.categoryPenalties[0];
  const topDrivers = input.scoreDrivers.slice(0, 3).map((driver) => driver.title);

  if (input.warningCount > 0 && weakest) {
    return [
      `Quality remains limited by ${input.warningCount.toLocaleString("en-US")} warning finding(s).`,
      `The weakest category is ${formatCategoryName(weakest.category)} at ${weakest.score}/100.`,
      topDrivers.length > 0
        ? `Largest score drivers include ${topDrivers.join(", ")}.`
        : "",
    ].filter(Boolean).join(" ");
  }

  if (input.warningCount > 0) {
    return `Quality remains limited by ${input.warningCount.toLocaleString("en-US")} warning finding(s).`;
  }

  if (input.score >= RULE_SCORE_90) {
    return "Quality score is high because no major warning load is present.";
  }

  return "Quality score is limited by the remaining category and finding load.";
}

function severityRank(value: string): number {
  if (value === "critical") return 3;
  if (value === "warning") return 2;
  if (value === "info") return 1;
  return 0;
}

function confidenceRank(value: string): number {
  if (value === "confirmed" || value === "high") return 3;
  if (value === "likely" || value === "medium") return 2;
  if (value === "possible" || value === "low") return 1;
  return 0;
}

function formatCategoryName(value: string): string {
  return value
    .replace(/([a-z])([A-Z])/g, "$1 $2")
    .replace(/^./, (letter) => letter.toUpperCase());
}

function normalizeScore(value: unknown): number {
  const score = Number(value);
  return Number.isFinite(score) ? Math.max(0, Math.min(RULE_SCORE_100, Math.round(score))) : 0;
}

function stringValue(value: unknown, fallback: string): string {
  return typeof value === "string" && value.trim().length > 0
    ? value.trim()
    : fallback;
}
