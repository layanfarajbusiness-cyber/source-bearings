const RULE_SCORE_0_1 = 0.1;
const RULE_SCORE_0_18 = 0.18;
const RULE_SCORE_0_2 = 0.2;
const RULE_SCORE_0_25 = 0.25;
const RULE_SCORE_0_35 = 0.35;
const RULE_SCORE_0_4 = 0.4;
const RULE_SCORE_0_45 = 0.45;
const RULE_SCORE_0_65 = 0.65;
const RULE_SCORE_0_7 = 0.7;
const RULE_SCORE_0_75 = 0.75;
const RULE_SCORE_1_75 = 1.75;
const RULE_SCORE_25 = 25;
const RULE_SCORE_60 = 60;
const RULE_SCORE_68 = 68;
const RULE_SCORE_70 = 70;
const RULE_SCORE_72 = 72;
const RULE_SCORE_74 = 74;
const RULE_SCORE_78 = 78;
const RULE_SCORE_84 = 84;
const RULE_SCORE_85 = 85;
const RULE_SCORE_89 = 89;
const RULE_SCORE_90 = 90;
const RULE_SCORE_96 = 96;
const RULE_SCORE_250 = 250;
const HTTP_STATUS_500 = 500;
const RULE_SCORE_650 = 650;
const RULE_SCORE_850 = 850;

const MAX_SCORE = 100;
export type PublicScoreLoadFinding = {
  ruleId?: string;
  severity?: string;
  confidence?: string;
  category?: string;
  title?: string;
  message?: string;
  problem?: string;
  filePath?: string;
};

export type PublicScoreLoadAdjustment = {
  inputScore: number;
  adjustedScore: number;
  loadPenalty: number;
  softCap: number;
  warningCount: number;
  weightedWarningCount: number;
  warningDensity: number;
  infoCount: number;
  totalFindings: number;
  totalDensity: number;
  criticalCount: number;
  engineeringSignalCount: number;
  appliedLimits: string[];
  nextWarningTarget?: {
    weightedWarningCountBelow: number;
    expectedSoftCap: number;
  };
};

export type PublicScoreLoadInput = {
  score: number;
  criticalCount: number;
  warningCount: number;
  infoCount: number;
  totalFindings: number;
  filesScanned: number;
  findings?: PublicScoreLoadFinding[];
};

export function applyPublicScoreLoadAdjustment(
  input: PublicScoreLoadInput,
): number {
  return calculatePublicScoreLoadAdjustment(input).adjustedScore;
}

export function calculatePublicScoreLoadAdjustment(
  input: PublicScoreLoadInput,
): PublicScoreLoadAdjustment {
  const score = clampPublicScore(input.score);
  const criticalCount = normalizePublicCount(input.criticalCount);
  const warningCount = normalizePublicCount(input.warningCount);
  const infoCount = normalizePublicCount(input.infoCount);
  const totalFindings = normalizePublicCount(input.totalFindings);
  const filesScanned = Math.max(1, normalizePublicCount(input.filesScanned));

  if (totalFindings === 0) {
    return {
      inputScore: score,
      adjustedScore: score,
      loadPenalty: 0,
      softCap: MAX_SCORE,
      warningCount: 0,
      weightedWarningCount: 0,
      warningDensity: 0,
      infoCount: 0,
      totalFindings: 0,
      totalDensity: 0,
      criticalCount: 0,
      engineeringSignalCount: 0,
      appliedLimits: [],
    };
  }

  const findings = input.findings ?? [];
  const weightedWarningCount = calculateWeightedWarningCount({
    warningCount,
    findings,
  });
  const warningDensity = weightedWarningCount / filesScanned;
  const totalDensity = totalFindings / filesScanned;
  const engineeringSignalCount = countPublicEngineeringSignals(findings);
  const appliedLimits: string[] = [];

  let softCap = MAX_SCORE;

  const warningLimit = calculateWarningSoftCap({
    weightedWarningCount,
    warningDensity,
  });
  if (warningLimit < softCap) {
    softCap = warningLimit;
    appliedLimits.push("weighted-warning-load");
  }

  if (warningCount >= HTTP_STATUS_500) {
    softCap = Math.min(softCap, RULE_SCORE_78);
    appliedLimits.push("raw-warning-load");
  }

  if (warningCount > 0 && (totalFindings >= 1_000 || totalDensity >= 2)) {
    softCap = Math.min(softCap, RULE_SCORE_78);
    appliedLimits.push("mixed-total-load");
  }

  if (warningCount > 0 && infoCount >= HTTP_STATUS_500) {
    softCap = Math.min(softCap, RULE_SCORE_84);
    appliedLimits.push("info-plus-warning-load");
  }

  if (criticalCount > 0) {
    softCap = Math.min(softCap, criticalCount >= 5 ? RULE_SCORE_60 : RULE_SCORE_72);
    appliedLimits.push("critical-finding-load");
  }

  if (engineeringSignalCount >= 2 && warningCount >= 3) {
    softCap = Math.min(softCap, RULE_SCORE_90);
    appliedLimits.push("visible-engineering-signal");
  }

  if (engineeringSignalCount >= 4 && warningCount >= 3) {
    softCap = Math.min(softCap, RULE_SCORE_89);
    appliedLimits.push("broad-engineering-signal");
  }

  if (warningCount === 0 && infoCount >= 1_000) {
    softCap = Math.min(softCap, RULE_SCORE_96);
    appliedLimits.push("info-only-load");
  }

  const loadPenalty = calculateLoadPenalty({
    weightedWarningCount,
    warningDensity,
    infoCount,
    warningCount,
    criticalCount,
    filesScanned,
  });
  const scoreAfterPenalty = clampPublicScore(score - loadPenalty);
  const adjustedScore = clampPublicScore(Math.min(scoreAfterPenalty, softCap));

  return {
    inputScore: score,
    adjustedScore,
    loadPenalty,
    softCap,
    warningCount,
    weightedWarningCount: round(weightedWarningCount, 2),
    warningDensity: round(warningDensity, 4),
    infoCount,
    totalFindings,
    totalDensity: round(totalDensity, 4),
    criticalCount,
    engineeringSignalCount,
    appliedLimits,
    nextWarningTarget: getNextWarningTarget(weightedWarningCount),
  };
}

function calculateWeightedWarningCount(input: {
  warningCount: number;
  findings: PublicScoreLoadFinding[];
}): number {
  const warningFindings = input.findings.filter((finding) => finding.severity === "warning");

  if (warningFindings.length === 0) {
    return input.warningCount;
  }

  const weighted = warningFindings.reduce((sum, finding) => {
    return sum + confidenceWeight(finding.confidence);
  }, 0);

  if (input.warningCount <= warningFindings.length) {
    return weighted;
  }

  return weighted + (input.warningCount - warningFindings.length) * RULE_SCORE_0_75;
}

function confidenceWeight(value: unknown): number {
  switch (value) {
    case "confirmed":
    case "high":
      return 1;
    case "likely":
    case "medium":
      return RULE_SCORE_0_75;
    case "possible":
      return RULE_SCORE_0_35;
    case "low":
      return RULE_SCORE_0_25;
    default:
      return RULE_SCORE_0_65;
  }
}

function calculateWarningSoftCap(input: {
  weightedWarningCount: number;
  warningDensity: number;
}): number {
  const count = input.weightedWarningCount;
  const density = input.warningDensity;

  if (count >= 1_100 || density >= 3) return RULE_SCORE_68;
  if (count >= RULE_SCORE_850 || density >= 2) return RULE_SCORE_70;
  if (count >= RULE_SCORE_650 || density >= 1) return RULE_SCORE_72;
  if (count >= HTTP_STATUS_500 || density >= RULE_SCORE_0_75) return RULE_SCORE_74;
  if (count >= RULE_SCORE_250 || (count >= MAX_SCORE && density >= RULE_SCORE_0_4)) return RULE_SCORE_78;
  if (count >= MAX_SCORE || (count >= RULE_SCORE_25 && density >= RULE_SCORE_0_2)) return RULE_SCORE_85;
  if (count >= RULE_SCORE_25 || (count >= 10 && density >= RULE_SCORE_0_1)) return RULE_SCORE_90;
  if (count > 0) return RULE_SCORE_96;

  return MAX_SCORE;
}

function calculateLoadPenalty(input: {
  weightedWarningCount: number;
  warningDensity: number;
  infoCount: number;
  warningCount: number;
  criticalCount: number;
  filesScanned: number;
}): number {
  if (input.weightedWarningCount <= 0 && input.infoCount <= 0 && input.criticalCount <= 0) {
    return 0;
  }

  const warningPenalty =
    input.weightedWarningCount < 10
      ? 0
      : Math.min(
          8,
          Math.log1p(input.weightedWarningCount) * RULE_SCORE_0_45 +
            input.warningDensity * RULE_SCORE_1_75,
        );

  const infoDensity = input.infoCount / Math.max(1, input.filesScanned);
  const infoPenalty =
    input.warningCount > 0
      ? Math.min(2, infoDensity * RULE_SCORE_0_7)
      : Math.min(3, Math.log1p(input.infoCount) * RULE_SCORE_0_18);

  const criticalPenalty = input.criticalCount > 0
    ? Math.min(8, input.criticalCount * 2)
    : 0;

  return round(warningPenalty + infoPenalty + criticalPenalty, 2);
}

function getNextWarningTarget(
  weightedWarningCount: number,
): PublicScoreLoadAdjustment["nextWarningTarget"] {
  const targets = [
    { weightedWarningCountBelow: 1_100, expectedSoftCap: RULE_SCORE_70 },
    { weightedWarningCountBelow: RULE_SCORE_850, expectedSoftCap: RULE_SCORE_72 },
    { weightedWarningCountBelow: RULE_SCORE_650, expectedSoftCap: RULE_SCORE_74 },
    { weightedWarningCountBelow: HTTP_STATUS_500, expectedSoftCap: RULE_SCORE_78 },
    { weightedWarningCountBelow: RULE_SCORE_250, expectedSoftCap: RULE_SCORE_85 },
    { weightedWarningCountBelow: MAX_SCORE, expectedSoftCap: RULE_SCORE_90 },
    { weightedWarningCountBelow: RULE_SCORE_25, expectedSoftCap: RULE_SCORE_96 },
  ];

  return targets.find((target) => weightedWarningCount >= target.weightedWarningCountBelow);
}

function countPublicEngineeringSignals(
  findings: PublicScoreLoadFinding[],
): number {
  return findings.filter((finding) => {
    if (finding.severity === "critical") {
      return false;
    }

    const ruleId = String(finding.ruleId ?? "").trim();
    const text = [
      finding.title,
      finding.message,
      finding.problem,
      finding.category,
      finding.filePath,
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
  }).length;
}

function normalizePublicCount(value: unknown): number {
  if (typeof value === "number" && Number.isFinite(value)) {
    return Math.max(0, Math.floor(value));
  }

  if (typeof value === "string" && value.trim() && Number.isFinite(Number(value))) {
    return Math.max(0, Math.floor(Number(value)));
  }

  return 0;
}

function clampPublicScore(value: unknown): number {
  if (typeof value === "number" && Number.isFinite(value)) {
    return Math.max(0, Math.min(MAX_SCORE, Math.round(value)));
  }

  if (typeof value === "string" && value.trim() && Number.isFinite(Number(value))) {
    return Math.max(0, Math.min(MAX_SCORE, Math.round(Number(value))));
  }

  return MAX_SCORE;
}

function round(value: number, digits: number): number {
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
}
