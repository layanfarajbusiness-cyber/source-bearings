import { execFileSync as nodeExecFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { npmArgs, npmCommand } from "../shared/npm-command.mjs";

// The publishable package is apps/cli (see docs/ARCHITECTURE.md), not the
// private workspace root — everything below runs against it.
const CLI_PACKAGE_DIR = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "apps", "cli");

const BUILD_TIMEOUT_MS = 180_000;
const TYPECHECK_TIMEOUT_MS = 90_000;
const SMOKE_TIMEOUT_MS = 15_000;
const PACK_TIMEOUT_MS = 30_000;
const ONE_SECOND_MS = 1000;

export const DEFAULT_BETA_GATE_TIMEOUTS_MS = Object.freeze({
  build: BUILD_TIMEOUT_MS,
  typecheck: TYPECHECK_TIMEOUT_MS,
  smoke: SMOKE_TIMEOUT_MS,
  pack: PACK_TIMEOUT_MS,
});

const TIMEOUT_ENV_KEYS = Object.freeze({
  build: "PROCLI_BETA_GATE_BUILD_TIMEOUT_MS",
  typecheck: "PROCLI_BETA_GATE_TYPECHECK_TIMEOUT_MS",
  smoke: "PROCLI_BETA_GATE_SMOKE_TIMEOUT_MS",
  pack: "PROCLI_BETA_GATE_PACK_TIMEOUT_MS",
});

const STEP_LABELS = Object.freeze({
  build: "build",
  typecheck: "typecheck",
  publicCliHelp: "public CLI help",
  qualityMissingApiKey: "quality missing API key smoke",
  auditMissingApiKey: "audit missing API key smoke",
  npmPackDryRun: "npm pack dry run",
});

const PROCLI_CLOUD_NOT_CONNECTED = "Procli Cloud is not connected yet.";
const PROCLI_LOGIN_COMMAND = "procli login";
const PUBLIC_CLI_HELP_EXPECTATIONS = Object.freeze([
  "Procli Cloud",
  PROCLI_LOGIN_COMMAND,
  "Private engine logic is not included",
]);
const CLEAN_NEXT_FIXTURE_PATH = "tests/fixtures/clean-next-app";
const SUMMARY_FLAG = "--summary";
const PATH_FLAG = "--path";
const QUALITY_COMMAND = "quality";
const AUDIT_COMMAND = "audit";
const NODE_COMMAND = "node";
const NPM_RUN_COMMAND = "run";
const NPM_PACK_COMMAND = "pack";
const NPM_DRY_RUN_FLAG = "--dry-run";
const BUILD_SCRIPT = "build";
const TYPECHECK_SCRIPT = "typecheck";

export class BetaGateCommandError extends Error {
  constructor(input) {
    super(`Beta gate step failed: ${input.label}`);
    this.name = "BetaGateCommandError";
    this.label = input.label;
    this.cause = input.cause;
    this.timeoutMs = input.timeoutMs;
    this.durationMs = input.durationMs;
  }
}

export class BetaGateAssertionError extends Error {
  constructor(message) {
    super(message);
    this.name = "BetaGateAssertionError";
  }
}

export function resolveBetaGateTimeouts(env = process.env) {
  return {
    build: readPositiveIntegerEnv(env, TIMEOUT_ENV_KEYS.build, DEFAULT_BETA_GATE_TIMEOUTS_MS.build),
    typecheck: readPositiveIntegerEnv(
      env,
      TIMEOUT_ENV_KEYS.typecheck,
      DEFAULT_BETA_GATE_TIMEOUTS_MS.typecheck,
    ),
    smoke: readPositiveIntegerEnv(env, TIMEOUT_ENV_KEYS.smoke, DEFAULT_BETA_GATE_TIMEOUTS_MS.smoke),
    pack: readPositiveIntegerEnv(env, TIMEOUT_ENV_KEYS.pack, DEFAULT_BETA_GATE_TIMEOUTS_MS.pack),
  };
}

export function runCommandStep(label, command, args = [], options = {}, context = {}) {
  const execFileSync = context.execFileSync ?? nodeExecFileSync;
  const now = context.now ?? Date.now;
  const log = context.log ?? console.log;
  const { timeoutMs = DEFAULT_BETA_GATE_TIMEOUTS_MS.smoke, ...execOptions } = options;
  const startedAt = now();

  log(`\n=== ${label} ===`);

  try {
    const output = execFileSync(command, args, {
      timeout: timeoutMs,
      ...execOptions,
    });
    const durationMs = now() - startedAt;
    log(`PASS: ${label} (${formatDurationMs(durationMs)})`);
    return output;
  } catch (error) {
    throw new BetaGateCommandError({
      label,
      cause: error,
      timeoutMs,
      durationMs: now() - startedAt,
    });
  }
}

export function captureExpectedFailure(label, command, args = [], options = {}, context = {}) {
  const log = context.log ?? console.log;

  try {
    const output = runCommandStep(
      label,
      command,
      args,
      {
        encoding: "utf8",
        ...options,
      },
      context,
    );

    throw new BetaGateAssertionError(
      [
        `FAILED: ${label}`,
        "Reason: command succeeded, but this smoke expected a controlled failure.",
        output ? String(output) : "",
      ]
        .filter(Boolean)
        .join("\n"),
    );
  } catch (error) {
    if (error instanceof BetaGateAssertionError) {
      throw error;
    }

    if (!(error instanceof BetaGateCommandError)) {
      throw error;
    }

    if (isTimeoutError(error.cause)) {
      throw error;
    }

    log(`PASS: ${label} controlled failure (${formatDurationMs(error.durationMs)})`);

    return `${error.cause?.stdout ? String(error.cause.stdout) : ""}${
      error.cause?.stderr ? String(error.cause.stderr) : ""
    }`;
  }
}

export function expectIncludes(label, output, expected) {
  if (!output.includes(expected)) {
    throw new BetaGateAssertionError(
      [
        `FAILED: ${label}`,
        `Expected output to include: ${expected}`,
        "",
        "Actual output:",
        output,
      ].join("\n"),
    );
  }
}

export function reportBetaGateError(error, errorLog = console.error) {
  if (error instanceof BetaGateCommandError) {
    errorLog(`\nFAILED: ${error.label}`);

    if (error.cause?.stdout) errorLog(String(error.cause.stdout));
    if (error.cause?.stderr) errorLog(String(error.cause.stderr));

    if (isTimeoutError(error.cause)) {
      errorLog(`Reason: command exceeded timeout (${formatDurationMs(error.timeoutMs)}).`);
    }

    errorLog(`Duration: ${formatDurationMs(error.durationMs)}`);
    return;
  }

  errorLog(error instanceof Error ? error.message : String(error));
}

export function runBetaReadinessGate(context = {}) {
  const env = context.env ?? process.env;
  const log = context.log ?? console.log;
  const timeouts = resolveBetaGateTimeouts(env);
  const execContext = {
    execFileSync: context.execFileSync,
    now: context.now,
    log,
  };

  log(
    [
      "Beta readiness gate timeouts:",
      `build=${formatDurationMs(timeouts.build)}`,
      `typecheck=${formatDurationMs(timeouts.typecheck)}`,
      `smoke=${formatDurationMs(timeouts.smoke)}`,
      `pack=${formatDurationMs(timeouts.pack)}`,
    ].join(" "),
  );

  const pkg = JSON.parse(readFileSync(join(CLI_PACKAGE_DIR, "package.json"), "utf8"));
  const binValue = typeof pkg.bin === "string" ? pkg.bin : pkg.bin?.procli;

  if (!binValue) {
    throw new BetaGateAssertionError("FAILED: apps/cli/package.json has no procli bin entry.");
  }

  const binPath = join(CLI_PACKAGE_DIR, binValue);

  if (!existsSync(binPath)) {
    throw new BetaGateAssertionError(
      [
        `FAILED: package bin target does not exist: ${binPath}`,
        "Run npm run build:cli first, or fix apps/cli/package.json's bin path.",
      ].join("\n"),
    );
  }

  runCommandStep(
    STEP_LABELS.build,
    npmCommand(),
    npmArgs([NPM_RUN_COMMAND, BUILD_SCRIPT]),
    { stdio: "inherit", timeoutMs: timeouts.build, cwd: CLI_PACKAGE_DIR },
    execContext,
  );
  runCommandStep(
    STEP_LABELS.typecheck,
    npmCommand(),
    npmArgs([NPM_RUN_COMMAND, TYPECHECK_SCRIPT]),
    { stdio: "inherit", timeoutMs: timeouts.typecheck, cwd: CLI_PACKAGE_DIR },
    execContext,
  );

  const help = runCommandStep(
    STEP_LABELS.publicCliHelp,
    NODE_COMMAND,
    [binPath, "--help"],
    {
      encoding: "utf8",
      timeoutMs: timeouts.smoke,
    },
    execContext,
  );

  for (const expected of PUBLIC_CLI_HELP_EXPECTATIONS) {
    expectIncludes(STEP_LABELS.publicCliHelp, help, expected);
  }

  const credentialFreeEnv = {
    ...env,
    PROCLI_API_KEY: "",
    PROCLI_API_URL: "",
    PROCLI_CONFIG_PATH: join(
      mkdtempSync(join(tmpdir(), "procli-beta-gate-")),
      "config.json",
    ),
  };

  const qualityMissingKey = captureExpectedFailure(
    STEP_LABELS.qualityMissingApiKey,
    NODE_COMMAND,
    [
      binPath,
      QUALITY_COMMAND,
      PATH_FLAG,
      CLEAN_NEXT_FIXTURE_PATH,
      SUMMARY_FLAG,
    ],
    { env: credentialFreeEnv, timeoutMs: timeouts.smoke },
    execContext,
  );

  expectIncludes(
    STEP_LABELS.qualityMissingApiKey,
    qualityMissingKey,
    PROCLI_CLOUD_NOT_CONNECTED,
  );
  expectIncludes(STEP_LABELS.qualityMissingApiKey, qualityMissingKey, PROCLI_LOGIN_COMMAND);

  const auditMissingKey = captureExpectedFailure(
    STEP_LABELS.auditMissingApiKey,
    NODE_COMMAND,
    [
      binPath,
      AUDIT_COMMAND,
      PATH_FLAG,
      CLEAN_NEXT_FIXTURE_PATH,
      SUMMARY_FLAG,
    ],
    { env: credentialFreeEnv, timeoutMs: timeouts.smoke },
    execContext,
  );

  expectIncludes(
    STEP_LABELS.auditMissingApiKey,
    auditMissingKey,
    PROCLI_CLOUD_NOT_CONNECTED,
  );
  expectIncludes(STEP_LABELS.auditMissingApiKey, auditMissingKey, PROCLI_LOGIN_COMMAND);

  runCommandStep(
    STEP_LABELS.npmPackDryRun,
    npmCommand(),
    npmArgs([NPM_PACK_COMMAND, NPM_DRY_RUN_FLAG]),
    {
      stdio: "inherit",
      timeoutMs: timeouts.pack,
      cwd: CLI_PACKAGE_DIR,
    },
    execContext,
  );

  log("\nFast beta readiness gate passed.");
}

export function formatDurationMs(durationMs) {
  if (!Number.isFinite(durationMs)) return "unknown";

  if (durationMs < ONE_SECOND_MS) {
    return `${Math.max(0, Math.round(durationMs))}ms`;
  }

  return `${(durationMs / ONE_SECOND_MS).toFixed(1)}s`;
}

function readPositiveIntegerEnv(env, key, fallback) {
  const value = env[key];

  if (value === undefined || value === "") {
    return fallback;
  }

  const parsed = Number(value);

  return Number.isInteger(parsed) && parsed > 0 ? parsed : fallback;
}

function isTimeoutError(error) {
  return error?.signal === "SIGTERM" || error?.killed === true;
}
