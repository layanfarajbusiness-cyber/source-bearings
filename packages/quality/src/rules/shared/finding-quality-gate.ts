import type {
  Finding,
  FindingConfidence,
  FindingEvidence,
  FindingEvidenceStrength,
  FindingVisibility,
} from "../../findings/finding.types";
import {
  classifyFindingRisk,
  fromLegacySeverity,
  toLegacySeverity,
} from "../../classification";
const SUPPRESS_TEXT_3 = "suppress";

const SUPPRESS_TEXT_2 = SUPPRESS_TEXT_3;
const RULE_SCORE_12 = 12;
const RULE_SCORE_16 = 16;
const RULE_SCORE_20 = 20;
const RULE_SCORE_30 = 30;
const RULE_SCORE_40 = 40;
const RULE_SCORE_50 = 50;
const RULE_SCORE_60 = 60;
const RULE_SCORE_80 = 80;
const RULE_SCORE_95 = 95;
const RULE_SCORE_100 = 100;

const SUPPRESS_TEXT = SUPPRESS_TEXT_2;
const POSSIBLE_TEXT = "possible";

type QualityGateRuleMeta = {
  ruleId: string;
  ruleName?: string;
  category?: string;
  maturity?: string;
};

export type FindingQualityGateResult = {
  finding?: Finding;
  action: "keep" | "shadow" | "suppress";
  reason: string;
};

export const PRIORITY_ENHANCED_RULE_IDS = new Set([
  "D-001",
  "D-002",
  "B-001",
  "B-002",
  "E-001",
  "E-015",
  "M-001",
  "C-006",
  "T-001",
  "M-004",
]);

export const WAVE2_ENHANCED_RULE_IDS = new Set([
  "E-002",
  "E-003",
  "E-004",
  "E-006",
  "E-007",
  "E-008",
  "E-010",
  "E-013",
  "E-014",
  "E-017",
  "E-018",
  "C-002",
  "C-003",
  "C-004",
  "C-007",
  "C-012",
  "C-013",
  "M-006",
  "M-007",
  "M-009",
]);

export const WAVE3_ENHANCED_RULE_IDS = new Set([
  "D-003",
  "D-007",
  "D-009",
  "D-012",
  "D-013",
  "D-014",
  "D-015",
  "B-007",
  "B-008",
  "B-014",
  "B-017",
  "B-018",
]);

export const WAVE4_ENHANCED_RULE_IDS = new Set([
  "R-013",
  "R-014",
  "R-015",
  "R-016",
  "R-017",
  "R-018",
  "R-019",
  "R-020",
  "R-021",
  "R-022",
  "R-023",
  "R-024",
]);

export const WAVE5_ENHANCED_RULE_IDS = new Set([
  "T-001",
  "T-002",
  "T-003",
  "T-004",
  "T-005",
  "T-006",
  "T-007",
  "T-008",
  "T-009",
  "T-010",
  "T-011",
  "T-012",
  "G-001",
  "G-002",
  "G-003",
  "G-004",
  "G-005",
  "G-006",
  "G-007",
  "G-008",
  "G-009",
  "G-013",
  "A-004",
  "A-005",
  "A-006",
  "A-007",
  "A-014",
]);

export const WAVE6_ENHANCED_RULE_IDS = new Set([
  "M-002",
  "M-003",
  "M-004",
  "M-008",
  "M-010",
  "X-001",
  "X-002",
  "X-003",
  "X-004",
  "X-005",
  "X-006",
  "X-007",
  "X-008",
  "X-009",
  "X-010",
  "X-011",
  "X-012",
  "X-013",
  "X-901",
]);

export const WAVE11_ENHANCED_RULE_IDS = new Set([
  "P-001",
  "P-006",
  "P-009",
  "P-010",
  "P-011",
]);

export const HIGH_RISK_SHADOW_RULE_IDS = new Set([
  "B-014",
  "B-016",
  "B-017",
  "B-018",
  "D-004",
  "D-009",
  "D-012",
  "D-013",
  "D-014",
  "D-015",
  "M-002",
  "M-003",
  "M-004",
  "M-008",
  "M-009",
  "M-010",
  "P-001",
  "P-005",
  "P-006",
  "P-008",
  "P-010",
  "P-011",
  "R-017",
  "R-018",
  "R-019",
  "R-020",
  "R-021",
  "T-004",
  "T-007",
  "T-008",
  "T-009",
  "G-008",
  "A-014",
  "X-001",
  "X-002",
  "X-005",
  "X-008",
  "X-009",
  "X-013",
]);

const CONFIG_CERTAIN_RULE_IDS = new Set(["E-006", "E-007", "E-008"]);
const INHERENTLY_CERTAIN_RULE_IDS = new Set([
  "E-001",
  "E-006",
  "E-007",
  "E-008",
  "E-010",
  "E-014",
  "E-015",
  "C-002",
  "C-003",
  "C-004",
  "C-006",
  "C-007",
  "C-012",
  "C-013",
  "M-006",
  "M-007",
  "M-009",
  "T-001",
]);

export function applyFindingQualityGate(
  finding: Finding,
  meta: Partial<QualityGateRuleMeta> = {},
): FindingQualityGateResult {
  const ruleId = meta.ruleId || finding.ruleId;
  const evidence = normalizeEvidence(finding);

  if (!finding.filePath || !finding.title || !ruleId) {
    return {
      action: SUPPRESS_TEXT,
      reason: "suppressed: missing required finding location, title, or rule id",
    };
  }

  if (isGeneratedVendorBuildPath(finding.filePath)) {
    return {
      action: SUPPRESS_TEXT,
      reason: "suppressed: generated/vendor/build path",
    };
  }

  const effectiveEvidence = evidence.length > 0
    ? evidence
    : synthesizeLegacyEvidence(finding);

  if (effectiveEvidence.length === 0) {
    return {
      action: SUPPRESS_TEXT,
      reason: "suppressed: finding has no evidence",
    };
  }

  const hasPipelineMetadata =
    typeof finding.detectionScore === "number" &&
    Boolean(finding.evidenceStrength) &&
    Boolean(finding.visibility);
  const isEnhanced =
    PRIORITY_ENHANCED_RULE_IDS.has(ruleId) ||
    WAVE2_ENHANCED_RULE_IDS.has(ruleId) ||
    WAVE3_ENHANCED_RULE_IDS.has(ruleId) ||
    WAVE4_ENHANCED_RULE_IDS.has(ruleId) ||
    WAVE5_ENHANCED_RULE_IDS.has(ruleId) ||
    WAVE6_ENHANCED_RULE_IDS.has(ruleId) ||
    WAVE11_ENHANCED_RULE_IDS.has(ruleId);
  const highRiskShadow = HIGH_RISK_SHADOW_RULE_IDS.has(ruleId) && !PRIORITY_ENHANCED_RULE_IDS.has(ruleId);
  const evidenceStrength = finding.evidenceStrength ?? inferEvidenceStrength({
    ruleId,
    evidence: effectiveEvidence,
    confidence: finding.confidence,
    maturity: String(meta.maturity ?? finding.maturity ?? ""),
    isEnhanced,
  });
  const detectionScore = typeof finding.detectionScore === "number"
    ? finding.detectionScore
    : calculateLegacyDetectionScore({
      ruleId,
      evidence: effectiveEvidence,
      evidenceStrength,
      confidence: finding.confidence,
      maturity: String(meta.maturity ?? finding.maturity ?? ""),
      isEnhanced,
    });

  if (highRiskShadow) {
    if (
      (WAVE3_ENHANCED_RULE_IDS.has(ruleId) || WAVE4_ENHANCED_RULE_IDS.has(ruleId) || WAVE5_ENHANCED_RULE_IDS.has(ruleId) || WAVE6_ENHANCED_RULE_IDS.has(ruleId) || WAVE11_ENHANCED_RULE_IDS.has(ruleId)) &&
      (finding.visibility === "shadow" ||
        isAuditImplementationPath(finding.filePath) ||
        ((WAVE6_ENHANCED_RULE_IDS.has(ruleId) || WAVE11_ENHANCED_RULE_IDS.has(ruleId)) && (evidenceStrength === "weak" || detectionScore < RULE_SCORE_60)))
    ) {
      return {
        action: "shadow",
        reason: "shadow: weak high-risk enhanced finding is not strong enough for default output",
        finding: {
          ...finding,
          evidence: appendGateEvidence(effectiveEvidence, [
            "Quality gate: weak high-risk enhanced finding kept as shadow until stronger evidence is available.",
          ]),
          ...reclassifyFindingForGate({
            finding,
            confidence: POSSIBLE_TEXT,
            evidenceStrength,
          }),
          visibility: "shadow",
          reasonShadowed: "weak high-risk enhanced finding is not strong enough for default output",
          evidenceStrength,
          detectionScore: Math.min(detectionScore, RULE_SCORE_50),
        },
      };
    }

    return {
      action: finding.visibility === "shadow" ? "shadow" : "keep",
      reason: "info: subjective/high-risk rule needs stronger cross-file evidence before warning",
      finding: {
        ...finding,
        evidence: appendGateEvidence(effectiveEvidence, [
          "Quality gate: subjective/high-risk rule kept as info until stronger evidence is available.",
        ]),
        ...reclassifyFindingForGate({
          finding,
          confidence: POSSIBLE_TEXT,
          evidenceStrength: "weak",
        }),
        visibility: finding.visibility === "shadow" ? "shadow" : "visible",
        ...(finding.visibility === "shadow"
          ? { reasonShadowed: "subjective/high-risk rule needs stronger cross-file evidence before default output" }
          : {}),
        evidenceStrength: "weak",
        detectionScore: Math.min(detectionScore, RULE_SCORE_50),
      },
    };
  }

  if (hasPipelineMetadata) {
    return {
      action: finding.visibility === "shadow" ? "shadow" : "keep",
      reason: "kept: rule already provided detection pipeline metadata",
      finding: {
        ...finding,
        evidence: effectiveEvidence,
      },
    };
  }

  const behavior = mapLegacyScoreToBehavior({
    score: detectionScore,
    evidenceStrength,
    confidence: finding.confidence,
    isEnhanced,
  });

  if (behavior.visibility === SUPPRESS_TEXT) {
    return {
      action: SUPPRESS_TEXT,
      reason: `suppressed: detection score ${detectionScore} below quality gate threshold`,
    };
  }

  return {
    action: behavior.visibility === "shadow" ? "shadow" : "keep",
    reason:
      behavior.visibility === "shadow"
        ? `shadow: detection score ${detectionScore} or evidence strength ${evidenceStrength} is not strong enough for default output`
        : "kept: finding passed quality gate",
    finding: {
      ...finding,
      evidence: appendGateEvidence(effectiveEvidence, [
        `Quality gate detection score: ${detectionScore}.`,
        `Quality gate evidence strength: ${evidenceStrength}.`,
      ]),
      ...reclassifyFindingForGate({
        finding,
        confidence: behavior.confidence,
        evidenceStrength,
      }),
      visibility: behavior.visibility,
      ...(behavior.visibility === "shadow"
        ? { reasonShadowed: `detection score ${detectionScore} or evidence strength ${evidenceStrength} is not strong enough for default output` }
        : {}),
      detectionScore,
      evidenceStrength,
    },
  };
}

export function applyFindingsQualityGate(
  findings: Finding[],
  metaByRuleId: Map<string, Partial<QualityGateRuleMeta>> = new Map(),
): Finding[] {
  const gated: Finding[] = [];

  for (const finding of findings) {
    const result = applyFindingQualityGate(finding, metaByRuleId.get(finding.ruleId) ?? {});

    if (result.finding) {
      gated.push(result.finding);
    }
  }

  return gated;
}

function inferEvidenceStrength(input: {
  ruleId: string;
  evidence: FindingEvidence[];
  confidence: FindingConfidence;
  maturity: string;
  isEnhanced: boolean;
}): FindingEvidenceStrength {
  if (CONFIG_CERTAIN_RULE_IDS.has(input.ruleId)) return "strong";
  if (INHERENTLY_CERTAIN_RULE_IDS.has(input.ruleId) && input.evidence.length >= 1) return "strong";
  if (input.confidence === "confirmed" && input.evidence.length >= 1) return "strong";
  if (input.maturity === "stable" && input.evidence.length >= 1) return "strong";
  if (input.confidence === "likely" && input.evidence.length >= 1) return "medium";
  if (input.isEnhanced && input.evidence.length >= 2) return "medium";
  if (input.evidence.length >= 3 && input.maturity === "stable") return "medium";
  return "weak";
}

function calculateLegacyDetectionScore(input: {
  ruleId: string;
  evidence: FindingEvidence[];
  evidenceStrength: FindingEvidenceStrength;
  confidence: FindingConfidence;
  maturity: string;
  isEnhanced: boolean;
}): number {
  let score = RULE_SCORE_30;

  score += Math.min(RULE_SCORE_30, input.evidence.length * 8);
  if (input.confidence === "likely") score += 10;
  if (input.confidence === "confirmed") score += RULE_SCORE_20;
  if (input.maturity === "stable") score += 8;
  if (input.isEnhanced) score += RULE_SCORE_12;
  if (input.evidenceStrength === "medium") score += 8;
  if (input.evidenceStrength === "strong") score += RULE_SCORE_16;
  if (CONFIG_CERTAIN_RULE_IDS.has(input.ruleId)) score = Math.max(score, RULE_SCORE_95);

  return Math.max(0, Math.min(RULE_SCORE_100, Math.round(score)));
}

function mapLegacyScoreToBehavior(input: {
  score: number;
  evidenceStrength: FindingEvidenceStrength;
  confidence: FindingConfidence;
  isEnhanced: boolean;
}): { visibility: FindingVisibility | "suppress"; confidence: FindingConfidence } {
  if (input.score >= RULE_SCORE_80 && input.evidenceStrength === "strong") {
    return {
      visibility: "visible",
      confidence: input.confidence === POSSIBLE_TEXT ? "likely" : input.confidence,
    };
  }

  if (input.score >= RULE_SCORE_60 && input.evidenceStrength !== "weak") {
    return {
      visibility: "visible",
      confidence: input.evidenceStrength === "strong" ? "likely" : POSSIBLE_TEXT,
    };
  }

  if (input.score >= RULE_SCORE_40) {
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

function reclassifyFindingForGate(input: {
  finding: Finding;
  confidence: FindingConfidence;
  evidenceStrength: FindingEvidenceStrength;
}): Pick<Finding, "severity" | "confidence" | "evidenceStrength" | "risk"> {
  const existingRisk = input.finding.risk;
  const isLegacyAdaptedRisk = !existingRisk || existingRisk.source === "rule-default";
  const legacySeverity =
    isLegacyAdaptedRisk && input.confidence === POSSIBLE_TEXT
      ? "info"
      : input.finding.severity;
  const impact =
    isLegacyAdaptedRisk && legacySeverity === "info"
      ? fromLegacySeverity("info")
      : existingRisk?.impact ?? fromLegacySeverity(legacySeverity);
  const scope = existingRisk?.scope ?? "local";
  const source = existingRisk?.source ?? "rule-default";
  const reasons = [
    ...(existingRisk?.reasons ?? []),
    `Quality gate set ${input.confidence} confidence with ${input.evidenceStrength} evidence without changing impact.`,
    ...(isLegacyAdaptedRisk && legacySeverity === "info"
      ? ["Legacy quality-gate adapter projected weak or possible unmigrated finding to low impact."]
      : []),
  ];
  const risk = classifyFindingRisk({
    impact,
    confidence: input.confidence,
    evidenceStrength: input.evidenceStrength,
    scope,
    source,
    reasons,
    legacySeverity,
  });

  return {
    severity: toLegacySeverity(risk.impact),
    confidence: risk.confidence,
    evidenceStrength: risk.evidenceStrength,
    risk,
  };
}

function normalizeEvidence(finding: Finding): FindingEvidence[] {
  if (Array.isArray(finding.evidence)) {
    return finding.evidence;
  }

  return synthesizeLegacyEvidence(finding);
}

function synthesizeLegacyEvidence(finding: Finding): FindingEvidence[] {
  const fallback = finding.problem || (finding as Finding & { message?: string }).message || finding.title;
  return fallback
    ? [`Legacy evidence synthesized from finding message: ${fallback}`]
    : [];
}

function appendGateEvidence(evidence: FindingEvidence[], messages: string[]): FindingEvidence[] {
  const existingText = new Set(evidence.map((item) => JSON.stringify(item)));
  const additions = messages
    .filter((message) => !existingText.has(JSON.stringify(message)))
    .map((message) => message as FindingEvidence);

  return [...evidence, ...additions];
}

function isGeneratedVendorBuildPath(filePath: string): boolean {
  return /(^|\/)(node_modules|dist|build|coverage|\.next|\.turbo|\.cache|vendor|__generated__|generated)\//i.test(
    normalizePath(filePath),
  );
}

function isAuditImplementationPath(filePath: string): boolean {
  return /^src\/audit\/(patterns|findings|reporting|detectors|rules)\//i.test(normalizePath(filePath));
}

function normalizePath(filePath: string): string {
  return filePath.replace(/\\/g, "/").replace(/^\.\//, "");
}
