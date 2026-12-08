import type {
  CreateFindingInput,
  Finding,
  FindingConfidence,
  FindingEvidence,
  FindingEvidenceStrength,
  FindingVisibility,
} from "../../findings/finding.types";
import { createFinding } from "../../findings/create-finding";
import type { RuleContextLike } from "../core/rule.types";
const SUPPRESS_TEXT = "suppress";

const POSSIBLE_TEXT = "possible";

export type DetectionSignal = {
  id: string;
  weight?: number;
  evidence?: string;
};

export type DetectionCalibration = {
  confirmedVisibleThreshold?: number;
  possibleVisibleThreshold?: number;
  /** @deprecated use confirmedVisibleThreshold */
  warningThreshold?: number;
  /** @deprecated use possibleVisibleThreshold */
  infoThreshold?: number;
  shadowThreshold: number;
  positiveSignalWeights: Record<string, number>;
  negativeSignalWeights: Record<string, number>;
  maxVisiblePerFile?: number;
  inherentlyCertain?: boolean;
};

export type RuleContextCheckInput = {
  context: RuleContextLike | unknown;
  filePath?: string;
  source?: string;
  language?: string;
  roles?: string[];
  validExtensions?: RegExp;
  requiresAst?: boolean;
  ast?: unknown;
  allowTests?: boolean;
};

export type DetectionBehavior = {
  visibility: FindingVisibility | "suppress";
  confidence: FindingConfidence;
};

export type DetectionEvaluation = {
  positiveSignals: DetectionSignal[];
  negativeSignals: DetectionSignal[];
  evidenceStrength: FindingEvidenceStrength;
  detectionScore: number;
  behavior: DetectionBehavior;
};

export function checkRuleContext(input: RuleContextCheckInput): boolean {
  const filePath = normalizePath(input.filePath ?? "");
  if (!filePath || !input.source) return false;
  if (input.validExtensions && !input.validExtensions.test(filePath)) return false;
  if (input.requiresAst === true && !input.ast) return false;

  const requested = (input.context as RuleContextLike | undefined)?.options?.filePath;
  if (requested && normalizePath(requested) !== filePath) return false;

  if (!input.allowTests && isTestOrStoryPath(filePath)) return false;
  if (isGeneratedVendorBuildPath(filePath)) return false;
  if (isConfigPath(filePath) && input.roles?.some((role) => role === "ui_component" || role === "page")) {
    return false;
  }

  return true;
}

export function collectPositiveSignals(signals: DetectionSignal[]): DetectionSignal[] {
  return signals.filter((signal) => signal.id.trim().length > 0);
}

export function collectNegativeSignals(signals: DetectionSignal[]): DetectionSignal[] {
  return signals.filter((signal) => signal.id.trim().length > 0);
}

export function evaluateEvidenceStrength(input: {
  positiveSignals: DetectionSignal[];
  strongContext?: boolean;
  inherentlyCertain?: boolean;
}): FindingEvidenceStrength {
  if (input.inherentlyCertain) return "strong";
  const independentSignals = new Set(input.positiveSignals.map((signal) => signal.id)).size;
  if (independentSignals >= 4 && input.strongContext !== false) return "strong";
  if (independentSignals >= 2) return "medium";
  return "weak";
}

export function calculateDetectionScore(input: {
  positiveSignals: DetectionSignal[];
  negativeSignals: DetectionSignal[];
  calibration: DetectionCalibration;
  baseScore?: number;
}): number {
  const positive = input.positiveSignals.reduce(
    (sum, signal) => sum + (signal.weight ?? input.calibration.positiveSignalWeights[signal.id] ?? 0),
    0,
  );
  const negative = input.negativeSignals.reduce(
    (sum, signal) => sum + (signal.weight ?? input.calibration.negativeSignalWeights[signal.id] ?? 0),
    0,
  );

  return Math.max(0, Math.min(100, Math.round((input.baseScore ?? 0) + positive - negative)));
}

export function mapDetectionScoreToBehavior(input: {
  score: number;
  evidenceStrength: FindingEvidenceStrength;
  calibration: DetectionCalibration;
  strongContext?: boolean;
}): DetectionBehavior {
  const confirmedVisibleThreshold = getConfirmedVisibleThreshold(input.calibration);
  const possibleVisibleThreshold = getPossibleVisibleThreshold(input.calibration);

  if (input.score >= confirmedVisibleThreshold && input.evidenceStrength === "strong") {
    return {
      visibility: "visible",
      confidence: input.strongContext === false ? "likely" : "confirmed",
    };
  }

  if (input.score >= possibleVisibleThreshold && input.evidenceStrength !== "weak") {
    return {
      visibility: "visible",
      confidence: input.evidenceStrength === "strong" ? "likely" : POSSIBLE_TEXT,
    };
  }

  if (input.score >= input.calibration.shadowThreshold) {
    return {
      visibility: "shadow",
      confidence: POSSIBLE_TEXT,
    };
  }

  return {
    visibility: SUPPRESS_TEXT,
    confidence: POSSIBLE_TEXT,
  };
}

export function evaluateDetection(input: {
  positiveSignals: DetectionSignal[];
  negativeSignals?: DetectionSignal[];
  calibration: DetectionCalibration;
  strongContext?: boolean;
  inherentlyCertain?: boolean;
  baseScore?: number;
}): DetectionEvaluation {
  const positiveSignals = collectPositiveSignals(input.positiveSignals);
  const negativeSignals = collectNegativeSignals(input.negativeSignals ?? []);
  const evidenceStrength = evaluateEvidenceStrength({
    positiveSignals,
    strongContext: input.strongContext,
    inherentlyCertain: input.inherentlyCertain ?? input.calibration.inherentlyCertain,
  });
  const detectionScore = calculateDetectionScore({
    positiveSignals,
    negativeSignals,
    calibration: input.calibration,
    baseScore: input.baseScore,
  });
  const behavior = mapDetectionScoreToBehavior({
    score: detectionScore,
    evidenceStrength,
    calibration: input.calibration,
    strongContext: input.strongContext,
  });

  return {
    positiveSignals,
    negativeSignals,
    evidenceStrength,
    detectionScore,
    behavior,
  };
}

export function createClassifiedFindingFromDetection(
  input: CreateFindingInput & {
    evaluation: DetectionEvaluation;
  },
): Finding | undefined {
  if (input.evaluation.behavior.visibility === SUPPRESS_TEXT) {
    return undefined;
  }

  const { evaluation, risk: _risk, ...findingInput } = input;
  const hasExplicitImpact = input.impact !== undefined || input.risk?.version === 2;
  const legacySeverity =
    !hasExplicitImpact
      ? evaluation.behavior.visibility === "shadow" ||
        evaluation.behavior.confidence === POSSIBLE_TEXT
        ? "info"
        : input.severity ?? "info"
      : input.severity;

  return createFinding({
    ...findingInput,
    ...(legacySeverity ? { severity: legacySeverity } : {}),
    confidence: evaluation.behavior.confidence,
    visibility: evaluation.behavior.visibility as FindingVisibility,
    detectionScore: evaluation.detectionScore,
    evidenceStrength: evaluation.evidenceStrength,
    riskSource: input.riskSource ?? "rule-threshold",
    riskReasons: [
      ...normalizeReasons(input.riskReasons),
      `Detection score ${evaluation.detectionScore} produced ${evaluation.behavior.visibility} visibility and ${evaluation.behavior.confidence} confidence.`,
      ...(!hasExplicitImpact && legacySeverity === "info"
        ? ["Legacy detection adapter projected weak or possible unmigrated finding to low impact."]
        : []),
    ],
    evidence: [
      ...asEvidenceArray(input.evidence),
      `Detection score: ${evaluation.detectionScore}.`,
      `Evidence strength: ${evaluation.evidenceStrength}.`,
      ...evaluation.positiveSignals.map((signal) => `Positive signal: ${signal.evidence ?? signal.id}.`),
      ...evaluation.negativeSignals.map((signal) => `Negative signal: ${signal.evidence ?? signal.id}.`),
    ],
  });
}

/**
 * @deprecated Use createClassifiedFindingFromDetection().
 */
export function createVisibleFindingOrShadowFinding(
  input: CreateFindingInput & {
    evaluation: DetectionEvaluation;
  },
): Finding | undefined {
  return createClassifiedFindingFromDetection(input);
}

export function filterVisibleFindings(findings: Finding[]): Finding[] {
  return findings.filter((finding) => finding.visibility !== "shadow");
}

export function filterShadowFindings(findings: Finding[]): Finding[] {
  return findings.filter((finding) => finding.visibility === "shadow");
}

export function isGeneratedVendorBuildPath(filePath: string): boolean {
  return /(^|\/)(node_modules|dist|build|coverage|\.next|\.turbo|\.cache|vendor|__generated__|generated)\//i.test(
    normalizePath(filePath),
  );
}

export function isTestOrStoryPath(filePath: string): boolean {
  return /(\.test|\.spec|\.e2e|\.integration|\.stories)\.(ts|tsx|js|jsx)$|(^|\/)(__tests__|tests|test|e2e|spec|stories)\//i.test(
    normalizePath(filePath),
  );
}

export function isConfigPath(filePath: string): boolean {
  return /(^|\/)([^/]+\.)?(config|rc)\.(ts|js|cjs|mjs|json)$|(^|\/)(package|tsconfig)\.json$/i.test(
    normalizePath(filePath),
  );
}

function asEvidenceArray(value: CreateFindingInput["evidence"]): FindingEvidence[] {
  return Array.isArray(value) ? value : [value];
}

function getConfirmedVisibleThreshold(calibration: DetectionCalibration): number {
  return calibration.confirmedVisibleThreshold ?? calibration.warningThreshold ?? 80;
}

function getPossibleVisibleThreshold(calibration: DetectionCalibration): number {
  return calibration.possibleVisibleThreshold ?? calibration.infoThreshold ?? 60;
}

function normalizeReasons(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.map((item) => String(item).trim()).filter(Boolean);
}

function normalizePath(filePath: string): string {
  return filePath.replace(/\\/g, "/").replace(/^\.\//, "");
}
