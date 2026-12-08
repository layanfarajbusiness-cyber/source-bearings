import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import type { AuditCommandOptions, AuditCommandResult } from "../commands/audit-command.types";
import {
  describeAuditFindingForUsers,
  selectUserFacingAuditFindings,
} from "@procli/audit/reporting/finding-presentation";
import type { DetectionResult } from "@procli/audit/types/pattern";
import type { Finding as QualityFinding } from "@procli/quality/findings/finding.types";
import type { QualityReport } from "@procli/quality/quality-result";
const RELEVANT_REPOSITORY_TESTS_PASS_TEXT = "Relevant repository tests pass.";
const SECRET_EXPOSURE_TEXT = "secret-exposure";
const AUTHORIZATION_TEXT = "authorization";
const NEEDS_REVIEW_ID = "needs_review";
const CONFIRMED_TEXT = "confirmed";
const CRITICAL_TEXT = "critical";
const THRESHOLD_11 = 11;
const THRESHOLD_12 = 12;
const THRESHOLD_14 = 14;
const THRESHOLD_15 = 15;
const THRESHOLD_17 = 17;
const THRESHOLD_18 = 18;
const THRESHOLD_24 = 24;
const THRESHOLD_26 = 26;
const THRESHOLD_28 = 28;
const THRESHOLD_30 = 30;
const THRESHOLD_34 = 34;
const THRESHOLD_35 = 35;
const THRESHOLD_36 = 36;
const THRESHOLD_39 = 39;
const THRESHOLD_40 = 40;
const THRESHOLD_45 = 45;
const THRESHOLD_50 = 50;
const THRESHOLD_52 = 52;
const THRESHOLD_59 = 59;
const THRESHOLD_60 = 60;
const THRESHOLD_70 = 70;
const THRESHOLD_76 = 76;
const THRESHOLD_79 = 79;
const THRESHOLD_80 = 80;
const THRESHOLD_90 = 90;
const THRESHOLD_92 = 92;
const HTTP_STATUS_500 = 500;

const MAX_SCORE = 100;
const AGENT_HANDOFF_FORBIDDEN_KEYS = new Set([
  "fingerprint",
  "ruleId",
  "ruleName",
  "ruleVersion",
  "ruleSetVersion",
  "analyzer",
  "detector",
  "patternId",
  "patternName",
  "auditV2",
  "experimentalCrossFile",
  "invocation",
  "options",
  "ignoredRules",
  "rulesEnabled",
  "rulesExecuted",
  "rulesFailed",
  "compatibility",
  "algorithmVersion",
  "weights",
  "factors",
  "rawScore",
  "direction",
  "rationale",
  "capsApplied",
  "verificationStatus",
  "confidence",
  "estimatedRemediationEffort",
  "breakingChangeRisk",
  "fixability",
  "rootPath",
  "rootDir",
]);

export const AGENT_JSON_SCHEMA_VERSION = "3.0";

type ScanType = "quality" | "audit";
type CompactSeverity = "critical" | "high" | "medium" | "low";
type Certainty = "confirmed" | "likely" | "needs_review";

type RepositoryContext = {
  root: string;
  packageManager?: string;
  scripts: Record<string, string>;
  testCommand?: string;
  envFiles: string[];
};

type CompactReport = {
  schemaVersion: string;
  scan: Record<string, unknown>;
  repository?: Record<string, unknown>;
  summary: Record<string, unknown>;
  findings: Array<Record<string, unknown>>;
};

export function renderAgentQualityJsonReport(
  report: QualityReport,
  options: { pretty?: boolean } = {},
): string {
  return stringifyCompact(
    stripAgentHandoffFields(buildAgentQualityReport(report)),
    options.pretty === true,
  );
}

export function renderAgentAuditJsonReport(
  result: AuditCommandResult,
  options: AuditCommandOptions & { pretty?: boolean } = {},
): string {
  return stringifyCompact(
    stripAgentHandoffFields(buildAgentAuditReport(result, options)),
    options.pretty === true,
  );
}

export function buildAgentQualityReport(report: QualityReport): CompactReport {
  const root = getString((report.project as Record<string, unknown>)?.rootPath) || process.cwd();
  const context = buildRepositoryContext(root);
  const limitations = buildQualityLimitations(report);
  const complete = limitations.length === 0 && (report.errors ?? []).length === 0;
  const findings = groupCompactFindings(
    report.findings.map((finding, index) =>
      qualityFindingToCompact(finding, index, context),
    ),
  );
  const summary = buildSummary({
    type: "quality",
    rawScore: report.summary.overallScore,
    findings,
    complete,
  });

  return omitEmpty({
    schemaVersion: AGENT_JSON_SCHEMA_VERSION,
    scan: {
      type: "quality",
      complete,
      filesAnalyzed: report.summary.filesScanned,
      filesSkipped: !complete && report.summary.filesSkipped > 0 ? report.summary.filesSkipped : undefined,
      limitations: limitations.length > 0 ? limitations : undefined,
    },
    repository: buildRepository(root),
    summary,
    findings,
  }) as CompactReport;
}

export function buildAgentAuditReport(
  result: AuditCommandResult,
  _options: AuditCommandOptions = {},
): CompactReport {
  const context = buildRepositoryContext(result.rootDir);
  const limitations = buildAuditLimitations(result);
  const complete = result.fileCount > 0 && limitations.length === 0;
  const findings = groupCompactFindings(
    selectUserFacingAuditFindings(result.findings).map((finding, index) =>
      auditFindingToCompact(finding, index, context),
    ),
  );
  const summary = buildSummary({
    type: "audit",
    rawScore: result.summary?.securityScore ?? MAX_SCORE,
    findings,
    complete,
    launchBlockingCount: result.launchBlockingCount,
  }) as Record<string, unknown>;

  return omitEmpty({
    schemaVersion: AGENT_JSON_SCHEMA_VERSION,
    scan: {
      type: "audit",
      complete,
      filesAnalyzed: result.fileCount,
      detectorErrorCount: result.diagnostics?.detectorErrorCount,
      failedDetectorIds: result.diagnostics?.failedDetectorIds,
      limitations: limitations.length > 0 ? limitations : undefined,
    },
    repository: buildRepository(result.rootDir),
    summary,
    findings,
  }) as CompactReport;
}

function qualityFindingToCompact(
  finding: QualityFinding,
  index: number,
  context: RepositoryContext,
): Record<string, unknown> {
  const line = positiveInteger(
    finding.startLine ?? getNumber((finding as Record<string, unknown>).line),
    1,
  );
  const explicitColumn =
    finding.startColumn && finding.startColumn > 1 ? finding.startColumn : undefined;
  const evidence = readEvidence({
    root: context.root,
    file: finding.filePath,
    line,
    explicitColumn,
  });
  const severity = normalizeQualitySeverity(finding.severity);
  const certainty = normalizeQualityCertainty(finding.confidence);
  const falsePositive = estimateFalsePositiveRisk({
    certainty,
    evidenceText: evidence.text,
    file: finding.filePath,
    severity,
  }) as Record<string, unknown>;
  const category = qualityCategory(finding);
  const recommendation = compactSteps([
    finding.recommendation,
    contextAwareTestStep(context),
  ]);

  return omitEmpty({
    id: `QUAL-${String(index + 1).padStart(3, "0")}`,
    name: compactName(finding.title),
    category: category === compactName(finding.title).toLowerCase().replace(/\s+/g, "-")
      ? undefined
      : category,
    severity,
    priority: priorityFor({ severity, certainty }),
    certainty,
    estimatedFalsePositiveRiskPercent: falsePositive.percent,
    falsePositiveReason: falsePositive.reason,
    file: normalizeRelativePath(finding.filePath),
    line,
    column: evidence.column ?? explicitColumn,
    endLine:
      finding.endLine && finding.endLine > line ? positiveInteger(finding.endLine, line) : undefined,
    problem: limitWords(firstNonDuplicate(finding.problem, finding.title), THRESHOLD_40),
    evidence: evidence.text,
    impact: limitWords(finding.whyItMatters, THRESHOLD_35),
    recommendation,
    verification: compactSteps([
      "The finding no longer appears in ProCLI JSON output.",
      context.testCommand ? `${context.testCommand} passes.` : RELEVANT_REPOSITORY_TESTS_PASS_TEXT,
    ], 3),
  }) as Record<string, unknown>;
}

function auditFindingToCompact(
  finding: DetectionResult,
  index: number,
  context: RepositoryContext,
): Record<string, unknown> {
  const line = positiveInteger(finding.line, 1);
  const category = securityCategory(finding);
  const evidence = readEvidence({
    root: context.root,
    file: finding.file,
    line,
    detectorEvidence: finding.note,
  });
  const severity = normalizeAuditSeverity(finding.severity);
  const presentation = describeAuditFindingForUsers(finding);
  const certainty =
    presentation.findingStatus === "CONFIRMED" ||
    (category === SECRET_EXPOSURE_TEXT && severity === CRITICAL_TEXT)
      ? CONFIRMED_TEXT
      : presentation.findingStatus === "LIKELY"
        ? "likely"
        : NEEDS_REVIEW_ID;
  const falsePositive = estimateFalsePositiveRisk({
    certainty,
    evidenceText: `${evidence.text ?? ""}\n${finding.note ?? ""}`,
    file: finding.file,
    severity,
  });

  return omitEmpty({
    id: `SEC-${String(index + 1).padStart(3, "0")}`,
    fingerprint: finding.fingerprint,
    name: securityName(category, finding),
    category,
    severity,
    priority: priorityFor({ severity, certainty, launchBlocking: finding.launchBlocking }),
    launchBlocking: finding.launchBlocking,
    certainty,
    findingStatus: presentation.findingStatus,
    scoreImpact: presentation.scoreImpact,
    userFacingGroup: presentation.userFacingGroup,
    evidenceComplete: presentation.evidenceComplete,
    riskySource: limitOptionalWords(presentation.riskySource, 10),
    dangerousSink: limitOptionalWords(presentation.dangerousSink, 10),
    missingControl: limitOptionalWords(presentation.missingControl, THRESHOLD_12),
    safePatternsChecked: compactSteps(presentation.safePatternsChecked, 3, 8),
    safePatternsFound: compactSteps(presentation.safePatternsFound, 2, 8),
    whatProcliFound: limitWords(presentation.whatProcliFound, THRESHOLD_26),
    whyProcliBelievesThisIsReal: limitWords(
      presentation.whyProcliBelievesThisIsReal,
      THRESHOLD_34,
    ),
    whyThisIsOnlyReview: presentation.whyThisIsOnlyReview
      ? limitWords(presentation.whyThisIsOnlyReview, THRESHOLD_26)
      : undefined,
    estimatedFalsePositiveRiskPercent: falsePositive.percent,
    falsePositiveReason: falsePositive.reason,
    file: normalizeRelativePath(finding.file),
    line,
    column: evidence.column,
    problem: limitWords(publicProblem(category, finding), THRESHOLD_40),
    evidence: evidence.text,
    impact: limitWords(publicImpact(category, finding), THRESHOLD_35),
    fix: limitWords(presentation.fix, THRESHOLD_28),
    fixSteps: compactSteps(presentation.fixSteps, 2, THRESHOLD_18),
    whatNotToDo: compactSteps(presentation.whatNotToDo, 2, THRESHOLD_14),
    aiFixInstruction: limitWords(presentation.aiFixInstruction, THRESHOLD_34),
    strongEvidence: limitOptionalWords(presentation.strongEvidence, THRESHOLD_24),
    missingEvidence: limitOptionalWords(presentation.missingEvidence, THRESHOLD_24),
    recommendation: auditRecommendation(category, context, finding),
    verification: auditVerification(category, context),
  }) as Record<string, unknown>;
}

function buildSummary(input: {
  type: ScanType;
  rawScore: number;
  findings: Array<Record<string, unknown>>;
  complete: boolean;
  launchBlockingCount?: number;
}): Record<string, unknown> {
  const worst = worstSeverity(input.findings);
  const confirmedCritical = input.findings.some(
    (finding) => finding.severity === CRITICAL_TEXT && finding.certainty === CONFIRMED_TEXT,
  );
  const confirmedHigh = input.findings.some(
    (finding) => finding.severity === "high" && finding.certainty === CONFIRMED_TEXT,
  );
  let score = clamp(Math.round(input.rawScore), 0, MAX_SCORE);
  if (confirmedCritical) score = Math.min(score, THRESHOLD_39);
  if (confirmedHigh) score = Math.min(score, THRESHOLD_59);
  if (!input.complete) score = Math.min(score, THRESHOLD_79);
  const statusCounts =
    input.type === "audit" ? auditStatusCounts(input.findings) : undefined;

  return omitEmpty({
    score,
    grade: gradeForScore(score, confirmedCritical, confirmedHigh),
    risk: riskFor({
      findings: input.findings,
      worst,
      confirmedCritical,
      confirmedHigh,
      complete: input.complete,
    }),
    release: releaseFor({ type: input.type, confirmedCritical, confirmedHigh, launchBlockingCount: input.launchBlockingCount ?? 0 }),
    findingCount: input.findings.length,
    confirmedFindingCount: statusCounts?.confirmed,
    likelyFindingCount: statusCounts?.likely,
    reviewFindingCount: statusCounts?.review,
    unprovenFindingCount: statusCounts?.unproven,
    provisional: input.complete ? undefined : true,
  }) as Record<string, unknown>;
}

function auditStatusCounts(
  findings: Array<Record<string, unknown>>,
): { confirmed: number; likely: number; review: number; unproven: number } {
  return findings.reduce<{ confirmed: number; likely: number; review: number; unproven: number }>(
    (counts, finding) => {
      if (finding.findingStatus === "CONFIRMED") counts.confirmed += 1;
      else if (finding.findingStatus === "LIKELY") counts.likely += 1;
      else if (finding.findingStatus === "UNPROVEN") counts.unproven += 1;
      else if (finding.findingStatus === "REVIEW") counts.review += 1;
      return counts;
    },
    { confirmed: 0, likely: 0, review: 0, unproven: 0 },
  );
}

function groupCompactFindings(findings: Array<Record<string, unknown>>): Array<Record<string, unknown>> {
  const groups = new Map<string, Array<Record<string, unknown>>>();
  for (const finding of findings) {
    const key = [
      finding.name,
      finding.category,
      finding.severity,
      finding.certainty,
      finding.problem,
      finding.impact,
      finding.riskySource,
      finding.dangerousSink,
      finding.missingControl,
      JSON.stringify(finding.recommendation ?? []),
    ].join("::");
    groups.set(key, [...(groups.get(key) ?? []), finding]);
  }

  const result: Array<Record<string, unknown>> = [];
  let index = 1;
  for (const group of groups.values()) {
    if (group.length === 1) {
      result.push({ ...group[0], id: rewritePublicId(group[0].id, index++) });
      continue;
    }
    const first: Record<string, unknown> = {
      ...group[0],
      id: rewritePublicId(group[0].id, index++),
    };
    const locations = group
      .map((finding) => omitEmpty({
        file: finding.file,
        line: finding.line,
        column: finding.column,
      }))
      .filter(isRecord);
    delete first.file;
    delete first.line;
    delete first.column;
    delete first.endLine;
    delete first.fingerprint;
    first.locations = locations;
    result.push(first);
  }
  return result;
}

function rewritePublicId(value: unknown, index: number): string {
  const prefix = String(value ?? "").startsWith("SEC-") ? "SEC" : "QUAL";
  return `${prefix}-${String(index).padStart(3, "0")}`;
}

function buildRepository(root: string): Record<string, unknown> | undefined {
  const name = path.basename(path.resolve(root));
  const commit = gitValue(root, ["rev-parse", "HEAD"]);
  return omitEmpty({ name, commit }) as Record<string, unknown> | undefined;
}

function buildRepositoryContext(root: string): RepositoryContext {
  const packageJsonPath = path.join(root, "package.json");
  let packageManager: string | undefined;
  let scripts: Record<string, string> = {};
  try {
    const pkg = JSON.parse(fs.readFileSync(packageJsonPath, "utf8")) as Record<string, unknown>;
    scripts = isRecord(pkg.scripts) ? stringRecord(pkg.scripts) : {};
    packageManager = inferPackageManager(root, getString(pkg.packageManager));
  } catch {
    packageManager = inferPackageManager(root, "");
  }

  return {
    root,
    packageManager,
    scripts,
    testCommand: testCommandFor(packageManager, scripts),
    envFiles: discoverEnvFiles(root),
  };
}

function inferPackageManager(root: string, declared: string): string | undefined {
  if (declared.startsWith("pnpm")) return "pnpm";
  if (declared.startsWith("yarn")) return "yarn";
  if (declared.startsWith("bun")) return "bun";
  if (declared.startsWith("npm")) return "npm";
  if (fs.existsSync(path.join(root, "pnpm-lock.yaml"))) return "pnpm";
  if (fs.existsSync(path.join(root, "yarn.lock"))) return "yarn";
  if (fs.existsSync(path.join(root, "bun.lockb"))) return "bun";
  if (fs.existsSync(path.join(root, "package-lock.json"))) return "npm";
  if (fs.existsSync(path.join(root, "package.json"))) return "npm";
  return undefined;
}

function testCommandFor(packageManager: string | undefined, scripts: Record<string, string>): string | undefined {
  const script = ["test", "typecheck", "lint"].find((name) => scripts[name]);
  if (!script || !packageManager) return undefined;
  if (packageManager === "npm") return `npm run ${script}`;
  if (packageManager === "yarn") return `yarn ${script}`;
  if (packageManager === "pnpm") return `pnpm ${script}`;
  if (packageManager === "bun") return `bun run ${script}`;
  return undefined;
}

function discoverEnvFiles(root: string): string[] {
  try {
    return fs.readdirSync(root)
      .filter((file) => /^\.env(?:\.|$)/.test(file))
      .slice(0, 3);
  } catch {
    return [];
  }
}

function buildQualityLimitations(report: QualityReport): string[] {
  const limitations: string[] = [];
  const parserErrors = report.metadata.parserErrors ?? 0;
  const ruleErrors = report.metadata.ruleErrors ?? 0;
  if (parserErrors > 0) {
    limitations.push(`${parserErrors} file(s) could not be parsed, so findings may be missing from those files.`);
  }
  if (ruleErrors > 0) {
    limitations.push("Some analysis could not complete, so matching findings may be missing.");
  }
  for (const error of report.errors ?? []) {
    limitations.push(limitSentence(redactSecrets(error).text));
  }
  return uniqueStrings(limitations).slice(0, 3);
}

function buildAuditLimitations(result: AuditCommandResult): string[] {
  const limitations: string[] = [];

  if (result.fileCount === 0) {
    limitations.push(
      "No analyzable application files were found, so security findings may be missing.",
    );
  }

  for (const limitation of result.scanLimitations ?? []) {
    limitations.push(limitSentence(redactSecrets(limitation).text));
  }

  for (const error of result.diagnostics?.detectorErrors ?? []) {
    limitations.push(
      limitSentence(
        redactSecrets(
          `${error.patternId} failed on ${error.file}: ${error.message}`,
        ).text,
      ),
    );
  }

  return uniqueStrings(limitations).slice(0, 5);
}

function readEvidence(input: {
  root: string;
  file: string;
  line: number;
  explicitColumn?: number;
  detectorEvidence?: string;
}): { text?: string; column?: number } {
  const file = normalizeRelativePath(input.file);
  const root = path.resolve(input.root);
  const absolute = path.resolve(root, file);
  if (!absolute.startsWith(root)) return {};
  try {
    const lines = fs.readFileSync(absolute, "utf8").split(/\r?\n/);
    const rawLine = lines[input.line - 1] ?? "";
    const column = input.explicitColumn ?? locateOffendingColumn(rawLine, input.detectorEvidence);
    const start = Math.max(0, input.line - 3);
    const selected = lines.slice(start, Math.min(lines.length, input.line + 2));
    const redacted = redactSecrets(selected.join("\n"));
    return {
      text: compactEvidence(redacted.text),
      column,
    };
  } catch {
    const fallback = redactSecrets(input.detectorEvidence ?? "").text;
    return fallback ? { text: compactEvidence(fallback) } : {};
  }
}

function locateOffendingColumn(line: string, detectorEvidence?: string): number | undefined {
  const redactedPatterns = [
    /\bsk-[A-Za-z0-9_-]{12,}\b/,
    /\bsk_(?:live|test)_[A-Za-z0-9_-]{12,}\b/,
    /\b(?:ghp|gho|ghu|ghs|github_pat)_[A-Za-z0-9_]{12,}\b/,
    /\bAKIA[0-9A-Z]{16}\b/,
    /["'][^"']*(?:secret|token|key|credential)[^"']*["']/i,
  ];
  for (const pattern of redactedPatterns) {
    const match = pattern.exec(line);
    if (match?.index !== undefined) {
      const quoteAdjustedIndex =
        match.index > 0 && /["']/.test(line[match.index - 1] ?? "")
          ? match.index - 1
          : match.index;
      return quoteAdjustedIndex + 1;
    }
  }
  if (detectorEvidence) {
    const evidenceToken = /(?:sk-[A-Za-z0-9_-]{12,}|[A-Za-z0-9_-]{20,})/.exec(detectorEvidence)?.[0];
    if (evidenceToken) {
      const index = line.indexOf(evidenceToken);
      if (index >= 0) return index + 1;
    }
  }
  return undefined;
}

function redactSecrets(value: string): { text: string; redacted: boolean } {
  const patterns = [
    /\b(?:ghp|gho|ghu|ghs|github_pat)_[A-Za-z0-9_]{12,}\b/g,
    /\bsk-[A-Za-z0-9_-]{12,}\b/g,
    /\bsk_(?:live|test)_[A-Za-z0-9_-]{12,}\b/g,
    /\bAKIA[0-9A-Z]{16}\b/g,
    /\b[A-Z0-9_]{2,}\{[^}\r\n]{4,}\}/g,
    /\b[A-Z][A-Z0-9_]*(?:SECRET|TOKEN|PASSWORD|PASSWD|API_KEY|PRIVATE_KEY|SERVICE_ROLE_KEY|AUTH_TOKEN|DATABASE_URL|REDIS_URL|CONNECTION_STRING|FLAG)[A-Z0-9_]*\s*[:=]\s*["']?[^"'\s,;]+["']?/g,
    /\b(?:postgres(?:ql)?|mysql|mariadb|mongodb(?:\+srv)?|redis):\/\/[^/\s:@]+:[^@\s]+@[^"'\s)]+/gi,
    /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g,
    /\b[A-Za-z0-9_$]*(?:password|passwd|pwd|secret|token|api[_-]?key|connection[_-]?string)[A-Za-z0-9_$]*\s*[:=]\s*["']?[^"'\s,;]+["']?/gi,
  ];
  let text = value;
  for (const pattern of patterns) {
    text = text.replace(pattern, (match) => {
      const assignment = /^([^:=]+)([:=])/.exec(match);
      return assignment ? `${assignment[1].trim()} ${assignment[2]} "[REDACTED]"` : "[REDACTED]";
    });
  }
  return { text, redacted: text !== value };
}

function compactEvidence(value: string): string | undefined {
  const lines = value.split(/\r?\n/).slice(0, 5);
  const compacted = lines.join("\n").slice(0, HTTP_STATUS_500).trim();
  return compacted || undefined;
}

function auditRecommendation(
  category: string,
  context: RepositoryContext,
  finding: DetectionResult,
): string[] {
  if (category === SECRET_EXPOSURE_TEXT) {
    return compactSteps([
      "Revoke and rotate the exposed credential.",
      context.envFiles.length > 0
        ? `Load the replacement through the existing ${context.envFiles[0]} runtime configuration pattern.`
        : "Load the replacement through the repository's protected runtime configuration.",
      "Remove the hardcoded value and add a regression check.",
      contextAwareTestStep(context),
    ]);
  }
  return compactSteps([
    finding.whatToDo,
    contextAwareTestStep(context),
  ]);
}

function auditVerification(category: string, context: RepositoryContext): string[] {
  if (category === SECRET_EXPOSURE_TEXT) {
    return compactSteps([
      "No credential value remains in source or generated artifacts.",
      "The application reads the credential from protected runtime configuration.",
      context.testCommand ? `${context.testCommand} passes.` : RELEVANT_REPOSITORY_TESTS_PASS_TEXT,
    ], 3);
  }
  return compactSteps([
    "The risky path is no longer present.",
    context.testCommand ? `${context.testCommand} passes.` : RELEVANT_REPOSITORY_TESTS_PASS_TEXT,
  ], 3);
}

function contextAwareTestStep(context: RepositoryContext): string | undefined {
  return context.testCommand ? `Run ${context.testCommand}.` : undefined;
}

function estimateFalsePositiveRisk(input: {
  certainty: Certainty;
  evidenceText?: string;
  file: string;
  severity: CompactSeverity;
}): { percent: number; reason?: string } {
  const text = `${input.file}\n${input.evidenceText ?? ""}`.toLowerCase();
  const uncertainContext = /fixture|example|sample|mock|test/.test(text);
  let percent = input.certainty === CONFIRMED_TEXT ? 3 : input.certainty === "likely" ? THRESHOLD_18 : THRESHOLD_45;
  if (uncertainContext) percent += input.certainty === CONFIRMED_TEXT ? 4 : THRESHOLD_17;
  if (!input.evidenceText) percent += input.certainty === CONFIRMED_TEXT ? 2 : THRESHOLD_15;
  if (input.severity === "low") percent += input.certainty === CONFIRMED_TEXT ? 1 : 5;
  if (input.certainty === CONFIRMED_TEXT) percent = clamp(percent, 0, 10);
  if (input.certainty === "likely") percent = clamp(percent, THRESHOLD_11, THRESHOLD_35);
  if (input.certainty === NEEDS_REVIEW_ID) percent = clamp(percent, THRESHOLD_36, MAX_SCORE);
  const reason =
    percent > 10 && uncertainContext
      ? "The code appears to be test, fixture, example, or mock content."
      : percent > 10
        ? "Static evidence may miss runtime or repository context."
      : undefined;
  return { percent, reason };
}

function priorityFor(input: {
  severity: CompactSeverity;
  certainty: Certainty;
  launchBlocking?: boolean;
}): number {
  const severityBase = {
    critical: THRESHOLD_92,
    high: THRESHOLD_76,
    medium: THRESHOLD_52,
    low: THRESHOLD_24,
  }[input.severity];
  const certaintyAdjust = {
    confirmed: 6,
    likely: 0,
    needs_review: -14,
  }[input.certainty];
  return clamp(severityBase + certaintyAdjust + (input.launchBlocking ? 4 : 0), 0, MAX_SCORE);
}

function normalizeQualitySeverity(severity: string): CompactSeverity {
  if (severity === CRITICAL_TEXT) return CRITICAL_TEXT;
  if (severity === "warning") return "medium";
  return "low";
}

function normalizeAuditSeverity(severity: string): CompactSeverity {
  if (severity === CRITICAL_TEXT) return CRITICAL_TEXT;
  if (severity === "high") return "high";
  if (severity === "warning") return "medium";
  return "low";
}

function normalizeQualityCertainty(confidence: string): Certainty {
  if (confidence === CONFIRMED_TEXT) return CONFIRMED_TEXT;
  if (confidence === "likely") return "likely";
  return NEEDS_REVIEW_ID;
}

function normalizeAuditCertainty(confidence: string): Certainty {
  if (confidence === "high") return CONFIRMED_TEXT;
  if (confidence === "medium") return "likely";
  return NEEDS_REVIEW_ID;
}

function qualityCategory(finding: QualityFinding): string {
  const text = `${finding.category} ${finding.title} ${(finding.impactAreas ?? []).join(" ")}`.toLowerCase();
  if (/type|typescript/.test(text)) return "type-safety";
  if (/test/.test(text)) return "testability";
  if (/performance/.test(text)) return "performance";
  if (/api|data|validation/.test(text)) return "api-boundary";
  if (/config|environment/.test(text)) return "configuration";
  if (/architecture|structure|import|dependency/.test(text)) return "architecture";
  if (/reliability|error|runtime/.test(text)) return "reliability";
  return "maintainability";
}

function securityCategory(finding: DetectionResult): string {
  if (["P01-V2", "P02-V2", "P15-V2"].includes(finding.patternId)) {
    return SECRET_EXPOSURE_TEXT;
  }
  if (["P04-V2", "P05-V2", "P06-V2", "P08-V2", "P10-V2"].includes(finding.patternId)) {
    return AUTHORIZATION_TEXT;
  }
  if (finding.patternId === "P03-V2") return "secret-hygiene";
  if (finding.patternId === "P07-V2") return "input-validation";
  if (finding.patternId === "P09-V2") return "webhook-verification";
  if (finding.patternId === "P11-V2") return "file-handling";
  if (finding.patternId === "P12-V2") return "abuse-control";
  if (finding.patternId === "P16-V2") return "configuration-review";
  if (finding.patternId === "P17-V2") return "ai-safety";
  if (finding.patternId === "P18-V2") return "redirect-safety";
  if (finding.patternId === "P19-V2") return "sql-safety";
  if (finding.patternId === "P21-V2") return "saas-access-control";

  const text = `${finding.title} ${finding.whatIsWrong} ${finding.whyThisHappened} ${finding.note ?? ""}`.toLowerCase();
  if (/secret|token|api key|credential|private key|sk-/.test(text)) return SECRET_EXPOSURE_TEXT;
  if (/auth|permission|ownership|idor|access/.test(text)) return AUTHORIZATION_TEXT;
  if (/webhook|signature/.test(text)) return "webhook-verification";
  if (/upload|file/.test(text)) return "file-handling";
  if (/validation|sanitize|injection/.test(text)) return "input-validation";
  if (/log|error|console/.test(text)) return "sensitive-logging";
  return "application-security";
}

function securityName(category: string, finding: DetectionResult): string {
  if (finding.patternId === "P10-V2") return "Client-trusted role or plan";
  if (finding.patternId === "P12-V2") return "Expensive action lacks pre-call abuse control";
  if (finding.patternId === "P16-V2") return "Security headers configuration review";
  if (finding.patternId === "P18-V2") return "Unsafe redirect target";
  if (finding.patternId === "P19-V2") return "Raw SQL interpolation";
  if (finding.patternId === "P21-V2") return "SaaS access-control boundary gap";
  if (category === SECRET_EXPOSURE_TEXT) return "Hardcoded secret";
  if (category === AUTHORIZATION_TEXT) return "Authorization weakness";
  return compactName(finding.title);
}

function publicProblem(category: string, finding: DetectionResult): string {
  if (category === SECRET_EXPOSURE_TEXT) {
    return "A production credential is assigned directly in executable source code.";
  }
  if (finding.patternId === "P10-V2") {
    return "A client-controlled role, plan, price, or entitlement value affects a trusted server-side decision.";
  }
  if (finding.patternId === "P21-V2") {
    return "A SaaS boundary trusts request-controlled state, returns internal data, or runs a sensitive action before the expected server-side control.";
  }
  return finding.whatIsWrong;
}

function publicImpact(category: string, finding: DetectionResult): string {
  if (category === SECRET_EXPOSURE_TEXT) {
    return "Anyone with repository or artifact access may recover and abuse the credential.";
  }
  if (finding.patternId === "P10-V2") {
    return "A user may forge a role, plan, price, or entitlement and receive behavior the server should derive from trusted state.";
  }
  if (finding.patternId === "P21-V2") {
    return "A user may bind another installation, trigger a cross-site mutation, scan an unauthorized resource, read internal report data, or reach admin/beta behavior with the wrong credential class.";
  }
  return finding.whatIsWrong;
}

function worstSeverity(findings: Array<Record<string, unknown>>): CompactSeverity | "none" {
  const order: CompactSeverity[] = [CRITICAL_TEXT, "high", "medium", "low"];
  return order.find((severity) => findings.some((finding) => finding.severity === severity)) ?? "none";
}

function riskFor(input: {
  findings: Array<Record<string, unknown>>;
  worst: CompactSeverity | "none";
  confirmedCritical: boolean;
  confirmedHigh: boolean;
  complete: boolean;
}): string {
  if (input.confirmedCritical) return CRITICAL_TEXT;
  if (
    input.findings.some(
      (finding) =>
        finding.severity === CRITICAL_TEXT &&
        finding.certainty !== NEEDS_REVIEW_ID,
    )
  ) {
    return CRITICAL_TEXT;
  }
  if (input.worst === CRITICAL_TEXT) return "high";
  if (input.confirmedHigh) return "high";
  if (
    input.findings.some(
      (finding) =>
        finding.severity === "high" && finding.certainty !== NEEDS_REVIEW_ID,
    )
  ) {
    return "high";
  }
  if (input.worst === "high") return "medium";
  if (input.worst === "medium") {
    return input.findings.some(
      (finding) =>
        finding.severity === "medium" &&
        finding.certainty !== NEEDS_REVIEW_ID,
    )
      ? "medium"
      : "low";
  }
  if (!input.complete) return "unknown";
  if (input.worst === "low") return "low";
  return "none";
}

function releaseFor(input: {
  type: ScanType;
  confirmedCritical: boolean;
  confirmedHigh: boolean;
  launchBlockingCount: number;
}): string {
  if (input.confirmedCritical || input.launchBlockingCount > 0) return "blocked";
  if (input.confirmedHigh) return "review_required";
  if (input.type === "audit") return "not_blocked";
  return "not_applicable";
}

function gradeForScore(score: number, confirmedCritical: boolean, confirmedHigh: boolean): string {
  if (confirmedCritical) return "F";
  if (confirmedHigh) return score >= THRESHOLD_50 ? "D" : "F";
  if (score >= THRESHOLD_90) return "A";
  if (score >= THRESHOLD_80) return "B";
  if (score >= THRESHOLD_70) return "C";
  if (score >= THRESHOLD_60) return "D";
  return "F";
}

function compactSteps(
  values: Array<string | undefined>,
  max = 4,
  maxWords = THRESHOLD_30,
): string[] {
  return uniqueStrings(
    values
      .filter((value): value is string => Boolean(value?.trim()))
      .map((value) => limitWords(value, maxWords)),
  ).slice(0, max);
}

function firstNonDuplicate(primary: string, fallback: string): string {
  return primary.trim() || fallback.trim();
}

function compactName(value: string): string {
  return value.trim().replace(/\s+/g, " ").slice(0, THRESHOLD_80);
}

function limitWords(value: string, maxWords: number): string {
  const words = value.trim().replace(/\s+/g, " ").split(" ").filter(Boolean);
  return words.length > maxWords ? `${words.slice(0, maxWords).join(" ")}...` : words.join(" ");
}

function limitOptionalWords(value: string | undefined, maxWords: number): string | undefined {
  return value ? limitWords(value, maxWords) : undefined;
}

function limitSentence(value: string): string {
  return value.split(/(?<=[.!?])\s+/)[0]?.trim() || value.trim();
}

function stringifyCompact(report: CompactReport, pretty: boolean): string {
  return JSON.stringify(omitEmpty(report), null, pretty ? 2 : 0);
}

function stripAgentHandoffFields(value: unknown): CompactReport {
  const stripped = stripForbiddenFields(value);
  return (isRecord(stripped) ? stripped : {}) as CompactReport;
}

function stripForbiddenFields(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(stripForbiddenFields);
  }
  if (isRecord(value)) {
    const output: Record<string, unknown> = {};
    for (const [key, nested] of Object.entries(value)) {
      if (AGENT_HANDOFF_FORBIDDEN_KEYS.has(key)) {
        continue;
      }
      output[key] = stripForbiddenFields(nested);
    }
    return output;
  }
  return value;
}

function omitEmpty(value: unknown): unknown {
  if (Array.isArray(value)) {
    const items = value.map(omitEmpty).filter((item) => item !== undefined);
    return items.length > 0 ? items : undefined;
  }
  if (isRecord(value)) {
    const output: Record<string, unknown> = {};
    for (const [key, nested] of Object.entries(value)) {
      const cleaned = omitEmpty(nested);
      if (cleaned !== undefined) output[key] = cleaned;
    }
    return Object.keys(output).length > 0 ? output : undefined;
  }
  if (value === null || value === undefined || value === "") return undefined;
  return value;
}

function gitValue(root: string, args: string[]): string | undefined {
  try {
    return execFileSync("git", args, {
      cwd: root,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    }).trim() || undefined;
  } catch {
    return undefined;
  }
}

function normalizeRelativePath(value: string): string {
  return String(value ?? "").replace(/\\/g, "/").replace(/^\/+/, "");
}

function positiveInteger(value: unknown, fallback: number): number {
  return typeof value === "number" && Number.isFinite(value) && value > 0
    ? Math.floor(value)
    : fallback;
}

function getString(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function getNumber(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === "object" && !Array.isArray(value));
}

function stringRecord(value: Record<string, unknown>): Record<string, string> {
  return Object.fromEntries(
    Object.entries(value)
      .filter((entry): entry is [string, string] => typeof entry[1] === "string"),
  );
}

function uniqueStrings(values: string[]): string[] {
  return [...new Set(values.map((value) => value.trim()).filter(Boolean))];
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}
