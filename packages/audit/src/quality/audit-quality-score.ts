import type { DetectionResult } from "../types/pattern";
import { expectedAuditV2PatternIds } from "../patterns/pattern-registry";

const RULE_SCORE_7_5 = 7.5;
const RULE_SCORE_8_9 = 8.9;
const RULE_SCORE_15 = 15;
const RULE_SCORE_20 = 20;

const EXPECTED_PATTERN_COUNT = expectedAuditV2PatternIds.length;

const DEFAULT_HIGH_RISK_PATTERN_IDS = [
  "P06-V2", // IDOR / ownership
  "P07-V2", // write validation
  "P10-V2", // client-trusted role/plan
  "P12-V2", // expensive provider action
  "P15-V2", // Supabase service role client boundary
  "P18-V2", // open redirect flow
  "P19-V2", // raw SQL taint flow
] as const;

export type AuditQualityMetricStatus = "pass" | "fail";

export type AuditQualityMetric = {
  status: AuditQualityMetricStatus;
  score: number;
  maxScore: number;
  summary: string;
};

export type AuditQualityFindingInput = Pick<
  DetectionResult,
  | "patternId"
  | "patternName"
  | "severity"
  | "confidence"
  | "file"
  | "line"
  | "whatIsWrong"
  | "whyThisHappened"
  | "whatToDo"
  | "note"
>;

export type AuditQualityScoreInput = {
  expectedPatternCount?: number;

  /**
   * Pattern IDs registered in the canonical Audit V2 registry.
   */
  registeredPatternIds: readonly string[];

  /**
   * Pattern IDs detected by the positive realistic benchmark.
   */
  positiveBenchmarkPatternIds: readonly string[];

  /**
   * Number of findings produced by the secure benchmark.
   */
  secureFalsePositiveCount: number;

  /**
   * Real findings used to verify report completeness and redaction.
   */
  findings: readonly AuditQualityFindingInput[];

  /**
   * Source of src/audit/command/audit.command.ts or the command runner entry.
   * The score checks that the real command calls the canonical contract runner.
   */
  runnerSource: string;

  /**
   * Optional contract-runner source. Used to strengthen the runner integration check.
   */
  contractRunnerSource?: string;

  /**
   * Detector source text by pattern ID.
   * High-risk patterns must show AST/taint/import-boundary/control-flow usage.
   */
  detectorSourcesByPatternId?: Partial<Record<string, string>>;

  /**
   * Defaults to the high-risk patterns most likely to be fakeable with string search.
   */
  highRiskPatternIds?: readonly string[];
};

export type AuditQualityScoreResult = {
  score: number;
  grade: "excellent" | "good" | "weak" | "fail";
  canClaimNinePlus: boolean;
  launchReady: boolean;
  metrics: {
    registryCoverage: AuditQualityMetric;
    positiveBenchmarkCoverage: AuditQualityMetric;
    secureFalsePositives: AuditQualityMetric;
    reportCompleteness: AuditQualityMetric;
    runnerIntegration: AuditQualityMetric;
    deepAnalysisUse: AuditQualityMetric;
    redaction: AuditQualityMetric;
  };
  hardFailures: string[];
  recommendations: string[];
};

export function scoreAuditQuality(
  input: AuditQualityScoreInput,
): AuditQualityScoreResult {
  const expectedPatternCount =
    input.expectedPatternCount ?? EXPECTED_PATTERN_COUNT;

  const metrics = {
    registryCoverage: scoreRegistryCoverage(
      input.registeredPatternIds,
      expectedPatternCount,
    ),
    positiveBenchmarkCoverage: scorePositiveBenchmarkCoverage(
      input.positiveBenchmarkPatternIds,
      expectedPatternCount,
    ),
    secureFalsePositives: scoreSecureFalsePositives(
      input.secureFalsePositiveCount,
    ),
    reportCompleteness: scoreReportCompleteness(input.findings),
    runnerIntegration: scoreRunnerIntegration(
      input.runnerSource,
      input.contractRunnerSource,
    ),
    deepAnalysisUse: scoreDeepAnalysisUse(
      input.detectorSourcesByPatternId ?? {},
      input.highRiskPatternIds ?? DEFAULT_HIGH_RISK_PATTERN_IDS,
    ),
    redaction: scoreRedaction(input.findings),
  };

  const rawScore =
    Object.values(metrics).reduce((sum, metric) => sum + metric.score, 0) / 10;

  const hardFailures = collectHardFailures(metrics);
  const cappedScore =
    hardFailures.length > 0 ? Math.min(rawScore, RULE_SCORE_8_9) : rawScore;
  const score = roundOneDecimal(cappedScore);

  return {
    score,
    grade: gradeScore(score),
    canClaimNinePlus: score >= 9 && hardFailures.length === 0,
    launchReady: score >= 9 && hardFailures.length === 0,
    metrics,
    hardFailures,
    recommendations: buildRecommendations(metrics),
  };
}

/**
 * Backward-compatible public name used by older quality gates.
 */
export function scoreLaunchReadiness(
  input: AuditQualityScoreInput,
): AuditQualityScoreResult {
  return scoreAuditQuality(input);
}

function scoreRegistryCoverage(
  patternIds: readonly string[],
  expectedPatternCount: number,
): AuditQualityMetric {
  const uniqueCount = new Set(patternIds).size;
  const passed = uniqueCount === expectedPatternCount;

  return {
    status: passed ? "pass" : "fail",
    score: passed ? RULE_SCORE_15 : 0,
    maxScore: RULE_SCORE_15,
    summary: passed
      ? `Registry coverage is ${expectedPatternCount}/${expectedPatternCount}.`
      : `Registry coverage is ${uniqueCount}/${expectedPatternCount}.`,
  };
}

function scorePositiveBenchmarkCoverage(
  patternIds: readonly string[],
  expectedPatternCount: number,
): AuditQualityMetric {
  const uniqueCount = new Set(patternIds).size;
  const passed = uniqueCount === expectedPatternCount;

  return {
    status: passed ? "pass" : "fail",
    score: passed
      ? RULE_SCORE_20
      : Math.max(0, Math.round((uniqueCount / expectedPatternCount) * 10)),
    maxScore: RULE_SCORE_20,
    summary: passed
      ? `Positive benchmark detects ${expectedPatternCount}/${expectedPatternCount} patterns.`
      : `Positive benchmark detects only ${uniqueCount}/${expectedPatternCount} patterns.`,
  };
}

function scoreSecureFalsePositives(
  falsePositiveCount: number,
): AuditQualityMetric {
  const passed = falsePositiveCount === 0;

  return {
    status: passed ? "pass" : "fail",
    score: passed ? RULE_SCORE_15 : 0,
    maxScore: RULE_SCORE_15,
    summary: passed
      ? "Secure benchmark has 0 false positives."
      : `Secure benchmark has ${falsePositiveCount} false positive(s).`,
  };
}

function scoreReportCompleteness(
  findings: readonly AuditQualityFindingInput[],
): AuditQualityMetric {
  if (findings.length === 0) {
    return {
      status: "pass",
      score: RULE_SCORE_15,
      maxScore: RULE_SCORE_15,
      summary: "No findings to report; completeness is not penalized.",
    };
  }

  const completeCount = findings.filter(hasCompleteReportFields).length;
  const passed = completeCount === findings.length;

  return {
    status: passed ? "pass" : "fail",
    score: passed ? RULE_SCORE_15 : Math.round((completeCount / findings.length) * 8),
    maxScore: RULE_SCORE_15,
    summary: passed
      ? "Every finding includes what, why, fix guidance, and limitations."
      : `${completeCount}/${findings.length} findings include complete what/why/fix/limitations guidance.`,
  };
}

function scoreRunnerIntegration(
  runnerSource: string,
  contractRunnerSource?: string,
): AuditQualityMetric {
  const source = `${runnerSource}\n${contractRunnerSource ?? ""}`;

  const usesContractRunner =
    source.includes("runAuditV2ContractFromContext") ||
    source.includes("runAuditV2ContractDetectors");

  const exposesContractCoverage =
    source.includes("auditV2Contract") &&
    source.includes("patternsRun") &&
    source.includes("patternIdsRun");

  const doesNotUseLegacyRunner =
    !source.includes("src/patterns") &&
    !source.includes("v2-audit-runner") &&
    !source.includes("auditV2Patterns");

  const passed =
    usesContractRunner && exposesContractCoverage && doesNotUseLegacyRunner;

  return {
    status: passed ? "pass" : "fail",
    score: passed ? RULE_SCORE_15 : 0,
    maxScore: RULE_SCORE_15,
    summary: passed
      ? "Real command uses the canonical Audit V2 contract registry."
      : "Real command integration is not proven to use the canonical Audit V2 pattern contract registry.",
  };
}

function scoreDeepAnalysisUse(
  detectorSourcesByPatternId: Partial<Record<string, string>>,
  highRiskPatternIds: readonly string[],
): AuditQualityMetric {
  const passedPatterns = highRiskPatternIds.filter((patternId) =>
    detectorUsesDeepAnalysis(detectorSourcesByPatternId[patternId] ?? ""),
  );

  const passed = passedPatterns.length === highRiskPatternIds.length;

  return {
    status: passed ? "pass" : "fail",
    score: passed
      ? 10
      : Math.round((passedPatterns.length / highRiskPatternIds.length) * 5),
    maxScore: 10,
    summary: passed
      ? "High-risk detectors use AST, taint, control-flow, or import-boundary analysis."
      : `${passedPatterns.length}/${highRiskPatternIds.length} high-risk detectors show deep analysis usage.`,
  };
}

function scoreRedaction(
  findings: readonly AuditQualityFindingInput[],
): AuditQualityMetric {
  const leaked = findings.filter((finding) =>
    containsUnredactedSecret(finding),
  );

  return {
    status: leaked.length === 0 ? "pass" : "fail",
    score: leaked.length === 0 ? 10 : 0,
    maxScore: 10,
    summary:
      leaked.length === 0
        ? "No unredacted secrets were found in report output."
        : `${leaked.length} finding(s) appear to expose unredacted secrets.`,
  };
}

function hasCompleteReportFields(finding: AuditQualityFindingInput): boolean {
  return (
    hasUsefulText(finding.whatIsWrong) &&
    hasUsefulText(finding.whyThisHappened) &&
    hasActionableFix(finding.whatToDo) &&
    includesLimitations(finding.whatToDo)
  );
}

function hasUsefulText(value: string | undefined): boolean {
  return typeof value === "string" && value.trim().length >= RULE_SCORE_20;
}

function hasActionableFix(value: string | undefined): boolean {
  if (!hasUsefulText(value)) return false;

  return /\b(add|remove|move|validate|verify|fetch|scope|rotate|keep|return|log|redact|enforce|use)\b/i.test(
    value ?? "",
  );
}

function includesLimitations(value: string | undefined): boolean {
  return typeof value === "string" && /\blimitations?\s*:/i.test(value);
}

function detectorUsesDeepAnalysis(source: string): boolean {
  if (source.trim().length === 0) return false;

  return [
    "analyzeTaint",
    "taint",
    "SourceFile",
    "ts-morph",
    "analyzeControlFlow",
    "ControlFlowFinding",
    "import graph",
    "importGraph",
    "client-reachable",
    "AST/",
    "AST",
    "ownership evidence",
  ].some((signal) => source.includes(signal));
}

function containsUnredactedSecret(finding: AuditQualityFindingInput): boolean {
  const output = [
    finding.whatIsWrong,
    finding.whyThisHappened,
    finding.whatToDo,
    finding.note,
  ]
    .filter((value): value is string => typeof value === "string")
    .join("\n");

  return [
    /\bsk_(live|test)_[A-Za-z0-9]{12,}\b/,
    /\brk_(live|test)_[A-Za-z0-9]{12,}\b/,
    /\bghp_[A-Za-z0-9]{20,}\b/,
    /\bAIza[0-9A-Za-z_-]{20,}\b/,
    /\bsupabase_service_role[_A-Za-z0-9-]{10,}\b/i,
    /\b[A-Za-z0-9+/]{40,}={0,2}\b/,
  ].some((pattern) => pattern.test(output));
}

function collectHardFailures(
  metrics: AuditQualityScoreResult["metrics"],
): string[] {
  const failures: string[] = [];

  if (metrics.registryCoverage.status === "fail") {
    failures.push("Registry coverage is incomplete.");
  }

  if (metrics.positiveBenchmarkCoverage.status === "fail") {
    failures.push("Positive benchmark coverage is incomplete.");
  }

  if (metrics.secureFalsePositives.status === "fail") {
    failures.push("Secure benchmark has false positives.");
  }

  if (metrics.reportCompleteness.status === "fail") {
    failures.push("Findings do not all include what/why/fix/limitations.");
  }

  if (metrics.runnerIntegration.status === "fail") {
    failures.push(
      "Real command integration does not prove it runs the canonical Audit V2 pattern registry.",
    );
  }

  if (metrics.deepAnalysisUse.status === "fail") {
    failures.push(
      "High-risk detectors do not all prove AST/taint/deep analysis usage.",
    );
  }

  if (metrics.redaction.status === "fail") {
    failures.push("Report output may expose unredacted secrets.");
  }

  return failures;
}

function buildRecommendations(
  metrics: AuditQualityScoreResult["metrics"],
): string[] {
  const recommendations: string[] = [];

  if (metrics.registryCoverage.status === "fail") {
    recommendations.push(
      "Register all Audit V2 pattern IDs in the canonical registry.",
    );
  }

  if (metrics.positiveBenchmarkCoverage.status === "fail") {
    recommendations.push(
      "Make the realistic vulnerable benchmark trigger every contracted pattern.",
    );
  }

  if (metrics.secureFalsePositives.status === "fail") {
    recommendations.push(
      "Fix secure-fixture false positives before claiming production readiness.",
    );
  }

  if (metrics.reportCompleteness.status === "fail") {
    recommendations.push(
      "Ensure every finding includes what is wrong, why it happened, what to do, and limitations.",
    );
  }

  if (metrics.runnerIntegration.status === "fail") {
    recommendations.push(
      "Wire the real audit command to run the canonical Audit V2 contract runner.",
    );
  }

  if (metrics.deepAnalysisUse.status === "fail") {
    recommendations.push(
      "Use AST, taint, control-flow, ownership, or import-boundary analysis for high-risk patterns.",
    );
  }

  if (metrics.redaction.status === "fail") {
    recommendations.push(
      "Redact secrets in notes, evidence, CLI output, and JSON output.",
    );
  }

  return recommendations;
}

function gradeScore(score: number): AuditQualityScoreResult["grade"] {
  if (score >= 9) return "excellent";
  if (score >= RULE_SCORE_7_5) return "good";
  if (score >= 6) return "weak";
  return "fail";
}

function roundOneDecimal(value: number): number {
  return Math.round(value * 10) / 10;
}

/**
 * Backward-compatible exports for older benchmark/baseline modules.
 * These names now wrap the stricter gate-based quality score.
 */
export type AuditQualityGrade = AuditQualityScoreResult["grade"];
export type AuditQualityFinding = AuditQualityFindingInput;
export type AuditQualityScoringOptions = AuditQualityScoreInput;

export type AuditQualityDimension =
  | "registryCoverage"
  | "positiveBenchmarkCoverage"
  | "secureFalsePositives"
  | "reportCompleteness"
  | "runnerIntegration"
  | "deepAnalysisUse"
  | "redaction";

export type AuditQualityScorecard = AuditQualityScoreResult & {
  overallScore: number;
  evidenceScore: number;
  fixGuidanceScore: number;
  confidenceScore: number;
  launchReadinessScore: number;
  falsePositiveControlScore: number;
};

export function buildAuditQualityScorecard(
  input: AuditQualityScoreInput,
): AuditQualityScorecard {
  const result = scoreAuditQuality(input);

  const reportCompletenessScore = result.metrics.reportCompleteness?.score ?? 0;

  const runnerIntegrationScore = result.metrics.runnerIntegration?.score ?? 0;

  const secureFalsePositiveScore =
    result.metrics.secureFalsePositives?.score ?? 0;

  const redactionScore = result.metrics.redaction?.score ?? 0;

  const deepAnalysisScore = result.metrics.deepAnalysisUse?.score ?? 0;

  return {
    ...result,
    overallScore: result.score,
    evidenceScore: roundOneDecimal(
      (reportCompletenessScore + deepAnalysisScore + redactionScore) / 3,
    ),
    fixGuidanceScore: reportCompletenessScore,
    confidenceScore: runnerIntegrationScore,
    launchReadinessScore: result.launchReady ? 10 : Math.min(result.score, RULE_SCORE_8_9),
    falsePositiveControlScore: secureFalsePositiveScore,
  };
}

export function gradeAuditQuality(score: number): AuditQualityGrade {
  return gradeScore(score);
}

export function summarizeAuditQualityScorecard(
  scorecard: AuditQualityScorecard,
): string {
  const failed = scorecard.hardFailures.length;

  if (failed === 0) {
    return `Audit quality score ${scorecard.score}/10 (${scorecard.grade}). All hard gates passed.`;
  }

  return `Audit quality score ${scorecard.score}/10 (${scorecard.grade}). ${failed} hard gate(s) failed.`;
}

export function formatAuditQualityScorecardMarkdown(
  scorecard: AuditQualityScorecard,
): string {
  const metricLines = Object.entries(scorecard.metrics).map(
    ([name, metric]) =>
      `- ${name}: ${metric.status} (${metric.score}/${metric.maxScore}) — ${metric.summary}`,
  );

  const failureLines =
    scorecard.hardFailures.length > 0
      ? scorecard.hardFailures.map((failure) => `- ${failure}`)
      : ["- None"];

  const recommendationLines =
    scorecard.recommendations.length > 0
      ? scorecard.recommendations.map((recommendation) => `- ${recommendation}`)
      : ["- None"];

  return [
    `# Audit Quality Score`,
    ``,
    `Score: ${scorecard.score}/10`,
    `Grade: ${scorecard.grade}`,
    `Can claim 9+: ${scorecard.canClaimNinePlus ? "yes" : "no"}`,
    `Launch ready: ${scorecard.launchReady ? "yes" : "no"}`,
    ``,
    `## Metrics`,
    ...metricLines,
    ``,
    `## Hard failures`,
    ...failureLines,
    ``,
    `## Recommendations`,
    ...recommendationLines,
  ].join("\n");
}
