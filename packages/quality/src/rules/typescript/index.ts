import type { Finding } from "../../findings/finding.types";
import type { QualityRule } from "../core/rule.types";
import { runRules, type RunRulesInput } from "../core/run-rules";
import { e001ExplicitAny } from "./e001-explicit-any";
import { e002UnknownWithoutNarrowing } from "./e002-unknown-without-narrowing";
import { e003TypeAssertionWithoutValidation } from "./e003-type-assertion-without-validation";
import { e004ApiResponseWithoutTypes } from "./e004-api-response-without-type";
import { e005DuplicateInlineTypeShapes } from "./e005-duplicate-inline-type-shapes";
import { e006StrictModeDisabled } from "./e006-strict-mode-disabled";
import { e007NoImplicitAnyDisabled } from "./e007-no-implicit-any-disabled";
import { e008StrictNullChecksDisabled } from "./e008-strict-null-checks-disabled";
import { e009ExcessiveOptionalChaining } from "./e009-excessive-optional-chaining";
import { e010NonNullAssertion } from "./e010-non-null-assertion";
import { e011TypeOnlyImportNotUsed } from "./e011-type-only-import-not-used";
import { e012UnsafeGenericFallback } from "./e012-unsafe-generic-fallback";
import { e013PublicFunctionMissingTypes } from "./e013-public-function-missing-types";
import { e014SuppressedTypescriptErrors } from "./e014-suppressed-typescript-errors";
import { e015TsIgnoreWithoutReason } from "./e015-ts-ignore-without-reason";
import { e016TypesMixedIntoImplementations } from "./e016-types-mixed-into-implementation";
import { e017BroadRecordTypes } from "./e017-broad-record-types";
import { e018WeakUnionModelling } from "./e018-weak-union-modeling";

export const typescriptRules: QualityRule[] = [
  e001ExplicitAny,
  e002UnknownWithoutNarrowing,
  e003TypeAssertionWithoutValidation,
  e004ApiResponseWithoutTypes,
  e005DuplicateInlineTypeShapes,
  e006StrictModeDisabled,
  e007NoImplicitAnyDisabled,
  e008StrictNullChecksDisabled,
  e009ExcessiveOptionalChaining,
  e010NonNullAssertion,
  e011TypeOnlyImportNotUsed,
  e012UnsafeGenericFallback,
  e013PublicFunctionMissingTypes,
  e014SuppressedTypescriptErrors,
  e015TsIgnoreWithoutReason,
  e016TypesMixedIntoImplementations,
  e017BroadRecordTypes,
  e018WeakUnionModelling,
];

export {
  e001ExplicitAny,
  e002UnknownWithoutNarrowing,
  e003TypeAssertionWithoutValidation,
  e004ApiResponseWithoutTypes,
  e005DuplicateInlineTypeShapes,
  e006StrictModeDisabled,
  e007NoImplicitAnyDisabled,
  e008StrictNullChecksDisabled,
  e009ExcessiveOptionalChaining,
  e010NonNullAssertion,
  e011TypeOnlyImportNotUsed,
  e012UnsafeGenericFallback,
  e013PublicFunctionMissingTypes,
  e014SuppressedTypescriptErrors,
  e015TsIgnoreWithoutReason,
  e016TypesMixedIntoImplementations,
  e017BroadRecordTypes,
  e018WeakUnionModelling,
};

export function getTypescriptRules(): QualityRule[] {
  return [...typescriptRules];
}

export type TypescriptRuleContext = Omit<RunRulesInput, "rules">;

/**
 * Runs the E-rule catalog through the shared rule executor. Every other rule
 * category exposes an equivalent entry point, so callers do not need to know
 * how a category assembles its rules.
 */
export function runTypescriptRules(
  input: TypescriptRuleContext = {},
): Finding[] {
  return runRules({ ...input, rules: typescriptRules }).findings;
}

export function getTypescriptRuleById(ruleId: string): QualityRule | undefined {
  return typescriptRules.find((rule) => rule.id === ruleId);
}

export function requireTypescriptRuleById(ruleId: string): QualityRule {
  const rule = getTypescriptRuleById(ruleId);

  if (!rule) {
    throw new Error(`Unknown TypeScript rule id: ${ruleId}`);
  }

  return rule;
}

export function assertTypescriptRulesAreValid(
  rules: QualityRule[] = typescriptRules,
): void {
  const seenIds = new Set<string>();

  for (const rule of rules) {
    if (!rule.id.trim()) {
      throw new Error("TypeScript rule is missing an id.");
    }

    if (seenIds.has(rule.id)) {
      throw new Error(`Duplicate TypeScript rule id: ${rule.id}`);
    }

    seenIds.add(rule.id);

    if (!/^E-\d{3}$/.test(rule.id)) {
      throw new Error(
        `TypeScript rule ${rule.id} must follow the E-001 id pattern.`,
      );
    }

    if (rule.category !== "typescript") {
      throw new Error(
        `TypeScript rule ${rule.id} must use category "typescript", got "${rule.category}".`,
      );
    }

    if (!rule.name.trim()) {
      throw new Error(`TypeScript rule ${rule.id} is missing a name.`);
    }

    if (typeof rule.detect !== "function") {
      throw new Error(`TypeScript rule ${rule.id} is missing detect().`);
    }

    if (typeof rule.requiresAst !== "boolean") {
      throw new Error(`TypeScript rule ${rule.id} requiresAst must be boolean.`);
    }

    if (typeof rule.supportsSingleFile !== "boolean") {
      throw new Error(
        `TypeScript rule ${rule.id} supportsSingleFile must be boolean.`,
      );
    }

    if (typeof rule.supportsCrossFile !== "boolean") {
      throw new Error(
        `TypeScript rule ${rule.id} supportsCrossFile must be boolean.`,
      );
    }

    if (!rule.docs.whyItMatters.trim()) {
      throw new Error(
        `TypeScript rule ${rule.id} is missing docs.whyItMatters.`,
      );
    }

    if (!rule.docs.goodPattern.trim()) {
      throw new Error(`TypeScript rule ${rule.id} is missing docs.goodPattern.`);
    }

    if (!rule.docs.badPattern.trim()) {
      throw new Error(`TypeScript rule ${rule.id} is missing docs.badPattern.`);
    }
  }
}

// assertTypescriptRulesAreValid(typescriptRules); // disabled: no top-level validation during import
