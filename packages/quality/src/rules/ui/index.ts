import type { QualityRule } from "../core/rule.types";
import { b001OversizedComponents } from "./b001-oversized-component";
import { b002DirectApiCallInComponents } from "./b002-direct-api-call-in-component";
import { b003ComplexJsxLogic } from "./b003-complex-jsx-logic";
import { b004HardcodedUserFacingString } from "./b004-hardcoded-user-facing-strings";
import { b005HardcodedColors } from "./b005-hardcoded-colors";
import { b006ExcessiveInlineStyles } from "./b006-excessive-inline-styles";
import { b007MissingLoadingState } from "./b007-missing-loading-state";
import { b008MissingErrorState } from "./b008-missing-error-state";
import { b009TooManyVisualSections } from "./b009-too-many-visual-sections";
import { b010InconsistentExportStyle } from "./b010-inconsistent-export-style";
import { b011UnnecessaryClientComponent } from "./b011-unnecessary-client-component";
import { b012ServerCodeInClientComponent } from "./b012-server-code-in-client-component";
import { b013BrowserCodeInServerComponent } from "./b013-browser-code-in-server-component";
import { b014RepeatedJsxBlocks } from "./b014-repeated-jsx-blocks";
import { b015AccessibilityRiskElements } from "./b015-accessibility-risk-elements";
import { b016UnclearComponentNaming } from "./b016-unclear-component-naming";
import { b017LayoutAndBusinessBehaviorMixed } from "./b017-layout-and-business-behavior-mixed";
import { b018RepeatedPropPatterns } from "./b018-repeated-prop-patterns";

export const componentRules: QualityRule[] = [
  b001OversizedComponents,
  b002DirectApiCallInComponents,
  b003ComplexJsxLogic,
  b004HardcodedUserFacingString,
  b005HardcodedColors,
  b006ExcessiveInlineStyles,
  b007MissingLoadingState,
  b008MissingErrorState,
  b009TooManyVisualSections,
  b010InconsistentExportStyle,
  b011UnnecessaryClientComponent,
  b012ServerCodeInClientComponent,
  b013BrowserCodeInServerComponent,
  b014RepeatedJsxBlocks,
  b015AccessibilityRiskElements,
  b016UnclearComponentNaming,
  b017LayoutAndBusinessBehaviorMixed,
  b018RepeatedPropPatterns,
];

export {
  b001OversizedComponents,
  b002DirectApiCallInComponents,
  b003ComplexJsxLogic,
  b004HardcodedUserFacingString,
  b005HardcodedColors,
  b006ExcessiveInlineStyles,
  b007MissingLoadingState,
  b008MissingErrorState,
  b009TooManyVisualSections,
  b010InconsistentExportStyle,
  b011UnnecessaryClientComponent,
  b012ServerCodeInClientComponent,
  b013BrowserCodeInServerComponent,
  b014RepeatedJsxBlocks,
  b015AccessibilityRiskElements,
  b016UnclearComponentNaming,
  b017LayoutAndBusinessBehaviorMixed,
  b018RepeatedPropPatterns,
};

export function getComponentRules(): QualityRule[] {
  return [...componentRules];
}

export function getComponentRuleById(ruleId: string): QualityRule | undefined {
  return componentRules.find((rule) => rule.id === ruleId);
}

export function requireComponentRuleById(ruleId: string): QualityRule {
  const rule = getComponentRuleById(ruleId);

  if (!rule) {
    throw new Error(`Unknown component rule id: ${ruleId}`);
  }

  return rule;
}

export function assertComponentRulesAreValid(
  rules: QualityRule[] = componentRules,
): void {
  const seenIds = new Set<string>();

  for (const rule of rules) {
    if (!rule.id.trim()) {
      throw new Error("Component rule is missing an id.");
    }

    if (seenIds.has(rule.id)) {
      throw new Error(`Duplicate component rule id: ${rule.id}`);
    }

    seenIds.add(rule.id);

    if (!/^B-\d{3}$/.test(rule.id)) {
      throw new Error(
        `Component rule ${rule.id} must follow the B-001 id pattern.`,
      );
    }

    if (rule.category !== "ui") {
      throw new Error(
        `Component rule ${rule.id} must use category "components", got "${rule.category}".`,
      );
    }

    if (!rule.name.trim()) {
      throw new Error(`Component rule ${rule.id} is missing a name.`);
    }

    if (typeof rule.detect !== "function") {
      throw new Error(`Component rule ${rule.id} is missing detect().`);
    }

    if (typeof rule.requiresAst !== "boolean") {
      throw new Error(`Component rule ${rule.id} requiresAst must be boolean.`);
    }

    if (typeof rule.supportsSingleFile !== "boolean") {
      throw new Error(
        `Component rule ${rule.id} supportsSingleFile must be boolean.`,
      );
    }

    if (typeof rule.supportsCrossFile !== "boolean") {
      throw new Error(
        `Component rule ${rule.id} supportsCrossFile must be boolean.`,
      );
    }

    if (!rule.docs.whyItMatters.trim()) {
      throw new Error(
        `Component rule ${rule.id} is missing docs.whyItMatters.`,
      );
    }

    if (!rule.docs.goodPattern.trim()) {
      throw new Error(`Component rule ${rule.id} is missing docs.goodPattern.`);
    }

    if (!rule.docs.badPattern.trim()) {
      throw new Error(`Component rule ${rule.id} is missing docs.badPattern.`);
    }
  }
}

// assertComponentRulesAreValid(componentRules); // disabled: no top-level validation during import

// U-rule legacy compatibility exports — generated during atomic migration.
import type { Finding } from "../../findings/finding.types";
import {
  createUiRule,
  createUiRuleContext,
  dedupeFindings,
  isUiSourcePath,
  normalizeUiRuleContext,
  type UiQualityRule,
  type UiRuleContext,
} from "./u-rule-helpers";
import { u001ButtonIsMissingAccessibleLabel } from "./u001-button-is-missing-accessible-label";
import { u002ImageIsMissingAltText } from "./u002-image-is-missing-alt-text";
import { u003AnchorIsMissingHref } from "./u003-anchor-is-missing-href";
import { u004ClickableDivShouldBeSemanticButton } from "./u004-clickable-div-should-be-semantic-button";
import { u005InputIsMissingAccessibleLabel } from "./u005-input-is-missing-accessible-label";
import { u006FormButtonIsMissingExplicitType } from "./u006-form-button-is-missing-explicit-type";
import { u007HeadingHierarchyIsUnclear } from "./u007-heading-hierarchy-is-unclear";
import { u008FixedPixelLayoutHarmsResponsiveness } from "./u008-fixed-pixel-layout-harms-responsiveness";
import { u009HardcodedColorStyleBypassesDesignTokens } from "./u009-hardcoded-color-style-bypasses-design-tokens";
import { u010ExcessiveInlineStyleObject } from "./u010-excessive-inline-style-object";
import { u011RepeatedClassNameStringShouldBeExtracted } from "./u011-repeated-class-name-string-should-be-extracted";
import { u012JSXStructureIsDeeplyNested } from "./u012-jsx-structure-is-deeply-nested";
import { u013ComponentContainsTooManyJSXElements } from "./u013-component-contains-too-many-jsx-elements";
import { u014AsyncUIIsMissingLoadingOrEmptyState } from "./u014-async-ui-is-missing-loading-or-empty-state";
import { u015DataLoadingUIIsMissingErrorHandling } from "./u015-data-loading-ui-is-missing-error-handling";
import { u016MappedJSXElementIsMissingKey } from "./u016-mapped-jsx-element-is-missing-key";

const uiRuntimeRules: UiQualityRule[] = [
  createUiRule(u001ButtonIsMissingAccessibleLabel),
  createUiRule(u002ImageIsMissingAltText),
  createUiRule(u003AnchorIsMissingHref),
  createUiRule(u004ClickableDivShouldBeSemanticButton),
  createUiRule(u005InputIsMissingAccessibleLabel),
  createUiRule(u006FormButtonIsMissingExplicitType),
  createUiRule(u007HeadingHierarchyIsUnclear),
  createUiRule(u008FixedPixelLayoutHarmsResponsiveness),
  createUiRule(u009HardcodedColorStyleBypassesDesignTokens),
  createUiRule(u010ExcessiveInlineStyleObject),
  createUiRule(u011RepeatedClassNameStringShouldBeExtracted),
  createUiRule(u012JSXStructureIsDeeplyNested),
  createUiRule(u013ComponentContainsTooManyJSXElements),
  createUiRule(u014AsyncUIIsMissingLoadingOrEmptyState),
  createUiRule(u015DataLoadingUIIsMissingErrorHandling),
  createUiRule(u016MappedJSXElementIsMissingKey),
];

export const UI_QUALITY_RULES: UiQualityRule[] = uiRuntimeRules;
export const uiRules: UiQualityRule[] = uiRuntimeRules;

export {
  createUiRuleContext,
  normalizeUiRuleContext,
  isUiSourcePath,
  u001ButtonIsMissingAccessibleLabel,
  u002ImageIsMissingAltText,
  u003AnchorIsMissingHref,
  u004ClickableDivShouldBeSemanticButton,
  u005InputIsMissingAccessibleLabel,
  u006FormButtonIsMissingExplicitType,
  u007HeadingHierarchyIsUnclear,
  u008FixedPixelLayoutHarmsResponsiveness,
  u009HardcodedColorStyleBypassesDesignTokens,
  u010ExcessiveInlineStyleObject,
  u011RepeatedClassNameStringShouldBeExtracted,
  u012JSXStructureIsDeeplyNested,
  u013ComponentContainsTooManyJSXElements,
  u014AsyncUIIsMissingLoadingOrEmptyState,
  u015DataLoadingUIIsMissingErrorHandling,
  u016MappedJSXElementIsMissingKey,
};

export type { UiRuleContext } from "./u-rule-helpers";

export function getUiRules(): UiQualityRule[] {
  return [...uiRuntimeRules];
}

export function getUiRuleById(ruleId: string): UiQualityRule | undefined {
  return uiRuntimeRules.find((rule) => rule.id === ruleId);
}

export function hasUiRule(ruleId: string): boolean {
  return Boolean(getUiRuleById(ruleId));
}

export function runUiRules(input: Partial<UiRuleContext> = {}): Finding[] {
  const context = normalizeUiRuleContext(input);
  const enabled = new Set(context.enabledRuleIds ?? []);
  const disabled = new Set(context.disabledRuleIds ?? []);

  const findings = uiRuntimeRules.flatMap((rule) => {
    if (disabled.has(rule.id)) return [];
    if (enabled.size > 0 && !enabled.has(rule.id)) return [];
    return rule.run(context);
  });

  return dedupeFindings(findings).filter((finding) => {
    if (disabled.has(finding.ruleId)) return false;
    if (enabled.size > 0 && !enabled.has(finding.ruleId)) return false;
    return true;
  });
}

export function detectUiFindings(input: Partial<UiRuleContext> = {}): Finding[] {
  return runUiRules(input);
}

export type UiRuleSummary = {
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

export function getUiRuleSummary(
  input: { rules?: UiQualityRule[]; findings?: Finding[] } | Finding[] = {},
): UiRuleSummary {
  const rules = Array.isArray(input) ? uiRuntimeRules : input.rules ?? uiRuntimeRules;
  const findings = Array.isArray(input) ? input : input.findings ?? [];

  return {
    count: rules.length,
    totalRules: rules.length,
    enabledRules: rules.length,
    disabledRules: 0,
    findingsProduced: findings.length,
    criticalFindings: findings.filter((finding) => finding.severity === "critical").length,
    warningFindings: findings.filter((finding) => finding.severity === "warning").length,
    infoFindings: findings.filter((finding) => finding.severity === "info").length,
    ruleIds: rules.map((rule) => rule.id),
    categories: ["ui"],
  };
}

export function assertUiRulesAreValid(rules: UiQualityRule[] = uiRuntimeRules): void {
  const seenIds = new Set<string>();

  for (const rule of rules) {
    if (!rule.id.trim()) throw new Error("UI rule is missing an id.");

    if (seenIds.has(rule.id)) {
      throw new Error(`Duplicate UI rule id: ${rule.id}`);
    }

    seenIds.add(rule.id);

    if (!/^U\d{3}$/.test(rule.id)) {
      throw new Error(`UI rule ${rule.id} must follow the U-001 id pattern.`);
    }

    if (rule.category !== "ui") {
      throw new Error(`UI rule ${rule.id} must use category "ui", got "${rule.category}".`);
    }

    if (!rule.name.trim()) throw new Error(`UI rule ${rule.id} is missing a name.`);
    if (typeof rule.detect !== "function") throw new Error(`UI rule ${rule.id} is missing detect().`);
    if (!rule.docs.whyItMatters.trim()) throw new Error(`UI rule ${rule.id} is missing docs.whyItMatters.`);
    if (!rule.docs.goodPattern.trim()) throw new Error(`UI rule ${rule.id} is missing docs.goodPattern.`);
    if (!rule.docs.badPattern.trim()) throw new Error(`UI rule ${rule.id} is missing docs.badPattern.`);
  }
}

// assertUiRulesAreValid(); // disabled: no top-level validation during import
