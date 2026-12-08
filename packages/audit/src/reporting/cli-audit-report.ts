import type { DetectionResult } from "../types/pattern";
import type { AuditFindingGroup } from "./finding-groups";
import {
  describeAuditFindingForUsers,
  summarizeAuditFindingPresentations,
  type AuditFindingPresentation,
  type AuditScoreImpact,
  type AuditUserFacingGroup,
} from "./finding-presentation";
import { enrichFindingGroups } from "./finding-group-narratives";
const SUPPRESSED_SAFE_PATTERNS_ID_2 = "suppressed_safe_patterns";

const SUPPRESSED_SAFE_PATTERNS_ID = SUPPRESSED_SAFE_PATTERNS_ID_2;
const CONFIRMED_ISSUES_TEXT = "Confirmed issues";
const LIKELY_ISSUES_TEXT = "Likely issues";
const REVIEW_ITEMS_TEXT = "Review items";
const CRITICAL_TEXT = "critical";
const THRESHOLD_0_25 = 0.25;
const THRESHOLD_0_45 = 0.45;
const THRESHOLD_0_65 = 0.65;
const THRESHOLD_0_7 = 0.7;
const THRESHOLD_0_75 = 0.75;
const THRESHOLD_12 = 12;
const THRESHOLD_16 = 16;
const THRESHOLD_18 = 18;
const THRESHOLD_20 = 20;
const THRESHOLD_25 = 25;
const THRESHOLD_30 = 30;
const THRESHOLD_60 = 60;
const THRESHOLD_70 = 70;
const THRESHOLD_80 = 80;
const THRESHOLD_85 = 85;
const THRESHOLD_90 = 90;
const THRESHOLD_97 = 97;

const MAX_SCORE = 100;

export type AuditCliReportInput = {
  rootDir: string;
  fileCount: number;
  findingCount: number;
  launchBlockingCount: number;
  findingGroups: AuditFindingGroup[];
  auditV2Contract?: {
    patternsRun: number;
    patternIdsRun: string[];
    findingCount: number;
    detectorErrorCount?: number;
  };
  scanLimitations?: string[];
  diagnostics?: {
    detectorErrorCount: number;
    failedDetectorIds: string[];
    detectorErrors?: Array<{
      patternId: string;
      file: string;
      message: string;
    }>;
  };
  findings: DetectionResult[];
};

export function calculateAuditSecurityScore(
  result: Pick<AuditCliReportInput, "findingCount" | "launchBlockingCount"> & {
    fileCount?: number;
    findings?: readonly Pick<
      DetectionResult,
      "severity" | "confidence" | "status" | "patternId"
    >[];
  },
): number {
  if (result.fileCount === 0) {
    return 0;
  }

  const scoredFindings = (result.findings ?? []).filter(
    (finding) => finding.status === "found" || finding.status === "low_confidence",
  );

  if (scoredFindings.length > 0) {
    return calculateFindingWeightedAuditSecurityScore({
      findings: scoredFindings,
      fileCount: result.fileCount,
    });
  }

  const nonBlockingCount = Math.max(
    0,
    result.findingCount - result.launchBlockingCount,
  );

  if (result.findingCount <= 0) {
    return MAX_SCORE;
  }

  const launchBlockingPenalty =
    result.launchBlockingCount <= 0
      ? 0
      : Math.min(THRESHOLD_85, THRESHOLD_25 + result.launchBlockingCount * 4);

  const nonBlockingPenalty =
    result.launchBlockingCount <= 0
      ? Math.min(THRESHOLD_25, 8 + nonBlockingCount * 4)
      : Math.min(THRESHOLD_20, nonBlockingCount * 3);

  return Math.max(
    0,
    Math.min(MAX_SCORE, Math.round(MAX_SCORE - launchBlockingPenalty - nonBlockingPenalty)),
  );
}

// Per-severity penalty weight for the first "unit" of risk in that bucket.
// Criticals dominate; info barely moves the score.
const SEVERITY_PENALTY_WEIGHT: Record<string, number> = {
  critical: THRESHOLD_30,
  high: THRESHOLD_16,
  warning: 9,
  info: 3,
};
const CONFIDENCE_IMPACT_FACTOR: Record<string, number> = {
  high: 1,
  medium: THRESHOLD_0_75,
  low: THRESHOLD_0_45,
};
const DENSITY_PENALTY_FACTOR = THRESHOLD_12;
const DENSITY_PENALTY_CAP = 10;

/**
 * Diminishing-returns transform. The first unit of risk in a severity bucket
 * counts fully; each additional unit adds progressively less. This keeps
 * repeated findings concerning without letting raw volume linearly collapse the
 * score, and — combined with additive (not ceiling-pinned) penalties — makes the
 * score strictly responsive: fixing any finding shrinks its bucket and raises
 * the score, instead of staying pinned at a hard ceiling until the last blocker
 * is removed.
 */
function effectiveRiskUnits(units: number): number {
  if (units <= 0) return 0;
  if (units <= 1) return units;
  return 1 + Math.log2(units);
}

/**
 * Per-finding contribution to its severity bucket, in [0, 1]. Review-only and
 * suppressed findings map to NONE impact and contribute 0, so uncertain items
 * never fail the score.
 */
function findingRiskUnit(
  finding: Pick<
    DetectionResult,
    "severity" | "confidence" | "status" | "patternId"
  >,
): number {
  const confidenceFactor =
    CONFIDENCE_IMPACT_FACTOR[finding.confidence] ?? THRESHOLD_0_45;
  const statusFactor = finding.status === "low_confidence" ? THRESHOLD_0_7 : 1;
  const falsePositiveProneFactor =
    finding.patternId === "P04-V2" && finding.confidence !== "high"
      ? THRESHOLD_0_75
      : 1;
  const scoreImpactFactor = scoreFactorForImpact(
    describeAuditFindingForUsers(finding).scoreImpact,
  );

  return (
    confidenceFactor *
    statusFactor *
    falsePositiveProneFactor *
    scoreImpactFactor
  );
}

function calculateFindingWeightedAuditSecurityScore(input: {
  findings: readonly Pick<
    DetectionResult,
    "severity" | "confidence" | "status" | "patternId"
  >[];
  fileCount?: number;
}): number {
  if (input.findings.length === 0) return MAX_SCORE;

  const fileCount = Math.max(1, input.fileCount ?? input.findings.length);

  const unitsBySeverity: Record<string, number> = {
    critical: 0,
    high: 0,
    warning: 0,
    info: 0,
  };
  let totalRiskUnits = 0;

  for (const finding of input.findings) {
    const unit = findingRiskUnit(finding);
    const severity =
      finding.severity in unitsBySeverity ? finding.severity : "warning";
    unitsBySeverity[severity] += unit;
    totalRiskUnits += unit;
  }

  // Each severity bucket is damped by diminishing returns before being summed,
  // so severity still dominates but no bucket linearly destroys the score.
  const severityPenalty = Object.entries(unitsBySeverity).reduce(
    (total, [severity, units]) =>
      total + (SEVERITY_PENALTY_WEIGHT[severity] ?? 0) * effectiveRiskUnits(units),
    0,
  );

  // Small, capped density term: genuinely dense repos score a little lower,
  // but this can never reintroduce raw-volume collapse.
  const densityPenalty = Math.min(
    DENSITY_PENALTY_CAP,
    Math.round((totalRiskUnits / fileCount) * DENSITY_PENALTY_FACTOR),
  );

  const score = MAX_SCORE - severityPenalty - densityPenalty;

  return Math.max(0, Math.min(MAX_SCORE, Math.round(score)));
}

function scoreFactorForImpact(impact: AuditScoreImpact): number {
  if (impact === "STRONG") return 1;
  if (impact === "MODERATE") return THRESHOLD_0_65;
  if (impact === "LIGHT") return THRESHOLD_0_25;
  return 0;
}

export function gradeAuditSecurityScore(score: number): string {
  if (score >= THRESHOLD_97) return "A+";
  if (score >= THRESHOLD_90) return "A";
  if (score >= THRESHOLD_80) return "B";
  if (score >= THRESHOLD_70) return "C";
  if (score >= THRESHOLD_60) return "D";
  return "F";
}

export function getLaunchReadinessLabel(
  launchBlockingCount: number,
  findingCount = launchBlockingCount,
  fileCount?: number,
): string {
  if (fileCount === 0) {
    return "No supported files scanned";
  }

  if (findingCount <= 0) {
    return "Ready for security review";
  }

  if (launchBlockingCount <= 0) {
    return "Review required";
  }

  if (launchBlockingCount <= 3) {
    return "Needs fixes before launch";
  }

  return "Not ready";
}

export function formatAuditCliReport(result: AuditCliReportInput): string {
  const lines: string[] = [];
  const groups = enrichFindingGroups(result.findingGroups);
  const blockers = groups.filter((group) => group.launchBlockingCount > 0);
  const reviewOnly = groups.filter((group) => group.isReviewOnly);
  const findingClasses = classifyReportFindings(result.findings);
  const groupSections = groupFindingsByUserFacingSection(result, groups);
  const score = calculateAuditSecurityScore(result);
  const grade = result.fileCount === 0 ? "N/A" : gradeAuditSecurityScore(score);
  const launchReadiness = getLaunchReadinessLabel(
    result.launchBlockingCount,
    result.findingCount,
    result.fileCount,
  );

  lines.push("");
  lines.push("\u001b[1m\u001b[32mPROCLI AUDIT REPORT\u001b[39m\u001b[22m");
  lines.push("\u001b[2m────────────────────────────────────────\u001b[22m");
  lines.push("");
  lines.push(`Files scanned: ${result.fileCount}`);
  lines.push(`Security score: ${score}/100 - ${grade}`);
  lines.push(`Launch readiness: ${launchReadiness}`);
  lines.push(
    `Findings grouped: ${result.findingCount} finding(s) across ${result.findingGroups.length} file(s)`,
  );
  lines.push(
    `Findings: ${result.findingCount} across ${result.findingGroups.length} file(s).`,
  );
  lines.push(`Launch-blocking findings: ${result.launchBlockingCount}`);
  lines.push(`Launch blockers: ${result.launchBlockingCount}`);
  lines.push(
    `Evidence classes: ${findingClasses.confirmed} confirmed, ${findingClasses.likely} likely, ${findingClasses.review} review/unproven.`,
  );
  lines.push(
    `User-facing groups: ${findingClasses.confirmed} confirmed issue(s), ${findingClasses.likely} likely issue(s), ${findingClasses.review} review item(s).`,
  );

  if (result.auditV2Contract) {
    lines.push(
      `Contract coverage: ${result.auditV2Contract.patternsRun} pattern(s) checked.`,
    );
  }

  addScanLimitationLines(lines, result);

  if (result.findingCount === 0) {
    lines.push("");
    if (result.fileCount === 0) {
      lines.push("No supported files were scanned.");
      lines.push("Run audit against a project with supported source files.");
      lines.push("");
      return lines.join("\n");
    }

    lines.push("No findings detected.");
    lines.push("No audit checks failed for this repo in the patterns that ran.");
    lines.push("");
    return lines.join("\n");
  }

  addUserFacingSection(lines, CONFIRMED_ISSUES_TEXT, groupSections.confirmed_issues, result);
  addUserFacingSection(lines, LIKELY_ISSUES_TEXT, groupSections.likely_issues, result);
  addUserFacingSection(lines, REVIEW_ITEMS_TEXT, groupSections.review_items, result);

  lines.push("");
  lines.push("\u001b[1mTop launch blockers\u001b[22m");
  lines.push("\u001b[2m────────────────────────────────────────\u001b[22m");

  for (const [index, group] of blockers.slice(0, 7).entries()) {
    lines.push("");
    lines.push(`\u001b[1m\u001b[31m${index + 1}. ${group.file}\u001b[39m\u001b[22m`);
    lines.push("");
    lines.push(`   \u001b[1mRisk:\u001b[22m ${group.riskNarrative}`);

    const problemText = group.problems.join(", ");
    if (!group.riskNarrative.toLowerCase().includes(problemText.toLowerCase())) {
      lines.push(`   \u001b[1mProblems:\u001b[22m ${problemText}.`);
    }

    lines.push("");
    lines.push("   \u001b[1mFix order:\u001b[22m");

    for (const [fixIndex, fix] of group.fixOrder.slice(0, 4).entries()) {
      lines.push(`   ${fixIndex + 1}) ${fix}`);
    }

    addContextGuidanceLines({
      lines,
      result,
      file: group.file,
      patternIds: group.patternIds,
    });

    lines.push("");
    lines.push("   \u001b[1mChecks:\u001b[22m");

    for (const check of buildGroupChecks(group)) {
      lines.push(`   - ${check}`);
    }
  }

  const nonBlockingCount = result.findingCount - result.launchBlockingCount;

  if (nonBlockingCount > 0) {
    lines.push(`Non-blocking findings: ${nonBlockingCount}`);
  }

  if (reviewOnly.length > 0) {
    lines.push(`Review-only / low-confidence groups: ${reviewOnly.length}`);
  }

  lines.push("");
  lines.push("\u001b[2mFull detail: run procli audit --json for machine-readable evidence.\u001b[22m");
  lines.push("");

  return lines.join("\n");
}

function addScanLimitationLines(
  lines: string[],
  result: AuditCliReportInput,
): void {
  const limitations = uniqueStrings(result.scanLimitations ?? []);
  const detectorErrors = result.diagnostics?.detectorErrors ?? [];

  if (limitations.length === 0 && detectorErrors.length === 0) {
    return;
  }

  lines.push("");
  lines.push("\u001b[1mScan limitations\u001b[22m");

  for (const limitation of limitations.slice(0, 3)) {
    lines.push(`- ${limitation}`);
  }

  for (const error of detectorErrors.slice(0, 3)) {
    lines.push(`- ${error.patternId} on ${error.file}: ${error.message}`);
  }
}

function uniqueStrings(values: readonly string[]): string[] {
  return [...new Set(values.filter((value) => value.trim().length > 0))];
}

function classifyReportFindings(findings: readonly DetectionResult[]): {
  confirmed: number;
  likely: number;
  review: number;
} {
  const summary = summarizeAuditFindingPresentations(findings);

  return {
    confirmed: summary.CONFIRMED,
    likely: summary.LIKELY,
    review: summary.REVIEW + summary.UNPROVEN,
  };
}

function groupFindingsByUserFacingSection(
  result: AuditCliReportInput,
  groups: ReturnType<typeof enrichFindingGroups>,
): Record<Exclude<AuditUserFacingGroup, "suppressed_safe_patterns">, typeof groups> {
  return groups.reduce(
    (sections, group) => {
      const presentation = presentationForGroup(result, group);
      if (presentation.userFacingGroup === SUPPRESSED_SAFE_PATTERNS_ID) {
        return sections;
      }
      sections[presentation.userFacingGroup].push(group);
      return sections;
    },
    {
      confirmed_issues: [],
      likely_issues: [],
      review_items: [],
    } as Record<Exclude<AuditUserFacingGroup, "suppressed_safe_patterns">, typeof groups>,
  );
}

function addUserFacingSection(
  lines: string[],
  title: "Confirmed issues" | "Likely issues" | "Review items",
  groups: ReturnType<typeof enrichFindingGroups>,
  result: AuditCliReportInput,
): void {
  lines.push("");
  lines.push(`\u001b[1m${title}\u001b[22m`);
  lines.push("\u001b[2m----------------------------------------\u001b[22m");

  if (groups.length === 0) {
    lines.push(`No ${title.toLowerCase()} found.`);
    return;
  }

  if (title === REVIEW_ITEMS_TEXT) {
    lines.push(
      "These are review/configuration items, not confirmed vulnerabilities from local files alone.",
    );
  }

  for (const [index, group] of groups.slice(0, 7).entries()) {
    const presentation = presentationForGroup(result, group);
    lines.push("");
    lines.push(`\u001b[1m${index + 1}. ${group.file}\u001b[22m`);

    if (title === CONFIRMED_ISSUES_TEXT) {
      addConfirmedGroupLines(lines, group, presentation, result);
    } else if (title === LIKELY_ISSUES_TEXT) {
      addLikelyGroupLines(lines, group, presentation, result);
    } else {
      addReviewGroupLines(lines, group, presentation);
    }
  }
}

function addConfirmedGroupLines(
  lines: string[],
  group: ReturnType<typeof enrichFindingGroups>[number],
  presentation: AuditFindingPresentation,
  result: AuditCliReportInput,
): void {
  lines.push("   \u001b[1mStatus:\u001b[22m Confirmed issue");
  lines.push(`   \u001b[1mTitle:\u001b[22m ${presentation.title}`);
  lines.push(`   \u001b[1mSeverity/confidence:\u001b[22m ${group.highestSeverity}/${group.highestConfidence}`);
  lines.push(`   \u001b[1mEvidence:\u001b[22m ${evidenceSummary(group, presentation)}`);
  lines.push(`   \u001b[1mWhat Procli found:\u001b[22m ${presentation.whatProcliFound}`);
  lines.push(`   \u001b[1mWhy it matters:\u001b[22m ${presentation.whyItMatters}`);
  lines.push(`   \u001b[1mWhy Procli believes it is real:\u001b[22m ${presentation.whyProcliBelievesThisIsReal}`);
  lines.push(`   \u001b[1mSafe patterns checked:\u001b[22m ${asSentence(presentation.safePatternsChecked.join(", "))}`);
  lines.push(`   \u001b[1mSafe patterns found:\u001b[22m ${asSentence(presentation.safePatternsFound.join(", "))}`);
  lines.push(`   \u001b[1mWhat could happen:\u001b[22m ${presentation.whatCouldHappen}`);
  lines.push(`   \u001b[1mPractical fix:\u001b[22m ${presentation.fix}`);
  lines.push(`   \u001b[1mWhat not to do:\u001b[22m ${presentation.whatNotToDo[0] ?? "Do not suppress this without fixing the root cause."}`);
  lines.push(`   \u001b[1mAI-assistant fix instruction:\u001b[22m ${presentation.aiFixInstruction}`);

  addContextGuidanceLines({
    lines,
    result,
    file: group.file,
    patternIds: group.patternIds,
  });

  lines.push("");
  lines.push("   \u001b[1mChecks:\u001b[22m");

  for (const check of buildGroupChecks(group)) {
    lines.push(`   - ${check}`);
  }
}

function addLikelyGroupLines(
  lines: string[],
  group: ReturnType<typeof enrichFindingGroups>[number],
  presentation: AuditFindingPresentation,
  result: AuditCliReportInput,
): void {
  lines.push("   \u001b[1mStatus:\u001b[22m Likely issue");
  lines.push(`   \u001b[1mTitle:\u001b[22m ${presentation.title}`);
  lines.push(`   \u001b[1mSeverity/confidence:\u001b[22m ${group.highestSeverity}/${group.highestConfidence}`);
  lines.push(`   \u001b[1mEvidence:\u001b[22m ${evidenceSummary(group, presentation)}`);
  lines.push(`   \u001b[1mWhat Procli found:\u001b[22m ${presentation.whatProcliFound}`);
  lines.push(`   \u001b[1mWhy Procli believes it may be real:\u001b[22m ${presentation.whyProcliBelievesThisIsReal}`);
  lines.push(`   \u001b[1mEvidence still missing:\u001b[22m ${presentation.missingEvidence ?? "Confirm reachability and surrounding runtime controls."}`);
  lines.push(`   \u001b[1mScore impact:\u001b[22m ${presentation.scoreImpact.toLowerCase()}; verify before treating it as confirmed.`);
  lines.push(`   \u001b[1mFix guidance:\u001b[22m ${presentation.fix}`);
  lines.push(`   \u001b[1mAI-assistant fix instruction:\u001b[22m ${presentation.aiFixInstruction}`);

  addContextGuidanceLines({
    lines,
    result,
    file: group.file,
    patternIds: group.patternIds,
  });
}

function addReviewGroupLines(
  lines: string[],
  group: ReturnType<typeof enrichFindingGroups>[number],
  presentation: AuditFindingPresentation,
): void {
  lines.push("   \u001b[1mStatus:\u001b[22m Review/configuration item");
  lines.push(`   \u001b[1mTitle:\u001b[22m ${presentation.title}`);
  lines.push(`   \u001b[1mEvidence:\u001b[22m ${evidenceSummary(group, presentation)}`);
  lines.push(`   \u001b[1mWhat to verify:\u001b[22m ${asSentence(presentation.fixSteps[0] ?? group.problems.join(", "))}`);
  lines.push(`   \u001b[1mWhy this is only review:\u001b[22m ${presentation.whyThisIsOnlyReview ?? "Procli cannot prove the deployed runtime state from local files alone."}`);
  lines.push(`   \u001b[1mEvidence still missing:\u001b[22m ${presentation.missingEvidence ?? "Runtime or deployment context was not proven from local files."}`);
  lines.push(`   \u001b[1mScore impact:\u001b[22m ${presentation.scoreImpact.toLowerCase()}; it does not carry the same impact as a confirmed issue.`);
  lines.push(`   \u001b[1mSuggested check:\u001b[22m ${presentation.verificationSteps[0] ?? group.fixOrder[0] ?? group.primaryFinding.whatToDo}`);
}

function presentationForGroup(
  result: AuditCliReportInput,
  group: ReturnType<typeof enrichFindingGroups>[number],
): AuditFindingPresentation {
  const fullFinding = result.findings.find(
    (finding) =>
      finding.file === group.file &&
      group.patternIds.includes(finding.patternId) &&
      finding.line === group.primaryFinding.line,
  );

  return describeAuditFindingForUsers({
    patternId: group.primaryFinding.patternId,
    patternName: group.primaryFinding.patternName,
    title: group.primaryFinding.title,
    file: group.file,
    line: group.primaryFinding.line,
    status: fullFinding?.status ?? "found",
    severity: group.primaryFinding.severity,
    confidence: group.primaryFinding.confidence,
    whatIsWrong: group.primaryFinding.whatIsWrong,
    whyThisHappened: fullFinding?.whyThisHappened ?? group.primaryFinding.whatIsWrong,
    whatToDo: group.primaryFinding.whatToDo,
    note: fullFinding?.note,
  });
}

function evidenceSummary(
  group: ReturnType<typeof enrichFindingGroups>[number],
  presentation: AuditFindingPresentation,
): string {
  const location =
    group.lines.length > 0
      ? `${group.file}:${group.lines.slice(0, 3).join(",")}`
      : group.file;
  const parts = [
    `location ${location}`,
    presentation.riskySource ? `source: ${presentation.riskySource}` : undefined,
    presentation.dangerousSink ? `sink: ${presentation.dangerousSink}` : undefined,
    `missing control: ${presentation.missingControl}`,
  ].filter(Boolean);

  return parts.join("; ");
}

function asSentence(value: string): string {
  const trimmed = value.trim();
  if (!trimmed) return "";
  return /[.!?]$/.test(trimmed) ? trimmed : `${trimmed}.`;
}

function buildGroupChecks(group: ReturnType<typeof enrichFindingGroups>[number]): string[] {
  const checks: string[] = [];
  const lineText = group.lines.length > 0
    ? `line${group.lines.length === 1 ? "" : "s"} ${group.lines.slice(0, 4).join(", ")}`
    : "the reported location";

  for (const [index, problem] of group.problems.slice(0, 4).entries()) {
    const fix = group.fixOrder[index] ?? group.primaryFinding.whatToDo;
    checks.push(`${problem}: ${fix} Evidence: ${group.file} ${lineText}.`);
  }

  if (checks.length === 0) {
    checks.push(`Review ${group.primaryFinding.title}: ${group.primaryFinding.whatToDo}`);
  }

  return checks;
}

function evidenceTextForGroup(
  result: AuditCliReportInput,
  file: string,
  patternIds: readonly string[],
): string {
  return result.findings
    .filter((finding) => finding.file === file)
    .filter((finding) => patternIds.includes(finding.patternId))
    .map((finding) => finding.note ?? "")
    .filter(Boolean)
    .join("\n");
}

function extractMatch(text: string, pattern: RegExp): string | null {
  const match = text.match(pattern);
  return match?.[1]?.trim() ?? null;
}

function addContextGuidanceLines(input: {
  lines: string[];
  result: AuditCliReportInput;
  file: string;
  patternIds: readonly string[];
}): void {
  const evidence = evidenceTextForGroup(
    input.result,
    input.file,
    input.patternIds,
  );
  const guidance = buildContextGuidance(input.patternIds, evidence);

  if (guidance.length === 0) {
    return;
  }

  input.lines.push("");
  for (const line of guidance.slice(0, 5)) {
    input.lines.push(`   ${line}`);
  }
}

function buildContextGuidance(
  patternIds: readonly string[],
  evidence: string,
): string[] {
  const lines: string[] = [];

  if (patternIds.includes("P06-V2")) {
    const helper = extractMatch(evidence, /Helper:\s*([^\s(]+)/);
    const serviceFile =
      extractMatch(evidence, /Service file:\s*([^\n]+)/) ??
      extractMatch(evidence, /Helper:\s*[^\s]+\s*\(([^)]+)\)/);

    lines.push(
      helper
        ? `Context: request-controlled ID reaches helper ${helper}.`
        : "Context: request-controlled object ID reaches a database lookup.",
    );
    if (serviceFile) {
      lines.push(`Where to fix: add ownership scope inside ${serviceFile}, not only in the route.`);
    }
  }

  if (patternIds.includes("P04-V2")) {
    lines.push("Auth context: sensitive server-side behavior must be protected by a strong server-side auth guard.");
  }

  if (patternIds.includes("P08-V2")) {
    lines.push("Authorization context: privileged/admin behavior must use a trusted server-side role or permission check.");
  }

  if (patternIds.includes("P12-V2")) {
    lines.push("AI/provider call can be triggered before rate limit, quota, or abuse checks.");
  }

  if (patternIds.includes("P17-V2")) {
    lines.push("AI prompt context: separate trusted system instructions from untrusted user content.");
  }

  return lines;
}
