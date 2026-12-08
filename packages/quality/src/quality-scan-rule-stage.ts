import type { QualityCommandOptions } from "./command/quality-command-options";
import type { ParsedFileResult } from "./parser/parser-result.types";
import type { ProjectProfile } from "./profiler/project-profile.types";
import { getDefaultQualityRules } from "./rules/registry/default-quality-rules";
import { selectQualityRules } from "./rules/selection/beta-rule-selection";
import { getQualityScanModeProfile } from "./modes/quality-scan-mode";
import { runRules } from "./rules/core/run-rules";
import { runCrossFileRules } from "./rules/cross-file";
import { adaptSourceFilesToCrossFileContext } from "./rules/cross-file/project-model/adapt-source-files-to-cross-file-context";
import { normalizeFindings } from "./findings/normalize-findings";
import { dedupeFindings } from "./findings/dedupe-findings";
import { sortFindings } from "./findings/sort-findings";
import { areQualityRulesDisabledByEnvironment } from "./config/quality-environment";
import { filterShadowFindings, filterVisibleFindings } from "./rules/shared/detection-pipeline";
import { applyFindingsQualityGate } from "./rules/shared/finding-quality-gate";

type RunRulesInput = NonNullable<Parameters<typeof runRules>[0]>;
type RulePerformanceSummary = ReturnType<typeof runRules>["performance"]["summary"];
type QualityScanMode = ReturnType<typeof getQualityScanModeProfile>["mode"];

export type QualityScanRuleStageResult = {
  sortedFindings: ReturnType<typeof sortFindings>;
  shadowFindings: ReturnType<typeof sortFindings>;
  rulePerformanceSummary: RulePerformanceSummary;
  ruleErrorCount: number;
  scanMode: QualityScanMode;
};

export function runQualityScanRuleStage(input: {
  rootPath: string;
  project: ProjectProfile;
  sourceBackedRuleFiles: RunRulesInput["files"];
  classifiedFiles: RunRulesInput["classifiedFiles"];
  parsedFiles: ParsedFileResult[];
  config: RunRulesInput["config"];
  options: QualityCommandOptions;
}): QualityScanRuleStageResult {
  const scanModeProfile = getQualityScanModeProfile(input.options.mode);

  const selectedRules = selectQualityRules(getDefaultQualityRules(), {
    mode: scanModeProfile.mode === "deep" ? "full" : "beta",
    includeNeedsCalibration:
      input.options.includeHeuristic ?? scanModeProfile.includeNeedsCalibration,
    includeExcludedFromBeta:
      input.options.includeExperimental ?? scanModeProfile.includeExcludedFromBeta,
  }).selected;

  const defaultRules = selectedRules.filter((rule) => {
    const ruleId = String(rule.id ?? "");
    return ruleId !== "M-007";
  });

  const ruleRun = runRules({
    rootPath: input.rootPath,
    project: input.project,
    files: input.sourceBackedRuleFiles,
    classifiedFiles: input.classifiedFiles,
    parsedFiles: input.parsedFiles,
    config: input.config,
    rules: areQualityRulesDisabledByEnvironment() ? [] : defaultRules,
    options: {
      ...input.options,
      category: input.options.category ?? "all",
    },
  });

  const crossFileRuleFiles = adaptSourceFilesToCrossFileContext({
    files: input.parsedFiles,
    rootPath: input.rootPath,
  });

  const crossFileFindings = runCrossFileRules({
    rootPath: input.rootPath,
    files: crossFileRuleFiles,
    includeGenerated: false,
  });

  const gatedCrossFileFindings = applyFindingsQualityGate(crossFileFindings);
  const normalized = normalizeFindings([...ruleRun.findings, ...gatedCrossFileFindings]);
  const normalizedFindings = Array.isArray(normalized) ? normalized : normalized.findings;
  const shadowFindings = sortFindings(dedupeFindings(filterShadowFindings(normalizedFindings)));
  const dedupedFindings = dedupeFindings(filterVisibleFindings(normalizedFindings));
  const sortedFindings = sortFindings(dedupedFindings);

  return {
    sortedFindings,
    shadowFindings,
    rulePerformanceSummary: ruleRun.performance.summary,
    ruleErrorCount: ruleRun.errors.length,
    scanMode: scanModeProfile.mode,
  };
}
