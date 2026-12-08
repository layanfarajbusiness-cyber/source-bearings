const RULE_SCORE_0_25 = 0.25;
const RULE_SCORE_0_5 = 0.5;
const RULE_SCORE_0_75 = 0.75;
const RULE_SCORE_1_1 = 1.1;
const RULE_SCORE_1_2 = 1.2;
const RULE_SCORE_1_5 = 1.5;
const RULE_SCORE_25 = 25;
const RULE_SCORE_35 = 35;
const RULE_SCORE_50 = 50;
const RULE_SCORE_70 = 70;
const RULE_SCORE_80 = 80;
const RULE_SCORE_90 = 90;
const RULE_SCORE_250 = 250;
const HTTP_STATUS_500 = 500;

const MAX_SCORE = 100;
const ENTERPRISE_TEXT = "enterprise";
export type ProjectSizeBand =
  | "tiny"
  | "small"
  | "medium"
  | "large"
  | "enterprise";

export type ProjectSizeInput = {
  score?: number;
  totalFiles?: number;
  scannedFiles?: number;
  totalLines?: number;
  totalBytes?: number;
  enabled?: boolean;
  maxAdjustment?: number;
  minimumPenaltyFloor?: number;
  minimumPenaltyRatio?: number;
};

export type ProjectSizeProfile = {
  totalFiles: number;
  scannedFiles: number;
  totalLines: number;
  totalBytes: number;
  sizeBand: ProjectSizeBand;
  sizeFactor: number;
};

export type ProjectSizeNormalizationResult = {
  score: number;
  adjustedScore: number;
  applied: boolean;
  profile: ProjectSizeProfile;
  reason: string;
};

export type PenaltyNormalizationResult = {
  originalPenalty: number;
  penalty: number;
  adjustedPenalty: number;
  factor: number;
  profile: ProjectSizeProfile;
};

export function normalizeScoreByProjectSize(
  input: ProjectSizeInput = {},
): ProjectSizeNormalizationResult {
  const normalized = normalizeProjectSizeInput(input);
  const score = normalizeScore(normalized.score);
  const profile = createProjectSizeProfile(normalized);

  if (!shouldApplyProjectSizeNormalization(normalized)) {
    return {
      score,
      adjustedScore: score,
      applied: false,
      profile,
      reason: "Project size normalization was not applied.",
    };
  }

  if (score === 0 || score === MAX_SCORE) {
    return {
      score,
      adjustedScore: score,
      applied: true,
      profile,
      reason: "Score is already at a boundary, so normalization kept it unchanged.",
    };
  }

  const penalty = MAX_SCORE - score;
  const normalizedPenalty = normalizePenaltyByProjectSize({
    penalty,
    totalFiles: normalized.totalFiles,
    scannedFiles: normalized.scannedFiles,
    totalLines: normalized.totalLines,
    totalBytes: normalized.totalBytes,
    minimumPenaltyFloor: normalized.minimumPenaltyFloor,
  });

  const rawAdjustedScore = MAX_SCORE - normalizedPenalty.adjustedPenalty;
  const maxAdjustment = normalizeNonNegative(normalized.maxAdjustment);
  const adjustment = Math.min(Math.max(rawAdjustedScore - score, 0), maxAdjustment);
  const adjustedScore = normalizeScore(score + adjustment);

  return {
    score,
    adjustedScore,
    applied: true,
    profile,
    reason: `Project size normalization applied using ${profile.sizeBand} project profile.`,
  };
}

export function createProjectSizeProfile(
  input: Partial<ProjectSizeInput> = {},
): ProjectSizeProfile {
  const normalized = normalizeProjectSizeInput(input);

  const effectiveFiles =
    normalized.totalFiles > 0 ? normalized.totalFiles : normalized.scannedFiles;

  const sizeBand = getProjectSizeBand({
    totalFiles: effectiveFiles,
    totalLines: normalized.totalLines,
  });

  return normalizeProjectSizeProfile({
    totalFiles: normalized.totalFiles,
    scannedFiles: normalized.scannedFiles,
    totalLines: normalized.totalLines,
    totalBytes: normalized.totalBytes,
    sizeBand,
    sizeFactor: calculateProjectSizeFactor({
      totalFiles: effectiveFiles,
      scannedFiles: normalized.scannedFiles,
      totalLines: normalized.totalLines,
      totalBytes: normalized.totalBytes,
    }),
  });
}

export function getProjectSizeBand(input: {
  totalFiles?: number;
  totalLines?: number;
} = {}): ProjectSizeBand {
  const totalFiles = normalizeNonNegative(input.totalFiles ?? 0);
  const totalLines = normalizeNonNegative(input.totalLines ?? 0);

  if (totalFiles <= 10 && totalLines <= HTTP_STATUS_500) return "tiny";
  if (totalFiles <= RULE_SCORE_50 && totalLines <= 3_000) return "small";
  if (totalFiles <= RULE_SCORE_250 && totalLines <= 25_000) return "medium";
  if (totalFiles <= 1_000 && totalLines <= 150_000) return "large";

  return ENTERPRISE_TEXT;
}

export function calculateProjectSizeFactor(
  input: Partial<ProjectSizeInput> = {},
): number {
  const normalized = normalizeProjectSizeInput(input);
  const effectiveFiles =
    normalized.totalFiles > 0 ? normalized.totalFiles : normalized.scannedFiles;

  const band = getProjectSizeBand({
    totalFiles: effectiveFiles,
    totalLines: normalized.totalLines,
  });

  switch (band) {
    case "tiny":
      return 1;
    case "small":
      return RULE_SCORE_1_1;
    case "medium":
      return RULE_SCORE_1_2;
    case "large":
      return RULE_SCORE_1_5;
    case ENTERPRISE_TEXT:
      return 2;
    default:
      return 1;
  }
}

export function normalizePenaltyByProjectSize(input: {
  penalty?: number;
  totalFiles?: number;
  scannedFiles?: number;
  totalLines?: number;
  totalBytes?: number;
  minimumPenaltyFloor?: number;
  minimumPenaltyRatio?: number;
} = {}): PenaltyNormalizationResult {
  const originalPenalty = normalizeScore(input.penalty ?? 0);
  const profile = createProjectSizeProfile(input);
  const factor = profile.sizeFactor || 1;
  const minimumPenaltyFloor = normalizeNonNegative(input.minimumPenaltyFloor ?? 1);

  const adjustedPenalty =
    originalPenalty === 0
      ? 0
      : Math.max(minimumPenaltyFloor, originalPenalty / factor);

  return {
    originalPenalty,
    penalty: originalPenalty,
    adjustedPenalty: round(Math.min(MAX_SCORE, adjustedPenalty), 2),
    factor,
    profile,
  };
}

export function normalizeProjectSizeInput(
  input: Partial<ProjectSizeInput> = {},
): Required<ProjectSizeInput> {
  return {
    score: normalizeScore(input.score ?? 0),
    totalFiles: normalizeNonNegative(input.totalFiles ?? 0),
    scannedFiles: normalizeNonNegative(input.scannedFiles ?? 0),
    totalLines: normalizeNonNegative(input.totalLines ?? 0),
    totalBytes: normalizeNonNegative(input.totalBytes ?? 0),
    enabled: input.enabled !== false,
    maxAdjustment: normalizeNonNegative(input.maxAdjustment ?? 5),
    minimumPenaltyFloor: normalizeNonNegative(input.minimumPenaltyFloor ?? 1),
    minimumPenaltyRatio: normalizeRatio(input.minimumPenaltyRatio ?? 0),
  };
}

export function normalizeProjectSizeProfile(
  input: Partial<ProjectSizeProfile> = {},
): ProjectSizeProfile {
  const totalFiles = normalizeNonNegative(input.totalFiles ?? 0);
  const scannedFiles = normalizeNonNegative(input.scannedFiles ?? 0);
  const totalLines = normalizeNonNegative(input.totalLines ?? 0);
  const totalBytes = normalizeNonNegative(input.totalBytes ?? 0);

  const sizeBand = isProjectSizeBand(input.sizeBand)
    ? input.sizeBand
    : getProjectSizeBand({
        totalFiles: totalFiles > 0 ? totalFiles : scannedFiles,
        totalLines,
      });

  return {
    totalFiles,
    scannedFiles,
    totalLines,
    totalBytes,
    sizeBand,
    sizeFactor:
      Number.isFinite(input.sizeFactor) && (input.sizeFactor ?? 0) > 0
        ? round(input.sizeFactor ?? 1, 2)
        : calculateProjectSizeFactor({
            totalFiles: totalFiles > 0 ? totalFiles : scannedFiles,
            scannedFiles,
            totalLines,
            totalBytes,
          }),
  };
}

export function shouldApplyProjectSizeNormalization(
  input: Partial<ProjectSizeInput> = {},
): boolean {
  const normalized = normalizeProjectSizeInput(input);

  if (!normalized.enabled) return false;

  return (
    normalized.totalFiles > 0 ||
    normalized.scannedFiles > 0 ||
    normalized.totalLines > 0 ||
    normalized.totalBytes > 0
  );
}

export function calculateProjectSizeNormalization(input: {
  filesScanned?: number;
  linesAnalyzed?: number;
  bytesAnalyzed?: number;
}): {
  projectSizeFactor: number;
  sizeBand: ProjectSizeBand;
  filesScanned: number;
  linesAnalyzed: number;
  bytesAnalyzed: number;
} {
  const scannedFiles = normalizeNonNegative(input.filesScanned ?? 0);
  const totalLines = normalizeNonNegative(input.linesAnalyzed ?? 0);
  const totalBytes = normalizeNonNegative(input.bytesAnalyzed ?? 0);

  const profile = createProjectSizeProfile({
    totalFiles: scannedFiles,
    scannedFiles,
    totalLines,
    totalBytes,
  });

  return {
    projectSizeFactor: profile.sizeFactor,
    sizeBand: profile.sizeBand,
    filesScanned: scannedFiles,
    linesAnalyzed: totalLines,
    bytesAnalyzed: totalBytes,
  };
}

export function classifyProjectSize(input: {
  filesScanned?: number;
  linesAnalyzed?: number;
}): ProjectSizeBand {
  return getProjectSizeBand({
    totalFiles: input.filesScanned ?? 0,
    totalLines: input.linesAnalyzed ?? 0,
  });
}

export function applySmallProjectFloor(input: {
  score: number;
  filesScanned: number;
  linesAnalyzed: number;
  hasCriticalFindings: boolean;
}): number {
  const score = normalizeScore(input.score);

  if (input.hasCriticalFindings) return score;

  const band = classifyProjectSize(input);

  if (band === "tiny") return Math.max(score, RULE_SCORE_35);
  if (band === "small") return Math.max(score, RULE_SCORE_25);

  return score;
}

export function applyUnsupportedLanguageCeiling(input: {
  score: number;
  unsupportedFileRatio: number;
}): number {
  const score = normalizeScore(input.score);
  const ratio = Math.max(0, Math.min(1, input.unsupportedFileRatio));

  if (ratio >= RULE_SCORE_0_75) return Math.min(score, RULE_SCORE_70);
  if (ratio >= RULE_SCORE_0_5) return Math.min(score, RULE_SCORE_80);
  if (ratio >= RULE_SCORE_0_25) return Math.min(score, RULE_SCORE_90);

  return score;
}

function isProjectSizeBand(value: unknown): value is ProjectSizeBand {
  return (
    value === "tiny" ||
    value === "small" ||
    value === "medium" ||
    value === "large" ||
    value === ENTERPRISE_TEXT
  );
}

function normalizeScore(value: number): number {
  if (Number.isNaN(value)) return 0;
  if (value === Number.POSITIVE_INFINITY) return MAX_SCORE;
  if (value === Number.NEGATIVE_INFINITY) return 0;
  if (!Number.isFinite(value)) return 0;
  return Math.max(0, Math.min(MAX_SCORE, value));
}

function normalizeNonNegative(value: number): number {
  if (!Number.isFinite(value) || value <= 0) return 0;
  return Math.floor(value);
}

function normalizeRatio(value: number): number {
  if (!Number.isFinite(value) || value <= 0) return 0;
  return Math.min(1, value);
}

function round(value: number, digits: number): number {
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
}
