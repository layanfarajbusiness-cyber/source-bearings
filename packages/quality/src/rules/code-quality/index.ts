import {
  createRuleModule,
  type RuleDetector,
} from "../core/_rule-module-core";
import { isCodeQualityPath } from "./code-quality-legacy-helpers";

import { c001TodoFixmeComments } from "./c001-todo-fixme-comments";
import { c002CommentedOutCode } from "./c002-commented-out-code";
import { c003ConsoleLogging } from "./c003-console-logging";
import { c004DebuggerStatement } from "./c004-debugger-statement";
import { c005OversizedComponent } from "./c005-oversized-component";
import { c006FunctionTooManyLines } from "./c006-function-too-many-lines";
import { c007DeeplyNestedControlFlow } from "./c007-deeply-nested-control-flow";
import { c008TooManyReactHooks } from "./c008-too-many-react-hooks";
import { c009UseEffectWithoutDependencyArray } from "./c009-useeffect-without-dependency-array";
import { c010InlineAnyUsage } from "./c010-inline-any-usage";
import { c011TypescriptSuppressionComment } from "./c011-typescript-suppression-comment";
import { c012DuplicateStringLiterals } from "./c012-duplicate-string-literals";
import { c013MagicNumbersInLogic } from "./c013-magic-numbers-in-logic";

export {
  buildCodeQualityDedupeKey,
  buildEvidenceFromSignals,
  calculateCommentRatio,
  calculateNestingDepth,
  calculateSimpleCyclomaticComplexity,
  collectStatement,
  countCommentLines,
  countMatches,
  countNonEmptyLines,
  createCodeQualityFinding,
  detectDuplicateLineGroups,
  findBlockEndLine,
  findCodeBlocks,
  firstSignalLocation,
  getFilePath,
  getLine,
  getParsedSourceFiles,
  getSource,
  isLikelySourceFile,
  normalizeCodeForFingerprint,
  reduceSignals,
  round,
  shouldSkipCodeQualityFile,
  splitLines,
  stableHash,
  stripBlockComments,
  stripLineComment,
  uniqueSorted,
  type CodeBlock,
  type CodeQualityFindingInput,
  type CodeQualityRuleHelperInput,
  type CodeSignal,
  type MinimalCodeQualityRuleContext,
  type MinimalParsedFileForCodeQuality,
} from "./code-quality-rule-helpers";

export {
  isCodeQualityPath,
  isCodeQualityPath as isCodeQualitySourcePath,
} from "./code-quality-legacy-helpers";

export {
  c001TodoFixmeComments, c002CommentedOutCode, c003ConsoleLogging, c004DebuggerStatement, c005OversizedComponent, c006FunctionTooManyLines, c007DeeplyNestedControlFlow, c008TooManyReactHooks, c009UseEffectWithoutDependencyArray, c010InlineAnyUsage, c011TypescriptSuppressionComment, c012DuplicateStringLiterals, c013MagicNumbersInLogic
};

export const CODE_QUALITY_DETECTORS: RuleDetector[] = [
  c001TodoFixmeComments, c002CommentedOutCode, c003ConsoleLogging, c004DebuggerStatement, c005OversizedComponent, c006FunctionTooManyLines, c007DeeplyNestedControlFlow, c008TooManyReactHooks, c009UseEffectWithoutDependencyArray, c010InlineAnyUsage, c011TypescriptSuppressionComment, c012DuplicateStringLiterals, c013MagicNumbersInLogic
];

const api = createRuleModule(CODE_QUALITY_DETECTORS, isCodeQualityPath);

export const codeQualityRules = api.rules;
export const CODE_QUALITY_RULES = api.rules;
export const createCodeQualityRuleContext = api.createContext;
export const normalizeCodeQualityRuleContext = api.normalizeContext;
export const runCodeQualityRules = api.run;
export const detectCodeQualityFindings = api.detect;
export const hasCodeQualityRule = api.hasRule;
export const getCodeQualityRuleById = api.getRuleById;
export const getCodeQualityRuleSummary = api.getSummary;

export function getCodeQualityRules(): typeof codeQualityRules {
  return [...codeQualityRules];
}

export function assertCodeQualityRulesAreValid(rules = codeQualityRules): void {
  const seenIds = new Set<string>();

  for (const rule of rules) {
    if (!rule.id.trim()) {
      throw new Error("Code quality rule is missing an id.");
    }

    if (seenIds.has(rule.id)) {
      throw new Error(`Duplicate code quality rule id: ${rule.id}`);
    }

    seenIds.add(rule.id);

    const category = String(rule.category);

    if (
      category !== "code-quality" &&
      category !== "codeQuality" &&
      category !== "maintainability"
    ) {
      throw new Error(
        `Code quality rule ${rule.id} must use category "code-quality", "codeQuality", or "maintainability", got "${rule.category}".`,
      );
    }

    if (!rule.name.trim()) {
      throw new Error(`Code quality rule ${rule.id} is missing a name.`);
    }

    if (typeof rule.detect !== "function") {
      throw new Error(`Code quality rule ${rule.id} is missing detect().`);
    }
  }
}

// assertCodeQualityRulesAreValid(codeQualityRules); // disabled: no top-level validation during import
