import type { QualityRule } from "../core/rule.types";
import {
  fromLegacySeverity,
  isFindingImpact,
  isFindingScope,
  toLegacySeverity,
  type FindingImpact,
  type FindingScope,
} from "../../classification";

import { structureRules } from "../structure";
import { componentRules, uiRules } from "../ui";
import { stateRules } from "../state";
import { apiRules } from "../api";
import { typescriptRules } from "../typescript";
import { codeQualityRules } from "../code-quality";
import { configurationRules } from "../configuration";
import { crossFileRules } from "../cross-file";
import { maintainabilityRules } from "../maintainability";
import { performanceRules } from "../performance";
import { testingRules } from "../testing";

export function getDefaultQualityRules(): QualityRule[] {
  return [
    ...structureRules,
    ...componentRules,
    ...uiRules,
    ...stateRules,
    ...apiRules,
    ...typescriptRules,
    ...codeQualityRules,
    ...configurationRules,
    ...crossFileRules,
    ...maintainabilityRules,
    ...performanceRules,
    ...testingRules,
  ].map(withClassificationDefaults);
}

export function assertDefaultQualityRulesAreValid(
  rules: QualityRule[] = getDefaultQualityRules(),
): void {
  const seenIds = new Set<string>();

  for (const rule of rules) {
    if (!rule.id?.trim()) throw new Error("Quality rule is missing an id.");

    if (seenIds.has(rule.id)) {
      throw new Error(`Duplicate quality rule id: ${rule.id}`);
    }

    seenIds.add(rule.id);

    if (!rule.name?.trim()) throw new Error(`Quality rule ${rule.id} is missing a name.`);
    if (!rule.category?.trim()) throw new Error(`Quality rule ${rule.id} is missing a category.`);

    if (!isFindingImpact(rule.defaultImpact)) {
      throw new Error(`Quality rule ${rule.id} has invalid defaultImpact.`);
    }

    if (!isFindingScope(rule.defaultScope)) {
      throw new Error(`Quality rule ${rule.id} has invalid defaultScope.`);
    }

    if (!["critical", "warning", "info"].includes(rule.defaultSeverity)) {
      throw new Error(`Quality rule ${rule.id} has invalid defaultSeverity.`);
    }

    if (rule.defaultSeverity !== toLegacySeverity(rule.defaultImpact)) {
      throw new Error(`Quality rule ${rule.id} defaultSeverity does not match defaultImpact.`);
    }

    if (!["confirmed", "likely", "possible"].includes(rule.defaultConfidence)) {
      throw new Error(`Quality rule ${rule.id} has invalid defaultConfidence.`);
    }

    if (!["stable", "heuristic", "experimental"].includes(rule.maturity)) {
      throw new Error(`Quality rule ${rule.id} has invalid maturity.`);
    }

    if (typeof rule.requiresAst !== "boolean") {
      throw new Error(`Quality rule ${rule.id} requiresAst must be boolean.`);
    }

    if (typeof rule.supportsSingleFile !== "boolean") {
      throw new Error(`Quality rule ${rule.id} supportsSingleFile must be boolean.`);
    }

    if (typeof rule.supportsCrossFile !== "boolean") {
      throw new Error(`Quality rule ${rule.id} supportsCrossFile must be boolean.`);
    }

    if (typeof rule.detect !== "function") {
      throw new Error(`Quality rule ${rule.id} is missing detect().`);
    }

    if (!rule.docs?.whyItMatters?.trim()) {
      throw new Error(`Quality rule ${rule.id} is missing docs.whyItMatters.`);
    }

    if (!rule.docs?.goodPattern?.trim()) {
      throw new Error(`Quality rule ${rule.id} is missing docs.goodPattern.`);
    }
  }
}

function withClassificationDefaults(rule: QualityRule): QualityRule {
  const defaultImpact = rule.defaultImpact ?? inferDefaultImpact(rule);
  const defaultScope = rule.defaultScope ?? inferDefaultScope(rule);

  return {
    ...rule,
    defaultImpact,
    defaultScope,
    defaultSeverity: toLegacySeverity(defaultImpact),
  };
}

function inferDefaultImpact(rule: QualityRule): FindingImpact {
  switch (rule.id) {
    case "A-001":
    case "A-007":
    case "A-011":
    case "A-013":
    case "A-015":
    case "B-004":
    case "B-005":
    case "B-006":
    case "B-009":
    case "B-010":
    case "B-016":
    case "B-018":
      return "low";

    case "A-002":
      return "low";

    case "B-001":
    case "B-002":
      return "medium";

    case "B-012":
    case "B-013":
    case "C-004":
    case "D-006":
    case "D-008":
    case "X-006":
    case "X-901":
      return "high";

    default:
      return rule.defaultSeverity === "critical"
        ? "high"
        : fromLegacySeverity(rule.defaultSeverity);
  }
}

function inferDefaultScope(rule: QualityRule): FindingScope {
  if (rule.id.startsWith("X-")) return "cross-file";
  if (rule.category === "structure" || rule.category === "configuration") return "project";
  if (rule.category === "testing" && rule.supportsSingleFile === false) return "project";
  if (rule.supportsCrossFile && !rule.supportsSingleFile) return "project";
  if (rule.category === "ui" || rule.category === "state") return "component";
  if (rule.category === "api") return "component";
  if (rule.category === "maintainability" || rule.category === "performance") return "component";
  return "local";
}
