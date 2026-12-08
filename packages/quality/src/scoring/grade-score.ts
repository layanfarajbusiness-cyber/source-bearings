import type { QualityGrade } from "./scoring.types";

const RULE_SCORE_60 = 60;
const RULE_SCORE_70 = 70;
const RULE_SCORE_80 = 80;
const RULE_SCORE_90 = 90;
const RULE_SCORE_100 = 100;

export type GradeBand = "excellent" | "good" | "acceptable" | "weak" | "failing";

export type GradeScoreOptions = {
  minimumPassingGrade?: QualityGrade;
  thresholds?: Partial<Record<QualityGrade, number>>;
  descriptions?: Partial<Record<QualityGrade, string>>;
};

export type GradeResult = {
  score: number;
  grade: QualityGrade;
  band: GradeBand;
  passing: boolean;
  description: string;
};

const DEFAULT_THRESHOLDS: Record<QualityGrade, number> = {
  A: RULE_SCORE_90,
  B: RULE_SCORE_80,
  C: RULE_SCORE_70,
  D: RULE_SCORE_60,
  F: 0,
};

const DEFAULT_DESCRIPTIONS: Record<QualityGrade, string> = {
  A: "Excellent quality. The project is in strong shape.",
  B: "Good quality with manageable improvements needed.",
  C: "Acceptable quality, but several issues should be addressed.",
  D: "Weak quality with significant risk.",
  F: "Failing quality. Structural improvement is needed before production use.",
};

const GRADE_RANK: Record<QualityGrade, number> = {
  A: 5,
  B: 4,
  C: 3,
  D: 2,
  F: 1,
};

export function gradeScore(
  score: number,
  options: GradeScoreOptions = {},
): GradeResult {
  const normalizedScore = normalizeGradeInput(score);
  const thresholds = normalizeThresholds(options.thresholds);
  const grade = gradeFromScore(normalizedScore, thresholds);

  return createGradeResult({
    score: normalizedScore,
    grade,
    description:
      options.descriptions?.[grade] ?? getGradeDescription(grade),
    minimumPassingGrade: options.minimumPassingGrade,
  });
}

export function createGradeResult(input: {
  score: number;
  grade?: string;
  description?: string;
  minimumPassingGrade?: QualityGrade;
}): GradeResult {
  const score = normalizeGradeInput(input.score);
  const grade = normalizeGrade(input.grade) ?? gradeFromScore(score);
  const band = getGradeBand(grade);
  const description =
    cleanString(input.description) || getGradeDescription(grade);

  return {
    score,
    grade,
    band,
    passing: isPassingGrade(grade, input.minimumPassingGrade),
    description,
  };
}

export function normalizeGradeResult(input: Partial<GradeResult> = {}): GradeResult {
  return createGradeResult({
    score: input.score ?? 0,
    grade: input.grade,
    description: input.description,
  });
}

export function normalizeGradeInput(score: number): number {
  if (Number.isNaN(score)) return 0;
  if (score === Number.POSITIVE_INFINITY) return RULE_SCORE_100;
  if (score === Number.NEGATIVE_INFINITY) return 0;
  if (!Number.isFinite(score)) return 0;
  return Math.max(0, Math.min(RULE_SCORE_100, score));
}

export function getGradeBand(grade: string): GradeBand {
  switch (normalizeGrade(grade)) {
    case "A":
      return "excellent";
    case "B":
      return "good";
    case "C":
      return "acceptable";
    case "D":
      return "weak";
    case "F":
    default:
      return "failing";
  }
}

export function getGradeDescription(grade: string): string {
  const normalized = normalizeGrade(grade) ?? "F";
  return DEFAULT_DESCRIPTIONS[normalized];
}

export function isPassingGrade(
  grade: string,
  minimumPassingGrade: QualityGrade = "C",
): boolean {
  const normalized = normalizeGrade(grade);
  const minimum = normalizeGrade(minimumPassingGrade) ?? "C";

  if (!normalized) return false;
  return getGradeRank(normalized) >= getGradeRank(minimum);
}

export function getGradeRank(grade: string): number {
  const normalized = normalizeGrade(grade) ?? "F";
  return GRADE_RANK[normalized];
}

export function compareGrades(left: string, right: string): number {
  return getGradeRank(left) - getGradeRank(right);
}

export function sortGrades(
  grades: string[],
  direction: "asc" | "desc" = "desc",
): QualityGrade[] {
  const normalized = grades
    .map((grade) => normalizeGrade(grade))
    .filter((grade): grade is QualityGrade => Boolean(grade));

  return [...normalized].sort((left, right) =>
    direction === "asc" ? compareGrades(left, right) : compareGrades(right, left),
  );
}

export function describeGrade(grade: QualityGrade): string {
  return getGradeDescription(grade);
}

export function formatScoreWithGrade(score: number): string {
  const result = gradeScore(score);
  return `${result.score} / 100 [${result.grade} - ${result.description}]`;
}

export function isPassingQualityScore(input: {
  score: number;
  minScore?: number;
}): boolean {
  return normalizeGradeInput(input.score) >= normalizeGradeInput(input.minScore ?? RULE_SCORE_80);
}

export function normalizeScore(score: number): number {
  return normalizeGradeInput(score);
}

function normalizeGrade(value: string | undefined): QualityGrade | undefined {
  const normalized = String(value ?? "").trim().toUpperCase();

  if (
    normalized === "A" ||
    normalized === "B" ||
    normalized === "C" ||
    normalized === "D" ||
    normalized === "F"
  ) {
    return normalized;
  }

  return undefined;
}

function gradeFromScore(
  score: number,
  thresholds: Record<QualityGrade, number> = DEFAULT_THRESHOLDS,
): QualityGrade {
  if (score >= thresholds.A) return "A";
  if (score >= thresholds.B) return "B";
  if (score >= thresholds.C) return "C";
  if (score >= thresholds.D) return "D";
  return "F";
}

function normalizeThresholds(
  input: GradeScoreOptions["thresholds"] = {},
): Record<QualityGrade, number> {
  const thresholds = {
    ...DEFAULT_THRESHOLDS,
    ...input,
  };

  return {
    A: normalizeGradeInput(thresholds.A),
    B: normalizeGradeInput(thresholds.B),
    C: normalizeGradeInput(thresholds.C),
    D: normalizeGradeInput(thresholds.D),
    F: 0,
  };
}

function cleanString(value: unknown): string {
  return String(value ?? "").trim();
}
