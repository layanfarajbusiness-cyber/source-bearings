import type {
  QualityRule,
  RuleCategory,
  RuleConfidence,
  RuleMaturity,
  Severity,
} from "../core/rule.types";
import { getDefaultQualityRules } from "../registry/default-quality-rules";
const EXCLUDE_FROM_BETA_TEXT = "exclude-from-beta";
const NEEDS_CALIBRATION_TEXT = "needs-calibration";

const EXCLUDE_FROM_BETA = EXCLUDE_FROM_BETA_TEXT;
const EXPERIMENTAL = "experimental";
const POSSIBLE_TEXT = "possible";
const HEURISTIC_TEXT = "heuristic";
const NEEDS_CALIBRATION = NEEDS_CALIBRATION_TEXT;

export type RuleFalsePositiveRisk = "low" | "medium" | "high";
export type RuleBetaReadiness = "ready" | "needs-calibration" | "exclude-from-beta";

const BETA_SAFE_STRUCTURE_RULE_IDS = new Set([
  "A-001",
  "A-002",
  "A-005",
]);

const BETA_SAFE_TYPESCRIPT_CONFIG_RULE_IDS = new Set([
  "E-004",
  "E-006",
  "E-007",
  "E-008",
]);

const BETA_SAFE_API_RULE_IDS = new Set([
  "D-015",
]);

const BETA_SAFE_UI_RULE_IDS = new Set([
  "B-003",
  "B-015",
]);

const BETA_EXCLUDED_HIGH_RISK_RULE_IDS = new Set([
  "B-012",
  "B-013",
  "R-016",
]);

export type RuleAccuracyAuditEntry = {
  id: string;
  name: string;
  category: RuleCategory;
  severity: Severity;
  confidence: RuleConfidence;
  maturity: RuleMaturity;
  falsePositiveRisk: RuleFalsePositiveRisk;
  betaReadiness: RuleBetaReadiness;
  betaEnabled: boolean;
  reasons: string[];
};

export type RuleAccuracyAuditSummary = {
  totalRules: number;
  betaReadyRules: number;
  needsCalibrationRules: number;
  excludedFromBetaRules: number;
  byCategory: Record<string, number>;
  byReadiness: Record<RuleBetaReadiness, number>;
  byFalsePositiveRisk: Record<RuleFalsePositiveRisk, number>;
};

export type RuleAccuracyAuditReport = {
  schemaVersion: "1.0.0";
  generatedAt: string;
  summary: RuleAccuracyAuditSummary;
  entries: RuleAccuracyAuditEntry[];
};

export function createRuleAccuracyAuditReport(
  rules: QualityRule[] = getDefaultQualityRules(),
): RuleAccuracyAuditReport {
  const entries = rules.map(createRuleAccuracyAuditEntry).sort(sortAuditEntries);

  return {
    schemaVersion: "1.0.0",
    generatedAt: new Date(0).toISOString(),
    summary: summarizeRuleAccuracyAudit(entries),
    entries,
  };
}

export function createRuleAccuracyAuditEntry(
  rule: QualityRule,
): RuleAccuracyAuditEntry {
  if (BETA_SAFE_STRUCTURE_RULE_IDS.has(rule.id)) {
    return {
      id: rule.id,
      name: rule.name,
      category: rule.category,
      severity: rule.defaultSeverity,
      confidence: rule.defaultConfidence,
      maturity: rule.maturity,
      falsePositiveRisk: "low",
      betaReadiness: "ready",
      betaEnabled: true,
      reasons: [
        "beta-safe-structure-rule",
        "stable structure hygiene rule with deterministic project-level signal",
      ],
    };
  }

  if (BETA_SAFE_TYPESCRIPT_CONFIG_RULE_IDS.has(rule.id)) {
    return {
      id: rule.id,
      name: rule.name,
      category: rule.category,
      severity: rule.defaultSeverity,
      confidence: rule.defaultConfidence,
      maturity: rule.maturity,
      falsePositiveRisk: "low",
      betaReadiness: "ready",
      betaEnabled: true,
      reasons: [
        "beta-safe-typescript-config-rule",
        "deterministic TypeScript compiler configuration signal",
      ],
    };
  }

  if (BETA_SAFE_TYPESCRIPT_CONFIG_RULE_IDS.has(rule.id)) {
    return {
      id: rule.id,
      name: rule.name,
      category: rule.category,
      severity: rule.defaultSeverity,
      confidence: rule.defaultConfidence,
      maturity: rule.maturity,
      falsePositiveRisk: "low",
      betaReadiness: "ready",
      betaEnabled: true,
      reasons: [
        "beta-safe-typescript-rule",
        "deterministic TypeScript type/configuration signal",
      ],
    };
  }

  if (BETA_SAFE_API_RULE_IDS.has(rule.id)) {
    return {
      id: rule.id,
      name: rule.name,
      category: rule.category,
      severity: rule.defaultSeverity,
      confidence: rule.defaultConfidence,
      maturity: rule.maturity,
      falsePositiveRisk: "low",
      betaReadiness: "ready",
      betaEnabled: true,
      reasons: [
        "beta-safe-api-rule",
        "deterministic API result contract signal",
      ],
    };
  }

  if (BETA_SAFE_UI_RULE_IDS.has(rule.id)) {
    return {
      id: rule.id,
      name: rule.name,
      category: rule.category,
      severity: rule.defaultSeverity,
      confidence: rule.defaultConfidence,
      maturity: rule.maturity,
      falsePositiveRisk: "low",
      betaReadiness: "ready",
      betaEnabled: true,
      reasons: [
        "beta-safe-ui-rule",
        "deterministic UI contract signal used by messy fixture",
      ],
    };
  }

  const falsePositiveRisk = inferFalsePositiveRisk(rule);
  const reasons = getRuleAuditReasons(rule, falsePositiveRisk);
  const betaReadiness = inferBetaReadiness(rule, falsePositiveRisk);
  const betaEnabled = betaReadiness === "ready";

  return {
    id: rule.id,
    name: rule.name,
    category: rule.category,
    severity: rule.defaultSeverity,
    confidence: rule.defaultConfidence,
    maturity: rule.maturity,
    falsePositiveRisk,
    betaReadiness,
    betaEnabled,
    reasons,
  };
}

export function inferFalsePositiveRisk(rule: QualityRule): RuleFalsePositiveRisk {
  if (BETA_EXCLUDED_HIGH_RISK_RULE_IDS.has(rule.id)) return "high";
  if (rule.maturity === EXPERIMENTAL) return "high";
  if (rule.defaultConfidence === POSSIBLE_TEXT) return "high";
  if (rule.maturity === HEURISTIC_TEXT) return "medium";
  if (!rule.requiresAst && rule.defaultSeverity === "critical") return "high";
  if (!rule.supportsSingleFile && rule.supportsCrossFile) return "medium";

  return "low";
}

export function inferBetaReadiness(
  rule: QualityRule,
  falsePositiveRisk: RuleFalsePositiveRisk = inferFalsePositiveRisk(rule),
): RuleBetaReadiness {
  if (rule.maturity === EXPERIMENTAL) return EXCLUDE_FROM_BETA;
  if (falsePositiveRisk === "high") return EXCLUDE_FROM_BETA;
  if (rule.defaultConfidence === POSSIBLE_TEXT) return EXCLUDE_FROM_BETA;
  if (rule.maturity === HEURISTIC_TEXT) return NEEDS_CALIBRATION;
  if (falsePositiveRisk === "medium") return NEEDS_CALIBRATION;

  return "ready";
}

function getRuleAuditReasons(
  rule: QualityRule,
  falsePositiveRisk: RuleFalsePositiveRisk,
): string[] {
  const reasons: string[] = [];

  reasons.push(`severity:${rule.defaultSeverity}`);
  reasons.push(`confidence:${rule.defaultConfidence}`);
  reasons.push(`maturity:${rule.maturity}`);
  reasons.push(`false-positive-risk:${falsePositiveRisk}`);

  if (rule.maturity === EXPERIMENTAL) {
    reasons.push("experimental rules should not be enabled in beta by default");
  }

  if (rule.defaultConfidence === POSSIBLE_TEXT) {
    reasons.push("possible-confidence rules need stronger evidence before beta default output");
  }

  if (!rule.requiresAst && rule.defaultSeverity === "critical") {
    reasons.push("critical regex/text rules have high false-positive risk");
  }

  if (rule.maturity === HEURISTIC_TEXT) {
    reasons.push("heuristic rule needs calibration fixtures");
  }

  return reasons;
}

export function summarizeRuleAccuracyAudit(
  entries: RuleAccuracyAuditEntry[],
): RuleAccuracyAuditSummary {
  const byCategory: Record<string, number> = {};
  const byReadiness: Record<RuleBetaReadiness, number> = {
    ready: 0,
    [NEEDS_CALIBRATION_TEXT]: 0,
    [EXCLUDE_FROM_BETA_TEXT]: 0,
  };
  const byFalsePositiveRisk: Record<RuleFalsePositiveRisk, number> = {
    low: 0,
    medium: 0,
    high: 0,
  };

  for (const entry of entries) {
    byCategory[entry.category] = (byCategory[entry.category] ?? 0) + 1;
    byReadiness[entry.betaReadiness] += 1;
    byFalsePositiveRisk[entry.falsePositiveRisk] += 1;
  }

  return {
    totalRules: entries.length,
    betaReadyRules: byReadiness.ready,
    needsCalibrationRules: byReadiness[NEEDS_CALIBRATION],
    excludedFromBetaRules: byReadiness[EXCLUDE_FROM_BETA],
    byCategory,
    byReadiness,
    byFalsePositiveRisk,
  };
}

function sortAuditEntries(
  left: RuleAccuracyAuditEntry,
  right: RuleAccuracyAuditEntry,
): number {
  return (
    readinessRank(right.betaReadiness) - readinessRank(left.betaReadiness) ||
    riskRank(right.falsePositiveRisk) - riskRank(left.falsePositiveRisk) ||
    left.category.localeCompare(right.category) ||
    left.id.localeCompare(right.id)
  );
}

function readinessRank(readiness: RuleBetaReadiness): number {
  switch (readiness) {
    case EXCLUDE_FROM_BETA:
      return 3;
    case NEEDS_CALIBRATION:
      return 2;
    case "ready":
      return 1;
  }
}

function riskRank(risk: RuleFalsePositiveRisk): number {
  switch (risk) {
    case "high":
      return 3;
    case "medium":
      return 2;
    case "low":
      return 1;
  }
}
