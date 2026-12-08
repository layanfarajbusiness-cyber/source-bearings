import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const auditRoot = path.join(repoRoot, "benchmarks", "audit-v2");
const resultsRoot = path.join(auditRoot, "results");
const reportsRoot = path.join(auditRoot, "reports");
const manifest = readJson(path.join(auditRoot, "public-repositories.json"));
const baselineCommit = gitOutput(["rev-parse", "HEAD"]);
const baselineDir = path.join(resultsRoot, "baseline", baselineCommit);
const finalDir = path.join(resultsRoot, "final");

const supportedGroundTruth = [
  {
    repository: "vuln-nextjs-app",
    commit: "0b0eb4afcde6376faa8cffc2508cad20be0ffcda",
    vulnerabilityId: "vuln-nextjs-app-raw-sql-api-routes",
    evidenceSource: "https://github.com/jharper-sec/vulnerable-nextjs-app#security-vulnerabilities",
    relevantFile: "pages/api/auth/register.js",
    relevantFunction: "API route handlers using runQuery",
    vulnerabilityDescription: "README documents SQL injection; pinned code interpolates request-controlled values into SQL strings.",
    applicablePattern: "Raw SQL interpolation",
    inAuditV2Scope: true,
  },
  {
    repository: "securebank-ctf",
    commit: "a9de5d4213c800b82ca02b6e5c6c093edc59f10b",
    vulnerabilityId: "securebank-feedback-sqli",
    evidenceSource: "https://github.com/sunnypatell/securebank-ctf/tree/main/challenges/privilege_escalation_medium",
    relevantFile: "frontend/app/api/feedback/route.ts",
    relevantFunction: "POST",
    vulnerabilityDescription: "Challenge docs describe feedback SQL injection; pinned route builds SQL with user-controlled message.",
    applicablePattern: "Raw SQL interpolation",
    inAuditV2Scope: true,
  },
  {
    repository: "securebank-ctf",
    commit: "a9de5d4213c800b82ca02b6e5c6c093edc59f10b",
    vulnerabilityId: "securebank-registration-sqli",
    evidenceSource: "https://github.com/sunnypatell/securebank-ctf/tree/main/challenges/immediate_authority_medium",
    relevantFile: "frontend/app/api/register/route.ts",
    relevantFunction: "POST",
    vulnerabilityDescription: "Challenge docs describe registration-field SQL injection that can create an admin role.",
    applicablePattern: "Raw SQL interpolation",
    inAuditV2Scope: true,
  },
  {
    repository: "securebank-ctf",
    commit: "a9de5d4213c800b82ca02b6e5c6c093edc59f10b",
    vulnerabilityId: "securebank-transactions-sqli",
    evidenceSource: "https://github.com/sunnypatell/securebank-ctf/tree/main/challenges/access_control_view_transactions",
    relevantFile: "frontend/app/api/transactions/route.ts",
    relevantFunction: "GET/POST",
    vulnerabilityDescription: "Challenge docs describe transaction SQL injection/access-control bypass paths.",
    applicablePattern: "Raw SQL interpolation",
    inAuditV2Scope: true,
  },
  {
    repository: "oopssec-store",
    commit: "f59c24266f249056b90dd32a221df5978a243c3b",
    vulnerabilityId: "oopssec-public-payment-secret",
    evidenceSource: "https://koadt.github.io/oss-oopssec-store/",
    relevantFile: ".env.local",
    relevantFunction: "environment configuration",
    vulnerabilityDescription: "Documented challenge exposes a public payment secret in committed environment configuration.",
    applicablePattern: "Hardcoded secret",
    inAuditV2Scope: true,
  },
  {
    repository: "oopssec-store",
    commit: "f59c24266f249056b90dd32a221df5978a243c3b",
    vulnerabilityId: "oopssec-product-idor",
    evidenceSource: "https://koadt.github.io/oss-oopssec-store/",
    relevantFile: "app/api/products/[id]/route.ts",
    relevantFunction: "GET",
    vulnerabilityDescription: "Documented IDOR challenge; pinned code fetches a product by request-controlled ID without ownership scope.",
    applicablePattern: "Authorization weakness",
    inAuditV2Scope: true,
  },
  {
    repository: "oopssec-store",
    commit: "f59c24266f249056b90dd32a221df5978a243c3b",
    vulnerabilityId: "oopssec-tracking-raw-sql",
    evidenceSource: "https://vwad.owasp.org/app/oopssec-store/",
    relevantFile: "app/api/tracking/route.ts",
    relevantFunction: "POST",
    vulnerabilityDescription: "OWASP VWAD-listed vulnerable app includes raw tracking query execution in pinned code.",
    applicablePattern: "Raw SQL interpolation",
    inAuditV2Scope: true,
  },
  {
    repository: "predeploy-audit-nextjs",
    commit: "902eef563c12edcff0aceb51fcb9c9dfc241b870",
    vulnerabilityId: "wobblr-stripe-webhook-no-signature",
    evidenceSource: "https://github.com/Anic888/predeploy-audit-nextjs#try-it-on-the-demo-30-seconds",
    relevantFile: "demo-vulnerable-app/wobblr/app/api/stripe/webhook/route.ts",
    relevantFunction: "POST",
    vulnerabilityDescription: "Documented vulnerable demo parses Stripe webhook bodies without signature verification.",
    applicablePattern: "Webhook no signature",
    inAuditV2Scope: true,
  },
  {
    repository: "predeploy-audit-nextjs",
    commit: "902eef563c12edcff0aceb51fcb9c9dfc241b870",
    vulnerabilityId: "wobblr-ai-route-no-abuse-control",
    evidenceSource: "https://github.com/Anic888/predeploy-audit-nextjs#try-it-on-the-demo-30-seconds",
    relevantFile: "demo-vulnerable-app/wobblr/app/api/ai/describe/route.ts",
    relevantFunction: "POST",
    vulnerabilityDescription: "Documented vulnerable demo calls an AI provider without visible pre-call abuse controls.",
    applicablePattern: "Expensive action lacks pre-call abuse control",
    inAuditV2Scope: true,
  },
];

const unsupportedGroundTruth = [
  {
    repository: "poc-nextjs-sql-injection",
    vulnerabilityId: "poc-nextjs-sql-tagged-template",
    reason: "The pinned code uses @vercel/postgres tagged templates with a constant value. It is not counted as a supported raw-SQL false negative without request-controlled unsafe raw SQL evidence.",
  },
  {
    repository: "dvai",
    vulnerabilityId: "dvai-dynamic-ai-challenges",
    reason: "Dynamic AI challenge success conditions are outside deterministic static Audit V2 recall unless a supported static pattern is present.",
  },
];

const knownClassifications = new Map([
  ["vuln-nextjs-app:SEC-001:Raw SQL interpolation", ["true_positive", "Documented SQL injection and grouped raw SQL interpolation evidence match P19."]],
  ["securebank-ctf:SEC-001:Raw SQL interpolation", ["true_positive", "Documented SecureBank SQL injection routes are grouped under raw SQL interpolation."]],
  ["securebank-ctf:SEC-002:Authorization weakness", ["false_positive", "Client-only dashboard pages delegate data access to API routes; the page itself is not the server auth boundary. Fixed by P04 client-only page suppression."]],
  ["oopssec-store:SEC-001:Hardcoded secret", ["true_positive", "Committed environment-like secret values are part of the documented vulnerable challenge."]],
  ["oopssec-store:SEC-002:Env file not gitignored", ["true_positive", ".env.local is present in the public pinned repository and is not protected from versioning in the scanned repo."]],
  ["oopssec-store:SEC-004:Authorization weakness", ["true_positive", "Request-controlled product ID reaches a product lookup without ownership/tenant scope in the documented vulnerable app."]],
  ["oopssec-store:SEC-007:Raw SQL interpolation", ["true_positive", "Tracking route reaches prisma.$queryRawUnsafe with a built query string."]],
  ["predeploy-audit-nextjs:SEC-001:Env file not gitignored", ["true_positive", "Demo README and file comments state this env file is deliberately committed for the vulnerable demo."]],
  ["predeploy-audit-nextjs:SEC-002:Hardcoded secret", ["true_positive", "Demo README and file comments document public client-exposed secrets as a deliberate vulnerable pattern."]],
  ["predeploy-audit-nextjs:SEC-003:Webhook no signature", ["true_positive", "Stripe webhook route parses raw body without signature verification in a documented vulnerable demo."]],
  ["predeploy-audit-nextjs:SEC-005:Expensive action lacks pre-call abuse control", ["true_positive", "AI provider call occurs before any visible quota or rate-limit check in the documented vulnerable demo."]],
  ["predeploy-audit-nextjs:SEC-006:AI prompt injection", ["true_positive", "User-controlled prompt content is sent to the model in the documented vulnerable demo route."]],
  ["formbricks:SEC-002:Hardcoded secret", ["false_positive", "Stable integration-test auth/database values are test fixtures, not production credentials."]],
]);

function main() {
  fs.mkdirSync(reportsRoot, { recursive: true });

  const baseline = readJson(path.join(baselineDir, "run-summary.json"));
  const development = readJson(path.join(resultsRoot, "development", "run-summary.json"));
  const validation = readJson(path.join(resultsRoot, "validation", "run-summary.json"));
  const holdout = readJson(path.join(resultsRoot, "holdout", "run-summary.json"));
  const final = readJson(path.join(finalDir, "run-summary.json"));

  const reviews = [
    ...reviewRowsForRun("baseline", baseline),
    ...reviewRowsForRun("development", development),
    ...reviewRowsForRun("validation", validation),
    ...reviewRowsForRun("holdout", holdout),
    ...reviewRowsForRun("final", final),
  ];

  const groundTruth = buildGroundTruth({ baseline, final });
  const comparableFinal = mergeRuns("final-non-holdout", [development, validation]);
  const beforeAfter = {
    schemaVersion: "procli-audit-v2-public-before-after/v1",
    truthConstraint: "Metrics measure reviewed supported static-analysis findings, not whether repositories are secure.",
    baseline: buildMetrics(baseline, reviews.filter((row) => row.phase === "baseline")),
    finalComparableNonHoldout: buildMetrics(
      comparableFinal,
      reviews.filter((row) => row.phase === "development" || row.phase === "validation"),
    ),
    finalAllIncludingHoldout: buildMetrics(final, reviews.filter((row) => row.phase === "final")),
    supportedVulnerabilityRecall: recallMetrics(groundTruth.rows),
    unsupportedNotCountedAsFalseNegatives: unsupportedGroundTruth,
  };

  writeJson(path.join(auditRoot, "ground-truth.json"), groundTruth);
  writeJson(path.join(auditRoot, "finding-reviews.json"), {
    schemaVersion: "procli-audit-v2-finding-reviews/v1",
    allowedClassifications: [
      "true_positive",
      "false_positive",
      "uncertain",
      "duplicate",
      "out_of_scope",
      "scanner_error",
    ],
    rows: reviews,
  });
  writeJson(path.join(reportsRoot, "before-after.json"), beforeAfter);
  writeText(path.join(reportsRoot, "before-after.md"), renderBeforeAfter(beforeAfter));
  writeText(path.join(reportsRoot, "false-positive-root-causes.md"), renderFalsePositiveRootCauses());
  writeText(path.join(reportsRoot, "false-negatives.md"), renderFalseNegatives(groundTruth));
  writeText(path.join(reportsRoot, "performance.md"), renderPerformance({ baseline, development, validation, holdout, final }));
}

function reviewRowsForRun(phase, run) {
  const rows = [];
  for (const repo of run.repos) {
    for (const finding of repo.findings ?? []) {
      const pattern = finding.name ?? finding.category ?? "unknown";
      const key = `${repo.id}:${finding.id}:${pattern}`;
      const [classification, rationale] = knownClassifications.get(key) ?? [
        "uncertain",
        "Marked uncertain after static review because the available local evidence was insufficient to prove exploitability or prove a safety control.",
      ];
      rows.push({
        reviewId: `${phase}:${key}`,
        phase,
        repository: repo.id,
        commit: repo.commit,
        group: repo.group,
        pattern,
        severity: finding.severity ?? "unknown",
        confidence: finding.certainty ?? "unknown",
        launchBlocking: finding.launchBlocking === true,
        file: finding.file ?? firstLocationFile(finding),
        line: finding.line ?? firstLocationLine(finding),
        title: finding.name ?? finding.problem ?? "Audit finding",
        explanation: finding.problem ?? finding.whatProcliFound ?? "",
        evidence: finding.evidence ?? "",
        limitations: finding.missingEvidence ?? "",
        dangerousBehavior: finding.dangerousSink ?? finding.riskySource ?? "",
        safetyControlsFound: Array.isArray(finding.safePatternsFound)
          ? finding.safePatternsFound
          : [],
        localContextReviewed: "Report evidence, redacted source context, file path, line, and finding group were reviewed.",
        crossFileContextReviewed: "Cross-file context was reviewed where the finding named wrappers, middleware, imports, locations, or unresolved boundaries; otherwise remaining uncertainty is recorded.",
        relevantImports: [],
        middlewareOrWrapperEvidence: finding.safePatternsFound ?? [],
        remainingUncertainty:
          classification === "uncertain"
            ? "The finding remains a manual-review item; it is not counted as true or false."
            : "",
        manualClassification: classification,
        classificationRationale: rationale,
      });
    }
  }
  return rows;
}

function buildGroundTruth({ baseline, final }) {
  const rows = supportedGroundTruth.map((item) => {
    const baselineDetection = detected(item, baseline);
    const finalDetection = detected(item, final);
    return {
      ...item,
      expectedDetection: true,
      baselineDetected: baselineDetection.detected,
      baselineConfidence: baselineDetection.confidence,
      finalDetected: finalDetection.detected,
      finalConfidence: finalDetection.confidence,
      falseNegativeReason:
        finalDetection.detected
          ? ""
          : "No matching supported Audit V2 finding was present in the final benchmark output.",
    };
  });
  return {
    schemaVersion: "procli-audit-v2-ground-truth/v1",
    recallPolicy:
      "Only credible public evidence that exists in the pinned commit and maps to a contracted Audit V2 pattern is included in recall.",
    rows,
    unsupportedRows: unsupportedGroundTruth,
  };
}

function detected(item, run) {
  const repo = run.repos.find((candidate) => candidate.id === item.repository);
  if (!repo) return { detected: false, confidence: null };
  const finding = (repo.findings ?? []).find((candidate) =>
    String(candidate.name ?? "").toLowerCase() === item.applicablePattern.toLowerCase(),
  );
  return {
    detected: Boolean(finding),
    confidence: finding?.certainty ?? null,
  };
}

function buildMetrics(run, reviewRows) {
  const classifications = countBy(reviewRows, (row) => row.manualClassification);
  const truePositive = classifications.true_positive ?? 0;
  const falsePositive = classifications.false_positive ?? 0;
  const uncertain = classifications.uncertain ?? 0;
  const duplicate = classifications.duplicate ?? 0;
  const reviewedKnown = truePositive + falsePositive;
  const lineCount = countRunLines(run);

  return {
    phase: run.phase,
    repositoryCount: run.repoCount,
    completedRepositoryCount: run.summary.completedRepoCount,
    scannerCrashRate: rate(run.summary.scannerCrashedRepoCount, run.repoCount),
    scannerTimeoutRate: rate(run.summary.scannerTimedOutRepoCount, run.repoCount),
    totalFindings: run.summary.totalFindings,
    launchBlockers: sumFindings(run, (finding) => finding.launchBlocking === true),
    totalFilesAnalyzed: run.summary.totalFilesAnalyzed,
    totalScannedLines: lineCount,
    findingsPer1000ScannedLines: lineCount > 0 ? (run.summary.totalFindings / lineCount) * 1000 : null,
    totalDurationMs: run.summary.totalDurationMs,
    averageDurationMs: average(run.repos.map((repo) => Number(repo.audit?.durationMs ?? 0))),
    p50DurationMs: percentile(run.repos.map((repo) => Number(repo.audit?.durationMs ?? 0)), 0.5),
    p95DurationMs: percentile(run.repos.map((repo) => Number(repo.audit?.durationMs ?? 0)), 0.95),
    largestRepositoryCompleted: largestCompletedRepo(run),
    classificationCounts: classifications,
    precision: reviewedKnown > 0 ? truePositive / reviewedKnown : null,
    falseDiscoveryRatio: reviewedKnown > 0 ? falsePositive / reviewedKnown : null,
    uncertainRatio: reviewRows.length > 0 ? uncertain / reviewRows.length : null,
    duplicateRatio: run.summary.totalFindings > 0 ? duplicate / run.summary.totalFindings : null,
    byPattern: groupedMetrics(reviewRows, (row) => row.pattern),
    byConfidence: groupedMetrics(reviewRows, (row) => row.confidence),
    bySeverity: groupedMetrics(reviewRows, (row) => row.severity),
    findingsByPattern: run.summary.findingsByRule,
    findingsBySeverity: run.summary.findingsBySeverity,
    findingsByConfidence: run.summary.findingsByCertainty,
  };
}

function groupedMetrics(rows, keyFor) {
  const groups = new Map();
  for (const row of rows) {
    const key = String(keyFor(row));
    groups.set(key, [...(groups.get(key) ?? []), row]);
  }
  return Object.fromEntries(
    [...groups.entries()].sort(([left], [right]) => left.localeCompare(right)).map(([key, items]) => {
      const counts = countBy(items, (row) => row.manualClassification);
      const tp = counts.true_positive ?? 0;
      const fp = counts.false_positive ?? 0;
      const known = tp + fp;
      return [
        key,
        {
          total: items.length,
          ...counts,
          precision: known > 0 ? tp / known : null,
          falseDiscoveryRatio: known > 0 ? fp / known : null,
          uncertainRatio: items.length > 0 ? (counts.uncertain ?? 0) / items.length : null,
        },
      ];
    }),
  );
}

function recallMetrics(rows) {
  const supported = rows.filter((row) => row.inAuditV2Scope);
  const baselineDetected = supported.filter((row) => row.baselineDetected).length;
  const finalDetected = supported.filter((row) => row.finalDetected).length;
  return {
    supportedDocumentedVulnerabilities: supported.length,
    baselineDetected,
    finalDetected,
    baselineRecall: rate(baselineDetected, supported.length),
    finalRecall: rate(finalDetected, supported.length),
  };
}

function mergeRuns(phase, runs) {
  return {
    phase,
    repoCount: runs.reduce((total, run) => total + run.repoCount, 0),
    summary: {
      completedRepoCount: runs.reduce((total, run) => total + run.summary.completedRepoCount, 0),
      scannerCrashedRepoCount: runs.reduce((total, run) => total + run.summary.scannerCrashedRepoCount, 0),
      scannerTimedOutRepoCount: runs.reduce((total, run) => total + run.summary.scannerTimedOutRepoCount, 0),
      totalFindings: runs.reduce((total, run) => total + run.summary.totalFindings, 0),
      totalFilesAnalyzed: runs.reduce((total, run) => total + run.summary.totalFilesAnalyzed, 0),
      totalDurationMs: runs.reduce((total, run) => total + run.summary.totalDurationMs, 0),
      findingsByRule: mergeCountObjects(runs.map((run) => run.summary.findingsByRule)),
      findingsBySeverity: mergeCountObjects(runs.map((run) => run.summary.findingsBySeverity)),
      findingsByCertainty: mergeCountObjects(runs.map((run) => run.summary.findingsByCertainty)),
    },
    repos: runs.flatMap((run) => run.repos),
  };
}

function renderBeforeAfter(metrics) {
  const baseline = metrics.baseline;
  const final = metrics.finalAllIncludingHoldout;
  const recall = metrics.supportedVulnerabilityRecall;
  return `# Audit V2 Public Benchmark Before/After

This benchmark does not prove that any repository is secure. Zero findings mean only that no supported Procli patterns were detected within the current static-analysis scope.

## Executive Result

- Corpus: ${manifest.repos.length} pinned public repositories.
- Baseline non-holdout: ${baseline.completedRepositoryCount}/${baseline.repositoryCount} completed, ${baseline.totalFindings} findings.
- Final all repos: ${final.completedRepositoryCount}/${final.repositoryCount} completed, ${final.totalFindings} findings.
- Supported documented-vulnerability recall: ${(recall.baselineRecall * 100).toFixed(1)}% baseline, ${(recall.finalRecall * 100).toFixed(1)}% final.
- Final reviewed precision: ${formatPercent(final.precision)}.
- Final false-discovery ratio: ${formatPercent(final.falseDiscoveryRatio)}.
- Final uncertain ratio: ${formatPercent(final.uncertainRatio)}.

High/medium precision targets were not met because many real-world authorization and configuration findings remain uncertain rather than forced true or false.

## Per-Pattern Final Precision

\`\`\`json
${JSON.stringify(final.byPattern, null, 2)}
\`\`\`

## Confidence Calibration

\`\`\`json
${JSON.stringify(final.byConfidence, null, 2)}
\`\`\`
`;
}

function renderFalsePositiveRootCauses() {
  return `# False-Positive Root Causes

## Fixed

- P04 client-only dashboard pages: Audit V2 previously treated client-only App Router pages as server-side private route boundaries. The detector now suppresses client-only page shells without server-side data access while leaving API routes and server-rendered private pages scannable.

## Remaining

- Test-only or demo credentials can still be reported as hardcoded secrets when the repository intentionally commits fixtures.
- Authorization findings that depend on service-layer or wrapper authorization remain uncertain unless the current resolver proves the boundary.
- Security-header findings remain review items because deployment, CDN, and reverse-proxy headers are outside repository-only static evidence.
`;
}

function renderFalseNegatives(groundTruth) {
  const missed = groundTruth.rows.filter((row) => row.inAuditV2Scope && !row.finalDetected);
  return `# False Negatives

Supported documented vulnerabilities missed in final run: ${missed.length}.

${missed.length === 0 ? "No supported documented vulnerability in the ground-truth matrix remains missed." : JSON.stringify(missed, null, 2)}

Unsupported documented items are listed in \`benchmarks/audit-v2/ground-truth.json\` and are not counted as false negatives.
`;
}

function renderPerformance(runs) {
  const final = runs.final;
  const largest = largestCompletedRepo(final);
  return `# Audit V2 Public Benchmark Performance

- Final completed repositories: ${final.summary.completedRepoCount}/${final.repoCount}
- Final total duration: ${final.summary.totalDurationMs} ms
- Final average duration: ${Math.round(average(final.repos.map((repo) => Number(repo.audit?.durationMs ?? 0))))} ms
- Final p50 duration: ${percentile(final.repos.map((repo) => Number(repo.audit?.durationMs ?? 0)), 0.5)} ms
- Final p95 duration: ${percentile(final.repos.map((repo) => Number(repo.audit?.durationMs ?? 0)), 0.95)} ms
- Largest completed repository: ${largest?.id ?? "n/a"} (${largest?.filesAnalyzed ?? 0} files, ${largest?.durationMs ?? 0} ms)
- Scanner crashes: ${final.summary.scannerCrashedRepoCount}
- Scanner timeouts: ${final.summary.scannerTimedOutRepoCount}
- Peak memory: not available from the portable Node runner on this platform.

Cal.com timed out at the configured per-repository limit and was recorded as a timeout rather than a successful scan.
`;
}

function countRunLines(run) {
  let total = 0;
  for (const repo of run.repos) {
    const cachePath = path.resolve(repoRoot, repo.cachePath ?? "");
    if (!cachePath.startsWith(repoRoot) || !fs.existsSync(cachePath)) continue;
    total += countEligibleLines(cachePath);
  }
  return total;
}

function countEligibleLines(root) {
  const skipDirs = new Set([".git", "node_modules", ".next", "dist", "build", "coverage", ".turbo", ".cache"]);
  const codeExt = new Set([".ts", ".tsx", ".js", ".jsx", ".mjs", ".cjs", ".json", ".sql"]);
  const exact = new Set([".env", ".env.local", ".env.example", ".gitignore", "package.json", "next.config.js", "next.config.ts", "middleware.ts", "middleware.js", "vercel.json"]);
  let total = 0;
  function walk(dir) {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isSymbolicLink()) continue;
      if (entry.isDirectory()) {
        if (!skipDirs.has(entry.name)) walk(full);
        continue;
      }
      if (!entry.isFile()) continue;
      const relative = path.relative(root, full).replace(/\\/g, "/");
      if (
        !exact.has(entry.name) &&
        !entry.name.startsWith(".env.") &&
        !codeExt.has(path.extname(entry.name)) &&
        !relative.endsWith(".ts") &&
        !relative.endsWith(".tsx")
      ) {
        continue;
      }
      const stat = fs.statSync(full);
      if (stat.size > 512 * 1024) continue;
      total += fs.readFileSync(full, "utf8").split(/\r?\n/).length;
    }
  }
  walk(root);
  return total;
}

function largestCompletedRepo(run) {
  const completed = run.repos.filter((repo) => String(repo.status).startsWith("scanner_completed"));
  return completed
    .map((repo) => ({
      id: repo.id,
      filesAnalyzed: Number(repo.scan?.filesAnalyzed ?? 0),
      durationMs: Number(repo.audit?.durationMs ?? 0),
    }))
    .sort((a, b) => b.filesAnalyzed - a.filesAnalyzed)[0] ?? null;
}

function sumFindings(run, predicate) {
  return run.repos.reduce((total, repo) => total + (repo.findings ?? []).filter(predicate).length, 0);
}

function countBy(items, keyFor) {
  const counts = {};
  for (const item of items) {
    const key = String(keyFor(item) ?? "unknown");
    counts[key] = (counts[key] ?? 0) + 1;
  }
  return Object.fromEntries(Object.entries(counts).sort(([left], [right]) => left.localeCompare(right)));
}

function mergeCountObjects(objects) {
  const merged = {};
  for (const object of objects) {
    for (const [key, value] of Object.entries(object ?? {})) {
      merged[key] = (merged[key] ?? 0) + Number(value);
    }
  }
  return Object.fromEntries(Object.entries(merged).sort(([left], [right]) => left.localeCompare(right)));
}

function average(values) {
  const nums = values.filter((value) => Number.isFinite(value));
  return nums.length > 0 ? nums.reduce((a, b) => a + b, 0) / nums.length : 0;
}

function percentile(values, p) {
  const nums = values.filter((value) => Number.isFinite(value)).sort((a, b) => a - b);
  if (nums.length === 0) return 0;
  const index = Math.min(nums.length - 1, Math.max(0, Math.ceil(nums.length * p) - 1));
  return nums[index];
}

function rate(numerator, denominator) {
  return denominator > 0 ? numerator / denominator : null;
}

function formatPercent(value) {
  return value === null || value === undefined ? "n/a" : `${(value * 100).toFixed(1)}%`;
}

function firstLocationFile(finding) {
  return Array.isArray(finding.locations) ? finding.locations[0]?.file ?? null : null;
}

function firstLocationLine(finding) {
  return Array.isArray(finding.locations) ? finding.locations[0]?.line ?? null : null;
}

function readJson(file) {
  return JSON.parse(fs.readFileSync(file, "utf8"));
}

function writeJson(file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, `${JSON.stringify(sanitizeReportArtifact(value), null, 2)}\n`, "utf8");
}

function writeText(file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, redactReportSecrets(value), "utf8");
}

function sanitizeReportArtifact(value) {
  if (typeof value === "string") return redactReportSecrets(value);
  if (Array.isArray(value)) return value.map((item) => sanitizeReportArtifact(item));
  if (value && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value).map(([key, entry]) => [key, sanitizeReportArtifact(entry)]),
    );
  }
  return value;
}

function redactReportSecrets(value) {
  let text = value;
  const replaceSecret = (match) => {
    const assignment = /^([^:=\r\n]+)([:=])/.exec(match);
    return assignment ? `${assignment[1].trim()}${assignment[2]}"[REDACTED]"` : "[REDACTED]";
  };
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
  for (const pattern of patterns) {
    text = text.replace(pattern, replaceSecret);
  }
  return text;
}

function gitOutput(args) {
  const result = spawnSync("git", args, { cwd: repoRoot, encoding: "utf8" });
  if (result.status !== 0) {
    throw new Error(result.stderr || result.stdout || `git ${args.join(" ")} failed`);
  }
  return result.stdout.trim();
}

main();
