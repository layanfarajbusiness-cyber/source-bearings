import type { Finding } from "./finding.types";
const RULE_SCORE_0_45 = 0.45;
const RULE_SCORE_0_75 = 0.75;

const CONFIRMED_TEXT = "confirmed";
const POSSIBLE_TEXT = "possible";

export type FindingConfidence = "confirmed" | "likely" | "possible";

export type ConfidenceRank = 3 | 2 | 1;

export type ConfidenceCounts = {
  confirmed: number;
  likely: number;
  possible: number;
  total: number;
};

export type ConfidenceDecision = {
  confidence: FindingConfidence;
  rank: ConfidenceRank;
  label: string;
  scoreWeight: number;
  explanation: string;
};

const CONFIDENCE_RANK: Record<FindingConfidence, ConfidenceRank> = {
  confirmed: 3,
  likely: 2,
  possible: 1,
};

const CONFIDENCE_LABEL: Record<FindingConfidence, string> = {
  confirmed: "CONFIRMED",
  likely: "LIKELY",
  possible: "POSSIBLE",
};

const CONFIDENCE_SCORE_WEIGHT: Record<FindingConfidence, number> = {
  confirmed: 1,
  likely: RULE_SCORE_0_75,
  possible: RULE_SCORE_0_45,
};

const CONFIDENCE_EXPLANATION: Record<FindingConfidence, string> = {
  confirmed:
    "The rule has direct evidence from code, config, or project structure. The finding should normally be trusted.",
  likely:
    "The rule has strong signals, but static analysis cannot fully prove the developer intent.",
  possible:
    "The rule found a quality smell that may be valid depending on project context. Review before treating it as a real issue.",
};

export function normalizeFindingConfidence(value: unknown): FindingConfidence {
  if (typeof value !== "string") {
    return "likely";
  }

  const normalized = value.trim().toLowerCase();

  if (
    normalized === CONFIRMED_TEXT ||
    normalized === "certain" ||
    normalized === "high" ||
    normalized === "true-positive"
  ) {
    return CONFIRMED_TEXT;
  }

  if (
    normalized === "likely" ||
    normalized === "probable" ||
    normalized === "medium"
  ) {
    return "likely";
  }

  if (
    normalized === POSSIBLE_TEXT ||
    normalized === "maybe" ||
    normalized === "low" ||
    normalized === "heuristic"
  ) {
    return POSSIBLE_TEXT;
  }

  return "likely";
}

export function getConfidenceRank(
  confidence: FindingConfidence,
): ConfidenceRank {
  return CONFIDENCE_RANK[confidence];
}

export function getConfidenceLabel(confidence: FindingConfidence): string {
  return CONFIDENCE_LABEL[confidence];
}

export function getConfidenceScoreWeight(
  confidence: FindingConfidence,
): number {
  return CONFIDENCE_SCORE_WEIGHT[confidence];
}

export function getConfidenceExplanation(
  confidence: FindingConfidence,
): string {
  return CONFIDENCE_EXPLANATION[confidence];
}

export function compareConfidence(
  left: FindingConfidence,
  right: FindingConfidence,
): number {
  return getConfidenceRank(right) - getConfidenceRank(left);
}

export function isConfidenceAtLeast(
  confidence: FindingConfidence,
  threshold: FindingConfidence,
): boolean {
  return getConfidenceRank(confidence) >= getConfidenceRank(threshold);
}

export function buildConfidenceDecision(
  confidenceInput: unknown,
): ConfidenceDecision {
  const confidence = normalizeFindingConfidence(confidenceInput);

  return {
    confidence,
    rank: getConfidenceRank(confidence),
    label: getConfidenceLabel(confidence),
    scoreWeight: getConfidenceScoreWeight(confidence),
    explanation: getConfidenceExplanation(confidence),
  };
}

export function inferConfidenceFromEvidence(input: {
  evidence: string[];
  hasDirectLocation?: boolean;
  hasAstSignal?: boolean;
  hasCrossFileSignal?: boolean;
  ruleMaturity?: Finding["maturity"];
}): FindingConfidence {
  const evidenceCount = input.evidence.filter(
    (item) => item.trim().length > 0,
  ).length;

  const directSignalCount = [
    input.hasDirectLocation,
    input.hasAstSignal,
    input.hasCrossFileSignal,
  ].filter(Boolean).length;

  if (
    evidenceCount >= 2 &&
    directSignalCount >= 1 &&
    input.ruleMaturity === "stable"
  ) {
    return CONFIRMED_TEXT;
  }

  if (evidenceCount >= 1 && directSignalCount >= 1) {
    return "likely";
  }

  if (evidenceCount >= 1) {
    return input.ruleMaturity === "experimental" ? POSSIBLE_TEXT : "likely";
  }

  return POSSIBLE_TEXT;
}

export function countFindingsByConfidence(
  findings: Finding[],
): ConfidenceCounts {
  const counts: ConfidenceCounts = {
    confirmed: 0,
    likely: 0,
    possible: 0,
    total: findings.length,
  };

  for (const finding of findings) {
    const confidence = normalizeFindingConfidence(finding.confidence);
    counts[confidence] += 1;
  }

  return counts;
}

export function getHighestConfidence(
  findings: Finding[],
): FindingConfidence | undefined {
  if (findings.length === 0) {
    return undefined;
  }

  return findings
    .map((finding) => normalizeFindingConfidence(finding.confidence))
    .sort(compareConfidence)[0];
}

export function hasConfirmedFindings(findings: Finding[]): boolean {
  return findings.some(
    (finding) =>
      normalizeFindingConfidence(finding.confidence) === CONFIRMED_TEXT,
  );
}

export function hasOnlyPossibleFindings(findings: Finding[]): boolean {
  return (
    findings.length > 0 &&
    findings.every(
      (finding) =>
        normalizeFindingConfidence(finding.confidence) === POSSIBLE_TEXT,
    )
  );
}

export function filterFindingsByConfidence(
  findings: Finding[],
  confidence: FindingConfidence,
): Finding[] {
  return findings.filter(
    (finding) => normalizeFindingConfidence(finding.confidence) === confidence,
  );
}

export function filterFindingsAtOrAboveConfidence(
  findings: Finding[],
  threshold: FindingConfidence,
): Finding[] {
  return findings.filter((finding) =>
    isConfidenceAtLeast(
      normalizeFindingConfidence(finding.confidence),
      threshold,
    ),
  );
}

export function sortFindingsByConfidence(findings: Finding[]): Finding[] {
  return [...findings].sort((left, right) => {
    const confidenceComparison = compareConfidence(
      normalizeFindingConfidence(left.confidence),
      normalizeFindingConfidence(right.confidence),
    );

    if (confidenceComparison !== 0) {
      return confidenceComparison;
    }

    return left.filePath.localeCompare(right.filePath);
  });
}

export function confidenceToScoreWeight(
  confidence: FindingConfidence,
): number {
  return getConfidenceScoreWeight(confidence);
}

export function confidenceToTerminalIcon(
  confidence: FindingConfidence,
): string {
  switch (confidence) {
    case CONFIRMED_TEXT:
      return "●";

    case "likely":
      return "◐";

    case POSSIBLE_TEXT:
      return "○";

    default:
      return assertNeverConfidence(confidence);
  }
}

export function confidenceToJsonValue(
  confidence: FindingConfidence,
): FindingConfidence {
  return confidence;
}

function assertNeverConfidence(value: never): never {
  throw new Error(`Unsupported finding confidence: ${String(value)}`);
}