#!/usr/bin/env node
// External-repo audit harness for the continuous false-positive / false-negative
// improvement loop.
//
// It runs the REAL local audit engine (`procli audit --json`, i.e. apps/cli/dist/cli.js)
// over a list of external repositories — cloning each first — and, when a repo
// carries ground-truth labels, diffs the engine's findings against them to
// surface false positives (a forbidden finding fired) and false negatives (an
// expected finding is missing). With no labels it just reports what fired so a
// human can triage.
//
// This is the loop that turns "run procli audit on N public AI repos and find
// where it is wrong" into something repeatable and CI-gateable. It cannot run in
// a sandbox without network + installed dependencies; run it where `npm install`
// and `git clone` work.
//
// Usage:
//   npm run build:cli
//   node scripts/audit/external-repo-audit.mjs [config.json] [--report-only]
//   node scripts/audit/external-repo-audit.mjs --add-fixture <name> <dir>
//
// Config (default scripts/audit/external-repos.json) — array of:
//   {
//     "name": "some-ai-saas",
//     "url": "https://github.com/owner/repo",   // or "dir": "/local/path"
//     "ref": "main",                              // optional branch/tag
//     "labels": {                                 // optional ground truth
//       "expectedFindings":  [{ "ruleId": "P19-V2", "file": "src/app/api/x/route.ts" }],
//       "forbiddenFindings": [{ "ruleId": "P01-V2", "file": "playwright.config.ts" }]
//     }
//   }
//
// Exit code is non-zero if any false positive or false negative is found (so it
// gates in CI), unless --report-only is passed.

import { spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";

const repoRoot = path.resolve(new URL("../..", import.meta.url).pathname);
const DEFAULT_CLI = path.join(repoRoot, "apps", "cli", "dist", "cli.js");
const DEFAULT_CONFIG = path.join(repoRoot, "scripts", "audit", "external-repos.json");
const FIXTURE_ROOT = path.join(repoRoot, "tests", "fixtures", "ai-generated-repos");

function fail(message) {
  console.error(`error: ${message}`);
  process.exit(2);
}

// --- add-fixture mode: turn a real repo into a permanent labeled corpus entry --
// This is the "never make this mistake again" mechanism: a fixed case becomes a
// regression fixture that the audit:v2:quality CI gate enforces forever.
function addFixture(name, dir) {
  if (!name || !dir) fail("usage: --add-fixture <name> <source-dir>");
  const src = path.resolve(dir);
  if (!existsSync(src)) fail(`source dir not found: ${src}`);
  const dest = path.join(FIXTURE_ROOT, name);
  if (existsSync(dest)) fail(`fixture already exists: ${dest}`);
  mkdirSync(dest, { recursive: true });
  // Copy only source-like files; skip dependency/build/vcs noise.
  cpSync(src, dest, {
    recursive: true,
    filter: (from) =>
      !/(?:^|[\\/])(?:node_modules|\.git|dist|build|\.next|coverage|out)(?:[\\/]|$)/.test(from),
  });
  const manifest = {
    repoName: name,
    style: "TODO: describe the repo",
    framework: "TODO",
    variation: name,
    intendedSafetyProfile: "TODO: safe | vulnerable-variation | ambiguous",
    expectedFindings: [],
    expectedSuppressions: [],
    expectedDowngrades: [],
    notes: "Added from an external repo via external-repo-audit.mjs. Fill in labels.",
  };
  writeFileSync(path.join(dest, "manifest.json"), `${JSON.stringify(manifest, null, 2)}\n`);
  console.log(`Added fixture scaffold at ${path.relative(repoRoot, dest)}`);
  console.log("Fill in manifest.json's expectedFindings/expectedSuppressions, then it is gated by CI.");
}

// --- normalization + finding extraction ------------------------------------
function normPath(p) {
  return String(p ?? "").replace(/\\/g, "/").replace(/^\.?\//, "");
}

// Defensive: the JSON report shape can evolve, so recursively collect any object
// that looks like a finding (has a rule/pattern id and a file).
function collectFindings(node, out) {
  if (Array.isArray(node)) {
    for (const item of node) collectFindings(item, out);
    return;
  }
  if (!node || typeof node !== "object") return;
  const ruleId = node.ruleId ?? node.rule ?? node.patternId ?? node.id;
  const file = node.file ?? node.filePath ?? node.path;
  if (typeof ruleId === "string" && /^[A-Z]\d/.test(ruleId) && typeof file === "string") {
    out.push({ ruleId, file: normPath(file), line: node.line ?? node.startLine ?? 0, severity: node.severity });
  }
  for (const value of Object.values(node)) collectFindings(value, out);
}

function runEngine(cliPath, dir) {
  const result = spawnSync("node", [cliPath, "audit", "--path", dir, "--json"], {
    encoding: "utf8",
    maxBuffer: 128 * 1024 * 1024,
  });
  if (result.status !== 0 && !result.stdout) {
    throw new Error(`engine exited ${result.status}: ${(result.stderr || "").slice(0, 500)}`);
  }
  // Isolate the JSON payload (the CLI may print a leading/trailing line).
  const text = result.stdout;
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start < 0 || end < 0) throw new Error("no JSON found in engine output");
  const report = JSON.parse(text.slice(start, end + 1));
  const findings = [];
  collectFindings(report, findings);
  // De-dupe by ruleId+file+line.
  const seen = new Set();
  return findings.filter((f) => {
    const key = `${f.ruleId}:${f.file}:${f.line}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function fileMatches(a, b) {
  const x = normPath(a);
  const y = normPath(b);
  return x === y || x.endsWith(`/${y}`) || y.endsWith(`/${x}`);
}

// --- clone -----------------------------------------------------------------
function cloneRepo(url, ref, workRoot) {
  const dir = mkdtempSync(path.join(workRoot, "repo-"));
  const args = ["clone", "--depth=1", "--no-tags", "--single-branch", "--recurse-submodules=no"];
  if (ref) args.push("--branch", ref);
  args.push(url, dir);
  const result = spawnSync("git", args, { encoding: "utf8" });
  if (result.status !== 0) throw new Error(`git clone failed: ${(result.stderr || "").slice(0, 300)}`);
  return dir;
}

// --- main ------------------------------------------------------------------
function main() {
  const argv = process.argv.slice(2);

  const addIdx = argv.indexOf("--add-fixture");
  if (addIdx >= 0) {
    addFixture(argv[addIdx + 1], argv[addIdx + 2]);
    return;
  }

  const reportOnly = argv.includes("--report-only");
  const cliFlagIdx = argv.indexOf("--cli");
  const cliPath = cliFlagIdx >= 0 ? path.resolve(argv[cliFlagIdx + 1]) : DEFAULT_CLI;
  const configPath = argv.find((a) => !a.startsWith("--") && a !== argv[cliFlagIdx + 1]) ?? DEFAULT_CONFIG;

  if (!existsSync(cliPath)) fail(`built CLI not found at ${cliPath} — run \`npm run build:cli\` first`);
  if (!existsSync(configPath)) fail(`config not found: ${configPath} (see external-repos.example.json)`);

  const repos = JSON.parse(readFileSync(configPath, "utf8"));
  if (!Array.isArray(repos)) fail("config must be a JSON array of repos");

  const workRoot = mkdtempSync(path.join(os.tmpdir(), "procli-external-audit-"));
  let totalFp = 0;
  let totalFn = 0;
  const summaries = [];

  try {
    for (const repo of repos) {
      const name = repo.name ?? repo.url ?? repo.dir ?? "unnamed";
      let dir = repo.dir ? path.resolve(repo.dir) : null;
      let cloned = null;
      try {
        if (!dir) {
          if (!repo.url) throw new Error("repo needs a url or dir");
          cloned = cloneRepo(repo.url, repo.ref, workRoot);
          dir = cloned;
        }
        const findings = runEngine(cliPath, dir);
        const labels = repo.labels ?? {};
        const expected = labels.expectedFindings ?? [];
        const forbidden = labels.forbiddenFindings ?? [];

        const falseNegatives = expected.filter(
          (e) => !findings.some((f) => f.ruleId === e.ruleId && fileMatches(f.file, e.file)),
        );
        const falsePositives = forbidden.filter((e) =>
          findings.some((f) => f.ruleId === e.ruleId && fileMatches(f.file, e.file)),
        );

        totalFn += falseNegatives.length;
        totalFp += falsePositives.length;

        const labeled = expected.length > 0 || forbidden.length > 0;
        console.log(
          `\n${labeled ? (falsePositives.length || falseNegatives.length ? "🔴" : "✅") : "•"} ${name}` +
            `  findings=${findings.length}` +
            (labeled ? `  FP=${falsePositives.length} FN=${falseNegatives.length}` : "  (unlabeled — triage below)"),
        );
        for (const fp of falsePositives) console.log(`   FP ${fp.ruleId} @ ${fp.file}`);
        for (const fn of falseNegatives) console.log(`   FN ${fn.ruleId} @ ${fn.file}`);
        if (!labeled) {
          for (const f of findings) console.log(`   ${f.ruleId} @ ${f.file}:${f.line} [${f.severity ?? "?"}]`);
        }
        summaries.push({ name, findings: findings.length, fp: falsePositives.length, fn: falseNegatives.length });
      } catch (error) {
        console.log(`\n⚠️  ${name}: ${error instanceof Error ? error.message : String(error)}`);
        summaries.push({ name, error: true });
      } finally {
        if (cloned) rmSync(cloned, { recursive: true, force: true });
      }
    }
  } finally {
    rmSync(workRoot, { recursive: true, force: true });
  }

  console.log(`\n=== Summary: ${summaries.length} repo(s) | false positives: ${totalFp} | false negatives: ${totalFn} ===`);
  if (!reportOnly && (totalFp > 0 || totalFn > 0)) {
    console.error("Engine disagreed with ground truth. Fix the detector, add a recall check, then re-run.");
    process.exit(1);
  }
}

main();
