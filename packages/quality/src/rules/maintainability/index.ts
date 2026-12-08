import type { Finding } from "../../findings/finding.types";
import type { QualityRule } from "../core/rule.types";
import { applyFindingQualityGate } from "../shared/finding-quality-gate";

import { m001OverlyLargeSourceFile } from "./m001-overly-large-source-file";
import { m002TooManyExportsInOneModule } from "./m002-too-many-exports-in-one-module";
import { m003TooManyImportsInOneFile } from "./m003-too-many-imports-in-one-file";
import { m004MixedResponsibilitiesInOneComponent } from "./m004-mixed-responsibilities-in-one-component";
import { m005HighBranchingComplexity } from "./m005-high-branching-complexity";
import { m006DeeplyNestedLogic } from "./m006-deeply-nested-logic";
import { m007LongParameterList } from "./m007-long-parameter-list";
import { m008RepeatedLiteralBlocks } from "./m008-repeated-literal-blocks";
import { m009BooleanFlagArgumentPattern } from "./m009-boolean-flag-argument-pattern";
import { m010BarrelFileExportsTooMuch } from "./m010-barrel-file-exports-too-much";

import {
  createMaintainabilityRule,
  createMaintainabilityRuleContext,
  dedupeFindings,
  isMaintainabilitySourcePath,
  normalizeMaintainabilityRuleContext,
  type MaintainabilityRule,
  type MaintainabilityRuleContext,
} from "./maintainability-rule-helpers";

export const maintainabilityRules: MaintainabilityRule[] = [
  createMaintainabilityRule(m001OverlyLargeSourceFile),
  createMaintainabilityRule(m002TooManyExportsInOneModule),
  createMaintainabilityRule(m003TooManyImportsInOneFile),
  createMaintainabilityRule(m004MixedResponsibilitiesInOneComponent),
  createMaintainabilityRule(m005HighBranchingComplexity),
  createMaintainabilityRule(m006DeeplyNestedLogic),
  createMaintainabilityRule(m007LongParameterList),
  createMaintainabilityRule(m008RepeatedLiteralBlocks),
  createMaintainabilityRule(m009BooleanFlagArgumentPattern),
  createMaintainabilityRule(m010BarrelFileExportsTooMuch),
];

export const MAINTAINABILITY_QUALITY_RULES: QualityRule[] = maintainabilityRules;

export {
  createMaintainabilityRuleContext,
  isMaintainabilitySourcePath,
  normalizeMaintainabilityRuleContext,
};

export type { MaintainabilityRuleContext } from "./maintainability-rule-helpers";

export function getMaintainabilityRules(): QualityRule[] {
  return [...maintainabilityRules];
}

export function getMaintainabilityRuleById(
  ruleId: string,
): QualityRule | undefined {
  return maintainabilityRules.find((rule) => rule.id === ruleId);
}

export function hasMaintainabilityRule(ruleId: string): boolean {
  return Boolean(getMaintainabilityRuleById(ruleId));
}

export function runMaintainabilityRules(
  input: Partial<MaintainabilityRuleContext> = {},
): Finding[] {
  const context = normalizeMaintainabilityRuleContext(input);
  const enabled = new Set(context.enabledRuleIds ?? []);
  const disabled = new Set(context.disabledRuleIds ?? []);

  const findings = maintainabilityRules.flatMap((rule) => {
    if (disabled.has(rule.id)) return [];
    if (enabled.size > 0 && !enabled.has(rule.id)) return [];
    return rule.run(context)
      .map((finding) =>
        applyFindingQualityGate(finding, {
          ruleId: rule.id,
          ruleName: rule.name,
          category: rule.category,
          maturity: rule.maturity,
        }).finding,
      )
      .filter((finding): finding is Finding => Boolean(finding));
  });

  return dedupeFindings(findings).filter((finding) => {
    if (disabled.has(finding.ruleId)) return false;
    if (enabled.size > 0 && !enabled.has(finding.ruleId)) return false;
    return true;
  });
}

export function detectMaintainabilityFindings(
  input: Partial<MaintainabilityRuleContext> = {},
): Finding[] {
  return runMaintainabilityRules(input);
}

export type MaintainabilityRuleSummary = {
  totalRules: number;
  enabledRules: number;
  disabledRules: number;
  findingsProduced: number;
  criticalFindings: number;
  warningFindings: number;
  infoFindings: number;
  ruleIds: string[];
  categories: string[];
};

export function getMaintainabilityRuleSummary(input: {
  rules?: QualityRule[];
  findings?: Finding[];
} = {}): MaintainabilityRuleSummary {
  const rules = input.rules ?? maintainabilityRules;
  const findings = input.findings ?? [];

  return {
    totalRules: rules.length,
    enabledRules: rules.length,
    disabledRules: 0,
    findingsProduced: findings.length,
    criticalFindings: findings.filter((finding) => finding.severity === "critical").length,
    warningFindings: findings.filter((finding) => finding.severity === "warning").length,
    infoFindings: findings.filter((finding) => finding.severity === "info").length,
    ruleIds: rules.map((rule) => rule.id),
    categories: [...new Set(rules.map((rule) => rule.category))],
  };
}

export function assertMaintainabilityRulesAreValid(
  rules: QualityRule[] = maintainabilityRules,
): void {
  const seenIds = new Set<string>();

  for (const rule of rules) {
    if (!rule.id.trim()) {
      throw new Error("Maintainability rule is missing an id.");
    }

    if (seenIds.has(rule.id)) {
      throw new Error(`Duplicate maintainability rule id: ${rule.id}`);
    }

    seenIds.add(rule.id);

    if (rule.category !== "maintainability") {
      throw new Error(
        `Maintainability rule ${rule.id} must use category "maintainability", got "${rule.category}".`,
      );
    }

    if (!rule.name.trim()) {
      throw new Error(`Maintainability rule ${rule.id} is missing a name.`);
    }

    if (typeof rule.detect !== "function") {
      throw new Error(`Maintainability rule ${rule.id} is missing detect().`);
    }

    if (!rule.docs.whyItMatters.trim()) {
      throw new Error(
        `Maintainability rule ${rule.id} is missing docs.whyItMatters.`,
      );
    }

    if (!rule.docs.goodPattern.trim()) {
      throw new Error(
        `Maintainability rule ${rule.id} is missing docs.goodPattern.`,
      );
    }

    if (!rule.docs.badPattern.trim()) {
      throw new Error(
        `Maintainability rule ${rule.id} is missing docs.badPattern.`,
      );
    }
  }
}

// assertMaintainabilityRulesAreValid(maintainabilityRules); // disabled: no top-level validation during import
