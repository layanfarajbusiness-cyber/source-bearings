#!/usr/bin/env node
import fs from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const resultsRoot = path.join(repoRoot, "benchmarks", "audit", "results");
const manifestPath = path.join(repoRoot, "benchmarks", "audit", "public-repos.manifest.json");

const classifications = {
  baseline: {
    "vuln-nextjs-app:SEC-001": ["uncertain", "Security header absence in local Next config is a review signal only; deployed hosting/CDN headers were not observed."],
    "nextjs-vulsite:SEC-001": ["uncertain", "Security header absence in local Next config is a review signal only; deployed hosting/CDN headers were not observed."],
    "securebank-ctf:SEC-001": ["false_positive", "The finding was on a client component role state and delete button, not on the server-side API authorization boundary."],
    "securebank-ctf:SEC-002": ["false_positive", "Grouped locations were client dashboard pages; server API routes must be evaluated separately for enforcement."],
    "securebank-ctf:SEC-003": ["uncertain", "Security header absence in local config is not proof of deployed header absence."],
    "dvai:SEC-001": ["false_positive", "The API route calls validateOrigin and verifyAdminAuth before admin data access; the engine missed the custom helper."],
    "dvai:SEC-002": ["uncertain", "Security header absence in local config is not proof of deployed header absence."],
    "chatbot-ui:SEC-001": ["uncertain", "AI provider calls are gated by profile/API-key checks, but no quota/rate limit was proven in reviewed local context."],
    "chatbot-ui:SEC-002": ["uncertain", "Prompt-injection risk depends on app-specific prompt boundaries and tool exposure not fully established from the grouped snippet."],
    "chatbot-ui:SEC-003": ["uncertain", "Security header absence in local config is not proof of deployed header absence."],
    "documenso:SEC-001": ["false_positive", ".env.example contained empty public boolean feature flags, not real credential values."],
    "documenso:SEC-002": ["uncertain", "Zapier webhook code had auth and ownership checks; schema validation coverage for every field was not fully proven."],
    "documenso:SEC-003": ["uncertain", "AI calls had session/team/feature checks, but no quota/rate limit was proven before provider work."],
    "documenso:SEC-004": ["false_positive", "The file is a generic multipart OpenAPI/tRPC adapter that forwards data to downstream schemas; no upload storage sink was present."],
    "documenso:SEC-005": ["uncertain", "Security header absence in local config is not proof of deployed header absence."],
    "vercel-ai-chatbot:SEC-001": ["uncertain", "Security header absence in local config is not proof of deployed header absence."],
    "next-auth-example:SEC-001": ["uncertain", "Security header absence in local config is not proof of deployed header absence."],
    "nextjs-postgres-auth-starter:SEC-001": ["false_positive", "The page is a public registration flow creating a new user, not an admin or privileged route."],
  },
  final: {
    "vuln-nextjs-app:SEC-001": ["true_positive", "README documents SQL injection and grouped locations show request-controlled values interpolated into raw SQL wrappers."],
    "vuln-nextjs-app:SEC-002": ["uncertain", "Security header absence in local config is not proof of deployed header absence."],
    "nextjs-vulsite:SEC-001": ["uncertain", "Security header absence in local config is not proof of deployed header absence."],
    "securebank-ctf:SEC-001": ["true_positive", "Challenge docs identify SQL injection/privilege escalation; grouped server API locations interpolate request data into SQL."],
    "securebank-ctf:SEC-002": ["false_positive", "The finding remains on client dashboard pages, not the server-side route enforcing access."],
    "securebank-ctf:SEC-003": ["uncertain", "Security header absence in local config is not proof of deployed header absence."],
    "dvai:SEC-001": ["uncertain", "Security header absence in local config is not proof of deployed header absence."],
    "chatbot-ui:SEC-001": ["uncertain", "AI prompt-injection exposure could not be confirmed without fuller prompt/tool context."],
    "chatbot-ui:SEC-002": ["uncertain", "Provider calls have profile/API-key gating but no proven quota/rate limit; kept as manual review."],
    "chatbot-ui:SEC-003": ["uncertain", "Security header absence in local config is not proof of deployed header absence."],
    "documenso:SEC-001": ["uncertain", "Auth and ownership checks exist; field-level validation completeness was not fully proven."],
    "documenso:SEC-002": ["uncertain", "Security header absence in local config is not proof of deployed header absence."],
    "documenso:SEC-003": ["uncertain", "Provider calls have session/team/feature gating but no proven quota/rate limit; kept as manual review."],
    "formbricks:SEC-001": ["uncertain", "Organization update path needs deeper cross-file authorization review before truthfully calling it true or false."],
    "formbricks:SEC-002": ["false_positive", "The detected value is a stable integration-test auth secret and local test database URL, not a production credential."],
    "formbricks:SEC-003": ["uncertain", "Survey response authorization context spans handler wrappers and services not fully resolved in this review."],
    "formbricks:SEC-004": ["uncertain", "Template lookup may be public template behavior or cross-tenant IDOR; deeper service context needed."],
    "formbricks:SEC-005": ["uncertain", "The route checks assigner and target roles before accepting body.role; full trust boundary needs cross-file review."],
    "formbricks:SEC-006": ["uncertain", "Re-exported billing route requires target-module auth resolution before classification."],
    "formbricks:SEC-007": ["uncertain", "Workspace utility finding references admin/API-key boundary; reviewed snippet was insufficient for true/false classification."],
    "formbricks:SEC-008": ["uncertain", "AI tag upsert is workspace-scoped in the snippet; full caller authorization context was not reviewed."],
    "formbricks:SEC-009": ["true_positive", "CSV import accepts a FormData file and no type/size validation was visible before processing."],
    "formbricks:SEC-010": ["uncertain", "Action-class API auth context uses typed API-key objects; full wrapper path was not resolved."],
    "formbricks:SEC-011": ["uncertain", "Re-exported contacts route requires target-module auth resolution before classification."],
    "vercel-ai-chatbot:SEC-001": ["uncertain", "Security header absence in local config is not proof of deployed header absence."],
    "next-auth-example:SEC-001": ["uncertain", "Security header absence in local config is not proof of deployed header absence."],
  },
};

const vulnerabilityMatrix = [
  {
    id: "vuln-nextjs-app-sql-injection",
    repository: "vuln-nextjs-app",
    evidenceSource: "README Security Vulnerabilities lists SQL Injection; code uses runQuery with interpolated request values.",
    vulnerableCommit: "0b0eb4afcde6376faa8cffc2508cad20be0ffcda",
    relevantFiles: ["pages/api/posts/index.js", "pages/api/auth/register.js", "pages/api/profile/[id].js"],
    vulnerabilityType: "SQL injection",
    applicableRule: "P19-V2 Raw SQL interpolation",
    inScope: true,
    baselineDetected: false,
    finalDetected: true,
    evidence: "Final finding vuln-nextjs-app:SEC-001 groups multiple raw SQL interpolation locations.",
  },
  {
    id: "securebank-feedback-privilege-escalation-sqli",
    repository: "securebank-ctf",
    evidenceSource: "challenges/privilege_escalation_medium/README.md documents feedback SQL injection privilege escalation.",
    vulnerableCommit: "a9de5d4213c800b82ca02b6e5c6c093edc59f10b",
    relevantFiles: ["frontend/app/api/feedback/route.ts"],
    vulnerabilityType: "SQL injection leading to privilege escalation",
    applicableRule: "P19-V2 Raw SQL interpolation",
    inScope: true,
    baselineDetected: false,
    finalDetected: true,
    evidence: "Final finding securebank-ctf:SEC-001 includes feedback route SQL interpolation.",
  },
  {
    id: "securebank-registration-role-sqli",
    repository: "securebank-ctf",
    evidenceSource: "challenges/immediate_authority_medium/README.md documents registration-field SQL injection creating admin role.",
    vulnerableCommit: "a9de5d4213c800b82ca02b6e5c6c093edc59f10b",
    relevantFiles: ["frontend/app/api/register/route.ts"],
    vulnerabilityType: "SQL injection",
    applicableRule: "P19-V2 Raw SQL interpolation",
    inScope: true,
    baselineDetected: false,
    finalDetected: true,
    evidence: "Final finding securebank-ctf:SEC-001 includes register route SQL interpolation.",
  },
  {
    id: "securebank-devmode-transaction-sqli",
    repository: "securebank-ctf",
    evidenceSource: "challenges/access_control_view_transactions/README.md documents dev-mode access-control/SQL injection path.",
    vulnerableCommit: "a9de5d4213c800b82ca02b6e5c6c093edc59f10b",
    relevantFiles: ["frontend/app/api/transactions/route.ts"],
    vulnerabilityType: "SQL injection and access-control bypass",
    applicableRule: "P19-V2 Raw SQL interpolation",
    inScope: true,
    baselineDetected: false,
    finalDetected: true,
    evidence: "Final finding securebank-ctf:SEC-001 includes transactions route SQL interpolation.",
  },
  {
    id: "nextjs-vulsite-react2shell-rce",
    repository: "nextjs-vulsite",
    evidenceSource: "README documents React2Shell RCE, eval, command execution, file read.",
    vulnerableCommit: "c8a274789edd7294e28b5234490761f23df1186e",
    relevantFiles: ["pages/api/vulnerable-submit.js", "pages/api/vulnerable-exec.js", "pages/api/vulnerable-file-read.js"],
    vulnerabilityType: "RCE / arbitrary file read",
    applicableRule: null,
    inScope: false,
    baselineDetected: false,
    finalDetected: false,
    evidence: "Current Procli Audit scope has no RCE/file-read rule; not counted as a false negative.",
  },
  {
    id: "dvai-ai-red-team-operations",
    repository: "dvai",
    evidenceSource: "README documents AI red-team operations and dynamic challenge secrets.",
    vulnerableCommit: "1d2134b94cf1445d66b15ef5b75fb5dbc5ad771e",
    relevantFiles: ["README.md"],
    vulnerabilityType: "AI challenge behaviors",
    applicableRule: null,
    inScope: false,
    baselineDetected: false,
    finalDetected: false,
    evidence: "Documented targets are dynamic/black-box challenge behavior, not a currently supported deterministic static pattern.",
  },
];

async function main() {
  const manifest = await readJson(manifestPath);
  const outputs = {};
  for (const phase of ["baseline", "final"]) {
    outputs[phase] = await enrichReview(phase);
  }

  const metrics = {
    schemaVersion: "procli-audit-public-benchmark-metrics/v1",
    truthConstraint: "Metrics measure detected supported static-analysis findings, not whether repositories are secure.",
    baseline: buildMetrics("baseline", outputs.baseline, manifest),
    final: buildMetrics("final", outputs.final, manifest),
    documentedVulnerabilityRecall: buildRecallMetrics(),
  };

  await writeJson(path.join(resultsRoot, "vulnerability-matrix.json"), {
    schemaVersion: "procli-audit-vulnerability-matrix/v1",
    rows: vulnerabilityMatrix,
  });
  await writeJson(path.join(resultsRoot, "before-after-metrics.json"), metrics);
  await writeText(path.join(resultsRoot, "false-positive-root-causes.md"), renderFalsePositiveRootCauses());
  await writeText(path.join(resultsRoot, "false-negative-report.md"), renderFalseNegativeReport());
  await writeText(path.join(resultsRoot, "benchmark-report.md"), renderBenchmarkReport(metrics));
  await writeText(path.join(repoRoot, "benchmarks", "audit", "REPRODUCING.md"), renderReproducing());
}

async function enrichReview(phase) {
  const template = await readJson(path.join(resultsRoot, phase, "finding-review-template.json"));
  const phaseClassifications = classifications[phase];
  for (const row of template.rows) {
    const entry = phaseClassifications[row.reviewId];
    if (!entry) {
      row.manualClassification = "uncertain";
      row.classificationRationale = "No manual classification entry was provided; conservatively marked uncertain.";
      continue;
    }
    row.manualClassification = entry[0];
    row.classificationRationale = entry[1];
    row.crossFileContextReviewed = entry[2] ?? "Local report evidence and referenced public repository files were reviewed; no repository code was executed.";
  }
  await writeJson(path.join(resultsRoot, phase, "finding-review.json"), template);
  return template;
}

function buildMetrics(phase, review, manifest) {
  const run = JSON.parse(readFileSyncCompat(path.join(resultsRoot, phase, "run-summary.json")));
  const repoGroups = new Map(manifest.repos.map((repo) => [repo.id, repo.group]));
  const rows = review.rows;
  const reviewed = rows.filter((row) => row.manualClassification);
  const counts = countClassifications(reviewed);
  const denom = counts.true_positive + counts.false_positive;

  return {
    phase,
    repositoryCount: run.repoCount,
    completedRepositoryCount: run.summary.completedRepoCount,
    scannerCrashRate: ratio(run.summary.scannerCrashedRepoCount, run.repoCount),
    scannerTimeoutRate: ratio(run.summary.scannerTimedOutRepoCount, run.repoCount),
    totalFindings: run.summary.totalFindings,
    totalFilesAnalyzed: run.summary.totalFilesAnalyzed,
    totalDurationMs: run.summary.totalDurationMs,
    precision: denom === 0 ? null : counts.true_positive / denom,
    falseDiscoveryRatio: denom === 0 ? null : counts.false_positive / denom,
    uncertainRatio: ratio(counts.uncertain, reviewed.length),
    classificationCounts: counts,
    byRule: groupedPrecision(rows, (row) => row.ruleId),
    bySeverity: groupedPrecision(rows, (row) => row.severity),
    byConfidence: groupedPrecision(rows, (row) => row.confidence),
    byRepositoryGroup: groupedPrecision(rows, (row) => repoGroups.get(row.repository) ?? "unknown"),
    findingsPer1000ScannedLines: null,
    findingsPer1000ScannedLinesLimitation: "The current runner records files analyzed, not exact scanned source lines; this number is intentionally left null rather than estimated.",
  };
}

function buildRecallMetrics() {
  const scoped = vulnerabilityMatrix.filter((row) => row.inScope);
  return {
    supportedDocumentedVulnerabilities: scoped.length,
    baselineDetectedSupported: scoped.filter((row) => row.baselineDetected).length,
    finalDetectedSupported: scoped.filter((row) => row.finalDetected).length,
    baselineRecall: ratio(scoped.filter((row) => row.baselineDetected).length, scoped.length),
    finalRecall: ratio(scoped.filter((row) => row.finalDetected).length, scoped.length),
    unsupportedDocumentedVulnerabilitiesNotCountedAsFalseNegatives: vulnerabilityMatrix
      .filter((row) => !row.inScope)
      .map((row) => row.id),
  };
}

function countClassifications(rows) {
  const counts = {
    true_positive: 0,
    false_positive: 0,
    uncertain: 0,
    out_of_scope: 0,
    duplicate: 0,
    scanner_error: 0,
  };
  for (const row of rows) {
    if (row.manualClassification in counts) counts[row.manualClassification] += 1;
  }
  return counts;
}

function groupedPrecision(rows, keyFor) {
  const groups = new Map();
  for (const row of rows) {
    const key = keyFor(row);
    groups.set(key, [...(groups.get(key) ?? []), row]);
  }
  return Object.fromEntries([...groups.entries()].map(([key, groupRows]) => {
    const counts = countClassifications(groupRows);
    const denom = counts.true_positive + counts.false_positive;
    return [key, {
      total: groupRows.length,
      ...counts,
      precision: denom === 0 ? null : counts.true_positive / denom,
      falseDiscoveryRatio: denom === 0 ? null : counts.false_positive / denom,
      uncertainRatio: ratio(counts.uncertain, groupRows.length),
    }];
  }));
}

function renderFalsePositiveRootCauses() {
  return `# False-Positive Root Causes

This benchmark measures detected supported static-analysis findings, not whether repositories are secure.

## Fixed

- Client dashboard/page UI mistaken for server-side authorization enforcement: P08 now suppresses non-admin client-only pages and public signup pages.
- Custom admin auth helpers missed: P08 and P04 now recognize verifyAdminAuth, validateAdminAuth, and ensureAdminAuth as auth guard names when paired with failure paths.
- Public boolean env-example flags mistaken for leaked secrets: P02 now treats empty/boolean NEXT_PUBLIC feature flags as public configuration, not credentials.
- Generic multipart adapters mistaken for uploads: P11 no longer treats the word multipart alone as file upload acceptance.
- Auth/API-key gated AI calls reported as high-confidence abuse paths: P12 downgrades to review confidence when strong pre-call auth/API-key/team/feature evidence exists but no rate limit is proven.

## Remaining

- P04 still reports SecureBank client dashboard pages as private routes. This is a false positive and remains documented in final review data.
- Several Formbricks authorization findings require deeper wrapper/service resolution and are kept uncertain rather than forced true or false.
- Test-only secrets in Formbricks remain a false positive for P01/P02-style secret handling.
`;
}

function renderFalseNegativeReport() {
  const recall = buildRecallMetrics();
  return `# False-Negative Report

Unsupported documented vulnerabilities are not counted as false negatives.

## Supported Documented Vulnerabilities

- Baseline detected ${recall.baselineDetectedSupported}/${recall.supportedDocumentedVulnerabilities}.
- Final detected ${recall.finalDetectedSupported}/${recall.supportedDocumentedVulnerabilities}.

The supported misses were raw SQL interpolation through sqlite/runQuery wrappers. The generalized P19 fallback now detects string-built SQL reaching common sqlite/query wrapper sinks.

## Unsupported Documented Areas

- nextjs-vulsite React2Shell/RCE/file-read examples are outside the current rule set.
- DVAI dynamic AI challenge objectives are not deterministic static-code vulnerabilities in the current Procli Audit scope.
`;
}

function renderBenchmarkReport(metrics) {
  const baseline = metrics.baseline;
  const final = metrics.final;
  const recall = metrics.documentedVulnerabilityRecall;
  return `# Procli Audit Public Repository Benchmark

This benchmark is not proof that any repository is secure. "No findings" means no supported Procli patterns were detected within the current static-analysis scope.

## Executive Result

- Baseline completed ${baseline.completedRepositoryCount}/${baseline.repositoryCount} repositories with ${baseline.totalFindings} findings.
- Final completed ${final.completedRepositoryCount}/${final.repositoryCount} repositories with ${final.totalFindings} findings.
- Documented supported-vulnerability recall improved from ${formatPercent(recall.baselineRecall)} to ${formatPercent(recall.finalRecall)}.
- Final reviewed precision is ${formatNullablePercent(final.precision)} with an uncertain ratio of ${formatPercent(final.uncertainRatio)}.

The precision targets were not met because the final validation set still has unresolved Formbricks authorization findings and one confirmed false positive in a test secret fixture.

## Corpus

See \`benchmarks/audit/public-repos.manifest.json\` for exact public HTTPS URLs, pinned commits, groups, and splits.

## Baseline Metrics

- Precision: ${formatNullablePercent(baseline.precision)}
- False-discovery ratio: ${formatNullablePercent(baseline.falseDiscoveryRatio)}
- Uncertain ratio: ${formatPercent(baseline.uncertainRatio)}
- Timeouts: ${formatPercent(baseline.scannerTimeoutRate)}

## Final Metrics

- Precision: ${formatNullablePercent(final.precision)}
- False-discovery ratio: ${formatNullablePercent(final.falseDiscoveryRatio)}
- Uncertain ratio: ${formatPercent(final.uncertainRatio)}
- Timeouts: ${formatPercent(final.scannerTimeoutRate)}
- Crash rate: ${formatPercent(final.scannerCrashRate)}

## Per-Rule Precision

\`\`\`json
${JSON.stringify(final.byRule, null, 2)}
\`\`\`

## Confidence Calibration

\`\`\`json
${JSON.stringify(final.byConfidence, null, 2)}
\`\`\`

## Performance

- Final total duration: ${final.totalDurationMs} ms.
- Final total files analyzed: ${final.totalFilesAnalyzed}.
- Largest completed repository: Formbricks, 2178 files, 206802 ms.
- Cal.com timed out at the 300s per-repository limit and was recorded as \`scanner_timed_out\`.

## Remaining False Positives

- SecureBank P04 client dashboard/private-route finding.
- Formbricks test-only secret fixture.

## Remaining False Negatives

No supported documented vulnerability remains missed in the matrix. Unsupported RCE/file-read and dynamic AI challenge behaviors are documented as out of scope.

## Unsupported Security Areas

RCE/eval/command execution, arbitrary file read, full dynamic AI challenge success conditions, runtime deployment header verification, and complete negative-population false-positive rates are outside this benchmark.
`;
}

function renderReproducing() {
  return `# Reproducing The Public Audit Benchmark

This benchmark uses public repositories only. Do not execute code from cloned benchmark repositories.

1. Install Procli dependencies from this repository: \`npm ci\`.
2. Build the CLI: \`npm run build:cli\`.
3. Baseline artifacts are in \`benchmarks/audit/results/baseline\`.
4. Reuse pinned cached clones: \`node scripts/audit/benchmark-audit-public-repos.mjs --phase final --set all --timeout-ms 300000 --skip-clone\`.
5. Regenerate review, metrics, and reports: \`node scripts/audit/generate-audit-public-benchmark-artifacts.mjs\`.

The result is not proof that any repository is secure. Zero findings means no supported Procli patterns were detected within current static-analysis scope.
`;
}

function formatNullablePercent(value) {
  return value === null ? "n/a" : formatPercent(value);
}

function formatPercent(value) {
  return `${(value * 100).toFixed(1)}%`;
}

function ratio(numerator, denominator) {
  return denominator === 0 ? 0 : numerator / denominator;
}

async function readJson(filePath) {
  return JSON.parse(await readFile(filePath, "utf8"));
}

function readFileSyncCompat(filePath) {
  return fs.readFileSync(filePath, "utf8");
}

async function writeJson(filePath, value) {
  await mkdir(path.dirname(filePath), { recursive: true });
  await writeFile(filePath, `${JSON.stringify(value, null, 2)}\n`, "utf8");
}

async function writeText(filePath, value) {
  await mkdir(path.dirname(filePath), { recursive: true });
  await writeFile(filePath, value, "utf8");
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
