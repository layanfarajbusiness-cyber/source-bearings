import type {
  AuditBenchmarkGrade,
  AuditBenchmarkRunResult,
  AuditBenchmarkScorecard,
} from "./audit-benchmark-types";

export function scoreAuditBenchmarkRun(
  run: AuditBenchmarkRunResult,
): AuditBenchmarkScorecard {
  const caseResults = run.caseResults;
  const totalCases = run.totalCases ?? caseResults.length;

  if (totalCases === 0) {
    return {
      score: 0,
      grade: "F",
      productionReady: false,
      productionReadiness: "not_ready",
      casePassRate: 0,
      recallScore: 0,
      detectionScore: 0,
      falsePositiveControlScore: 0,
      launchSafetyScore: 0,
      evidenceScore: 0,
      coverageScore: 0,
      totalCases: 0,
      passedCases: 0,
      failedCases: 0,
      missingExpectedFindingCount: 0,
      forbiddenFindingCount: 0,
      recommendedActions: [
        "Add benchmark cases before using the audit score as a quality signal.",
      ],
    };
  }

  const expectedCount = caseResults.reduce(
    (sum, item) =>
      sum +
      (item.expectedFindingResults?.length ??
        item.missingExpectedFindings?.length ??
        0),
    0,
  );

  const missingExpectedFindingCount = caseResults.reduce(
    (sum, item) => sum + (item.missingExpectedFindings?.length ?? 0),
    0,
  );

  const forbiddenFindingCount = caseResults.reduce(
    (sum, item) =>
      sum +
      (item.unexpectedForbiddenFindings?.length ??
        item.forbiddenActualFindings?.length ??
        0),
    0,
  );

  const passedCases =
    run.passedCases ?? caseResults.filter((item) => item.passed).length;
  const failedCases = run.failedCases ?? totalCases - passedCases;

  const recallScore =
    expectedCount === 0
      ? 100
      : clamp(
          Math.round(
            ((expectedCount - missingExpectedFindingCount) / expectedCount) *
              100,
          ),
        );

  const falsePositiveControlScore = forbiddenFindingCount > 0 ? 0 : 100;

  const launchSafetyScore =
    failedCases === 0 ? 100 : clamp(100 - failedCases * 25);

  const coverageScore = clamp(Math.round((passedCases / totalCases) * 100));
  const evidenceScore = 100;

  const score = clamp(
    Math.round(
      recallScore * 0.4 +
        falsePositiveControlScore * 0.25 +
        launchSafetyScore * 0.15 +
        evidenceScore * 0.1 +
        coverageScore * 0.1,
    ),
  );

  const productionReadiness =
    score >= 95 && recallScore === 100 && falsePositiveControlScore === 100
      ? "excellent"
      : score >= 90
        ? "ready"
        : score >= 75
          ? "needs_work"
          : "not_ready";

  return {
    score,
    grade: gradeAuditBenchmarkScore(score),
    productionReady:
      productionReadiness === "excellent" || productionReadiness === "ready",
    productionReadiness,
    casePassRate: coverageScore,
    recallScore,
    detectionScore: recallScore,
    falsePositiveControlScore,
    launchSafetyScore,
    evidenceScore,
    coverageScore,
    totalCases,
    passedCases,
    failedCases,
    missingExpectedFindingCount,
    forbiddenFindingCount,
    recommendedActions: buildRecommendedActions({
      recallScore,
      falsePositiveControlScore,
      launchSafetyScore,
      missingExpectedFindingCount,
      forbiddenFindingCount,
      failedCases,
      score,
    }),
  };
}

export function gradeAuditBenchmarkScore(score: number): AuditBenchmarkGrade {
  if (score >= 97) return "A+";
  if (score >= 90) return "A";
  if (score >= 80) return "B";
  if (score >= 75) return "C";
  if (score >= 60) return "D";
  return "F";
}

export function formatAuditBenchmarkScoreAsMarkdown(
  scorecard: AuditBenchmarkScorecard,
): string {
  return [
    "# Audit Benchmark Score",
    "",
    `Overall score: ${scorecard.score}/100`,
    `Grade: ${scorecard.grade}`,
    `Production readiness: ${scorecard.productionReadiness}`,
    `Production ready: ${scorecard.productionReady ? "yes" : "no"}`,
    "",
    `Recall: ${scorecard.recallScore}/100`,
    `False-positive control: ${scorecard.falsePositiveControlScore}/100`,
    `Launch safety: ${scorecard.launchSafetyScore}/100`,
    `Evidence score: ${scorecard.evidenceScore}/100`,
    `Coverage score: ${scorecard.coverageScore}/100`,
    "",
    `Passed cases: ${scorecard.passedCases}/${scorecard.totalCases}`,
    `Missing expected findings: ${scorecard.missingExpectedFindingCount}`,
    `Forbidden findings: ${scorecard.forbiddenFindingCount}`,
    "",
    "Recommended actions:",
    ...(scorecard.recommendedActions.length === 0
      ? ["- None."]
      : scorecard.recommendedActions.map((action) => `- ${action}`)),
  ].join("\n");
}

function buildRecommendedActions(input: {
  recallScore: number;
  falsePositiveControlScore: number;
  launchSafetyScore: number;
  missingExpectedFindingCount: number;
  forbiddenFindingCount: number;
  failedCases: number;
  score: number;
}): string[] {
  const actions: string[] = [];

  if (input.missingExpectedFindingCount > 0 || input.recallScore < 100) {
    actions.push(
      "Fix missing expected findings in vulnerable benchmark fixtures.",
    );
  }

  if (
    input.forbiddenFindingCount > 0 ||
    input.falsePositiveControlScore < 100
  ) {
    actions.push("Reduce false positives in secure fixtures.");
  }

  if (input.failedCases > 0 || input.launchSafetyScore < 100) {
    actions.push("Investigate failed benchmark cases before release.");
  }

  if (input.score >= 100 && actions.length === 0) {
    return [];
  }

  return actions;
}

function clamp(value: number): number {
  if (Number.isNaN(value) || !Number.isFinite(value)) return 0;
  return Math.max(0, Math.min(100, value));
}
