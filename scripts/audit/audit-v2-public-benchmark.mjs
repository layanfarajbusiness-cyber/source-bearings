import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const manifest = "benchmarks/audit-v2/public-repositories.json";
const outputRoot = "benchmarks/audit-v2/results";

function parseArgs(argv) {
  const parsed = {
    set: "development",
    phase: undefined,
    timeoutMs: "300000",
    skipClone: false,
  };

  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === "--all") {
      parsed.set = "all";
      parsed.phase ??= "final";
    } else if (arg === "--baseline") {
      parsed.set = "non-holdout";
      parsed.phase ??= `baseline/${currentCommit()}`;
    } else if (arg === "--group") {
      parsed.set = requiredValue(argv[++index], arg);
    } else if (arg === "--phase") {
      parsed.phase = requiredValue(argv[++index], arg);
    } else if (arg === "--timeout-ms") {
      parsed.timeoutMs = requiredValue(argv[++index], arg);
    } else if (arg === "--skip-clone") {
      parsed.skipClone = true;
    } else if (arg === "--help" || arg === "-h") {
      printHelp();
      process.exit(0);
    } else {
      throw new Error(`Unknown option: ${arg}`);
    }
  }

  parsed.phase ??= phaseForSet(parsed.set);
  return parsed;
}

function requiredValue(value, flag) {
  if (!value || value.startsWith("--")) {
    throw new Error(`${flag} requires a value.`);
  }
  return value;
}

function phaseForSet(set) {
  if (set === "all") return "final";
  if (set === "non-holdout") return `baseline/${currentCommit()}`;
  return set;
}

function currentCommit() {
  const result = spawnSync("git", ["rev-parse", "HEAD"], {
    cwd: repoRoot,
    encoding: "utf8",
  });
  if (result.status !== 0) {
    throw new Error(`Could not resolve current commit: ${result.stderr || result.stdout}`);
  }
  return result.stdout.trim();
}

function printHelp() {
  console.log([
    "Run the Procli Audit V2 public repository benchmark.",
    "",
    "Usage:",
    "  npm run audit:v2:public-benchmark -- --baseline",
    "  npm run audit:v2:public-benchmark -- --group development",
    "  npm run audit:v2:public-benchmark -- --group validation",
    "  npm run audit:v2:public-benchmark -- --group holdout",
    "  npm run audit:v2:public-benchmark -- --all",
    "",
    "The runner clones pinned public repositories and runs static Audit V2 only.",
  ].join("\n"));
}

function main() {
  const options = parseArgs(process.argv.slice(2));
  if (!existsSync(path.join(repoRoot, "benchmarks", "audit-v2"))) {
    mkdirSync(path.join(repoRoot, "benchmarks", "audit-v2"), { recursive: true });
  }

  const args = [
    "scripts/audit/benchmark-audit-public-repos.mjs",
    "--manifest",
    manifest,
    "--output-root",
    outputRoot,
    "--phase",
    options.phase,
    "--set",
    options.set,
    "--timeout-ms",
    options.timeoutMs,
  ];
  if (options.skipClone) args.push("--skip-clone");

  const result = spawnSync(process.execPath, args, {
    cwd: repoRoot,
    stdio: "inherit",
    env: process.env,
  });
  process.exit(result.status ?? 1);
}

main();
