import { runQualityScanDiscoveryStage } from "./quality-scan-discovery-stage";
import { addPublicExplanationsToGroupedFindings } from "./reporting/grouped-finding-public-explanations";
import { addPublicExplanationsToRecommendations } from "./reporting/recommendation-public-explanations";
import { runQualityScanRuleStage } from "./quality-scan-rule-stage";
import { enrichRecommendationsWithExamples } from "./reporting/recommendation-example-enrichment";
import { buildCliConfigOverrides } from "./config/cli-config-overrides";
import { explainPublicReportScoreCeiling } from "./reporting/public-report-score-ceiling";
import { filterRecommendationsByApplicableGroups } from "./reporting/recommendation-report-filter";
import { buildConfigFailureReport, buildScanBlockedReport } from "./reporting/quality-failure-reports";
import { countFindingsBySeverity, normalizeGroupedFindings } from "./reporting/grouped-finding-report-helpers";
import { shouldIncludeRawFindings } from "./reporting/raw-findings-output";
import { access } from "node:fs/promises";
import { resolveQualityConfig } from "./config/resolve-quality-config";
import { groupFindings } from "./findings/group-findings";
import { calculateHealthScore } from "./scoring/calculate-health-score";
import { countFindingsByImpact, countFindingsByPriority } from "./classification";
import { adjustPublicSubscoresForGroups, calculateOverallPublicScoreFromSubscores } from "./scoring/public-score-adjustments";
import { buildQualityScoreExplanation } from "./scoring/score-explanation";
import { buildRecommendations } from "./recommendations/build-recommendations";
import type { QualityCommandOptions } from "./command/quality-command-options";
import type { QualityReport } from "./quality-result";
import { calibrateQualityScore } from "./scoring/calibration/fixture-score-calibration";
import { capList, getQualityOutputCaps } from "./renderers/output-caps";
import { checkScanPerformanceBudget } from "./performance/scan-performance-budget";
import {
  sortGroupedFindingsByQualityStatus,
  summarizeQualityFindingStatuses,
} from "./reporting/finding-status-summary";
const THRESHOLD_70 = 70;
const THRESHOLD_80 = 80;
const THRESHOLD_85 = 85;
const THRESHOLD_90 = 90;

const MINIMUM_D_GRADE_SCORE = 60;



export type RunQualityScanInput = {
  rootPath: string;
  options: QualityCommandOptions;
};













export async function runQualityScan(
  input: RunQualityScanInput,
): Promise<QualityReport> {
  const startedAt = Date.now();
  const scannedAt = new Date().toISOString();
  const rootPath = normalizeRootPath(input.rootPath);
  const options = input.options ?? {};

  if (!(await pathExistsSafe(rootPath))) {
    return buildScanBlockedReport({
      rootPath,
      scannedAt,
      durationMs: Date.now() - startedAt,
      reason: `Project path does not exist: ${rootPath}`,
    });
  }
  const resolvedConfig = await resolveQualityConfig({
    rootPath,
    configPath: options.configPath,
    cliOverrides: buildCliConfigOverrides(options),
  });

  if (!resolvedConfig.ok) {
    return buildConfigFailureReport({
      rootPath,
      scannedAt,
      durationMs: Date.now() - startedAt,
      errors: resolvedConfig.errors.map((issue) => issue.message),
      warnings: resolvedConfig.warnings.map((issue) => issue.message),
    });
  }

  const config = resolvedConfig.config;

  const discoveryStage = await runQualityScanDiscoveryStage({
    rootPath,
    options,
    config,
    resolvedConfig: {
      configPath: resolvedConfig.configPath,
      source: resolvedConfig.source,
      warnings: resolvedConfig.warnings,
    },
  });

  const discovered = discoveryStage.discovered;
  const eligibleDiscoveredEntries = discoveryStage.eligibleDiscoveredEntries;
  const roleExcludedDiscoveredEntries = discoveryStage.roleExcludedDiscoveredEntries;
  const parsedFiles = discoveryStage.parsedFiles;
  const project = discoveryStage.project;
  const classifiedResult = discoveryStage.classifiedResult;
  const sourceBackedRuleFiles = discoveryStage.sourceBackedRuleFiles;

  const ruleStage = runQualityScanRuleStage({
    rootPath,
    project,
    sourceBackedRuleFiles,
    classifiedFiles: classifiedResult.classifications,
    parsedFiles,
    config,
    options,
  });

  const sortedFindings = ruleStage.sortedFindings;
  const includeShadowFindings =
    (options as Record<string, unknown>).includeShadow === true ||
    (options as Record<string, unknown>).includeShadowFindings === true;
  const includeRawFindings = shouldIncludeRawFindings({
    ...input,
    options,
    inputOptions: (input as { options?: unknown }).options,
  });

    const includeRawFindingsForReport = includeRawFindings;

  const allGroupedFindings = sortGroupedFindingsByQualityStatus(
    normalizeGroupedFindings(
      groupFindings(sortedFindings, {
        by: "rootCause",
        sortBy: "count",
        direction: "desc",
      }),
    ),
  );

  const publicOutputCaps = getQualityOutputCaps({
    details: Boolean((options as Record<string, unknown>).details),
    showEvidence: Boolean((options as Record<string, unknown>).showEvidence),
  });

  const groupedFindings = addPublicExplanationsToGroupedFindings(
    includeRawFindings
      ? allGroupedFindings
      : capList(allGroupedFindings, publicOutputCaps.groupedFindings),
  );

  // Score must be calculated from the canonical internal evidence set.
  // Output options such as --json, --details, --summary, or --include-raw
  // may change what is displayed, but must never change the public score.
  const score = calculateHealthScore({
    findings: sortedFindings,
    groupedFindings: allGroupedFindings,
  });
  const publicSubscores = adjustPublicSubscoresForGroups({
    subscores: score.subscores,
    groups: allGroupedFindings,
  });

  const publicSubscoreScore = calculateOverallPublicScoreFromSubscores(publicSubscores);
  const criticalCount = countFindingsBySeverity(sortedFindings, "critical");
  const warningCount = countFindingsBySeverity(sortedFindings, "warning");
  const infoCount = countFindingsBySeverity(sortedFindings, "info");
  const byImpact = countFindingsByImpact(sortedFindings);
  const byPriority = countFindingsByPriority(sortedFindings);
  const bySeverity = {
    critical: criticalCount,
    warning: warningCount,
    info: infoCount,
  };
  const findingStatus = summarizeQualityFindingStatuses({
    findings: sortedFindings,
    shadowFindings: ruleStage.shadowFindings,
  });
  const parserErrorCount = parsedFiles.filter((file) => !file.ok).length;
  const partialParseCount = countPartialParsedFiles(parsedFiles);

  // Public load adjustment protects reports from inflated scores while still
  // allowing visible movement inside unhealthy warning-load ranges.
  const scoreLoadAdjustment = explainPublicReportScoreCeiling({
    score: publicSubscoreScore,
    criticalCount,
    warningCount,
    infoCount,
    totalFindings: sortedFindings.length,
    filesScanned: eligibleDiscoveredEntries.length,
    findings: sortedFindings,
  });

  const calibratedScore = calibrateQualityScore({
    fixtureName: inferCalibrationFixtureName(rootPath),
    rawScore: scoreLoadAdjustment.adjustedScore,
    findings: sortedFindings,
    filesScanned: eligibleDiscoveredEntries.length,
    parserErrorCount,
    partialParseCount,
    categorySubscores: publicSubscores,
  });

  const reportScore = calibratedScore.score;
  const reportGrade = gradeFromScore(reportScore);
  const scoreExplanation = buildQualityScoreExplanation({
    score: reportScore,
    grade: reportGrade,
    findings: sortedFindings,
    subscores: publicSubscores,
    loadAdjustment: scoreLoadAdjustment,
    findingStatus,
  });
  const projectWithQualitySummary = {
    ...project,
    status: inferQualityProjectStatus({
      score: reportScore,
      criticalCount,
      warningCount,
      infoCount,
      totalFindings: sortedFindings.length,
      parserErrorCount,
      ruleErrorCount: ruleStage.ruleErrorCount,
    }),
    riskLevel: inferQualityProjectRiskLevel({
      score: reportScore,
      criticalCount,
      warningCount,
      infoCount,
      totalFindings: sortedFindings.length,
    }),
    summary: buildQualityProjectSummary({
      score: reportScore,
      criticalCount,
      warningCount,
      infoCount,
      totalFindings: sortedFindings.length,
    }),
  } as typeof project;

  const recommendationResult = buildRecommendations({
    findings: includeRawFindingsForReport === true ? sortedFindings : [],
    groupedFindings: allGroupedFindings,
    score: {
      ...score,
      score: reportScore,
      overallScore: reportScore,
    },
  });

  const recommendations = addPublicExplanationsToRecommendations(
    filterRecommendationsByApplicableGroups(
      enrichRecommendationsWithExamples({
        recommendations: recommendationResult.recommendations,
        findings: includeRawFindingsForReport === true ? sortedFindings : [],
        groupedFindings: allGroupedFindings,
      }),
      groupedFindings,
    ),
  );

  const durationMs = Date.now() - startedAt;

  const scanPerformanceBudget = checkScanPerformanceBudget({
    durationMs,
    scannedFiles: eligibleDiscoveredEntries.length,
    totalLines: parsedFiles.reduce((total, file) => total + file.lineCount, 0),
    rulePerformance: ruleStage.rulePerformanceSummary,
  });

  return {
    tool: "procli-quality",
    version: "0.1.0",
    schemaVersion: "1.0.0",
    scannedAt,
    project: projectWithQualitySummary,
    summary: {
      overallScore: reportScore,
      grade: reportGrade,
      criticalCount,
      warningCount,
      infoCount,
      byImpact,
      byPriority,
      bySeverity,
      totalFindings: sortedFindings.length,
      filesScanned: eligibleDiscoveredEntries.length,
      filesSkipped: discovered.summary.skippedCount + roleExcludedDiscoveredEntries.length,
      linesAnalyzed: parsedFiles.reduce((total, file) => total + file.lineCount, 0),
      subscores: publicSubscores,
    },
    findings: includeRawFindingsForReport === true ? sortedFindings : [],
    shadowFindings: includeShadowFindings ? ruleStage.shadowFindings : undefined,
    groupedFindings,
    groups: groupedFindings,
    skippedFiles: [
      ...discovered.manifest.entries
        .filter((entry) => entry.status === "skipped")
        .map((entry) => ({
          path: entry.filePath,
          reason: "skipped",
        })),
      ...roleExcludedDiscoveredEntries.map(({ entry, role }) => ({
        path: String(entry.filePath ?? ""),
        reason: `excluded by quality file role: ${role}`,
      })),
    ],
    recommendations,
    baseline: undefined,
    manifest: discovered,
    parsedFiles,
    errors: [],
    warnings: resolvedConfig.warnings.map((issue) => issue.message),
    stats: {
      files: {
        discoveredFiles: discovered.summary.totalFiles,
        includedFiles: discovered.summary.includedFiles,
        skippedFiles: discovered.summary.skippedFiles,
        generatedFiles: discovered.summary.generatedFiles,
        binaryFiles: discovered.summary.binaryFiles,
        tooLargeFiles: discovered.summary.tooLargeFiles,
        totalLines: discovered.summary.totalLines,
        totalNonEmptyLines: discovered.summary.totalNonEmptyLines,
      },
      output: {
        failedWrites: 0,
        renderedFormats:
          Array.isArray((config.output as Record<string, unknown> | undefined)?.formats)
            ? ((config.output as Record<string, unknown>).formats as string[])
            : [],
      },
    },
    metadata: {
      durationMs,
      scanMode: ruleStage.scanMode,
      configPath: resolvedConfig.configPath,
      baselineUsed: false,
      baselinePath: undefined,
      parserErrors: parserErrorCount,
      ruleErrors: ruleStage.ruleErrorCount,
      unsupportedFiles: parsedFiles.filter((file) => file.status === "unsupported").length,
      groupedFindings: {
        total: allGroupedFindings.length,
        shown: groupedFindings.length,
        hidden: Math.max(0, allGroupedFindings.length - groupedFindings.length),
        capped: groupedFindings.length < allGroupedFindings.length,
        cap: includeRawFindings ? allGroupedFindings.length : publicOutputCaps.groupedFindings,
      },
      findingStatus,
      scoreExplanation,
      rulePerformance: {
        scanSizeClass: scanPerformanceBudget.profile.sizeClass,
        scanBudgetMs: scanPerformanceBudget.profile.budgetMs,
        scanBudgetStatus: scanPerformanceBudget.ok ? "within-budget" : "over-budget",
        scanBudgetViolations: scanPerformanceBudget.violations.map((violation) => ({
          code: violation.code,
          message: violation.message,
          actual: violation.actual,
          limit: violation.limit,
          ruleId: violation.rule?.ruleId,
        })),
        totalDurationMs: ruleStage.rulePerformanceSummary.totalDurationMs,
        profiledRules: ruleStage.rulePerformanceSummary.profiledRules,
        slowRules: ruleStage.rulePerformanceSummary.slowRules,
        criticalRules: ruleStage.rulePerformanceSummary.criticalRules,
        slowestRules: ruleStage.rulePerformanceSummary.slowestRules.map((profile) => ({
          ruleId: profile.ruleId,
          ruleName: profile.ruleName,
          category: profile.category,
          durationMs: profile.durationMs,
          findingCount: profile.findingCount,
          rating: profile.rating,
        })),
      },
    },
  };
}



function inferCalibrationFixtureName(rootPath: string): string {
  const normalized = rootPath.replace(/\\/g, "/").replace(/\/+$/, "");
  const parts = normalized.split("/").filter(Boolean);
  const last = parts[parts.length - 1];

  return typeof last === "string" && last.trim().length > 0
    ? last.trim()
    : "project";
}

function normalizeRootPath(rootPath: string): string {
  return rootPath.trim() || ".";
}



async function pathExistsSafe(path: string): Promise<boolean> {
  try {
    await access(path);
    return true;
  } catch {
    return false;
  }
}


function countPartialParsedFiles(
  parsedFiles: Array<{ ok?: boolean; errors?: unknown[]; diagnostics?: unknown[] }>,
): number {
  return parsedFiles.filter((file) => {
    if (file.ok !== true) return false;

    const errors = Array.isArray(file.errors) ? file.errors.length : 0;
    const diagnostics = Array.isArray(file.diagnostics) ? file.diagnostics.length : 0;

    return errors > 0 || diagnostics > 0;
  }).length;
}


function inferQualityProjectRiskLevel(input: {
  score: number;
  criticalCount: number;
  warningCount: number;
  infoCount: number;
  totalFindings: number;
}): QualityReport["project"]["riskLevel"] {
  if (input.criticalCount > 0 || input.score < MINIMUM_D_GRADE_SCORE || input.warningCount >= 8) {
    return "high";
  }

  if (
    input.warningCount > 0 ||
    input.score < THRESHOLD_85 ||
    input.totalFindings >= 6
  ) {
    return "medium";
  }

  return "low";
}


function inferQualityProjectStatus(input: {
  score: number;
  criticalCount: number;
  warningCount: number;
  infoCount: number;
  totalFindings: number;
  parserErrorCount: number;
  ruleErrorCount: number;
}): QualityReport["project"]["status"] {
  if (input.parserErrorCount > 0 || input.ruleErrorCount > 0) {
    return "incomplete";
  }

  if (input.criticalCount > 0 || input.score < MINIMUM_D_GRADE_SCORE) {
    return "risky";
  }

  if (
    input.warningCount > 0 ||
    input.infoCount > 0 ||
    input.totalFindings > 0 ||
    input.score < THRESHOLD_90
  ) {
    return "weak-baseline";
  }

  return "healthy";
}


function buildQualityProjectSummary(input: {
  score: number;
  criticalCount: number;
  warningCount: number;
  infoCount: number;
  totalFindings: number;
}): string {
  if (input.totalFindings === 0) {
    return `Quality score ${input.score}/100 with no findings.`;
  }

  return [
    `Quality score ${input.score}/100.`,
    `${input.totalFindings} finding(s):`,
    `${input.criticalCount} critical,`,
    `${input.warningCount} warning,`,
    `${input.infoCount} info.`,
  ].join(" ");
}


function gradeFromScore(score: number): QualityReport["summary"]["grade"] {
  if (score >= THRESHOLD_90) return "A";
  if (score >= THRESHOLD_80) return "B";
  if (score >= THRESHOLD_70) return "C";
  if (score >= MINIMUM_D_GRADE_SCORE) return "D";
  return "F";
}


