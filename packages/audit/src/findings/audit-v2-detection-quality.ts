import type { DetectionResult } from "../types/pattern";
import type { AuditEvidenceBundle } from "./audit-evidence";
import type { ConfidenceExplanation } from "./confidence-explainer";
import type { ExploitScenario } from "./exploit-scenario-builder";
import type { FixGuidance } from "./fix-guidance-builder";
const COVERAGE_COMPLETENESS_ID = "coverage_completeness";
const FALSE_POSITIVE_RISK_ID = "false_positive_risk";
const LAUNCH_READINESS_ID = "launch_readiness";
const CRITICAL_TEXT = "critical";
const THRESHOLD_15 = 15;
const THRESHOLD_20 = 20;
const THRESHOLD_25 = 25;
const THRESHOLD_30 = 30;
const THRESHOLD_35 = 35;
const THRESHOLD_40 = 40;
const THRESHOLD_45 = 45;
const THRESHOLD_55 = 55;
const THRESHOLD_60 = 60;
const THRESHOLD_70 = 70;
const THRESHOLD_80 = 80;
const THRESHOLD_90 = 90;

const MAX_SCORE = 100;
const EVIDENCE_STRENGTH = "evidence_strength";
const CONFIDENCE_QUALITY = "confidence_quality";
const EXPLOITABILITY_CLARITY = "exploitability_clarity";
const FIX_GUIDANCE_QUALITY = "fix_guidance_quality";
const NO_FINDINGS_WERE_PRODUCED = "No findings were produced.";

export type AuditV2QualityGrade = "A" | "B" | "C" | "D" | "F";

export type AuditV2QualityDimension =
  | "evidence_strength"
  | "confidence_quality"
  | "exploitability_clarity"
  | "fix_guidance_quality"
  | "launch_readiness"
  | "false_positive_risk"
  | "coverage_completeness";

export type AuditV2QualityDimensionScore = {
  dimension: AuditV2QualityDimension;
  score: number;
  grade: AuditV2QualityGrade;
  reason: string;
  strengths: string[];
  weaknesses: string[];
};

export type AuditV2DetectionQualityReport = {
  overallScore: number;
  overallGrade: AuditV2QualityGrade;
  launchBlockingFindings: number;
  highConfidenceFindings: number;
  mediumConfidenceFindings: number;
  lowConfidenceFindings: number;
  criticalFindings: number;
  highFindings: number;
  warningFindings: number;
  infoFindings: number;
  dimensions: AuditV2QualityDimensionScore[];
  strengths: string[];
  weaknesses: string[];
  recommendedNextActions: string[];
  summary: string;
};

export type AuditV2DetectionQualityInput = {
  findings: DetectionResult[];
  evidenceBundles?: AuditEvidenceBundle[];
  confidenceExplanations?: ConfidenceExplanation[];
  exploitScenarios?: ExploitScenario[];
  fixGuidance?: FixGuidance[];
};

export function evaluateAuditV2DetectionQuality(
  input: AuditV2DetectionQualityInput,
): AuditV2DetectionQualityReport {
  const findings = input.findings.filter(
    (finding) => finding.status === "found",
  );

  const dimensions = [
    scoreEvidenceStrength(findings, input.evidenceBundles ?? []),
    scoreConfidenceQuality(findings, input.confidenceExplanations ?? []),
    scoreExploitabilityClarity(findings, input.exploitScenarios ?? []),
    scoreFixGuidanceQuality(findings, input.fixGuidance ?? []),
    scoreLaunchReadiness(findings),
    scoreFalsePositiveRisk(findings, input.confidenceExplanations ?? []),
    scoreCoverageCompleteness(findings),
  ];

  const overallScore = Math.round(
    dimensions.reduce((total, item) => total + item.score, 0) /
      Math.max(1, dimensions.length),
  );

  const strengths = unique(dimensions.flatMap((item) => item.strengths));
  const weaknesses = unique(dimensions.flatMap((item) => item.weaknesses));
  const recommendedNextActions = buildRecommendedNextActions(
    dimensions,
    findings,
  );

  return {
    overallScore,
    overallGrade: gradeFromScore(overallScore),
    launchBlockingFindings: findings.filter((finding) => finding.launchBlocking)
      .length,
    highConfidenceFindings: findings.filter(
      (finding) => finding.confidence === "high",
    ).length,
    mediumConfidenceFindings: findings.filter(
      (finding) => finding.confidence === "medium",
    ).length,
    lowConfidenceFindings: findings.filter(
      (finding) => finding.confidence === "low",
    ).length,
    criticalFindings: findings.filter(
      (finding) => finding.severity === CRITICAL_TEXT,
    ).length,
    highFindings: findings.filter((finding) => finding.severity === "high")
      .length,
    warningFindings: findings.filter(
      (finding) => finding.severity === "warning",
    ).length,
    infoFindings: findings.filter((finding) => finding.severity === "info")
      .length,
    dimensions,
    strengths,
    weaknesses,
    recommendedNextActions,
    summary: `Audit v2 detection quality is ${gradeFromScore(overallScore)} at ${overallScore}/100.`,
  };
}

export function scoreEvidenceStrength(
  findings: DetectionResult[],
  evidenceBundles: AuditEvidenceBundle[],
): AuditV2QualityDimensionScore {
  if (findings.length === 0) {
    return dimension(
      EVIDENCE_STRENGTH,
      MAX_SCORE,
      NO_FINDINGS_WERE_PRODUCED,
      ["No unsubstantiated findings."],
      [],
    );
  }

  const withNotes = findings.filter((finding) =>
    Boolean(finding.note?.trim()),
  ).length;
  const bundleRatio = Math.min(1, evidenceBundles.length / findings.length);
  const noteRatio = withNotes / findings.length;

  return dimension(
    EVIDENCE_STRENGTH,
    Math.round(THRESHOLD_45 + noteRatio * THRESHOLD_35 + bundleRatio * THRESHOLD_20),
    "Evidence strength measures whether findings include notes and structured evidence.",
    [
      withNotes > 0 ? `${withNotes} finding(s) include evidence notes.` : "",
      evidenceBundles.length > 0
        ? `${evidenceBundles.length} structured evidence bundle(s) are available.`
        : "",
    ].filter(Boolean),
    [
      withNotes < findings.length
        ? `${findings.length - withNotes} finding(s) lack evidence notes.`
        : "",
      evidenceBundles.length === 0
        ? "No structured evidence bundles were provided."
        : "",
    ].filter(Boolean),
  );
}

export function scoreConfidenceQuality(
  findings: DetectionResult[],
  explanations: ConfidenceExplanation[],
): AuditV2QualityDimensionScore {
  if (findings.length === 0) {
    return dimension(
      CONFIDENCE_QUALITY,
      MAX_SCORE,
      NO_FINDINGS_WERE_PRODUCED,
      ["No uncertain findings."],
      [],
    );
  }

  const high = findings.filter(
    (finding) => finding.confidence === "high",
  ).length;
  const medium = findings.filter(
    (finding) => finding.confidence === "medium",
  ).length;
  const low = findings.filter((finding) => finding.confidence === "low").length;
  const explanationRatio = Math.min(1, explanations.length / findings.length);

  return dimension(
    CONFIDENCE_QUALITY,
    Math.round(
      (high / findings.length) * THRESHOLD_60 +
        (medium / findings.length) * THRESHOLD_35 +
        explanationRatio * THRESHOLD_25 -
        low * 5,
    ),
    "Confidence quality measures confidence distribution and explanation coverage.",
    [
      high > 0 ? `${high} high-confidence finding(s).` : "",
      explanations.length > 0
        ? `${explanations.length} confidence explanation(s) are available.`
        : "",
    ].filter(Boolean),
    [
      medium > 0 ? `${medium} medium-confidence finding(s) need review.` : "",
      low > 0 ? `${low} low-confidence finding(s) may be noisy.` : "",
      explanations.length < findings.length
        ? "Not every finding has a confidence explanation."
        : "",
    ].filter(Boolean),
  );
}

export function scoreExploitabilityClarity(
  findings: DetectionResult[],
  scenarios: ExploitScenario[],
): AuditV2QualityDimensionScore {
  if (findings.length === 0) {
    return dimension(
      EXPLOITABILITY_CLARITY,
      MAX_SCORE,
      "No findings require exploitability explanation.",
      ["No exploit paths to explain."],
      [],
    );
  }

  const ratio = Math.min(1, scenarios.length / findings.length);
  const completeRatio =
    scenarios.length === 0
      ? 0
      : scenarios.filter(isCompleteScenario).length / scenarios.length;

  return dimension(
    EXPLOITABILITY_CLARITY,
    Math.round(THRESHOLD_35 + ratio * THRESHOLD_40 + completeRatio * THRESHOLD_25),
    "Exploitability clarity measures attacker-goal and scenario completeness.",
    [
      scenarios.length > 0
        ? `${scenarios.length} exploit scenario(s) were generated.`
        : "",
      completeRatio === 1 && scenarios.length > 0
        ? "All exploit scenarios are structurally complete."
        : "",
    ].filter(Boolean),
    [
      scenarios.length < findings.length
        ? "Some findings do not have exploit scenarios."
        : "",
      completeRatio < 1 && scenarios.length > 0
        ? "Some exploit scenarios are incomplete."
        : "",
    ].filter(Boolean),
  );
}

export function scoreFixGuidanceQuality(
  findings: DetectionResult[],
  guidance: FixGuidance[],
): AuditV2QualityDimensionScore {
  if (findings.length === 0) {
    return dimension(
      FIX_GUIDANCE_QUALITY,
      MAX_SCORE,
      "No findings require fix guidance.",
      ["No fixes required."],
      [],
    );
  }

  const ratio = Math.min(1, guidance.length / findings.length);
  const completeRatio =
    guidance.length === 0
      ? 0
      : guidance.filter(isCompleteGuidance).length / guidance.length;

  return dimension(
    FIX_GUIDANCE_QUALITY,
    Math.round(THRESHOLD_30 + ratio * THRESHOLD_35 + completeRatio * THRESHOLD_35),
    "Fix guidance quality measures practical remediation and validation coverage.",
    [
      guidance.length > 0 ? `${guidance.length} fix guidance item(s).` : "",
      completeRatio === 1 && guidance.length > 0
        ? "All fix guidance items include steps, validation, and regression tests."
        : "",
    ].filter(Boolean),
    [
      guidance.length < findings.length
        ? "Some findings do not have fix guidance."
        : "",
      completeRatio < 1 && guidance.length > 0
        ? "Some guidance items are incomplete."
        : "",
    ].filter(Boolean),
  );
}

export function scoreLaunchReadiness(
  findings: DetectionResult[],
): AuditV2QualityDimensionScore {
  const critical = findings.filter(
    (finding) => finding.severity === CRITICAL_TEXT,
  ).length;
  const highBlocking = findings.filter(
    (finding) => finding.severity === "high" && finding.launchBlocking,
  ).length;
  const launchBlocking = findings.filter(
    (finding) => finding.launchBlocking,
  ).length;

  return dimension(
    LAUNCH_READINESS_ID,
    MAX_SCORE - critical * THRESHOLD_25 - highBlocking * THRESHOLD_15 - launchBlocking * 5,
    "Launch readiness measures critical and high launch-blocking risks.",
    [
      critical === 0 ? "No critical findings." : "",
      highBlocking === 0 ? "No high launch-blocking findings." : "",
    ].filter(Boolean),
    [
      critical > 0 ? `${critical} critical finding(s) block launch.` : "",
      highBlocking > 0
        ? `${highBlocking} high launch-blocking finding(s) require fixes.`
        : "",
    ].filter(Boolean),
  );
}

export function scoreFalsePositiveRisk(
  findings: DetectionResult[],
  explanations: ConfidenceExplanation[],
): AuditV2QualityDimensionScore {
  if (findings.length === 0) {
    return dimension(
      FALSE_POSITIVE_RISK_ID,
      MAX_SCORE,
      NO_FINDINGS_WERE_PRODUCED,
      ["No noisy findings."],
      [],
    );
  }

  const low = findings.filter((finding) => finding.confidence === "low").length;
  const medium = findings.filter(
    (finding) => finding.confidence === "medium",
  ).length;
  const highFalsePositive = explanations.filter(
    (item) => item.falsePositiveRisk === "high",
  ).length;

  return dimension(
    FALSE_POSITIVE_RISK_ID,
    MAX_SCORE - low * THRESHOLD_20 - medium * 8 - highFalsePositive * 10,
    "False-positive risk measures how much manual review is needed.",
    [
      low === 0 ? "No low-confidence findings." : "",
      highFalsePositive === 0
        ? "No explained high false-positive-risk findings."
        : "",
    ].filter(Boolean),
    [
      low > 0 ? `${low} low-confidence finding(s).` : "",
      medium > 0 ? `${medium} medium-confidence finding(s) need review.` : "",
      highFalsePositive > 0
        ? `${highFalsePositive} finding(s) have high false-positive risk.`
        : "",
    ].filter(Boolean),
  );
}

export function scoreCoverageCompleteness(
  findings: DetectionResult[],
): AuditV2QualityDimensionScore {
  const ids = new Set(findings.map((finding) => finding.patternId));
  const covered = [
    ids.has("P04-V2") || ids.has("P04"),
    ids.has("P06-V2") || ids.has("P06"),
    ids.has("P07-V2") || ids.has("P07"),
    ids.has("P10-V2"),
    ids.has("P12-V2") || ids.has("P12"),
    ids.has("P15-V2"),
    ids.has("P18-V2"),
    ids.has("P19-V2"),
    ids.has("P20-V2"),
    ids.has("P21-V2"),
  ].filter(Boolean).length;

  return dimension(
    COVERAGE_COMPLETENESS_ID,
    Math.round(THRESHOLD_55 + (covered / 10) * THRESHOLD_45),
    "Coverage completeness measures represented SaaS risk families.",
    [`${covered} major security family/families represented in findings.`],
    [
      covered < 5
        ? "Current finding set does not demonstrate broad coverage across major SaaS risk families."
        : "",
    ].filter(Boolean),
  );
}

export function gradeFromScore(score: number): AuditV2QualityGrade {
  if (score >= THRESHOLD_90) return "A";
  if (score >= THRESHOLD_80) return "B";
  if (score >= THRESHOLD_70) return "C";
  if (score >= THRESHOLD_60) return "D";
  return "F";
}

export function formatAuditV2DetectionQualityMarkdown(
  report: AuditV2DetectionQualityReport,
): string {
  return [
    `### Audit v2 Detection Quality: ${report.overallGrade} (${report.overallScore}/100)`,
    "",
    report.summary,
    "",
    "Finding mix:",
    `- Critical: ${report.criticalFindings}`,
    `- High: ${report.highFindings}`,
    `- Warning: ${report.warningFindings}`,
    `- Info: ${report.infoFindings}`,
    "",
    "Dimensions:",
    ...report.dimensions.map(
      (item) =>
        `- ${item.dimension}: ${item.grade} (${item.score}/100) — ${item.reason}`,
    ),
    "",
    "Strengths:",
    ...report.strengths.map((item) => `- ${item}`),
    "",
    "Weaknesses:",
    ...report.weaknesses.map((item) => `- ${item}`),
    "",
    "Recommended next actions:",
    ...report.recommendedNextActions.map((item) => `- ${item}`),
  ].join("\n");
}

function dimension(
  dimension: AuditV2QualityDimension,
  score: number,
  reason: string,
  strengths: string[],
  weaknesses: string[],
): AuditV2QualityDimensionScore {
  const safeScore = Math.max(0, Math.min(MAX_SCORE, Math.round(score)));

  return {
    dimension,
    score: safeScore,
    grade: gradeFromScore(safeScore),
    reason,
    strengths,
    weaknesses,
  };
}

function buildRecommendedNextActions(
  dimensions: AuditV2QualityDimensionScore[],
  findings: DetectionResult[],
): string[] {
  const actions: string[] = [];

  for (const item of dimensions.filter((dimension) => dimension.score < THRESHOLD_80)) {
    if (item.dimension === EVIDENCE_STRENGTH)
      actions.push(
        "Add structured evidence bundles and exact line notes for every finding.",
      );
    if (item.dimension === CONFIDENCE_QUALITY)
      actions.push(
        "Add confidence explanations and reduce medium/low-confidence ambiguity.",
      );
    if (item.dimension === EXPLOITABILITY_CLARITY)
      actions.push(
        "Generate exploit scenarios for all launch-blocking findings.",
      );
    if (item.dimension === FIX_GUIDANCE_QUALITY)
      actions.push(
        "Generate practical fix guidance with commands, tests, and do-not-do notes.",
      );
    if (item.dimension === LAUNCH_READINESS_ID)
      actions.push(
        "Fix all critical and high launch-blocking findings before release.",
      );
    if (item.dimension === FALSE_POSITIVE_RISK_ID)
      actions.push(
        "Manually review low-confidence findings and improve detector precision.",
      );
    if (item.dimension === COVERAGE_COMPLETENESS_ID)
      actions.push(
        "Run audit v2 against fixtures covering auth, IDOR, validation, rate limit, boundary, RLS, dependencies, and config.",
      );
  }

  if (findings.some((finding) => finding.severity === CRITICAL_TEXT)) {
    actions.push(
      "Prioritize critical findings before adding new detector features.",
    );
  }

  return unique(
    actions.length > 0
      ? actions
      : [
          "Maintain the current quality bar and add regression fixtures for new detector families.",
        ],
  );
}

function isCompleteScenario(item: ExploitScenario): boolean {
  return (
    item.preconditions.length > 0 &&
    item.steps.length >= 3 &&
    item.businessImpact.length > 0 &&
    item.technicalImpact.length > 0 &&
    item.recommendedControls.length > 0
  );
}

function isCompleteGuidance(item: FixGuidance): boolean {
  return (
    item.steps.length > 0 &&
    item.validation.length > 0 &&
    item.doNotDo.length > 0 &&
    item.regressionTests.length > 0 &&
    item.safeFixStrategy.length > 0
  );
}

function unique<T>(items: T[]): T[] {
  return [...new Set(items.filter(Boolean))];
}
