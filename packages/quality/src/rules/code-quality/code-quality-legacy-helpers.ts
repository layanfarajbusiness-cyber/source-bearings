/**
 * @deprecated Legacy compatibility rule module.
 *
 * This file is not the canonical place for new procli quality rule logic.
 *
 * Do not add new rules here.
 * Do not add new public rule IDs here.
 * Do not add new scoring, recommendation, or output behavior here.
 *
 * Keep this module only to preserve old imports, old tests, or migration behavior.
 * New rule logic must live in the canonical category rule modules under src/quality/rules.
 */

import {
  countMatches,
  filePathOf,
  isAssetPath,
  isNodeOrBuildPath,
  isPackageJson,
  isReadme,
  isTsJsPath,
  lineOf,
  makeFinding,
  repeatedStringLiteral,
  sourceOf,
  type FileLike,
  type QualityFindingLike,
  type RuleDetector,
  type RuleModuleContext,
} from "../core/_rule-module-core";

export {
  countMatches,
  filePathOf,
  isAssetPath,
  isNodeOrBuildPath,
  isPackageJson,
  isReadme,
  isTsJsPath,
  lineOf,
  makeFinding,
  repeatedStringLiteral,
  sourceOf,
  type FileLike,
  type QualityFindingLike,
  type RuleDetector,
  type RuleModuleContext,
};

export function isCodeQualityPath(path: string): boolean {
  if (isAssetPath(path) || isNodeOrBuildPath(path)) return false;
  return isTsJsPath(path) || isReadme(path) || isPackageJson(path);
}

export function eligibleFiles(context: RuleModuleContext): FileLike[] {
  return context.files.filter((file) => isCodeQualityPath(filePathOf(file)));
}

export function makeRule(
  id: string,
  name: string,
  scan: (rule: RuleDetector, context: RuleModuleContext) => QualityFindingLike[],
  defaultSeverity: "critical" | "warning" | "info" = "warning",
): RuleDetector {
  const rule: RuleDetector = {
    id,
    name,
    category: "codeQuality",
    defaultSeverity,
    description: name,
    recommendation: "Review the implementation and improve the affected code.",
    tags: ["code-quality"],
    detect(context) {
      return scan(rule, context);
    },
  };

  return rule;
}
