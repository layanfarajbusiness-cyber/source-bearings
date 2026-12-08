import type { Finding } from "../findings/finding.types";
import {
  assertFindingConfidence,
  assertFindingEvidenceStrength,
} from "./classification-validation";
import {
  assertFindingImpact,
  assertFindingScope,
  fromLegacySeverity,
  IMPACT_RANK,
  PRIORITY_RANK,
  SCOPE_RANK,
  toLegacySeverity,
} from "./finding-impact";
import { deriveFindingPriority } from "./finding-priority";
import type {
  ClassifyFindingRiskInput,
  FindingImpact,
  FindingPriority,
  FindingRiskClassification,
  FindingScope,
} from "./finding-risk.types";

const DEFAULT_EVIDENCE_STRENGTH = "medium";
const DEFAULT_SCOPE: FindingScope = "local";

export function classifyFindingRisk(input: ClassifyFindingRiskInput): FindingRiskClassification {
  assertFindingImpact(input.impact);
  assertFindingConfidence(input.confidence);

  const evidenceStrength = input.evidenceStrength ?? DEFAULT_EVIDENCE_STRENGTH;
  assertFindingEvidenceStrength(evidenceStrength);

  const scope = input.scope ?? DEFAULT_SCOPE;
  assertFindingScope(scope);

  const priority = deriveFindingPriority({
    impact: input.impact,
    confidence: input.confidence,
    evidenceStrength,
    scope,
  });

  const reasons = normalizeReasons(input.reasons);
  if (reasons.length === 0) {
    reasons.push(defaultReason(input.impact, scope));
  }

  if (input.legacySeverity && input.legacySeverity !== toLegacySeverity(input.impact)) {
    reasons.push(
      `Legacy severity ${input.legacySeverity} projected to ${toLegacySeverity(input.impact)} from ${input.impact} impact.`,
    );
  }

  return {
    version: 2,
    impact: input.impact,
    confidence: input.confidence,
    evidenceStrength,
    scope,
    priority,
    source: input.source ?? "rule-default",
    reasons,
  };
}

export function compareFindingRisk(left: Finding, right: Finding): number {
  const leftRisk = ensureRisk(left);
  const rightRisk = ensureRisk(right);
  const leftAffectedFiles = countAffectedFiles(left);
  const rightAffectedFiles = countAffectedFiles(right);

  return (
    PRIORITY_RANK[leftRisk.priority] - PRIORITY_RANK[rightRisk.priority] ||
    IMPACT_RANK[leftRisk.impact] - IMPACT_RANK[rightRisk.impact] ||
    confidenceRank(leftRisk.confidence) - confidenceRank(rightRisk.confidence) ||
    SCOPE_RANK[leftRisk.scope] - SCOPE_RANK[rightRisk.scope] ||
    rightAffectedFiles - leftAffectedFiles ||
    String(left.ruleId ?? "").localeCompare(String(right.ruleId ?? "")) ||
    String(left.filePath ?? "").localeCompare(String(right.filePath ?? "")) ||
    Number((left as Finding & { line?: number }).line ?? left.startLine ?? 0) -
      Number((right as Finding & { line?: number }).line ?? right.startLine ?? 0) ||
    String(left.id ?? "").localeCompare(String(right.id ?? ""))
  );
}

export function countFindingsByImpact(findings: Finding[]): Record<FindingImpact, number> {
  const counts: Record<FindingImpact, number> = {
    critical: 0,
    high: 0,
    medium: 0,
    low: 0,
  };

  for (const finding of findings) {
    counts[ensureRisk(finding).impact] += 1;
  }

  return counts;
}

export function countFindingsByPriority(findings: Finding[]): Record<FindingPriority, number> {
  const counts: Record<FindingPriority, number> = {
    P0: 0,
    P1: 0,
    P2: 0,
    P3: 0,
  };

  for (const finding of findings) {
    counts[ensureRisk(finding).priority] += 1;
  }

  return counts;
}

function ensureRisk(finding: Finding): FindingRiskClassification {
  if (finding.risk?.version === 2) {
    return finding.risk;
  }

  return classifyFindingRisk({
    impact: fromLegacySeverityLenient(finding.severity),
    confidence: toFindingConfidenceLenient(finding.confidence),
    evidenceStrength: finding.evidenceStrength,
    scope: "local",
    source: "external-alias",
    reasons: ["Legacy finding adapted to risk classification for compatibility."],
  });
}

function fromLegacySeverityLenient(value: unknown) {
  if (value === "critical" || value === "warning" || value === "info") {
    return fromLegacySeverity(value);
  }

  return "medium";
}

function toFindingConfidenceLenient(value: unknown) {
  if (value === "confirmed" || value === "likely" || value === "possible") {
    return value;
  }

  return "possible";
}

function normalizeReasons(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return [...new Set(value.map((item) => String(item).trim()).filter(Boolean))];
}

function defaultReason(impact: FindingImpact, scope: FindingScope): string {
  return `Classified as ${impact} impact with ${scope} scope.`;
}

function confidenceRank(value: unknown): number {
  if (value === "confirmed") return 0;
  if (value === "likely") return 1;
  return 2;
}

function countAffectedFiles(finding: Finding): number {
  return new Set([finding.filePath, ...(finding.relatedFiles ?? [])].filter(Boolean)).size;
}
