export type RuleId = string;
export type ImpactArea = string;

import type { Finding } from "../../findings/finding.types";
import {
  isFindingImpact,
  isFindingScope,
  toLegacySeverity,
  type FindingImpact,
  type FindingScope,
} from "../../classification";
import type { ClassifiedFile } from "../../classifier/file-classification.types";
import type { QualityCommandOptions } from "../../command/quality-command-options";
import type { ProjectProfile } from "../../profiler/project-profile.types";

const CONFIGURATION_TEXT_2 = "configuration";
const TYPESCRIPT_TEXT_2 = "typescript";

const MAINTAINABILITY_TEXT = "maintainability";
const CONFIGURATION_TEXT = CONFIGURATION_TEXT_2;
const EXPERIMENTAL_TEXT = "experimental";
const CODEQUALITY_TEXT = "codeQuality";
const PERFORMANCE_TEXT = "performance";
const TYPESCRIPT_TEXT = TYPESCRIPT_TEXT_2;
const STRUCTURE_TEXT = "structure";
const CROSSFILE_TEXT = "crossFile";
const HEURISTIC_TEXT = "heuristic";
const CRITICAL_TEXT = "critical";

export type Severity = "critical" | "warning" | "info";

export type RuleCategory =
  | "structure"
  | "ui"
  | "state"
  | "api"
  | "typescript"
  | "codeQuality"
  | "performance"
  | "maintainability"
  | "testing"
  | "configuration"
  | "crossFile";

export type RuleMaturity = "stable" | "heuristic" | "experimental";

export type RuleConfidence = Finding["confidence"];

export type RuleImpactArea = Finding["impactAreas"][number];

export type RuleLanguage =
  | "typescript"
  | "javascript"
  | "tsx"
  | "jsx"
  | "json"
  | "css"
  | "html"
  | "markdown"
  | "unknown";

export type RuleFileRole =
  | "api_route"
  | "route_handler"
  | "service"
  | "repository"
  | "schema"
  | "ui_component"
  | "page"
  | "state"
  | "hook"
  | "utility"
  | "test"
  | "configuration"
  | "documentation"
  | "asset"
  | string;

export type QualityRule = {
  id: string;
  name: string;
  category: RuleCategory;
  defaultImpact?: FindingImpact;
  defaultScope?: FindingScope;
  /** @deprecated defaultImpact is authoritative. */
  defaultSeverity: Severity;
  defaultConfidence: RuleConfidence;
  maturity: RuleMaturity;
  appliesTo: RuleAppliesTo;
  requiresAst: boolean;
  supportsSingleFile: boolean;
  supportsCrossFile: boolean;
  detect: QualityRuleDetector;
  docs: QualityRuleDocs;
};

export type QualityRuleDetector = (context: RuleContextLike) => Finding[];

export type RuleContextLike = {
  rootPath?: string;
  project?: ProjectProfile;
  files?: ClassifiedFile[];
  classifiedFiles?: ClassifiedFile[];
  parsedFiles?: unknown[];
  options?: Partial<QualityCommandOptions> & {
    filePath?: string;
    category?: RuleCategory | "all";
    includeExperimental?: boolean;
    includeHeuristic?: boolean;
  };
  shared?: RuleSharedContext;
};

export type RuleSharedContext = {
  dependencyGraph?: unknown;
  packageJson?: unknown;
  tsconfig?: unknown;
  ruleCache?: Map<string, unknown>;
};

export type RuleAppliesTo = {
  languages?: RuleLanguage[];
  roles?: RuleFileRole[];
  filePatterns?: string[];
  excludePatterns?: string[];
};

export type QualityRuleDocs = {
  whyItMatters: string;
  goodPattern: string;
  badPattern: string;
};

export type RuleExecutionResult = {
  ruleId: string;
  findings: Finding[];
  durationMs: number;
  error?: RuleExecutionError;
};

export type RuleExecutionError = {
  ruleId: string;
  message: string;
  stack?: string;
};

export type RuleRegistryEntry = {
  rule: QualityRule;
  enabled: boolean;
  effectiveSeverity: Severity;
};

export const RULE_CATEGORIES: RuleCategory[] = [
  STRUCTURE_TEXT,
  "ui",
  "state",
  "api",
  TYPESCRIPT_TEXT,
  CODEQUALITY_TEXT,
  PERFORMANCE_TEXT,
  MAINTAINABILITY_TEXT,
  "testing",
  CONFIGURATION_TEXT,
  CROSSFILE_TEXT,
];

export const RULE_MATURITIES: RuleMaturity[] = [
  "stable",
  HEURISTIC_TEXT,
  EXPERIMENTAL_TEXT,
];

export const RULE_SEVERITIES: Severity[] = [CRITICAL_TEXT, "warning", "info"];

export const RULE_CONFIDENCES: RuleConfidence[] = [
  "confirmed",
  "likely",
  "possible",
];

export function isRuleCategory(value: unknown): value is RuleCategory {
  return typeof value === "string" && RULE_CATEGORIES.includes(value as RuleCategory);
}

export function isRuleMaturity(value: unknown): value is RuleMaturity {
  return typeof value === "string" && RULE_MATURITIES.includes(value as RuleMaturity);
}

export function isSeverity(value: unknown): value is Severity {
  return typeof value === "string" && RULE_SEVERITIES.includes(value as Severity);
}

export function isRuleConfidence(value: unknown): value is RuleConfidence {
  return typeof value === "string" && RULE_CONFIDENCES.includes(value as RuleConfidence);
}

export function isQualityRule(value: unknown): value is QualityRule {
  if (typeof value !== "object" || value === null) {
    return false;
  }

  const rule = value as Partial<QualityRule>;

  return (
    typeof rule.id === "string" &&
    rule.id.trim().length > 0 &&
    typeof rule.name === "string" &&
    rule.name.trim().length > 0 &&
    isRuleCategory(rule.category) &&
    (rule.defaultImpact === undefined || isFindingImpact(rule.defaultImpact)) &&
    (rule.defaultScope === undefined || isFindingScope(rule.defaultScope)) &&
    isSeverity(rule.defaultSeverity) &&
    (rule.defaultImpact === undefined ||
      rule.defaultSeverity === toLegacySeverity(rule.defaultImpact)) &&
    isRuleConfidence(rule.defaultConfidence) &&
    isRuleMaturity(rule.maturity) &&
    typeof rule.appliesTo === "object" &&
    rule.appliesTo !== null &&
    typeof rule.requiresAst === "boolean" &&
    typeof rule.supportsSingleFile === "boolean" &&
    typeof rule.supportsCrossFile === "boolean" &&
    typeof rule.detect === "function" &&
    typeof rule.docs === "object" &&
    rule.docs !== null &&
    typeof rule.docs.whyItMatters === "string" &&
    typeof rule.docs.goodPattern === "string" &&
    typeof rule.docs.badPattern === "string"
  );
}

export function assertQualityRule(value: unknown): asserts value is QualityRule {
  if (!isQualityRule(value)) {
    throw new Error("Invalid quality rule.");
  }
}

export function getRuleCategoryLabel(category: RuleCategory): string {
  switch (category) {
    case STRUCTURE_TEXT:
      return "Structure";

    case "ui":
      return "UI";

    case "state":
      return "State";

    case "api":
      return "API/Data";

    case TYPESCRIPT_TEXT:
      return "TypeScript";

    case CODEQUALITY_TEXT:
      return "Code Quality";

    case PERFORMANCE_TEXT:
      return "Performance";

    case MAINTAINABILITY_TEXT:
      return "Maintainability";

    case "testing":
      return "Testing";

    case CONFIGURATION_TEXT:
      return "Configuration";

    case CROSSFILE_TEXT:
      return "Cross-file";

    default:
      return assertNeverCategory(category);
  }
}

export function getSeverityRank(severity: Severity): number {
  switch (severity) {
    case CRITICAL_TEXT:
      return 3;

    case "warning":
      return 2;

    case "info":
      return 1;

    default:
      return assertNeverSeverity(severity);
  }
}

export function getConfidenceRank(confidence: RuleConfidence): number {
  switch (confidence) {
    case "confirmed":
      return 3;

    case "likely":
      return 2;

    case "possible":
      return 1;

    default:
      return assertNeverConfidence(confidence);
  }
}

export function getMaturityRank(maturity: RuleMaturity): number {
  switch (maturity) {
    case "stable":
      return 3;

    case HEURISTIC_TEXT:
      return 2;

    case EXPERIMENTAL_TEXT:
      return 1;

    default:
      return assertNeverMaturity(maturity);
  }
}

export function sortRulesByCategoryAndId(rules: QualityRule[]): QualityRule[] {
  return [...rules].sort((left, right) => {
    const categoryCompare =
      RULE_CATEGORIES.indexOf(left.category) - RULE_CATEGORIES.indexOf(right.category);

    if (categoryCompare !== 0) {
      return categoryCompare;
    }

    return left.id.localeCompare(right.id);
  });
}

export function assertNeverCategory(value: never): never {
  throw new Error(`Unsupported rule category: ${String(value)}`);
}

export function assertNeverSeverity(value: never): never {
  throw new Error(`Unsupported rule severity: ${String(value)}`);
}

export function assertNeverConfidence(value: never): never {
  throw new Error(`Unsupported rule confidence: ${String(value)}`);
}

export function assertNeverMaturity(value: never): never {
  throw new Error(`Unsupported rule maturity: ${String(value)}`);
}
