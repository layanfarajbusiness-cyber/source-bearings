#!/usr/bin/env node
const EXAMPLES_TEXT = "Examples:";


function isQualityHelpInvocation(argv: string[]): boolean {
  const qualityIndex = argv.indexOf("quality");

  if (qualityIndex === -1) {
    return false;
  }

  const afterQuality = argv.slice(qualityIndex + 1);

  return (
    afterQuality.includes("--help") ||
    afterQuality.includes("-h") ||
    afterQuality.includes("help")
  );
}

function renderQualityHelpText(): string {
  return [
    "Usage: procli quality [options]",
    "",
    "Scan a project for code quality, structure, maintainability, and readiness issues.",
    "",
    "Options:",
    "  -h, --help          Display help for the quality command",
    "  --path <path>       Project path to scan",
    "  --json              Print grouped JSON report",
    "  --include-raw       Include raw findings in JSON output",
    "  --summary           Print compact human summary",
    "  --details           Print controlled detailed terminal output",
    "  --format <format>   Output format: terminal, summary, json, html, or sarif",
    "  --ci                Run in CI mode",
    "  --category <name>   Run one quality category only",
    "  --min-score <num>   Minimum acceptable quality score",
    "  --fail-on <level>   Fail on: critical, warning, info, or none",
    "",
    EXAMPLES_TEXT,
    "  $ procli quality",
    "  $ procli quality --path ./my-app",
    "  $ procli quality --json",
    "  $ procli quality --json --include-raw",
    "  $ procli quality --details",
    "",
  ].join("\n");
}

type ProcessWithExitCode = typeof process & {
  exitCode?: number;
};

function setProcessExitCode(exitCode: number): void {
  const nodeProcess = process as ProcessWithExitCode;
  nodeProcess.exitCode = exitCode;
}

type QualityCliParseResult = {
  rootPath: string | undefined;
  options: Record<string, unknown>;
};

function parseQualityArgs(args: string[]): QualityCliParseResult {
  const options: Record<string, unknown> = {};
  let rootPath: string | undefined;

  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index];

    if (!arg) continue;

    if (arg === "--path") {
      const value = args[index + 1];
      if (value && !value.startsWith("-")) {
        options.path = value;
        rootPath = value;
        index += 1;
      }
      continue;
    }

    if (arg === "--format") {
      const value = args[index + 1];
      if (value && !value.startsWith("-")) {
        options.format = value;
        index += 1;
      }
      continue;
    }

    if (arg === "--fail-on") {
      const value = args[index + 1];
      if (value && !value.startsWith("-")) {
        options.failOn = value;
        index += 1;
      }
      continue;
    }

    if (arg === "--mode" || arg === "--scan-mode") {
      const value = args[index + 1];
      if (value === "quick" || value === "standard" || value === "deep") {
        options.mode = value;
        index += 1;
      }
      continue;
    }

    if (arg === "--min-score") {
      const value = args[index + 1];
      if (value && !value.startsWith("-")) {
        options.minScore = Number(value);
        index += 1;
      }
      continue;
    }

    if (arg === "--json") {
      options.json = true;
      options.format = "json";
      continue;
    }

    if (arg === "--agent-json") {
      options.json = true;
      options.format = "json";
      options.agentJson = true;
      continue;
    }

    if (arg === "--summary") {
      options.summary = true;
      continue;
    }

    if (arg === "--ci") {
      options.ci = true;
      continue;
    }

    if (arg === "--local") {
      options.local = true;
      continue;
    }

    if (arg === "--quiet") {
      options.quiet = true;
      continue;
    }

    if (
      arg === "--show-evidence" ||
      arg === "--details" ||
      arg === "--show-raw"
    ) {
      options.showEvidence = true;

      continue;
    }

    if (arg === "--critical-only") {
      options.criticalOnly = true;
      continue;
    }

    if (arg === "--warning-only") {
      options.warningOnly = true;
      continue;
    }

    if (arg === "--info-only") {
      options.infoOnly = true;
      continue;
    }

    if (!arg.startsWith("-") && !rootPath) {
      rootPath = arg;
      options.path = arg;
    }
  }

  return { rootPath, options };
}

async function runQualityDirect(): Promise<void> {
  const fs = require("node:fs") as typeof import("node:fs");
  const path = require("node:path") as typeof import("node:path");
  const { handleQualityCommand } = require("@procli/analysis/commands/quality.command");

  const { rootPath, options } = parseQualityArgs(process.argv.slice(3));
  const resolvedRootPath = path.resolve(rootPath ?? process.cwd());

  if (!fs.existsSync(resolvedRootPath)) {
    console.error(`Project path does not exist: ${resolvedRootPath}`);
    setProcessExitCode(1);
    return;
  }

  if (!fs.statSync(resolvedRootPath).isDirectory()) {
    console.error(`Project path is not a directory: ${resolvedRootPath}`);
    setProcessExitCode(1);
    return;
  }

  const exitCode = await handleQualityCommand(resolvedRootPath, options);

  // Do not call process.exit() here.
  // Large JSON output can be truncated when stdout is piped through spawnSync/CI.
  // Setting exitCode lets Node drain stdout/stderr naturally before exiting.
  setProcessExitCode(exitCode);
}

function isRootHelpInvocation(argv: string[]): boolean {
  const command = argv[2];

  return command === "--help" || command === "-h" || command === "help";
}

function renderRootHelpText(): string {
  return [
    "Usage: procli <command> [options]",
    "",
    "Source Bearings helps you build healthy projects.",
    "",
    "Beta note:",
    "  Source Bearings findings are best-effort signals, not guarantees.",
    "  Source Bearings may produce false positives, miss issues, or classify risk imperfectly.",
    "  Use Source Bearings as a fast local review assistant, not as a replacement for",
    "  human code review, security review, testing, or professional judgment.",
    "",
    "It reviews your code, structure, and project organization so you can spot",
    "messy areas early, fix the right things first, and keep the codebase easier to change.",
    "",
    "Commands:",
    "  quality    Check code health, structure, maintainability, duplication, testing gaps, and repair priorities",
    "  audit      Check security-sensitive implementation risks in application code",
    "  workspace  Map every route and inspect one route's full connected chart (callers, data, controls, findings)",
    "",
    EXAMPLES_TEXT,
    "  $ procli quality --path src",
    "  $ procli quality --path src --json",
    "  $ procli quality --path src --json --include-raw",
    "  $ procli audit --path src",
    "  $ procli workspace --path .",
    "  $ procli workspace \"POST /api/login\" --audit",
    "",
    "Beta focus:",
    "  procli quality is the primary launch command.",
    "  procli audit is available as an early preview for security-sensitive code review.",
    "",
    "Command help:",
    "  $ procli quality --help",
    "  $ procli audit --help",
    "",
  ].join("\n");
}

async function runCommander(): Promise<void> {
  const { Command } = require("commander");
  const { auditCommand } = require("@procli/analysis/commands/audit.command");
  const { qualityCliCommand } = require("@procli/analysis/commands/quality.command");
  const { workspaceCliCommand } = require("@procli/analysis/workspace/command/workspace.command");

  const program = new Command();

  program
    .name("procli")
    .description(
      "Build healthier projects with practical code and structure checks.",
    )
    .version("0.1.0", "-v, --version", "Print the current Source Bearings version");

  program.addCommand(auditCommand());
  program.addCommand(qualityCliCommand());
  program.addCommand(workspaceCliCommand());

  if (isQualityHelpInvocation(process.argv)) {
    process.stdout.write(renderQualityHelpText());
    process.exit(0);
  }

  program.parse(process.argv);
}

function renderQualityHelpTextForDirectCli(): string {
  return [
    "Usage: procli quality [options]",
    "",
    "Scan a project for engineering quality issues:",
    "TypeScript safety, maintainability, testing gaps, UI quality, performance,",
    "configuration, data/API boundaries, and architecture structure.",
    "",
    "Default behavior:",
    "  Shows an action-first terminal report.",
    "  It groups repeated issues by root cause instead of dumping every raw finding.",
    "  Start with the first recommendation, fix it, then rerun the command.",
    "",
    "Options:",
    "  -h, --help              Show this help text without running a scan",
    "  --path <path>           Project path to scan. Defaults to the current directory",
    "  --json                  Print layered JSON: summary, topRecommendations, healthAreas, groups",
    "  --include-raw           Include rawFindings in JSON. Useful for debugging/tools, but can be large",
    "  --summary               Print a compact human summary",
    "  --details               Show more grouped detail and examples in the terminal",
    "  --format <format>       Output format: terminal, summary, json, html, or sarif",
    "  --ci                    Run in CI mode with machine-friendly output behavior",
    "  --category <name>       Run one quality category only",
    "  --min-score <score>     Fail if the quality score is below this number",
    "  --fail-on <level>       Fail on: critical, warning, info, or none",
    "",
    "Categories:",
    "  typescript, testing, performance, maintainability, configuration,",
    "  ui, api, crossFile, structure, state, codeQuality",
    "",
    "JSON output model:",
    "  summary             Overall score, grade, counts, and subscores",
    "  topRecommendations  What to fix first",
    "  healthAreas         Main quality areas affected",
    "  groups              Root-cause grouped findings with examples",
    "  rawFindings         Only included with --include-raw",
    "",
    EXAMPLES_TEXT,
    "  $ procli quality",
    "  $ procli quality --path ./my-app",
    "  $ procli quality --json",
    "  $ procli quality --json --include-raw",
    "  $ procli quality --details",
    "  $ procli quality --ci --min-score 80 --fail-on warning",
    "",
    "Exit behavior:",
    "  By default, findings are reported without failing the command.",
    "  Use --min-score or --fail-on to enforce a non-zero CI exit status.",
    "",
    "Boundary:",
    "  procli quality identifies engineering quality issues. It does not fix code.",
    "  Security, secrets, auth, payments, and launch-readiness risks belong to procli audit.",
    "",
  ].join("\n");
}

function isDirectQualityHelpInvocation(argv: string[]): boolean {
  const qualityIndex = argv.indexOf("quality");

  if (qualityIndex === -1) {
    return false;
  }

  const qualityArgs = argv.slice(qualityIndex + 1);

  return qualityArgs.some((arg) => arg === "--help" || arg === "-h");
}

async function main(): Promise<void> {
  if (isDirectQualityHelpInvocation(process.argv)) {
    console.log(renderQualityHelpTextForDirectCli());
    return;
  }

  if (process.argv[2] === "quality") {
    await runQualityDirect();
    return;
  }

  if (isRootHelpInvocation(process.argv)) {
    console.log(renderRootHelpText());
    return;
  }

  await runCommander();
}

void main().catch((error: unknown) => {
  const message = error instanceof Error ? error.message : String(error);
  console.error(`\n  Source Bearings failed:\n  ${message}\n`);
  process.exit(1);
});
