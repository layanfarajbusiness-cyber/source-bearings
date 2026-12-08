import { Command } from "commander";
import { buildMinimalCloudRequest } from "@procli/api-client/cloud/build-analysis-request";
import { runCloudAnalysis } from "@procli/api-client/cloud/client";
import { runQualityScan } from "@procli/quality/run-quality-scan";
import { renderPublicJsonReport } from "@procli/quality/renderers/public-json-report";
import { renderQualityReportContent } from "@procli/quality/renderers/render-quality-report";
import {
  shouldFailQualityCommand,
  type QualityCommandOptions,
} from "@procli/quality/command/quality-command-options";
import type { QualityReport } from "@procli/quality/quality-result";
import { renderAgentQualityJsonReport } from "../reporting/agent-json-report";
import { normalizeScanPath } from "@procli/shared/scan-target";
const TERMINAL_TEXT = "terminal";
type WritableStdoutLike = {
  write: (
    chunk: string,
    callback?: (error?: Error | null) => void,
  ) => boolean | void;
  writableNeedDrain?: boolean;
  once?: (event: "drain", listener: () => void) => void;
};

function getWritableStdout(): WritableStdoutLike {
  return {
    write(chunk: string, callback?: (error?: Error | null) => void): boolean | void {
      process.stdout.write(chunk);
      callback?.(null);
      return true;
    },
    writableNeedDrain: false,
  };
}


function hasCallableWrite(value: unknown): value is { write: unknown } {
  return (
    value !== null &&
    typeof value === "object" &&
    "write" in value &&
    typeof value.write === "function"
  );
}

type QualityOutputFormat = "terminal" | "summary" | "json" | "html" | "sarif";

function normalizeOutputFormat(value: unknown): QualityOutputFormat | undefined {
  if (
    value === TERMINAL_TEXT ||
    value === "summary" ||
    value === "json" ||
    value === "html" ||
    value === "sarif"
  ) {
    return value;
  }

  return undefined;
}

function getFailOn(options: Partial<QualityCommandOptions> & Record<string, unknown>): string {
  const raw = options.failOnSeverity ?? options.failOn ?? "critical";
  return typeof raw === "string" ? raw : "critical";
}

function calculateExitCode(
  report: QualityReport,
  options: Partial<QualityCommandOptions> & Record<string, unknown>,
): number {
  const failOn = getFailOn(options);

  if (failOn === "none") return 0;
  if (failOn === "info") return report.summary.totalFindings > 0 ? 1 : 0;
  if (failOn === "warning") {
    return report.summary.warningCount > 0 || report.summary.criticalCount > 0 ? 1 : 0;
  }

  return report.summary.criticalCount > 0 ? 1 : 0;
}

function writeStdoutSafe(message: string): Promise<void> {
  if (message.length === 0) {
    return Promise.resolve();
  }

  const stdout = getWritableStdout();

  return new Promise((resolve, reject) => {
    try {
      stdout.write(message, (error?: Error | null) => {
        if (error) {
          reject(error);
          return;
        }

        resolve();
      });
    } catch (error) {
      reject(error);
    }
  });
}

function flushStdoutSafe(): Promise<void> {
  const stdout = getWritableStdout();

  return new Promise((resolve) => {
    if (stdout.writableNeedDrain === true && typeof stdout.once === "function") {
      stdout.once("drain", resolve);
      return;
    }

    resolve();
  });
}

function readBooleanOption(
  options: Record<string, unknown>,
  names: string[],
): boolean {
  for (const name of names) {
    const value = options[name];

    if (value === true) return true;
    if (typeof value === "string" && value.toLowerCase() === "true") return true;
  }

  return false;
}

function shouldIncludeRawFromCommandOptions(
  options: Record<string, unknown>,
): boolean {
  return (
    readBooleanOption(options, [
      "includeRaw",
      "includeRawFindings",
      "include-raw",
      "include-raw-findings",
      "raw",
    ]) ||
    process.argv.includes("--include-raw") ||
    process.argv.includes("--includeRaw") ||
    process.argv.includes("--raw")
  );
}

function shouldIncludeShadowFromCommandOptions(
  options: Record<string, unknown>,
): boolean {
  return (
    readBooleanOption(options, [
      "includeShadow",
      "includeShadowFindings",
      "include-shadow",
      "include-shadow-findings",
    ]) ||
    process.argv.includes("--include-shadow") ||
    process.argv.includes("--includeShadow")
  );
}

function renderStaticQualityHelpText(): string {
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
    "  --file <path>           Scan one file while retaining project context",
    "  --json                  Print layered JSON: summary, topRecommendations, healthAreas, groups",
    "  --include-raw           Include rawFindings in JSON. Useful for debugging/tools, but can be large",
    "  --include-shadow        Include low-confidence shadowFindings in JSON only",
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
    "Recommended:",
    "  $ procli quality",
    "",
    "Scan another project:",
    "  $ procli quality --path ./my-app",
    "",
    "Use in CI:",
    "  $ procli quality --ci --min-score 80 --fail-on warning",
    "",
    "Get clean automation JSON:",
    "  $ procli quality --json",
    "",
    "Get full raw evidence:",
    "  $ procli quality --json --include-raw",
    "",
    "See more terminal detail:",
    "  $ procli quality --details",
    "",
    "Boundary:",
    "  procli quality identifies engineering quality issues. It does not fix code.",
    "  Security, secrets, auth, payments, and launch-readiness risks belong to procli audit.",
  ].join("\n");
}

function isQualityHelpOptions(options: Record<string, unknown>): boolean {
  return (
    options.help === true ||
    options.h === true ||
    options["--help"] === true ||
    options["-h"] === true
  );
}

function isQualityHelpRequest(options: Record<string, unknown>): boolean {
  return isQualityHelpOptions(options);
}

function printQualityHelp(): number {
  console.log(renderStaticQualityHelpText());
  return 0;
}

function maybePrintQualityHelp(options: Record<string, unknown>): boolean {
  if (!isQualityHelpOptions(options)) {
    return false;
  }

  console.log(renderStaticQualityHelpText());
  return true;
}


export async function qualityCommand(
  rootPath = process.cwd(),
  options: Partial<QualityCommandOptions> & Record<string, unknown> = {},
): Promise<number> {
  if (
    isQualityHelpRequest({
      rootPath,
      options,
      args: process.argv,
    })
  ) {
    return printQualityHelp();
  }

  const shouldUseCloud =
    options.local !== true && typeof process.env.PROCLI_API_KEY === "string" && process.env.PROCLI_API_KEY.trim().length > 0;

  if (shouldUseCloud) {
    const response = await runCloudAnalysis(
      buildMinimalCloudRequest({
        command: "quality",
        projectRoot: rootPath,
        ci: options.ci === true,
        local: options.local === true,
      }),
    );

    console.log(JSON.stringify(response, null, 2));
    return 0;
  }

  const includeRaw = shouldIncludeRawFromCommandOptions(
    options as Record<string, unknown>,
  );
  const includeShadow = shouldIncludeShadowFromCommandOptions(
    options as Record<string, unknown>,
  );

  const outputFormat = normalizeOutputFormat(options.format) ?? TERMINAL_TEXT;
  const wantsJson = options.json === true || outputFormat === "json";
  const wantsAgentJson = wantsJson && options.agentJson === true;
  const includeRawForInternalTerminalScope = outputFormat === TERMINAL_TEXT && !wantsJson;
  const includeRawForScan = includeRaw || wantsAgentJson || includeRawForInternalTerminalScope;
  const scopedInclude =
    typeof options.filePath === "string" && options.filePath.trim().length > 0
      ? [normalizeScanPath(options.filePath) ?? options.filePath.trim()]
      : undefined;

  const report = await runQualityScan({
    rootPath,
    includeRaw: includeRawForScan,
    includeRawFindings: includeRawForScan,
    options: {
      ...(options as QualityCommandOptions),
      includeRaw: includeRawForScan,
      includeRawFindings: includeRawForScan,
      includeShadow,
      includeShadowFindings: includeShadow,
      ...(scopedInclude ? { include: scopedInclude } : {}),
    },
  } as never);


  const rendered = wantsJson
    ? wantsAgentJson
      ? renderAgentQualityJsonReport(report, {
          pretty: false,
        })
      : renderPublicJsonReport(report, {
          includeRawFindings: includeRaw,
          includeShadowFindings: includeShadow,
        })
    : renderQualityReportContent(report, {
        json: options.json as boolean | undefined,
        summary: options.summary as boolean | undefined,
        format: outputFormat,
        ci: options.ci as boolean | undefined,
        color: options.ci === true ? false : options.color as boolean | undefined,
        quiet: options.quiet as boolean | undefined,
        showEvidence: options.details === true || options.showEvidence === true,
        criticalOnly: options.criticalOnly as boolean | undefined,
        warningOnly: options.warningOnly as boolean | undefined,
        infoOnly: options.infoOnly as boolean | undefined,
      });

  if (rendered.length > 0) {
    await writeStdoutSafe(rendered.endsWith("\n") ? rendered : `${rendered}\n`);
    await flushStdoutSafe();
  }

  const hasExplicitFailThreshold =
    typeof options.minScore === "number" ||
    typeof options.failOn === "string" ||
    typeof options.failOnSeverity === "string";

  if (hasExplicitFailThreshold) {
    return shouldFailQualityCommand({
      report,
      failOn: options.failOn as string | undefined,
      failOnSeverity: options.failOnSeverity as string | undefined,
      minScore: typeof options.minScore === "number" ? options.minScore : undefined,
    })
      ? 1
      : 0;
  }

  return 0;
}

function isHelpRequest(
  rootPath: unknown,
  options: Record<string, unknown>,
): boolean {
  return (
    rootPath === "--help" ||
    rootPath === "-h" ||
    options.help === true ||
    options.h === true ||
    options["--help"] === true ||
    options["-h"] === true
  );
}

export async function handleQualityCommand(
  rootPath?: string,
  options: Partial<QualityCommandOptions> & Record<string, unknown> = {},
): Promise<number> {
  if (isHelpRequest(rootPath, options)) {
    return 0;
  }

  const resolvedRootPath =
    typeof options.path === "string" && options.path.length > 0
      ? options.path
      : rootPath ?? process.cwd();

  const normalizedOptions = {
    ...options,
    filePath:
      typeof options.filePath === "string" && options.filePath.trim().length > 0
        ? options.filePath
        : typeof options.file === "string" && options.file.trim().length > 0
          ? options.file
          : undefined,
  };

  return qualityCommand(resolvedRootPath, normalizedOptions);
}


function hasHelpFlag(args: unknown): boolean {
  return (
    Array.isArray(args) &&
    args.some((arg) => arg === "--help" || arg === "-h")
  );
}

export function qualityCliCommand(): Command {
  const cmd = new Command("quality");

  cmd
    .description("Scan a project for code quality, structure, maintainability, and readiness issues.")
    .option("-h, --help", "Display help for the quality command", false)
    .option("--path <path>", "Project path to scan")
    .option("--file <path>", "Scan one file while retaining project context")
    .option("--json", "Print full JSON report", false)
    .option("--summary", "Print compact human summary", false)
    .option("--details", "Print raw terminal finding details and evidence", false)
    .option("--include-raw", "Include raw findings in JSON output. Default JSON output is grouped-first.", false)
    .option("--include-shadow", "Include low-confidence shadow findings in JSON output only.", false)
    .option("--agent-json", "Print compact remediation-agent JSON output", false)
    .option("--format <format>", "Output format: terminal, summary, json, html, or sarif")
    .option("--ci", "Run in CI mode", false)
    .option("--category <category>", "Run one quality category only")
    .option("--min-score <score>", "Minimum acceptable quality score", (value: string) => Number(value))
    .option("--fail-on <level>", "Fail on a finding level: critical, warning, info, or none")

    .action((opts: unknown) => {
      const parsed = opts as Partial<QualityCommandOptions> & Record<string, unknown>;

      if (
        parsed.help === true ||
        hasHelpFlag(process.argv) ||
        hasHelpFlag(cmd.args)
      ) {
        console.log(renderStaticQualityHelpText());
        setImmediate(() => process.exit(0));
        return;
      }

      const rootPath =
        Array.isArray(cmd.args) && typeof cmd.args[0] === "string"
          ? cmd.args[0]
          : undefined;

      void handleQualityCommand(rootPath, parsed ?? {})
        .then((exitCode) => {
          setImmediate(() => process.exit(exitCode));
        })
        .catch((error: unknown) => {
          const message = error instanceof Error ? error.message : String(error);
          console.error(`
  Quality scan failed:
  ${message}
`);

          setImmediate(() => process.exit(1));
        });
    });

  return cmd;
}
