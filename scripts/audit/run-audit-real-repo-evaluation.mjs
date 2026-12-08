#!/usr/bin/env node
import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const {
  runAuditRealRepoEvaluation,
  writeAuditRealRepoEvaluationReport,
} = require("../../packages/analysis/dist/evaluation/real-repo-evaluation.js");

const DEFAULT_MANIFEST = ".audit-lab/manifest.json";
const DEFAULT_OUTPUT_DIR = ".audit-review/local-review";

function parseArgs(argv) {
  const options = {
    manifest: DEFAULT_MANIFEST,
    outputDir: DEFAULT_OUTPUT_DIR,
    includeDisabled: false,
  };

  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];

    if (arg === "--manifest") {
      options.manifest = requiredValue(argv[++index], "--manifest");
      continue;
    }

    if (arg === "--output-dir") {
      options.outputDir = requiredValue(argv[++index], "--output-dir");
      continue;
    }

    if (arg === "--include-disabled") {
      options.includeDisabled = true;
      continue;
    }

    if (arg === "--help" || arg === "-h") {
      printHelp();
      process.exit(0);
    }

    throw new Error(`Unknown option: ${arg}`);
  }

  return options;
}

function requiredValue(value, optionName) {
  if (!value || value.startsWith("--")) {
    throw new Error(`${optionName} requires a value.`);
  }

  return value;
}

function printHelp() {
  console.log([
    "Run Audit V2 real-repo evaluation batch.",
    "",
    "Usage:",
    "  pnpm audit:v2:real-repo-eval --manifest .audit-lab/manifest.json",
    "",
    "Options:",
    "  --manifest <path>      Evaluation manifest JSON",
    "  --output-dir <path>    Output directory for JSON and Markdown reports",
    "  --include-disabled     Include manifest repos marked enabled:false",
  ].join("\n"));
}

async function readManifest(manifestPath) {
  const absolute = path.resolve(manifestPath);
  const raw = await readFile(absolute, "utf8");

  return JSON.parse(raw);
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  const manifest = await readManifest(options.manifest);
  const report = await runAuditRealRepoEvaluation(manifest, {
    includeDisabled: options.includeDisabled,
  });
  const written = await writeAuditRealRepoEvaluationReport(
    report,
    options.outputDir,
  );

  console.log([
    "Audit V2 real-repo evaluation complete.",
    `Manifest: ${path.resolve(options.manifest)}`,
    `JSON: ${path.resolve(written.jsonPath)}`,
    `Markdown: ${path.resolve(written.markdownPath)}`,
    `Repos completed: ${report.summary.completedRepoCount}/${report.summary.repoCount}`,
    `Findings: ${report.summary.totalFindings}`,
    "No precision or false-positive target claim is made by this report.",
  ].join("\n"));
}

main().catch((error) => {
  const message = error instanceof Error ? error.message : String(error);
  const scriptName = path.basename(fileURLToPath(import.meta.url));
  console.error(`${scriptName}: ${message}`);
  process.exitCode = 1;
});
