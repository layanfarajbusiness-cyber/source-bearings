import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";

import {
  runLocalAuditScan,
  type AuditCommandResult,
} from "../commands/audit.command";
import type { Confidence, Severity } from "@procli/audit/types/finding";
import type { DetectionResult } from "@procli/audit/types/pattern";

export const AUDIT_REVIEW_DISPOSITIONS = [
  "true_positive",
  "false_positive",
  "accepted_risk",
  "needs_investigation",
  "duplicate",
  "scanner_limitation",
] as const;

export type AuditReviewDisposition = typeof AUDIT_REVIEW_DISPOSITIONS[number];

export type AuditReasonCode = {
  code: string;
  lane: "false_positive" | "false_negative" | "accepted_risk" | "duplicate" | "scanner_limitation";
  description: string;
};

export type AuditEvaluationLane = "hard" | "warning" | "advisory";

export type AuditHardFpMetricInclusion = "yes" | "no" | "n/a";

export type AuditFollowUpFixtureType =
  | "TP"
  | "TN"
  | "FP-regression"
  | "FN-regression";

export const AUDIT_REASON_CODES: AuditReasonCode[] = [
  {
    code: "FP_AUTH_OR_OWNER_CHECK_IN_WRAPPER",
    lane: "false_positive",
    description:
      "A safe auth, ownership, tenant, or role check exists in a shared wrapper the detector did not model.",
  },
  {
    code: "FP_VALIDATION_IN_HELPER",
    lane: "false_positive",
    description:
      "Runtime validation exists in a helper or schema path the detector did not recognize.",
  },
  {
    code: "FP_TEST_FIXTURE_EXAMPLE_OR_MOCK",
    lane: "false_positive",
    description:
      "The finding is in test, fixture, example, mock, demo, seed, or documentation-only code.",
  },
  {
    code: "FP_GENERATED_OR_BUILD_ARTIFACT",
    lane: "false_positive",
    description:
      "The finding is in generated, vendored, compiled, or otherwise non-source artifact code.",
  },
  {
    code: "FP_INTENTIONAL_PUBLIC_SURFACE",
    lane: "false_positive",
    description:
      "The route/action is intentionally public and does not expose private user, tenant, admin, or payment state.",
  },
  {
    code: "FP_PLACEHOLDER_OR_PUBLIC_VALUE",
    lane: "false_positive",
    description:
      "A value looked secret or sensitive but is a placeholder, sample, publishable key, public ID, or browser-safe config.",
  },
  {
    code: "FP_COMPENSATING_CONTROL_OUT_OF_FILE",
    lane: "false_positive",
    description:
      "Middleware, platform config, API gateway, database policy, or provider control mitigates the reported risk.",
  },
  {
    code: "FP_WRONG_LAUNCH_BLOCKING_STATUS",
    lane: "false_positive",
    description:
      "The issue may exist, but the finding was incorrectly marked as launch-blocking or hard-lane.",
  },
  {
    code: "FP_WRONG_CONFIDENCE_TOO_HIGH",
    lane: "false_positive",
    description:
      "The finding overstates certainty and should have been lower-confidence review guidance.",
  },
  {
    code: "FP_UNCLEAR_OR_WEAK_EVIDENCE",
    lane: "false_positive",
    description:
      "The evidence is too weak, ambiguous, or incomplete to support the reported finding.",
  },
  {
    code: "FP_SAFE_DTO_OR_RESPONSE_MAPPER_NOT_RECOGNIZED",
    lane: "false_positive",
    description:
      "A safe response DTO, allowlist mapper, serializer, or public-response helper was present but not recognized.",
  },
  {
    code: "FP_P21_PUBLIC_CALLBACK_WITH_SAFE_STATE",
    lane: "false_positive",
    description:
      "A P21 public callback or installation route has signed state, nonce, same-origin, or equivalent safe boundary context.",
  },
  {
    code: "FN_UNSUPPORTED_FRAMEWORK_SHAPE",
    lane: "false_negative",
    description:
      "A real issue was missed because the framework, router, file layout, or handler shape is not modeled.",
  },
  {
    code: "FN_CROSS_FILE_FLOW_NOT_FOLLOWED",
    lane: "false_negative",
    description:
      "A real issue was missed because source, sink, auth, validation, or ownership evidence crosses files.",
  },
  {
    code: "FN_CUSTOM_HELPER_NAME_NOT_MODELED",
    lane: "false_negative",
    description:
      "A real issue was missed because project-specific helper names hid risky behavior from pattern matching.",
  },
  {
    code: "FN_DYNAMIC_OR_INDIRECT_SINK",
    lane: "false_negative",
    description:
      "A real issue was missed because the sink is dynamic, indirect, generated, or hidden behind abstraction.",
  },
  {
    code: "FN_RULE_NOT_IN_HARD_LANE",
    lane: "false_negative",
    description:
      "A real launch-blocking issue was detected only as warning/advisory or otherwise omitted from the hard lane.",
  },
  {
    code: "FN_WRONG_CONFIDENCE_TOO_LOW",
    lane: "false_negative",
    description:
      "A real issue was detected but confidence was too low to support the needed launch decision.",
  },
  {
    code: "FN_SAFE_LOOKING_HELPER_HIDES_RISK",
    lane: "false_negative",
    description:
      "A helper looked safe by name or shape but actually allowed the risky behavior.",
  },
  {
    code: "FN_MONOREPO_PACKAGE_BOUNDARY_NOT_FOLLOWED",
    lane: "false_negative",
    description:
      "A real issue was missed because source, sink, or safety context crossed package/workspace boundaries.",
  },
  {
    code: "ACCEPTED_COMPENSATING_CONTROL",
    lane: "accepted_risk",
    description:
      "The finding is real, but a reviewer accepts it because compensating controls or deployment context reduce risk.",
  },
  {
    code: "ACCEPTED_NON_LAUNCH_BLOCKING",
    lane: "accepted_risk",
    description:
      "The finding is real but intentionally deferred because it is not launch-blocking for this repo.",
  },
  {
    code: "DUP_SAME_ROOT_CAUSE",
    lane: "duplicate",
    description:
      "The finding duplicates another finding with the same root cause and fix path.",
  },
  {
    code: "LIMITATION_PARSE_OR_SCAN_ERROR",
    lane: "scanner_limitation",
    description:
      "The result was affected by parser errors, detector errors, missing files, or scan limitations.",
  },
  {
    code: "LIMITATION_REQUIRES_RUNTIME_CONTEXT",
    lane: "scanner_limitation",
    description:
      "The result cannot be resolved statically and requires runtime, database, deployment, or provider context.",
  },
  {
    code: "LIMITATION_DEPLOYMENT_CONFIG_NOT_AVAILABLE",
    lane: "scanner_limitation",
    description:
      "Deployment, edge, gateway, proxy, rewrite, header, or environment configuration was not available for review.",
  },
  {
    code: "LIMITATION_DATABASE_POLICY_NOT_AVAILABLE",
    lane: "scanner_limitation",
    description:
      "Database policies, row-level security, grants, triggers, or schema constraints were not available for review.",
  },
  {
    code: "LIMITATION_AUTH_PROVIDER_CONTEXT_NOT_AVAILABLE",
    lane: "scanner_limitation",
    description:
      "Auth-provider configuration, claims, callbacks, middleware, or hosted-policy context was not available.",
  },
  {
    code: "LIMITATION_REPO_TOO_LARGE_OR_PARTIAL_SCAN",
    lane: "scanner_limitation",
    description:
      "The repo was too large, partial, sparse, generated-heavy, or otherwise incomplete for full static review.",
  },
];

export type AuditRealRepoManifestRepo = {
  id: string;
  name: string;
  repoPath: string;
  commit: string;
  frameworkTags: string[];
  reviewPurpose: string;
  enabled?: boolean;
  notes?: string;
};

export type AuditRealRepoManifest = {
  batchId: string;
  description?: string;
  repos: AuditRealRepoManifestRepo[];
};

export type AuditEvaluationFinding = {
  reviewId: string;
  repoId: string;
  commit: string;
  ruleId: string;
  ruleName: string;
  lane: AuditEvaluationLane;
  severity: Severity;
  confidence: Confidence;
  file: string;
  line: number;
  title: string;
  launchBlocking: boolean;
  reviewRequired: boolean;
  fingerprint: string;
  whatIsWrong: string;
  whyThisHappened: string;
  whatToDo: string;
  note?: string;
  disposition: AuditReviewDisposition | null;
  reasonCodes: string[];
  countsInHardFpMetric: AuditHardFpMetricInclusion | null;
  followUpFixtureNeeded: boolean | null;
  followUpFixtureType: AuditFollowUpFixtureType | null;
  reviewerNotes: string;
  followUpIssue: string;
};

export type AuditEvaluationRepoResult = {
  repo: string;
  repoId: string;
  commit: string;
  frameworkTags: string[];
  reviewPurpose: string;
  status: "completed" | "failed" | "skipped";
  filesScanned: number;
  findingsCount: number;
  findingsByRule: Record<string, number>;
  findingsBySeverity: Partial<Record<Severity, number>>;
  findingsByConfidence: Partial<Record<Confidence, number>>;
  launchBlockingCount: number;
  reviewRequiredCount: number;
  detectorErrorCount: number;
  failedDetectorIds: string[];
  scanLimitations: string[];
  fingerprints: string[];
  findings: AuditEvaluationFinding[];
  error?: string;
};

export type AuditRealRepoEvaluationReport = {
  schemaVersion: "audit-real-repo-eval/v1";
  batchId: string;
  generatedAt: string;
  summary: {
    repoCount: number;
    completedRepoCount: number;
    failedRepoCount: number;
    skippedRepoCount: number;
    totalFilesScanned: number;
    totalFindings: number;
    findingsByRule: Record<string, number>;
    findingsBySeverity: Partial<Record<Severity, number>>;
    findingsByConfidence: Partial<Record<Confidence, number>>;
    launchBlockingCount: number;
    reviewRequiredCount: number;
    detectorErrorCount: number;
    scanLimitationCount: number;
  };
  repos: AuditEvaluationRepoResult[];
  reviewContract: {
    dispositions: readonly AuditReviewDisposition[];
    reasonCodes: AuditReasonCode[];
    precisionClaimAllowed: false;
  };
};

export type AuditRealRepoEvaluationOptions = {
  includeDisabled?: boolean;
  generatedAt?: string;
  scanRepo?: (repoPath: string) => Promise<AuditCommandResult>;
};

export type AuditEvaluationWrittenReport = {
  jsonPath: string;
  markdownPath: string;
};

export async function runAuditRealRepoEvaluation(
  manifest: AuditRealRepoManifest,
  options: AuditRealRepoEvaluationOptions = {},
): Promise<AuditRealRepoEvaluationReport> {
  const scanRepo =
    options.scanRepo ??
    ((repoPath: string) =>
      runLocalAuditScan({
        path: repoPath,
        auditV2: true,
      }));
  const generatedAt = options.generatedAt ?? new Date().toISOString();
  const repos: AuditEvaluationRepoResult[] = [];

  for (const repo of manifest.repos) {
    if (repo.enabled === false && options.includeDisabled !== true) {
      repos.push(skippedRepoResult(repo));
      continue;
    }

    try {
      const scan = await scanRepo(repo.repoPath);
      repos.push(completedRepoResult(repo, scan));
    } catch (error) {
      repos.push(failedRepoResult(repo, error));
    }
  }

  return {
    schemaVersion: "audit-real-repo-eval/v1",
    batchId: manifest.batchId,
    generatedAt,
    summary: summarizeRepoResults(repos),
    repos,
    reviewContract: {
      dispositions: AUDIT_REVIEW_DISPOSITIONS,
      reasonCodes: AUDIT_REASON_CODES,
      precisionClaimAllowed: false,
    },
  };
}

export async function writeAuditRealRepoEvaluationReport(
  report: AuditRealRepoEvaluationReport,
  outputDir: string,
): Promise<AuditEvaluationWrittenReport> {
  await mkdir(outputDir, { recursive: true });

  const jsonPath = path.join(outputDir, `${report.batchId}.json`);
  const markdownPath = path.join(outputDir, `${report.batchId}.md`);

  await writeFile(jsonPath, `${JSON.stringify(report, null, 2)}\n`, "utf8");
  await writeFile(markdownPath, renderAuditRealRepoEvaluationMarkdown(report), "utf8");

  return { jsonPath, markdownPath };
}

export function renderAuditRealRepoEvaluationMarkdown(
  report: AuditRealRepoEvaluationReport,
): string {
  const lines: string[] = [
    `# ${report.batchId}`,
    "",
    `Generated: ${report.generatedAt}`,
    "",
    "No precision claim: this is a measurement and labeling report only. Do not use this batch to claim <2% false positives, recall, or production precision targets.",
    "",
    "## Summary",
    "",
    "| Metric | Value |",
    "| --- | ---: |",
    `| Repos | ${report.summary.repoCount} |`,
    `| Completed repos | ${report.summary.completedRepoCount} |`,
    `| Failed repos | ${report.summary.failedRepoCount} |`,
    `| Skipped repos | ${report.summary.skippedRepoCount} |`,
    `| Files scanned | ${report.summary.totalFilesScanned} |`,
    `| Findings | ${report.summary.totalFindings} |`,
    `| Launch-blocking findings | ${report.summary.launchBlockingCount} |`,
    `| Review-required findings | ${report.summary.reviewRequiredCount} |`,
    `| Detector errors | ${report.summary.detectorErrorCount} |`,
    `| Scan limitations | ${report.summary.scanLimitationCount} |`,
    "",
    "## Findings By Rule",
    "",
    ...renderCountTable(report.summary.findingsByRule, "Rule"),
    "",
    "## Findings By Severity",
    "",
    ...renderCountTable(report.summary.findingsBySeverity, "Severity"),
    "",
    "## Findings By Confidence",
    "",
    ...renderCountTable(report.summary.findingsByConfidence, "Confidence"),
    "",
    "## Manual Review Labels",
    "",
    `Allowed dispositions: ${AUDIT_REVIEW_DISPOSITIONS.map((value) => `\`${value}\``).join(", ")}.`,
    "",
    "Hard-FP metric inclusion is reviewer-labeled. Use `yes` only for hard-lane findings that should count in hard TP/FP measurement after disposition is decided; use `no` for out-of-scope rows, and `n/a` for non-hard lanes.",
    "",
    "Reason codes are listed in `reason-codes.md` and embedded in the JSON report.",
    "",
    "## Scorecard Calculation",
    "",
    "| Metric | Calculation | Value |",
    "| --- | --- | ---: |",
    "| Hard TP count | Count hard-lane rows with `Disposition=true_positive` and `Counts in hard-FP metric?=yes` |  |",
    "| Hard FP count | Count hard-lane rows with `Disposition=false_positive` and `Counts in hard-FP metric?=yes` |  |",
    "| Hard false discovery rate | `hard FP / (hard TP + hard FP)` |  |",
    "| Warning FP count | Count warning-lane rows with `Disposition=false_positive` |  |",
    "| Advisory FP count | Count advisory-lane rows with `Disposition=false_positive` |  |",
    "| Needs investigation count | Count rows with `Disposition=needs_investigation` |  |",
    "| Duplicate count | Count rows with `Disposition=duplicate` |  |",
    "| Scanner limitation count | Count rows with `Disposition=scanner_limitation` |  |",
    "| False negative count | Count rows in the false-negative log |  |",
    "",
    "## False Negative Review Log",
    "",
    "| Repo ID | Commit | Missed issue description | Expected Pattern ID | File/path | Why it matters | FN reason code | Evidence reviewed | Follow-up fixture needed? | Follow-up issue |",
    "| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |",
    "|  |  |  |  |  |  |  |  | yes/no |  |",
    "",
  ];

  for (const repo of report.repos) {
    lines.push(...renderRepoMarkdown(repo));
  }

  return `${lines.join("\n")}\n`;
}

function renderRepoMarkdown(repo: AuditEvaluationRepoResult): string[] {
  const lines: string[] = [
    `## ${escapeMarkdown(repo.repo)}`,
    "",
    `- Repo ID: \`${repo.repoId}\``,
    `- Commit: \`${repo.commit}\``,
    `- Status: \`${repo.status}\``,
    `- Framework tags: ${repo.frameworkTags.map((tag) => `\`${tag}\``).join(", ") || "none"}`,
    `- Review purpose: ${escapeMarkdown(repo.reviewPurpose)}`,
    `- Files scanned: ${repo.filesScanned}`,
    `- Findings: ${repo.findingsCount}`,
    `- Findings by rule: ${formatCounts(repo.findingsByRule)}`,
    `- Findings by severity: ${formatCounts(repo.findingsBySeverity)}`,
    `- Findings by confidence: ${formatCounts(repo.findingsByConfidence)}`,
    `- Launch-blocking findings: ${repo.launchBlockingCount}`,
    `- Review-required findings: ${repo.reviewRequiredCount}`,
    `- Detector errors: ${repo.detectorErrorCount}`,
    "",
  ];

  if (repo.error) {
    lines.push(`Error: ${escapeMarkdown(repo.error)}`, "");
  }

  if (repo.scanLimitations.length > 0) {
    lines.push("Scan limitations:");
    for (const limitation of repo.scanLimitations) {
      lines.push(`- ${escapeMarkdown(limitation)}`);
    }
    lines.push("");
  }

  if (repo.findings.length === 0) {
    lines.push("No findings emitted for manual labeling.", "");
    return lines;
  }

  lines.push(
    "| Review ID | Repo ID | Commit | Pattern ID | Rule name | Lane | Severity | Confidence | Launch-blocking flag | File path | Fingerprint | Disposition | Reason codes | Counts in hard-FP metric? | Follow-up fixture needed? | Follow-up fixture type | Reviewer notes | Follow-up issue |",
    "| --- | --- | --- | --- | --- | --- | --- | --- | ---: | --- | --- | --- | --- | --- | --- | --- | --- | --- |",
  );

  for (const finding of repo.findings) {
    lines.push(
      [
        finding.reviewId,
        finding.repoId,
        finding.commit,
        finding.ruleId,
        finding.ruleName,
        finding.lane,
        finding.severity,
        finding.confidence,
        finding.launchBlocking ? "yes" : "no",
        `${finding.file}:${finding.line}`,
        finding.fingerprint,
        "",
        "",
        "",
        "",
        "",
        "",
        "",
      ]
        .map(markdownCell)
        .join(" | ")
        .replace(/^/, "| ")
        .replace(/$/, " |"),
    );
  }

  lines.push("");
  return lines;
}

function completedRepoResult(
  repo: AuditRealRepoManifestRepo,
  scan: AuditCommandResult,
): AuditEvaluationRepoResult {
  const findings = scan.findings.map((finding, index) =>
    evaluationFinding(repo, finding, index),
  );

  return {
    repo: repo.name,
    repoId: repo.id,
    commit: repo.commit,
    frameworkTags: [...repo.frameworkTags],
    reviewPurpose: repo.reviewPurpose,
    status: "completed",
    filesScanned: scan.fileCount,
    findingsCount: scan.findingCount,
    findingsByRule:
      scan.metrics?.findingsByRule ?? countBy(scan.findings, (finding) => finding.patternId),
    findingsBySeverity:
      scan.metrics?.findingsBySeverity ??
      countBy(scan.findings, (finding) => finding.severity),
    findingsByConfidence:
      scan.metrics?.findingsByConfidence ??
      countBy(scan.findings, (finding) => finding.confidence),
    launchBlockingCount: scan.launchBlockingCount,
    reviewRequiredCount: findings.filter((finding) => finding.reviewRequired).length,
    detectorErrorCount: scan.diagnostics?.detectorErrorCount ?? 0,
    failedDetectorIds: [...(scan.diagnostics?.failedDetectorIds ?? [])],
    scanLimitations: [...(scan.scanLimitations ?? [])],
    fingerprints: uniqueStrings(
      findings.map((finding) => finding.fingerprint).filter(Boolean),
    ),
    findings,
  };
}

function evaluationFinding(
  repo: AuditRealRepoManifestRepo,
  finding: DetectionResult,
  index: number,
): AuditEvaluationFinding {
  const fingerprint =
    finding.fingerprint ??
    [
      "audit-review",
      repo.id,
      finding.patternId,
      finding.file,
      finding.line,
      index + 1,
    ].join(":");

  return {
    reviewId: `${repo.id}:${fingerprint}`,
    repoId: repo.id,
    commit: repo.commit,
    ruleId: finding.patternId,
    ruleName: finding.patternName,
    lane: laneForFinding(finding),
    severity: finding.severity,
    confidence: finding.confidence,
    file: normalizeReportPath(finding.file),
    line: finding.line,
    title: finding.title,
    launchBlocking: finding.launchBlocking,
    reviewRequired: isReviewRequired(finding),
    fingerprint,
    whatIsWrong: finding.whatIsWrong,
    whyThisHappened: finding.whyThisHappened,
    whatToDo: finding.whatToDo,
    note: finding.note,
    disposition: null,
    reasonCodes: [],
    countsInHardFpMetric: null,
    followUpFixtureNeeded: null,
    followUpFixtureType: null,
    reviewerNotes: "",
    followUpIssue: "",
  };
}

function skippedRepoResult(repo: AuditRealRepoManifestRepo): AuditEvaluationRepoResult {
  return {
    repo: repo.name,
    repoId: repo.id,
    commit: repo.commit,
    frameworkTags: [...repo.frameworkTags],
    reviewPurpose: repo.reviewPurpose,
    status: "skipped",
    filesScanned: 0,
    findingsCount: 0,
    findingsByRule: {},
    findingsBySeverity: {},
    findingsByConfidence: {},
    launchBlockingCount: 0,
    reviewRequiredCount: 0,
    detectorErrorCount: 0,
    failedDetectorIds: [],
    scanLimitations: [],
    fingerprints: [],
    findings: [],
  };
}

function failedRepoResult(
  repo: AuditRealRepoManifestRepo,
  error: unknown,
): AuditEvaluationRepoResult {
  return {
    ...skippedRepoResult(repo),
    status: "failed",
    error: safeErrorMessage(error, repo.repoPath),
  };
}

function summarizeRepoResults(
  repos: readonly AuditEvaluationRepoResult[],
): AuditRealRepoEvaluationReport["summary"] {
  const completed = repos.filter((repo) => repo.status === "completed");
  const findingsByRule = mergeCounts(repos.map((repo) => repo.findingsByRule));
  const findingsBySeverity = mergeCounts(
    repos.map((repo) => repo.findingsBySeverity),
  ) as Partial<Record<Severity, number>>;
  const findingsByConfidence = mergeCounts(
    repos.map((repo) => repo.findingsByConfidence),
  ) as Partial<Record<Confidence, number>>;

  return {
    repoCount: repos.length,
    completedRepoCount: completed.length,
    failedRepoCount: repos.filter((repo) => repo.status === "failed").length,
    skippedRepoCount: repos.filter((repo) => repo.status === "skipped").length,
    totalFilesScanned: sum(repos, (repo) => repo.filesScanned),
    totalFindings: sum(repos, (repo) => repo.findingsCount),
    findingsByRule,
    findingsBySeverity,
    findingsByConfidence,
    launchBlockingCount: sum(repos, (repo) => repo.launchBlockingCount),
    reviewRequiredCount: sum(repos, (repo) => repo.reviewRequiredCount),
    detectorErrorCount: sum(repos, (repo) => repo.detectorErrorCount),
    scanLimitationCount: sum(repos, (repo) => repo.scanLimitations.length),
  };
}

function isReviewRequired(finding: DetectionResult): boolean {
  return (
    finding.confidence !== "high" ||
    finding.severity === "warning" ||
    finding.severity === "info" ||
    finding.status === "low_confidence"
  );
}

function laneForFinding(finding: DetectionResult): AuditEvaluationLane {
  if (finding.launchBlocking) return "hard";
  if (finding.severity === "warning") return "warning";
  return "advisory";
}

function countBy<T>(
  values: readonly T[],
  keyFor: (value: T) => string,
): Record<string, number> {
  const counts: Record<string, number> = {};

  for (const value of values) {
    const key = keyFor(value);
    counts[key] = (counts[key] ?? 0) + 1;
  }

  return counts;
}

function mergeCounts(
  countRecords: Array<
    | Record<string, number>
    | Partial<Record<Severity, number>>
    | Partial<Record<Confidence, number>>
  >,
): Record<string, number> {
  const merged: Record<string, number> = {};

  for (const record of countRecords) {
    for (const [key, value] of Object.entries(record)) {
      if (typeof value === "number") {
        merged[key] = (merged[key] ?? 0) + value;
      }
    }
  }

  return sortRecord(merged);
}

function sortRecord(record: Record<string, number>): Record<string, number> {
  return Object.fromEntries(
    Object.entries(record).sort(([left], [right]) => left.localeCompare(right)),
  );
}

function sum<T>(values: readonly T[], valueFor: (value: T) => number): number {
  return values.reduce((total, value) => total + valueFor(value), 0);
}

function uniqueStrings(values: readonly string[]): string[] {
  return [...new Set(values.filter((value) => value.trim().length > 0))].sort();
}

function normalizeReportPath(filePath: string): string {
  return filePath.replace(/\\/g, "/");
}

function safeErrorMessage(error: unknown, repoPath: string): string {
  const message = error instanceof Error ? error.message : String(error);
  const normalizedRepoPath = path.resolve(repoPath);

  return message
    .split(normalizedRepoPath).join("<repo-root>")
    .split(normalizedRepoPath.replace(/\\/g, "/")).join("<repo-root>")
    .split(process.cwd()).join("<cwd>")
    .slice(0, 500);
}

function renderCountTable(
  counts:
    | Record<string, number>
    | Partial<Record<Severity, number>>
    | Partial<Record<Confidence, number>>,
  label: string,
): string[] {
  const entries = Object.entries(counts).filter(
    (entry): entry is [string, number] => typeof entry[1] === "number",
  );

  if (entries.length === 0) {
    return [`No ${label.toLowerCase()} counts.`];
  }

  return [
    `| ${label} | Count |`,
    "| --- | ---: |",
    ...entries
      .sort(([left], [right]) => left.localeCompare(right))
      .map(([key, value]) => `| \`${escapeMarkdown(key)}\` | ${value} |`),
  ];
}

function formatCounts(
  counts:
    | Record<string, number>
    | Partial<Record<Severity, number>>
    | Partial<Record<Confidence, number>>,
): string {
  const entries = Object.entries(counts).filter(
    (entry): entry is [string, number] => typeof entry[1] === "number",
  );

  if (entries.length === 0) return "none";

  return entries
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([key, value]) => `\`${escapeMarkdown(key)}\`=${value}`)
    .join(", ");
}

function markdownCell(value: string): string {
  return escapeMarkdown(value).replace(/\n/g, " ").replace(/\|/g, "\\|");
}

function escapeMarkdown(value: string): string {
  return value.replace(/\r?\n/g, " ").trim();
}
