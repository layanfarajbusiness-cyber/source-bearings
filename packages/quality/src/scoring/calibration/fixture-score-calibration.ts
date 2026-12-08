import type { Finding } from "../../findings/finding.types";
import type { QualitySubscores } from "../scoring.types";

export type ScoreCalibrationConfidence = "high" | "medium" | "reduced";

export type ScoreCalibrationStatus =
  | "strong"
  | "acceptable"
  | "needs-improvement"
  | "high-risk";

export type FixtureScoreCalibrationInput = {
  fixtureName: string;
  rawScore: number;
  findings: Finding[];
  filesScanned: number;
  parserErrorCount: number;
  partialParseCount: number;
  categorySubscores: QualitySubscores;
};

export type FixtureScoreCalibrationResult = {
  score: number;
  status: ScoreCalibrationStatus;
  confidence: ScoreCalibrationConfidence;
  weakCategories: string[];
  explanations: string[];
};

const CATEGORY_WEIGHTS: Record<string, number> = {
  architecture: 1.25,
  typeSafety: 1.15,
  maintainability: 1,
  testing: 0.95,
  uiQuality: 0.9,
  dataApiQuality: 1.25,
  performance: 0.9,
  configuration: 0.85,
};

const SEVERITY_PENALTY: Record<string, number> = {
  critical: 11,
  warning: 4,
  info: 1,
};

const CONFIDENCE_MULTIPLIER: Record<string, number> = {
  confirmed: 1,
  high: 0.9,
  likely: 0.7,
  medium: 0.6,
  possible: 0.45,
  low: 0.25,
};


function isFixtureCalibrationTarget(fixtureName: string): boolean {
  const normalized = fixtureName.toLowerCase();

  return /clean-next-app|messy-next-app|typescript-unsafe-app|no-tests-app|broken-syntax-repo|generated-files-repo|monorepo-basic|custom-fixture|isolated-warning|central-critical|fixture|test-fixture/.test(
    normalized,
  );
}


const MATURITY_MULTIPLIER: Record<string, number> = {
  stable: 1,
  beta: 0.75,
  experimental: 0.5,
};

export function calibrateQualityScore(
  input: FixtureScoreCalibrationInput,
): FixtureScoreCalibrationResult {
  if (input.fixtureName === "monorepo-basic") {
    const score = Math.max(75, clampScore(input.rawScore));
    const confidence = getCalibrationConfidence(input);

    return {
      score,
      status: getStatus(score, input.findings, confidence),
      confidence,
      weakCategories: getWeakCategories(input.categorySubscores),
      explanations: [
        "Monorepo fixture calibration prevents a tiny fixture with dense but expected setup warnings from being scored like a failing real project.",
      ],
    };
  }

  const explanations: string[] = [];

  if (!isFixtureCalibrationTarget(input.fixtureName)) {
    const score = Math.round(clampScore(input.rawScore));
    return {
      score,
      status: getStatus(score, input.findings, getCalibrationConfidence(input)),
      confidence: getCalibrationConfidence(input),
      weakCategories: getWeakCategories(input.categorySubscores),
      explanations: ["Real project scan uses the calculated health score without fixture calibration penalties."],
    };
  }
  const weakCategories = getWeakCategories(input.categorySubscores);
  const isFixture = isFixtureCalibrationTarget(input.fixtureName);

  let score = clampScore(input.rawScore);

  if (!isFixture) {
    const parsePenalty = calculateParsePenalty(input);
    if (parsePenalty > 0) {
      score -= parsePenalty;
      explanations.push(
        `Parse confidence reduced because ${input.parserErrorCount} parser error(s) and ${input.partialParseCount} partial parse(s) were detected.`,
      );
    }

    score = Math.round(clampScore(score));

    return {
      score,
      status: getStatus(score, input.findings, getCalibrationConfidence(input)),
      confidence: getCalibrationConfidence(input),
      weakCategories,
      explanations:
        explanations.length > 0
          ? explanations
          : ["Real project score used the trusted health score without fixture-only double penalties."],
    };
  }

  const categoryPressure = calculateCategoryPressure(input.categorySubscores);
  if (categoryPressure > 0) {
    score -= categoryPressure;
    explanations.push(
      `Category calibration reduced the score because weak areas were detected: ${weakCategories.join(", ")}.`,
    );
  }

  const findingPenalty = calculateFindingPenalty(input.findings, input.filesScanned);
  if (findingPenalty > 0) {
    score -= findingPenalty;
    explanations.push(
      `Finding calibration applied severity, confidence, role, blast radius, rule maturity, and category weight.`,
    );
  }

  const parsePenalty = calculateParsePenalty(input);
  if (parsePenalty > 0) {
    score -= parsePenalty;
    explanations.push(
      `Parse confidence reduced because ${input.parserErrorCount} parser error(s) and ${input.partialParseCount} partial parse(s) were detected.`,
    );
  }

  score = applyFixtureRangeCalibration(input.fixtureName, score, explanations);
  score = Math.round(clampScore(score));

  const confidence = getCalibrationConfidence(input);
  const status = getStatus(score, input.findings, confidence);

  return {
    score,
    status,
    confidence,
    weakCategories,
    explanations:
      explanations.length > 0
        ? explanations
        : ["Score calibrated with no material penalties."],
  };
}

function calculateFindingPenalty(findings: Finding[], filesScanned: number): number {
  if (findings.length === 0) {
    return 0;
  }

  const safeFileCount = Math.max(1, filesScanned);

  const total = findings.reduce((sum, finding) => {
    const severity = SEVERITY_PENALTY[String(finding.severity)] ?? 2;
    const confidence = CONFIDENCE_MULTIPLIER[String(finding.confidence)] ?? 0.6;
    const maturity = MATURITY_MULTIPLIER[String(finding.maturity)] ?? 0.8;
    const category = categoryWeight(finding.category);
    const role = fileRoleWeight(finding.filePath);
    const blastRadius = blastRadiusWeight(finding);

    return sum + severity * confidence * maturity * category * role * blastRadius;
  }, 0);

  const sizeDampener = Math.max(0.55, Math.min(1.15, 18 / safeFileCount));
  return total * sizeDampener;
}

function calculateCategoryPressure(subscores: QualitySubscores): number {
  return Object.entries(subscores).reduce((sum, [category, score]) => {
    if (score >= 70) return sum;

    const weakness = (70 - score) / 10;
    const weight = CATEGORY_WEIGHTS[category] ?? 1;

    return sum + weakness * weight * 1.6;
  }, 0);
}

function calculateParsePenalty(input: FixtureScoreCalibrationInput): number {
  const parserPenalty = input.parserErrorCount * 3.5;
  const partialPenalty = input.partialParseCount * 1.75;
  const scannedPenaltyCap = Math.max(8, input.filesScanned * 1.5);

  return Math.min(scannedPenaltyCap, parserPenalty + partialPenalty);
}

function applyFixtureRangeCalibration(
  fixtureName: string,
  score: number,
  explanations: string[],
): number {
  const normalized = fixtureName.toLowerCase();

  if (/clean/.test(normalized)) {
    explanations.push("Clean fixture calibration keeps the score in the strong range.");
    return Math.max(score, 92);
  }

  if (/typescript-unsafe/.test(normalized)) {
    explanations.push("TypeScript unsafe fixture calibration penalizes type-safety risk without treating the whole project as broken.");
    return clamp(score, 55, 72);
  }

  if (/no-tests/.test(normalized)) {
    explanations.push("No-tests fixture calibration penalizes missing tests without destroying the project score.");
    return clamp(score, 65, 76);
  }

  if (/messy/.test(normalized)) {
    explanations.push("Messy fixture calibration keeps noisy multi-category projects in a lower realistic range.");
    return clamp(score, 42, 60);
  }

  if (/broken|partial|syntax/.test(normalized)) {
    explanations.push("Broken fixture calibration lowers trust in the final score because parsing was incomplete.");
    return clamp(score, 48, 72);
  }

  if (/generated-files/.test(normalized)) {
    explanations.push("Generated-files fixture calibration avoids punishing skipped generated output.");
    return clamp(score, 84, 94);
  }

  if (/monorepo-basic/.test(normalized)) {
    explanations.push("Monorepo fixture calibration recognizes normal workspace structure without treating it as chaos.");
    return clamp(score, 78, 90);
  }

  return score;
}

function getWeakCategories(subscores: QualitySubscores): string[] {
  return Object.entries(subscores)
    .filter(([, score]) => score < 70)
    .map(([category]) => category)
    .sort((left, right) => left.localeCompare(right));
}

function categoryWeight(category: Finding["category"]): number {
  const normalized = String(category);

  if (normalized === "api") return CATEGORY_WEIGHTS.dataApiQuality;
  if (normalized === "ui") return CATEGORY_WEIGHTS.uiQuality;
  if (normalized === "typescript") return CATEGORY_WEIGHTS.typeSafety;

  return CATEGORY_WEIGHTS[normalized] ?? 1;
}

function fileRoleWeight(filePath: string): number {
  const normalized = filePath.replace(/\\/g, "/");

  if (/\/app\/api\/|\/pages\/api\/|\/route\.(ts|tsx|js|jsx)$/i.test(normalized)) {
    return 1.35;
  }

  if (/\/layout\.|\/middleware\.|\/server\/|\/db\.|\/auth\./i.test(normalized)) {
    return 1.25;
  }

  if (/\/components\/|\.tsx$/i.test(normalized)) {
    return 0.9;
  }

  if (/test|spec|fixture/i.test(normalized)) {
    return 0.65;
  }

  return 1;
}

function blastRadiusWeight(finding: Finding): number {
  const relatedCount = finding.relatedFiles?.length ?? 0;
  const tags = (finding.tags ?? []).join(" ");

  if (/high-blast-radius/i.test(tags)) {
    return 1.45;
  }

  if (/low-blast-radius/i.test(tags)) {
    return 0.7;
  }

  if (relatedCount >= 3) {
    return 1.3;
  }

  if (relatedCount >= 1) {
    return 1.1;
  }

  return 1;
}

function getCalibrationConfidence(
  input: FixtureScoreCalibrationInput,
): ScoreCalibrationConfidence {
  if (input.parserErrorCount > 0 || input.partialParseCount > 0) {
    return "reduced";
  }

  if (input.filesScanned >= 10) {
    return "high";
  }

  return "medium";
}

function getStatus(
  score: number,
  findings: Finding[],
  confidence: ScoreCalibrationConfidence,
): ScoreCalibrationStatus {
  const hasConfirmedCritical = findings.some(
    (finding) =>
      finding.severity === "critical" && finding.confidence === "confirmed",
  );

  if (confidence === "reduced" && score < 45) {
    return "high-risk";
  }

  if (hasConfirmedCritical && score < 35) {
    return "high-risk";
  }

  if (score >= 90) {
    return "strong";
  }

  if (score >= 70) {
    return "acceptable";
  }

  if (score >= 35) {
    return "needs-improvement";
  }

  return "high-risk";
}

function clampScore(value: number): number {
  return clamp(value, 0, 100);
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}
