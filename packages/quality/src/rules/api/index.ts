import type { QualityRule } from "../core/rule.types";
import { d001FetchWithoutErrorHandling } from "./d001-fetch-without-error-handling";
import { d002FetchWithoutStatusCheck } from "./d002-fetch-without-status-check";
import { d003ApiResponseNotNormalized } from "./d003-api-response-not-normalized";
import { d004BusinessLogicInRouteHandler } from "./d004-business-logic-in-route-handler";
import { d005RouteHandlerTooManyJobs } from "./d005-route-handler-too-many-jobs";
import { d006RawInputWithoutValidationBoundary } from "./d006-raw-input-without-validation-boundary";
import { d007MissingSchemaValidation } from "./d007-missing-schema-validation";
import { d008DatabaseCallInsideUi } from "./d008-database-call-inside-ui";
import { d009InconsistentApiResponseShape } from "./d009-inconsistent-api-response-shape";
import { d010ExternalRequestWithoutTimeout } from "./d010-external-request-without-timeout";
import { d011UnclearMutationMethodHandling } from "./d011-unclear-mutation-method-handling";
import { d012RepeatedApiClientLogic } from "./d012-repeated-api-client-logic";
import { d013DuplicatedDataTransformation } from "./d013-duplicated-data-transformation";
import { d014InconsistentApiErrorHandling } from "./d014-inconsistent-api-error-handling";
import { d015UnclearApiResult } from "./d015-unclear-api-result";

export const apiRules: QualityRule[] = [
  d001FetchWithoutErrorHandling,
  d002FetchWithoutStatusCheck,
  d003ApiResponseNotNormalized,
  d004BusinessLogicInRouteHandler,
  d005RouteHandlerTooManyJobs,
  d006RawInputWithoutValidationBoundary,
  d007MissingSchemaValidation,
  d008DatabaseCallInsideUi,
  d009InconsistentApiResponseShape,
  d010ExternalRequestWithoutTimeout,
  d011UnclearMutationMethodHandling,
  d012RepeatedApiClientLogic,
  d013DuplicatedDataTransformation,
  d014InconsistentApiErrorHandling,
  d015UnclearApiResult,
];

export {
  d001FetchWithoutErrorHandling,
  d002FetchWithoutStatusCheck,
  d003ApiResponseNotNormalized,
  d004BusinessLogicInRouteHandler,
  d005RouteHandlerTooManyJobs,
  d006RawInputWithoutValidationBoundary,
  d007MissingSchemaValidation,
  d008DatabaseCallInsideUi,
  d009InconsistentApiResponseShape,
  d010ExternalRequestWithoutTimeout,
  d011UnclearMutationMethodHandling,
  d012RepeatedApiClientLogic,
  d013DuplicatedDataTransformation,
  d014InconsistentApiErrorHandling,
  d015UnclearApiResult,
};

export function getApiRules(): QualityRule[] {
  return [...apiRules];
}

export function getApiRuleById(ruleId: string): QualityRule | undefined {
  return apiRules.find((rule) => rule.id === ruleId);
}

export function assertApiRulesAreValid(rules: QualityRule[] = apiRules): void {
  const seenIds = new Set<string>();

  for (const rule of rules) {
    if (!rule.id.trim()) {
      throw new Error("API quality rule is missing an id.");
    }

    if (seenIds.has(rule.id)) {
      throw new Error(`Duplicate API quality rule id: ${rule.id}`);
    }

    seenIds.add(rule.id);

    if (rule.category !== "api") {
      throw new Error(
        `API quality rule ${rule.id} must use category "api", got "${rule.category}".`,
      );
    }

    if (!rule.name.trim()) {
      throw new Error(`API quality rule ${rule.id} is missing a name.`);
    }

    if (typeof rule.detect !== "function") {
      throw new Error(`API quality rule ${rule.id} is missing detect().`);
    }

    if (!rule.docs.whyItMatters.trim()) {
      throw new Error(`API quality rule ${rule.id} is missing docs.whyItMatters.`);
    }

    if (!rule.docs.goodPattern.trim()) {
      throw new Error(`API quality rule ${rule.id} is missing docs.goodPattern.`);
    }

    if (!rule.docs.badPattern.trim()) {
      throw new Error(`API quality rule ${rule.id} is missing docs.badPattern.`);
    }
  }
}

// assertApiRulesAreValid(apiRules); // disabled: no top-level validation during import
