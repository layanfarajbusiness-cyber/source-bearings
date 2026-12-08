import type { Finding } from "../../findings/finding.types";
import type { QualityRule } from "../core/rule.types";
import { applyFindingQualityGate } from "../shared/finding-quality-gate";

import { g001LooseTypeScriptStrictMode } from "./g001-loose-typescript-strict-mode";
import { g002TypeScriptAllowJsIsEnabled } from "./g002-typescript-allowjs-is-enabled";
import { g003SkipLibCheckDisabled } from "./g003-skiplibcheck-disabled";
import { g004MissingTsconfigForTypeScriptProject } from "./g004-missing-tsconfig-for-typescript-project";
import { g005NextJsReactStrictModeDisabled } from "./g005-next-js-reactstrictmode-disabled";
import { g006InvalidJSONConfiguration } from "./g006-invalid-json-configuration";
import { g007PackageValidationScriptsMissing } from "./g007-package-validation-scripts-missing";
import { g008WildcardOrLatestDependencyVersion } from "./g008-wildcard-or-latest-dependency-version";
import { g009PackageNameMissing } from "./g009-package-name-missing";

import {
  createConfigurationRule,
  createConfigurationRuleContext,
  dedupeFindings,
  isConfigurationFilePath,
  normalizeConfigurationRuleContext,
  type ConfigurationRule,
  type ConfigurationRuleContext,
} from "./configuration-rule-helpers";
import { g013MonorepoWorkspaceTsconfigInheritance } from "./g013-monorepo-workspace-tsconfig-inheritance";
const CONFIGURATION = "configuration";

export const CONFIGURATION_QUALITY_RULES: ConfigurationRule[] = [
  createConfigurationRule(g001LooseTypeScriptStrictMode),
  createConfigurationRule(g002TypeScriptAllowJsIsEnabled),
  createConfigurationRule(g003SkipLibCheckDisabled),
  createConfigurationRule(g004MissingTsconfigForTypeScriptProject),
  createConfigurationRule(g005NextJsReactStrictModeDisabled),
  createConfigurationRule(g006InvalidJSONConfiguration),
  createConfigurationRule(g007PackageValidationScriptsMissing),
  createConfigurationRule(g008WildcardOrLatestDependencyVersion),
  createConfigurationRule(g009PackageNameMissing),
  g013MonorepoWorkspaceTsconfigInheritance,
];

export const configurationRules: QualityRule[] = CONFIGURATION_QUALITY_RULES;

export {
  createConfigurationRuleContext,
  isConfigurationFilePath,
  normalizeConfigurationRuleContext,
};

export type { ConfigurationRuleContext } from "./configuration-rule-helpers";

export function getConfigurationRules(): QualityRule[] {
  return [...configurationRules];
}

export function getConfigurationRuleById(ruleId: string): QualityRule | undefined {
  return configurationRules.find((rule) => rule.id === ruleId);
}

export function requireConfigurationRuleById(ruleId: string): QualityRule {
  const rule = getConfigurationRuleById(ruleId);

  if (!rule) {
    throw new Error(`Unknown configuration rule id: ${ruleId}`);
  }

  return rule;
}

export function hasConfigurationRule(ruleId: string): boolean {
  return Boolean(getConfigurationRuleById(ruleId));
}

export function runConfigurationRules(
  input: Partial<ConfigurationRuleContext> = {},
): Finding[] {
  const context = normalizeConfigurationRuleContext(input);
  const enabled = new Set(context.enabledRuleIds ?? []);
  const disabled = new Set(context.disabledRuleIds ?? []);

  const findings = CONFIGURATION_QUALITY_RULES.flatMap((rule) => {
    if (disabled.has(rule.id)) return [];
    if (enabled.size > 0 && !enabled.has(rule.id)) return [];
    return rule.run(context)
      .map((finding) => applyFindingQualityGate(finding, {
        ruleId: rule.id,
        ruleName: rule.name,
        category: CONFIGURATION,
        maturity: rule.maturity,
      }).finding)
      .filter((finding): finding is Finding => Boolean(finding));
  });

  return dedupeFindings(findings).filter((finding) => {
    if (disabled.has(finding.ruleId)) return false;
    if (enabled.size > 0 && !enabled.has(finding.ruleId)) return false;
    return true;
  });
}

export function detectConfigurationQualityFindings(
  input: Partial<ConfigurationRuleContext> = {},
): Finding[] {
  return runConfigurationRules(input);
}

export type ConfigurationRuleSummary = {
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

export function getConfigurationRuleSummary(input: { findings?: Finding[] } = {}): ConfigurationRuleSummary {
  const findings = input.findings ?? [];

  return {
    totalRules: configurationRules.length,
    enabledRules: configurationRules.length,
    disabledRules: 0,
    findingsProduced: findings.length,
    criticalFindings: findings.filter((finding) => finding.severity === "critical").length,
    warningFindings: findings.filter((finding) => finding.severity === "warning").length,
    infoFindings: findings.filter((finding) => finding.severity === "info").length,
    ruleIds: configurationRules.map((rule) => rule.id),
    categories: [CONFIGURATION],
  };
}

export function assertConfigurationRulesAreValid(
  rules: QualityRule[] = configurationRules,
): void {
  const seenIds = new Set<string>();

  for (const rule of rules) {
    if (!rule.id.trim()) {
      throw new Error("Configuration rule is missing an id.");
    }

    if (seenIds.has(rule.id)) {
      throw new Error(`Duplicate configuration rule id: ${rule.id}`);
    }

    seenIds.add(rule.id);

    if (rule.category !== CONFIGURATION) {
      throw new Error(
        `Configuration rule ${rule.id} must use category "configuration", got "${rule.category}".`,
      );
    }

    if (!rule.name.trim()) {
      throw new Error(`Configuration rule ${rule.id} is missing a name.`);
    }

    if (typeof rule.detect !== "function") {
      throw new Error(`Configuration rule ${rule.id} is missing detect().`);
    }

    if (typeof rule.requiresAst !== "boolean") {
      throw new Error(`Configuration rule ${rule.id} requiresAst must be boolean.`);
    }

    if (typeof rule.supportsSingleFile !== "boolean") {
      throw new Error(`Configuration rule ${rule.id} supportsSingleFile must be boolean.`);
    }

    if (typeof rule.supportsCrossFile !== "boolean") {
      throw new Error(`Configuration rule ${rule.id} supportsCrossFile must be boolean.`);
    }

    if (!rule.docs.whyItMatters.trim()) {
      throw new Error(`Configuration rule ${rule.id} is missing docs.whyItMatters.`);
    }

    if (!rule.docs.goodPattern.trim()) {
      throw new Error(`Configuration rule ${rule.id} is missing docs.goodPattern.`);
    }

    if (!rule.docs.badPattern.trim()) {
      throw new Error(`Configuration rule ${rule.id} is missing docs.badPattern.`);
    }
  }
}

// assertConfigurationRulesAreValid(configurationRules); // disabled: no top-level validation during import
