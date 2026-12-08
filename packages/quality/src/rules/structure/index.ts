import type { QualityRule } from "../core/rule.types";
import { a001MissingReadme } from "./a001-missing-readme";
import { a002MissingGitignore } from "./a002-missing-gitignore";
import { a003EnvVarsNotDocumented } from "./a003-env-vars-not-documented";
import { a004MissingEnvExample } from "./a004-missing-env-example";
import { a005MissingPackageScripts } from "./a005-missing-package-scripts";
import { a006MissingLinterConfig } from "./a006-missing-linter-config";
import { a007MissingFormatterConfig } from "./a007-missing-formatter-config";
import { a008BuildOutputNotIgnored } from "./a008-build-output-not-ignored";
import { a009NoTestFiles } from "./a009-no-test-files";
import { a010FlatSourceStructure } from "./a010-flat-source-structure";
import { a011InconsistentFileNaming } from "./a011-inconsistent-file-naming";
import { a012OversizedSourceDirectory } from "./a012-oversized-source-directory";
import { a013EmptyImportantFolders } from "./a013-empty-important-folders";
import { a014ConflictingConfigFiles } from "./a014-conflicting-config-files";
import { a015MissingLicensePublicPackage } from "./a015-missing-license-public-package";

export const structureRules: QualityRule[] = [
  a001MissingReadme,
  a002MissingGitignore,
  a003EnvVarsNotDocumented,
  a004MissingEnvExample,
  a005MissingPackageScripts,
  a006MissingLinterConfig,
  a007MissingFormatterConfig,
  a008BuildOutputNotIgnored,
  a009NoTestFiles,
  a010FlatSourceStructure,
  a011InconsistentFileNaming,
  a012OversizedSourceDirectory,
  a013EmptyImportantFolders,
  a014ConflictingConfigFiles,
  a015MissingLicensePublicPackage,
];

export {
  a001MissingReadme,
  a002MissingGitignore,
  a003EnvVarsNotDocumented,
  a004MissingEnvExample,
  a005MissingPackageScripts,
  a006MissingLinterConfig,
  a007MissingFormatterConfig,
  a008BuildOutputNotIgnored,
  a009NoTestFiles,
  a010FlatSourceStructure,
  a011InconsistentFileNaming,
  a012OversizedSourceDirectory,
  a013EmptyImportantFolders,
  a014ConflictingConfigFiles,
  a015MissingLicensePublicPackage,
};

export function getStructureRules(): QualityRule[] {
  return [...structureRules];
}

export function getStructureRuleById(ruleId: string): QualityRule | undefined {
  return structureRules.find((rule) => rule.id === ruleId);
}

export function requireStructureRuleById(ruleId: string): QualityRule {
  const rule = getStructureRuleById(ruleId);

  if (!rule) {
    throw new Error(`Unknown structure rule id: ${ruleId}`);
  }

  return rule;
}

export function assertStructureRulesAreValid(
  rules: QualityRule[] = structureRules,
): void {
  const seenIds = new Set<string>();

  for (const rule of rules) {
    if (!rule.id.trim()) {
      throw new Error("Structure rule is missing an id.");
    }

    if (seenIds.has(rule.id)) {
      throw new Error(`Duplicate structure rule id: ${rule.id}`);
    }

    seenIds.add(rule.id);

    if (!/^A-\d{3}$/.test(rule.id)) {
      throw new Error(
        `Structure rule ${rule.id} must follow the A-001 id pattern.`,
      );
    }

    if (rule.category !== "structure") {
      throw new Error(
        `Structure rule ${rule.id} must use category "structure", got "${rule.category}".`,
      );
    }

    if (!rule.name.trim()) {
      throw new Error(`Structure rule ${rule.id} is missing a name.`);
    }

    if (typeof rule.detect !== "function") {
      throw new Error(`Structure rule ${rule.id} is missing detect().`);
    }

    if (typeof rule.requiresAst !== "boolean") {
      throw new Error(`Structure rule ${rule.id} requiresAst must be boolean.`);
    }

    if (typeof rule.supportsSingleFile !== "boolean") {
      throw new Error(
        `Structure rule ${rule.id} supportsSingleFile must be boolean.`,
      );
    }

    if (typeof rule.supportsCrossFile !== "boolean") {
      throw new Error(
        `Structure rule ${rule.id} supportsCrossFile must be boolean.`,
      );
    }

    if (!rule.docs.whyItMatters.trim()) {
      throw new Error(
        `Structure rule ${rule.id} is missing docs.whyItMatters.`,
      );
    }

    if (!rule.docs.goodPattern.trim()) {
      throw new Error(`Structure rule ${rule.id} is missing docs.goodPattern.`);
    }

    if (!rule.docs.badPattern.trim()) {
      throw new Error(`Structure rule ${rule.id} is missing docs.badPattern.`);
    }
  }
}

// assertStructureRulesAreValid(structureRules); // disabled: no top-level validation during import
