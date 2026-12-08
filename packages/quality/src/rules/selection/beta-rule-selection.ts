import type { QualityRule } from "../core/rule.types";
import {
  createRuleAccuracyAuditEntry,
  type RuleAccuracyAuditEntry,
} from "../audit/rule-accuracy-audit";
import { getDefaultQualityRules } from "../registry/default-quality-rules";

export type RuleSelectionMode = "beta" | "full";

export type SelectQualityRulesOptions = {
  mode?: RuleSelectionMode;
  includeNeedsCalibration?: boolean;
  includeExcludedFromBeta?: boolean;
};

export type SelectedQualityRule = {
  rule: QualityRule;
  audit: RuleAccuracyAuditEntry;
};

export type SelectQualityRulesResult = {
  mode: RuleSelectionMode;
  selected: QualityRule[];
  selectedWithAudit: SelectedQualityRule[];
  excluded: SelectedQualityRule[];
  summary: {
    totalRules: number;
    selectedRules: number;
    excludedRules: number;
    betaReadyRules: number;
    needsCalibrationRules: number;
    excludedFromBetaRules: number;
  };
};

export function selectQualityRules(
  rules: QualityRule[] = getDefaultQualityRules(),
  options: SelectQualityRulesOptions = {},
): SelectQualityRulesResult {
  const mode = options.mode ?? "beta";
  const selectedWithAudit: SelectedQualityRule[] = [];
  const excluded: SelectedQualityRule[] = [];

  let betaReadyRules = 0;
  let needsCalibrationRules = 0;
  let excludedFromBetaRules = 0;

  for (const rule of rules) {
    const audit = createRuleAccuracyAuditEntry(rule);
    const item = { rule, audit };

    if (audit.betaReadiness === "ready") betaReadyRules += 1;
    if (audit.betaReadiness === "needs-calibration") needsCalibrationRules += 1;
    if (audit.betaReadiness === "exclude-from-beta") excludedFromBetaRules += 1;

    if (shouldSelectRuleForMode(audit, mode, options)) {
      selectedWithAudit.push(item);
    } else {
      excluded.push(item);
    }
  }

  return {
    mode,
    selected: selectedWithAudit.map((item) => item.rule),
    selectedWithAudit,
    excluded,
    summary: {
      totalRules: rules.length,
      selectedRules: selectedWithAudit.length,
      excludedRules: excluded.length,
      betaReadyRules,
      needsCalibrationRules,
      excludedFromBetaRules,
    },
  };
}

export function shouldSelectRuleForMode(
  audit: RuleAccuracyAuditEntry,
  mode: RuleSelectionMode,
  options: SelectQualityRulesOptions = {},
): boolean {
  if (mode === "full") return true;
  if (audit.betaReadiness === "ready") return true;

  if (audit.betaReadiness === "needs-calibration") {
    return options.includeNeedsCalibration !== false;
  }

  if (
    audit.betaReadiness === "exclude-from-beta" &&
    options.includeExcludedFromBeta === true
  ) {
    return true;
  }

  return false;
}

export function getBetaQualityRules(
  rules: QualityRule[] = getDefaultQualityRules(),
): QualityRule[] {
  return selectQualityRules(rules, { mode: "beta" }).selected;
}

export function getFullQualityRules(
  rules: QualityRule[] = getDefaultQualityRules(),
): QualityRule[] {
  return selectQualityRules(rules, { mode: "full" }).selected;
}
