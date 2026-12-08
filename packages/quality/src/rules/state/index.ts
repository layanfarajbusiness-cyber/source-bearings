import type { QualityRule } from "../core/rule.types";
import { c001PropDrilling } from "./c001-prop-drilling";
import { c002DuplicateState } from "./c002-duplicate-state";
import { c003DerivedStateStored } from "./c003-derived-state-stored";
import { c004DirectStateMutation } from "./c004-direct-state-mutation";
import { c005GlobalStoreForLocalData } from "./c005-global-store-for-local-data";
import { c006LocalStateForSharedData } from "./c006-local-state-for-shared-data";
import { c007StateUpdateAfterUnmount } from "./c007-state-update-after-unmount";
import { c008MultipleSourcesOfTruth } from "./c008-multiple-sources-of-truth";
import { c009UnclearStateNaming } from "./c009-unclear-state-naming";
import { c010ComplexStateWithoutReducer } from "./c010-complex-state-without-reducer";
import { c011TooManyUseStateCalls } from "./c011-too-many-usestate-calls";
import { c012ScatteredStateResetLogic } from "./c012-scattered-state-reset-logic";

export const stateRules: QualityRule[] = [
  c001PropDrilling,
  c002DuplicateState,
  c003DerivedStateStored,
  c004DirectStateMutation,
  c005GlobalStoreForLocalData,
  c006LocalStateForSharedData,
  c007StateUpdateAfterUnmount,
  c008MultipleSourcesOfTruth,
  c009UnclearStateNaming,
  c010ComplexStateWithoutReducer,
  c011TooManyUseStateCalls,
  c012ScatteredStateResetLogic,
];

export {
  c001PropDrilling,
  c002DuplicateState,
  c003DerivedStateStored,
  c004DirectStateMutation,
  c005GlobalStoreForLocalData,
  c006LocalStateForSharedData,
  c007StateUpdateAfterUnmount,
  c008MultipleSourcesOfTruth,
  c009UnclearStateNaming,
  c010ComplexStateWithoutReducer,
  c011TooManyUseStateCalls,
  c012ScatteredStateResetLogic,
};

export function getStateRules(): QualityRule[] {
  return [...stateRules];
}

export function getStateRuleById(ruleId: string): QualityRule | undefined {
  return stateRules.find((rule) => rule.id === ruleId);
}

export function assertStateRulesAreValid(
  rules: QualityRule[] = stateRules,
): void {
  const seenIds = new Set<string>();

  for (const rule of rules) {
    if (!rule.id.trim()) {
      throw new Error("State rule is missing an id.");
    }

    if (seenIds.has(rule.id)) {
      throw new Error(`Duplicate state rule id: ${rule.id}`);
    }

    seenIds.add(rule.id);

    if (rule.category !== "state") {
      throw new Error(
        `State rule ${rule.id} must use category "state", got "${rule.category}".`,
      );
    }

    if (!rule.name.trim()) {
      throw new Error(`State rule ${rule.id} is missing a name.`);
    }

    if (typeof rule.detect !== "function") {
      throw new Error(`State rule ${rule.id} is missing detect().`);
    }

    if (!rule.docs.whyItMatters.trim()) {
      throw new Error(`State rule ${rule.id} is missing docs.whyItMatters.`);
    }

    if (!rule.docs.goodPattern.trim()) {
      throw new Error(`State rule ${rule.id} is missing docs.goodPattern.`);
    }

    if (!rule.docs.badPattern.trim()) {
      throw new Error(`State rule ${rule.id} is missing docs.badPattern.`);
    }
  }
}

// assertStateRulesAreValid(stateRules); // disabled: no top-level validation during import
