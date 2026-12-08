import type { Finding } from "../../findings/finding.types";
import type { QualityRule } from "../core/rule.types";
import { applyFindingQualityGate } from "../shared/finding-quality-gate";


import { p001ClientComponentFetchesDataInEffect } from "./p001-client-component-fetches-data-in-effect";
import { p002SequentialAwaitsCouldRunInParallel } from "./p002-sequential-awaits-could-run-in-parallel";
import { p003UnboundedListRendering } from "./p003-unbounded-list-rendering";
import { p004ArrayIndexUsedAsReactKey } from "./p004-array-index-used-as-react-key";
import { p005HeavyComputationInsideRender } from "./p005-heavy-computation-inside-render";
import { p006InlineObjectOrFunctionPropsInLargeList } from "./p006-inline-object-or-function-props-in-large-list";
import { p007ImageTagMissesFrameworkOptimization } from "./p007-image-tag-misses-framework-optimization";
import { p008HeavyClientImportCouldBeDynamic } from "./p008-heavy-client-import-could-be-dynamic";
import { p009ServerFetchLacksCacheStrategy } from "./p009-server-fetch-lacks-cache-strategy";
import { p010RepeatedDateOrIntlAllocationInRender } from "./p010-repeated-date-or-intl-allocation-in-render";
import { p011RepeatedJSONParsingInRender } from "./p011-repeated-json-parsing-in-render";
import { p901HeavyLocalUIComponentsShouldBeDynamicallyImported } from "./p901-heavy-local-ui-components-should-be-dynamically-imported";

import {
  createPerformanceRule,
  createPerformanceRuleContext,
  dedupeFindings,
  normalizePerformanceRuleContext,
  isPerformanceSourcePath,
  type PerformanceRule,
  type PerformanceRuleContext,
} from "./performance-rule-helpers";
const PERFORMANCE_TEXT = "performance";

export const performanceRules: PerformanceRule[] = [
  createPerformanceRule(p001ClientComponentFetchesDataInEffect),
  createPerformanceRule(p002SequentialAwaitsCouldRunInParallel),
  createPerformanceRule(p003UnboundedListRendering),
  createPerformanceRule(p004ArrayIndexUsedAsReactKey),
  createPerformanceRule(p005HeavyComputationInsideRender),
  createPerformanceRule(p006InlineObjectOrFunctionPropsInLargeList),
  createPerformanceRule(p007ImageTagMissesFrameworkOptimization),
  createPerformanceRule(p008HeavyClientImportCouldBeDynamic),
  createPerformanceRule(p009ServerFetchLacksCacheStrategy),
  createPerformanceRule(p010RepeatedDateOrIntlAllocationInRender),
  createPerformanceRule(p011RepeatedJSONParsingInRender),
  createPerformanceRule(p901HeavyLocalUIComponentsShouldBeDynamicallyImported),
];

export const PERFORMANCE_QUALITY_RULES: QualityRule[] = performanceRules;

export {
  createPerformanceRuleContext,
  normalizePerformanceRuleContext,
  isPerformanceSourcePath,
};

export type { PerformanceRuleContext } from "./performance-rule-helpers";

export function getPerformanceRules(): QualityRule[] {
  return [...performanceRules];
}

export function getPerformanceRuleById(ruleId: string): QualityRule | undefined {
  return performanceRules.find((rule) => rule.id === ruleId);
}

export function hasPerformanceRule(ruleId: string): boolean {
  return Boolean(getPerformanceRuleById(ruleId));
}

export function runPerformanceRules(
  input: Partial<PerformanceRuleContext> = {},
): Finding[] {
  const context = normalizePerformanceRuleContext(input);
  const enabled = new Set(context.enabledRuleIds ?? []);
  const disabled = new Set(context.disabledRuleIds ?? []);

  const findings = performanceRules.flatMap((rule) => {
    if (disabled.has(rule.id)) return [];
    if (enabled.size > 0 && !enabled.has(rule.id)) return [];
    return rule.run(context)
      .map((finding) =>
        applyFindingQualityGate(finding, {
          ruleId: rule.id,
          ruleName: rule.name,
          category: PERFORMANCE_TEXT,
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

export function detectPerformanceFindings(
  input: Partial<PerformanceRuleContext> = {},
): Finding[] {
  return runPerformanceRules(input);
}

export type PerformanceRuleSummary = {
  count: number;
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

export function getPerformanceRuleSummary(
  input: { findings?: Finding[] } | Finding[] = {},
): PerformanceRuleSummary {
  const findings = Array.isArray(input) ? input : input.findings ?? [];

  return {
    count: performanceRules.length,
    totalRules: performanceRules.length,
    enabledRules: performanceRules.length,
    disabledRules: 0,
    findingsProduced: findings.length,
    criticalFindings: findings.filter((finding) => finding.severity === "critical")
      .length,
    warningFindings: findings.filter((finding) => finding.severity === "warning")
      .length,
    infoFindings: findings.filter((finding) => finding.severity === "info").length,
    ruleIds: performanceRules.map((rule) => rule.id),
    categories: [PERFORMANCE_TEXT],
  };
}

export function assertPerformanceRulesAreValid(
  rules: QualityRule[] = performanceRules,
): void {
  const seenIds = new Set<string>();

  for (const rule of rules) {
    if (!rule.id.trim()) {
      throw new Error("Performance rule is missing an id.");
    }

    if (seenIds.has(rule.id)) {
      throw new Error(`Duplicate performance rule id: ${rule.id}`);
    }

    seenIds.add(rule.id);

    if (rule.category !== PERFORMANCE_TEXT) {
      throw new Error(
        `Performance rule ${rule.id} must use category "performance", got "${rule.category}".`,
      );
    }

    if (!rule.name.trim()) {
      throw new Error(`Performance rule ${rule.id} is missing a name.`);
    }

    if (typeof rule.detect !== "function") {
      throw new Error(`Performance rule ${rule.id} is missing detect().`);
    }

    if (!rule.docs.whyItMatters.trim()) {
      throw new Error(
        `Performance rule ${rule.id} is missing docs.whyItMatters.`,
      );
    }

    if (!rule.docs.goodPattern.trim()) {
      throw new Error(`Performance rule ${rule.id} is missing docs.goodPattern.`);
    }

    if (!rule.docs.badPattern.trim()) {
      throw new Error(`Performance rule ${rule.id} is missing docs.badPattern.`);
    }
  }
}

// assertPerformanceRulesAreValid(performanceRules); // disabled: no top-level validation during import
