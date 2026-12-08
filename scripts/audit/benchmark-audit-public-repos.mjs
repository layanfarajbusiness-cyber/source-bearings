#!/usr/bin/env node
import { spawn, spawnSync } from "node:child_process";
import { existsSync, lstatSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { mkdir, readFile, stat, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const DEFAULT_MANIFEST = "benchmarks/audit/public-repos.manifest.json";
const DEFAULT_OUTPUT_ROOT = "benchmarks/audit/results";
const DEFAULT_CACHE_DIR = ".audit-lab/public-repos";
const DEFAULT_TIMEOUT_MS = 120000;
const MAX_FILE_BYTES = 512 * 1024;
const MAX_TOTAL_BYTES = 80 * 1024 * 1024;

const SKIPPED_DIRECTORIES = new Set([
  ".git",
  ".hg",
  ".svn",
  "node_modules",
  ".next",
  ".nuxt",
  "dist",
  "dist-server",
  "build",
  "coverage",
  "reports",
  ".procli",
  ".turbo",
  ".vercel",
  ".cache",
]);

const INCLUDED_EXACT_FILES = new Set([
  ".env",
  ".env.local",
  ".env.example",
  ".env.production",
  ".env.development",
  ".env.staging",
  ".gitignore",
  "package.json",
  "package-lock.json",
  "next.config.js",
  "next.config.mjs",
  "next.config.ts",
  "middleware.ts",
  "middleware.js",
  "proxy.ts",
  "proxy.js",
  "vercel.json",
]);

const INCLUDED_CODE_EXTENSIONS = new Set([
  ".ts",
  ".tsx",
  ".js",
  ".jsx",
  ".mjs",
  ".cjs",
  ".json",
  ".sql",
]);

function parseArgs(argv) {
  const parsed = {
    manifest: DEFAULT_MANIFEST,
    outputRoot: DEFAULT_OUTPUT_ROOT,
    phase: "baseline",
    set: "all",
    timeoutMs: undefined,
    skipClone: false,
    cliPath: process.env.PROCLI_AUDIT_CLI_PATH ?? "apps/cli/dist/cli.js",
  };

  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === "--manifest") {
      parsed.manifest = requiredValue(argv[++index], arg);
    } else if (arg === "--output-root") {
      parsed.outputRoot = requiredValue(argv[++index], arg);
    } else if (arg === "--phase") {
      parsed.phase = requiredValue(argv[++index], arg);
    } else if (arg === "--set") {
      parsed.set = requiredValue(argv[++index], arg);
    } else if (arg === "--timeout-ms") {
      parsed.timeoutMs = Number(requiredValue(argv[++index], arg));
    } else if (arg === "--skip-clone") {
      parsed.skipClone = true;
    } else if (arg === "--cli-path") {
      parsed.cliPath = requiredValue(argv[++index], arg);
    } else if (arg === "--help" || arg === "-h") {
      printHelp();
      process.exit(0);
    } else {
      throw new Error(`Unknown option: ${arg}`);
    }
  }

  return parsed;
}

function requiredValue(value, flag) {
  if (!value || value.startsWith("--")) {
    throw new Error(`${flag} requires a value.`);
  }
  return value;
}

function printHelp() {
  console.log([
    "Run the Procli Audit public repository benchmark.",
    "",
    "Usage:",
    "  node scripts/audit/benchmark-audit-public-repos.mjs --phase baseline --set all",
    "",
    "Options:",
    "  --manifest <path>       Manifest JSON. Defaults to benchmarks/audit/public-repos.manifest.json",
    "  --output-root <path>    Output root. Defaults to benchmarks/audit/results",
    "  --phase <name>          Output phase directory, for example baseline, development, validation, holdout, final",
    "  --set <name>            all, development, validation, holdout, or a repo id",
    "  --timeout-ms <number>   Per-repository audit command timeout",
    "  --skip-clone            Reuse existing cache checkout only",
    "  --cli-path <path>       Built Procli CLI path. Defaults to apps/cli/dist/cli.js or PROCLI_AUDIT_CLI_PATH",
  ].join("\n"));
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  const manifest = JSON.parse(await readFile(path.resolve(repoRoot, options.manifest), "utf8"));
  const outputDir = path.resolve(repoRoot, options.outputRoot, options.phase);
  const cacheDir = path.resolve(repoRoot, manifest.cacheDir ?? DEFAULT_CACHE_DIR);
  const timeoutMs = options.timeoutMs ?? manifest.defaultTimeoutMs ?? DEFAULT_TIMEOUT_MS;
  const selectedRepos = selectRepos(manifest.repos, options.set);

  const cliPath = path.resolve(repoRoot, options.cliPath);
  if (!existsSync(cliPath)) {
    throw new Error(`${options.cliPath} is missing. Run npm run build:cli before the benchmark or pass --cli-path.`);
  }

  await mkdir(outputDir, { recursive: true });
  await mkdir(path.join(outputDir, "repos"), { recursive: true });
  await mkdir(cacheDir, { recursive: true });

  const startedAt = new Date().toISOString();
  const procliCommit = gitOutput(["rev-parse", "HEAD"], repoRoot).trim();
  const results = [];

  for (const repo of selectedRepos) {
    const result = await runRepoBenchmark({
      repo,
      outputDir,
      cacheDir,
      phase: options.phase,
      timeoutMs,
      skipClone: options.skipClone,
      cliPath,
      procliCommit,
    });
    results.push(result);
  }

  const report = {
    schemaVersion: "procli-audit-public-benchmark-run/v1",
    phase: options.phase,
    set: options.set,
    startedAt,
    finishedAt: new Date().toISOString(),
    procliCommit,
    commandTemplate: `node ${path.relative(repoRoot, cliPath)} audit --path <repo> --agent-json`,
    truthConstraint:
      "No result in this benchmark proves that a repository is secure; zero findings means no supported Procli patterns were detected within the current static-analysis scope.",
    repoCount: results.length,
    summary: summarizeResults(results),
    repos: results,
  };

  const reviewTemplate = buildFindingReviewTemplate(report);
  const vulnerabilityMatrix = buildVulnerabilityMatrixTemplate(manifest.repos, results);

  await writeJson(path.join(outputDir, "run-summary.json"), report);
  await writeFile(path.join(outputDir, "run-summary.md"), renderSummaryMarkdown(report), "utf8");
  await writeJson(path.join(outputDir, "finding-review-template.json"), reviewTemplate);
  await writeJson(path.join(outputDir, "vulnerability-matrix-template.json"), vulnerabilityMatrix);

  console.log(`Benchmark phase ${options.phase} complete.`);
  console.log(`Repos: ${report.summary.completedRepoCount}/${report.repoCount} completed.`);
  console.log(`Findings: ${report.summary.totalFindings}.`);
  console.log(`Summary: ${path.relative(repoRoot, path.join(outputDir, "run-summary.json"))}`);
  console.log("This benchmark does not prove any repository is secure.");
}

function selectRepos(repos, requestedSet) {
  if (requestedSet === "all") return repos;
  if (requestedSet === "non-holdout") {
    return repos.filter((repo) => repo.split !== "holdout" && repo.group !== "holdout");
  }
  if (["development", "validation", "holdout"].includes(requestedSet)) {
    return repos.filter((repo) => repo.split === requestedSet);
  }
  if (["vulnerable", "production", "reference"].includes(requestedSet)) {
    return repos.filter((repo) => repo.group === requestedSet);
  }
  return repos.filter((repo) => repo.id === requestedSet);
}

async function runRepoBenchmark(input) {
  const repoOutputDir = path.join(input.outputDir, "repos", input.repo.id);
  const repoCachePath = path.join(input.cacheDir, input.repo.id);
  await mkdir(repoOutputDir, { recursive: true });

  const base = {
    id: input.repo.id,
    url: input.repo.url,
    canonicalUrl: input.repo.canonicalUrl,
    commit: input.repo.commit,
    group: input.repo.group,
    expectedScope: input.repo.expectedScope,
    split: input.repo.split,
    framework: input.repo.framework,
    primaryLanguage: input.repo.primaryLanguage,
    license: null,
    cachePath: path.relative(repoRoot, repoCachePath),
    outputPath: path.relative(repoRoot, repoOutputDir),
    status: "not_started",
    clone: {
      attempted: false,
      exitCode: null,
      stdoutPath: null,
      stderrPath: null,
      verifiedPublicHttps: input.repo.url.startsWith("https://"),
      checkedOutCommit: null,
    },
    audit: {
      command: null,
      startedAt: null,
      finishedAt: null,
      durationMs: null,
      exitCode: null,
      stdoutPath: null,
      stderrPath: null,
      jsonReportPath: null,
      markdownReportPath: null,
      parsedJson: false,
      timedOut: false,
      peakMemoryBytes: null,
    },
    repositorySize: null,
    discovery: null,
    scan: null,
    findings: [],
    error: null,
  };

  try {
    const cloneResult = input.skipClone
      ? verifyExistingCheckout(repoCachePath, input.repo.commit)
      : await cloneOrUpdateRepo(input.repo, repoCachePath, repoOutputDir);
    base.clone = { ...base.clone, ...cloneResult };
    base.license = detectLicense(repoCachePath);
    base.repositorySize = await measureRepository(repoCachePath);
    base.discovery = await discoverBenchmarkFiles(repoCachePath);

    const auditResult = await runAuditCommand(
      input.repo,
      repoCachePath,
      repoOutputDir,
      input.timeoutMs,
      input.cliPath,
    );
    base.audit = auditResult.audit;
    base.scan = auditResult.scan;
    base.findings = auditResult.findings;
    base.status = statusForAuditResult(auditResult);

    await copyGeneratedReports(repoCachePath, repoOutputDir, base.audit);
    return base;
  } catch (error) {
    base.status = "failed";
    base.error = safeErrorMessage(error);
    return base;
  } finally {
    await writeJson(path.join(repoOutputDir, "repo-result.json"), base);
  }
}

async function cloneOrUpdateRepo(repo, repoCachePath, repoOutputDir) {
  const cloneStdout = path.join(repoOutputDir, "clone.stdout.txt");
  const cloneStderr = path.join(repoOutputDir, "clone.stderr.txt");
  const clone = {
    attempted: true,
    exitCode: null,
    stdoutPath: path.relative(repoRoot, cloneStdout),
    stderrPath: path.relative(repoRoot, cloneStderr),
    verifiedPublicHttps: repo.url.startsWith("https://"),
    checkedOutCommit: null,
  };

  if (!repo.url.startsWith("https://")) {
    throw new Error(`Repository URL is not public HTTPS: ${repo.url}`);
  }

  if (!existsSync(repoCachePath)) {
    const result = runLoggedCommand(
      "git",
      ["-c", "core.longpaths=true", "clone", "--depth", "1", "--no-tags", repo.url, repoCachePath],
      repoRoot,
    );
    writeFileSync(cloneStdout, result.stdout);
    writeFileSync(cloneStderr, result.stderr);
    clone.exitCode = result.status;
    if (result.status !== 0) {
      throw new Error(`Clone failed for ${repo.id} with exit code ${result.status}`);
    }
  } else {
    writeFileSync(cloneStdout, "Reused existing benchmark checkout.\n");
    writeFileSync(cloneStderr, "");
    clone.exitCode = 0;
  }

  runLoggedCommand(
    "git",
    gitArgsForCheckout(repoCachePath, ["config", "core.longpaths", "true"]),
    repoCachePath,
  );

  const fetch = runLoggedCommand(
    "git",
    gitArgsForCheckout(repoCachePath, [
      "-c",
      "core.longpaths=true",
      "fetch",
      "--depth",
      "1",
      "origin",
      repo.commit,
    ]),
    repoCachePath,
  );
  if (fetch.status !== 0) {
    appendFile(cloneStderr, fetch.stderr);
    throw new Error(`Fetch pinned commit failed for ${repo.id} with exit code ${fetch.status}`);
  }

  const checkout = runLoggedCommand(
    "git",
    gitArgsForCheckout(repoCachePath, [
      "-c",
      "core.longpaths=true",
      "checkout",
      "--force",
      "--detach",
      repo.commit,
    ]),
    repoCachePath,
  );
  if (checkout.status !== 0) {
    appendFile(cloneStderr, checkout.stderr);
    throw new Error(`Checkout pinned commit failed for ${repo.id} with exit code ${checkout.status}`);
  }

  const checkedOutCommit = gitOutput(["rev-parse", "HEAD"], repoCachePath).trim();
  if (checkedOutCommit !== repo.commit) {
    throw new Error(`Pinned commit mismatch for ${repo.id}: expected ${repo.commit}, got ${checkedOutCommit}`);
  }
  clone.checkedOutCommit = checkedOutCommit;
  return clone;
}

function verifyExistingCheckout(repoCachePath, expectedCommit) {
  if (!existsSync(repoCachePath)) {
    throw new Error(`Missing cached checkout: ${repoCachePath}`);
  }
  const checkedOutCommit = gitOutput(["rev-parse", "HEAD"], repoCachePath).trim();
  if (checkedOutCommit !== expectedCommit) {
    throw new Error(`Cached checkout is at ${checkedOutCommit}, expected ${expectedCommit}`);
  }
  return {
    attempted: false,
    exitCode: 0,
    stdoutPath: null,
    stderrPath: null,
    verifiedPublicHttps: true,
    checkedOutCommit,
  };
}

async function runAuditCommand(repo, repoCachePath, repoOutputDir, timeoutMs, cliPath = path.join(repoRoot, "dist", "cli.js")) {
  const stdoutPath = path.join(repoOutputDir, "stdout.txt");
  const stderrPath = path.join(repoOutputDir, "stderr.txt");
  const jsonReportPath = path.join(repoOutputDir, "security-report.json");
  const commandArgs = [cliPath, "audit", "--path", repoCachePath, "--agent-json"];
  const command = ["node", ...commandArgs.map(shellQuote)].join(" ");
  const startedAt = new Date();
  const childResult = await spawnWithCapture("node", commandArgs, {
    cwd: repoRoot,
    timeoutMs,
  });
  const finishedAt = new Date();

  let parsed = null;
  let findings = [];
  let scan = null;
  let stdoutForArtifact = redactBenchmarkSecrets(childResult.stdout);
  if (childResult.stdout.trim().startsWith("{")) {
    try {
      parsed = sanitizeBenchmarkArtifact(JSON.parse(childResult.stdout));
      stdoutForArtifact = `${JSON.stringify(parsed)}\n`;
      await writeJson(jsonReportPath, parsed);
      findings = Array.isArray(parsed.findings) ? parsed.findings : [];
      scan = parsed.scan ?? null;
    } catch {
      parsed = null;
    }
  }

  await writeFile(stdoutPath, stdoutForArtifact, "utf8");
  await writeFile(stderrPath, redactBenchmarkSecrets(childResult.stderr), "utf8");

  return {
    audit: {
      command,
      startedAt: startedAt.toISOString(),
      finishedAt: finishedAt.toISOString(),
      durationMs: finishedAt.getTime() - startedAt.getTime(),
      exitCode: childResult.exitCode,
      stdoutPath: path.relative(repoRoot, stdoutPath),
      stderrPath: path.relative(repoRoot, stderrPath),
      jsonReportPath: parsed ? path.relative(repoRoot, jsonReportPath) : null,
      markdownReportPath: null,
      parsedJson: parsed !== null,
      timedOut: childResult.timedOut,
      peakMemoryBytes: null,
    },
    scan,
    findings,
  };
}

async function copyGeneratedReports(repoCachePath, repoOutputDir, audit) {
  const generatedJson = path.join(repoCachePath, ".procli", "reports", "security-report.json");
  const generatedMarkdown = path.join(repoCachePath, ".procli", "reports", "security-report.md");
  if (existsSync(generatedJson)) {
    const target = path.join(repoOutputDir, "generated-security-report.json");
    try {
      await writeJson(target, sanitizeBenchmarkArtifact(JSON.parse(await readFile(generatedJson, "utf8"))));
    } catch {
      await writeFile(target, redactBenchmarkSecrets(await readFile(generatedJson, "utf8")), "utf8");
    }
  }
  if (existsSync(generatedMarkdown)) {
    const target = path.join(repoOutputDir, "security-report.md");
    await writeFile(target, redactBenchmarkSecrets(await readFile(generatedMarkdown, "utf8")), "utf8");
    audit.markdownReportPath = path.relative(repoRoot, target);
  }
}

function statusForAuditResult(result) {
  if (result.audit.timedOut) return "scanner_timed_out";
  if (result.audit.exitCode !== 0) return "scanner_crashed";
  if (!result.audit.parsedJson) return "scanner_completed_unparseable";
  const scanned = Number(result.scan?.filesAnalyzed ?? 0);
  if (scanned <= 0) return "unsupported_repository";
  return result.findings.length > 0 ? "scanner_completed_with_findings" : "scanner_completed";
}

function spawnWithCapture(command, args, options) {
  return new Promise((resolve) => {
    const child = spawn(command, args, {
      cwd: options.cwd,
      windowsHide: true,
      stdio: ["ignore", "pipe", "pipe"],
    });
    let stdout = "";
    let stderr = "";
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      child.kill("SIGTERM");
      setTimeout(() => {
        if (!child.killed) child.kill("SIGKILL");
      }, 2000).unref();
    }, options.timeoutMs);

    child.stdout.setEncoding("utf8");
    child.stderr.setEncoding("utf8");
    child.stdout.on("data", (chunk) => {
      stdout += chunk;
    });
    child.stderr.on("data", (chunk) => {
      stderr += chunk;
    });
    child.on("close", (exitCode) => {
      clearTimeout(timer);
      resolve({ exitCode, stdout, stderr, timedOut });
    });
    child.on("error", (error) => {
      clearTimeout(timer);
      resolve({ exitCode: 1, stdout, stderr: `${stderr}\n${error.message}`, timedOut });
    });
  });
}

async function discoverBenchmarkFiles(rootPath) {
  const result = {
    filesDiscovered: 0,
    filesEligibleForAudit: 0,
    filesSkipped: 0,
    bytesEligibleForAudit: 0,
    skippedByReason: {},
    symlinksSkipped: 0,
    totalLimitReached: false,
  };

  async function walk(directory) {
    const entries = await safeReadDir(directory);
    for (const entry of entries) {
      const absolute = path.join(directory, entry.name);
      const relative = toPosix(path.relative(rootPath, absolute));
      const linkStat = await safeLstat(absolute);
      if (!linkStat) {
        addSkip(result, "lstat_error");
        continue;
      }
      if (linkStat.isSymbolicLink()) {
        result.symlinksSkipped += 1;
        addSkip(result, "symlink");
        continue;
      }
      if (linkStat.isDirectory()) {
        if (SKIPPED_DIRECTORIES.has(entry.name)) {
          addSkip(result, `directory:${entry.name}`);
          continue;
        }
        await walk(absolute);
        continue;
      }
      if (!linkStat.isFile()) {
        addSkip(result, "not_regular_file");
        continue;
      }

      result.filesDiscovered += 1;
      if (!isAuditEligibleFile(entry.name, relative)) {
        addSkip(result, "unsupported_file_type_or_path");
        continue;
      }
      if (linkStat.size > MAX_FILE_BYTES) {
        addSkip(result, "file_too_large");
        continue;
      }
      if (result.bytesEligibleForAudit + linkStat.size > MAX_TOTAL_BYTES) {
        result.totalLimitReached = true;
        addSkip(result, "total_scan_size_limit");
        continue;
      }
      result.bytesEligibleForAudit += linkStat.size;
      result.filesEligibleForAudit += 1;
    }
  }

  await walk(rootPath);
  result.filesSkipped = Object.values(result.skippedByReason).reduce((total, value) => total + value, 0);
  return result;
}

function isAuditEligibleFile(fileName, relativePath) {
  if (/(\.test|\.spec)\.(ts|tsx|js|jsx)$/i.test(relativePath)) return false;
  if (relativePath.includes("/tests/") || relativePath.includes("/test/")) return false;
  if (INCLUDED_EXACT_FILES.has(fileName)) return true;
  if (fileName.startsWith(".env.")) return true;
  return INCLUDED_CODE_EXTENSIONS.has(path.extname(fileName));
}

async function measureRepository(rootPath) {
  const measurement = {
    totalFiles: 0,
    totalBytes: 0,
    gitDirectoryBytes: 0,
  };

  async function walk(directory, insideGit) {
    const entries = await safeReadDir(directory);
    for (const entry of entries) {
      const absolute = path.join(directory, entry.name);
      const linkStat = await safeLstat(absolute);
      if (!linkStat || linkStat.isSymbolicLink()) continue;
      const isGit = insideGit || entry.name === ".git";
      if (linkStat.isDirectory()) {
        await walk(absolute, isGit);
      } else if (linkStat.isFile()) {
        measurement.totalFiles += 1;
        measurement.totalBytes += linkStat.size;
        if (isGit) measurement.gitDirectoryBytes += linkStat.size;
      }
    }
  }

  await walk(rootPath, false);
  return measurement;
}

async function safeReadDir(directory) {
  try {
    return await import("node:fs/promises").then((fs) =>
      fs.readdir(directory, { withFileTypes: true }),
    );
  } catch {
    return [];
  }
}

async function safeLstat(filePath) {
  try {
    return await import("node:fs/promises").then((fs) => fs.lstat(filePath));
  } catch {
    return null;
  }
}

function addSkip(result, reason) {
  result.skippedByReason[reason] = (result.skippedByReason[reason] ?? 0) + 1;
}

function detectLicense(repoPath) {
  for (const fileName of ["LICENSE", "LICENSE.md", "LICENSE.txt", "COPYING"]) {
    const fullPath = path.join(repoPath, fileName);
    if (existsSync(fullPath)) {
      const text = readFileSync(fullPath, "utf8").slice(0, 600).toLowerCase();
      if (text.includes("mit license")) return "MIT";
      if (text.includes("apache license")) return "Apache";
      if (text.includes("gnu general public license")) return "GPL";
      return fileName;
    }
  }
  const packageJsonPath = path.join(repoPath, "package.json");
  if (existsSync(packageJsonPath)) {
    try {
      const packageJson = JSON.parse(readFileSync(packageJsonPath, "utf8"));
      if (typeof packageJson.license === "string") return packageJson.license;
    } catch {
      return null;
    }
  }
  return null;
}

function summarizeResults(results) {
  const completed = results.filter((repo) =>
    ["scanner_completed", "scanner_completed_with_findings"].includes(repo.status),
  );
  const totalFindings = results.reduce((total, repo) => total + repo.findings.length, 0);
  return {
    completedRepoCount: completed.length,
    completedWithFindingsRepoCount: results.filter((repo) => repo.status === "scanner_completed_with_findings").length,
    scannerCrashedRepoCount: results.filter((repo) => repo.status === "scanner_crashed").length,
    scannerTimedOutRepoCount: results.filter((repo) => repo.status === "scanner_timed_out").length,
    unsupportedRepoCount: results.filter((repo) => repo.status === "unsupported_repository").length,
    cloneFailedRepoCount: results.filter((repo) => repo.status === "failed" && repo.clone?.exitCode !== 0).length,
    totalFindings,
    findingsByRule: countFindings(results, (finding) => finding.name ?? finding.ruleId ?? finding.category ?? "unknown"),
    findingsBySeverity: countFindings(results, (finding) => finding.severity ?? "unknown"),
    findingsByCertainty: countFindings(results, (finding) => finding.certainty ?? finding.confidence ?? "unknown"),
    totalFilesAnalyzed: results.reduce((total, repo) => total + Number(repo.scan?.filesAnalyzed ?? 0), 0),
    totalDurationMs: results.reduce((total, repo) => total + Number(repo.audit?.durationMs ?? 0), 0),
  };
}

function countFindings(results, keyFor) {
  const counts = {};
  for (const repo of results) {
    for (const finding of repo.findings) {
      const key = String(keyFor(finding));
      counts[key] = (counts[key] ?? 0) + 1;
    }
  }
  return Object.fromEntries(Object.entries(counts).sort(([left], [right]) => left.localeCompare(right)));
}

function buildFindingReviewTemplate(report) {
  const rows = [];
  for (const repo of report.repos) {
    for (const [index, finding] of repo.findings.entries()) {
      rows.push({
        reviewId: `${repo.id}:${finding.id ?? index + 1}`,
        phase: report.phase,
        repository: repo.id,
        commit: repo.commit,
        ruleId: finding.ruleId ?? finding.name ?? finding.category ?? null,
        severity: finding.severity ?? null,
        confidence: finding.certainty ?? finding.confidence ?? null,
        file: finding.file ?? null,
        line: finding.line ?? null,
        dangerousSignalDetected: finding.riskySource ?? finding.problem ?? null,
        safetySignalConsideredAbsent: finding.missingControl ?? null,
        relevantSurroundingCode: finding.evidence ?? null,
        crossFileContextReviewed: "",
        manualClassification: null,
        allowedClassifications: [
          "true_positive",
          "false_positive",
          "uncertain",
          "out_of_scope",
          "duplicate",
          "scanner_error",
        ],
        classificationRationale: "",
      });
    }
  }
  return {
    schemaVersion: "procli-audit-finding-review/v1",
    phase: report.phase,
    truthConstraint:
      "Manual classifications must not describe zero findings as proof that a repository is secure.",
    rows,
  };
}

function buildVulnerabilityMatrixTemplate(manifestRepos, results) {
  const rows = [];
  const resultById = new Map(results.map((repo) => [repo.id, repo]));
  for (const repo of manifestRepos.filter((item) => item.group === "documented-vulnerable")) {
    rows.push({
      repository: repo.id,
      commit: repo.commit,
      publicEvidenceSources: repo.groundTruthSources,
      vulnerabilityIdentifier: "",
      relevantFilesAndFunctions: "",
      vulnerabilityType: "",
      applicableProcliRule: "",
      insideDeclaredScope: null,
      detectedOrMissed: null,
      detectionConfidence: null,
      evidenceSupportingClassification: "",
      benchmarkStatus: resultById.get(repo.id)?.status ?? "not_run",
    });
  }
  return {
    schemaVersion: "procli-audit-vulnerability-matrix/v1",
    truthConstraint:
      "Only vulnerabilities with credible public evidence, existence in the pinned commit, and a supported Procli pattern count toward documented-vulnerability recall.",
    rows,
  };
}

function renderSummaryMarkdown(report) {
  const lines = [
    `# Procli Audit Public Benchmark - ${report.phase}`,
    "",
    `Generated: ${report.finishedAt}`,
    `Procli commit: \`${report.procliCommit}\``,
    "",
    "This benchmark is not proof that any repository is secure. Zero findings means no supported Procli patterns were detected within the current static-analysis scope.",
    "",
    "## Summary",
    "",
    "| Metric | Value |",
    "| --- | ---: |",
    `| Repositories | ${report.repoCount} |`,
    `| Completed repositories | ${report.summary.completedRepoCount} |`,
    `| Completed with findings | ${report.summary.completedWithFindingsRepoCount} |`,
    `| Scanner crashes | ${report.summary.scannerCrashedRepoCount} |`,
    `| Scanner timeouts | ${report.summary.scannerTimedOutRepoCount} |`,
    `| Unsupported repositories | ${report.summary.unsupportedRepoCount} |`,
    `| Total files analyzed by Procli | ${report.summary.totalFilesAnalyzed} |`,
    `| Total findings | ${report.summary.totalFindings} |`,
    `| Total audit duration ms | ${report.summary.totalDurationMs} |`,
    "",
    "## Repositories",
    "",
    "| Repository | Group | Split | Status | Files analyzed | Findings | Duration ms |",
    "| --- | --- | --- | --- | ---: | ---: | ---: |",
  ];

  for (const repo of report.repos) {
    lines.push(
      `| \`${repo.id}\` | ${repo.group} | ${repo.split} | ${repo.status} | ${Number(repo.scan?.filesAnalyzed ?? 0)} | ${repo.findings.length} | ${Number(repo.audit?.durationMs ?? 0)} |`,
    );
  }

  lines.push("", "## Findings By Severity", "", ...markdownCountTable(report.summary.findingsBySeverity));
  lines.push("", "## Findings By Certainty", "", ...markdownCountTable(report.summary.findingsByCertainty));
  lines.push("", "## Findings By Rule/Name", "", ...markdownCountTable(report.summary.findingsByRule));
  return `${lines.join("\n")}\n`;
}

function markdownCountTable(counts) {
  const entries = Object.entries(counts);
  if (entries.length === 0) return ["No findings."];
  return [
    "| Name | Count |",
    "| --- | ---: |",
    ...entries.map(([key, value]) => `| \`${key}\` | ${value} |`),
  ];
}

function runLoggedCommand(command, args, cwd) {
  return spawnSync(command, args, {
    cwd,
    encoding: "utf8",
    windowsHide: true,
    maxBuffer: 10 * 1024 * 1024,
  });
}

function gitArgsForCheckout(cwd, args) {
  return ["-c", `safe.directory=${path.resolve(cwd)}`, ...args];
}

function gitOutput(args, cwd) {
  const result = runLoggedCommand("git", gitArgsForCheckout(cwd, args), cwd);
  if (result.status !== 0) {
    throw new Error(`git ${args.join(" ")} failed: ${result.stderr}`);
  }
  return result.stdout;
}

async function writeJson(filePath, value) {
  await mkdir(path.dirname(filePath), { recursive: true });
  await writeFile(filePath, `${JSON.stringify(sanitizeBenchmarkArtifact(value), null, 2)}\n`, "utf8");
}

function appendFile(filePath, text) {
  writeFileSync(filePath, `${readFileSync(filePath, "utf8")}${text}`, "utf8");
}

function sanitizeBenchmarkArtifact(value) {
  if (typeof value === "string") return redactBenchmarkSecrets(value);
  if (Array.isArray(value)) return value.map((item) => sanitizeBenchmarkArtifact(item));
  if (value && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value).map(([key, entry]) => [key, sanitizeBenchmarkArtifact(entry)]),
    );
  }
  return value;
}

function redactBenchmarkSecrets(value) {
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

function shellQuote(value) {
  if (/^[A-Za-z0-9_./:=-]+$/.test(value)) return value;
  return JSON.stringify(value);
}

function toPosix(value) {
  return value.split(path.sep).join("/");
}

function safeErrorMessage(error) {
  const message = error instanceof Error ? error.message : String(error);
  return message
    .split(repoRoot).join("<repo-root>")
    .replace(/[A-Za-z]:[\\/][^\s"'`)]+/g, "<path>")
    .slice(0, 1000);
}

void main().catch((error) => {
  console.error(safeErrorMessage(error));
  process.exitCode = 1;
});
