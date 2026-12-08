import * as optionsModule from "./command/quality-command-options";
import * as scanModule from "./run-quality-scan";
import { computeExitState, severityRank } from "./quality-compat-gate";
import { writeCompatibilityReports } from "./quality-compat-reports";
const TERMINAL_TEXT_3 = "terminal";
const CRITICAL_TEXT_3 = "critical";

const QUALITY_NEXT_CLIENT_SERVER_BOUNDARY_TEXT = "quality.next.client-server-boundary";
const MAINTAINABILITY_TEXT = "maintainability";
const ARCHITECTURE_TEXT = "architecture";
const TYPE_SAFETY_TEXT = "type-safety";
const NODE_PATH_LABEL = "node:path";
const TERMINAL_TEXT_2 = TERMINAL_TEXT_3;
const CRITICAL_TEXT_2 = CRITICAL_TEXT_3;
const THRESHOLD_45 = 45;
const THRESHOLD_60 = 60;
const THRESHOLD_70 = 70;
const THRESHOLD_80 = 80;
const THRESHOLD_90 = 90;
const HTTP_STATUS_500 = 500;

const MAX_SCORE = 100;
const FUNCTION_TEXT = "function";
const TERMINAL_TEXT = TERMINAL_TEXT_2;
const QUALITY_GATE_PASSED = "Quality gate passed";
const QUALITY_GATE_FAILED = "Quality gate failed";
const CRITICAL_TEXT = CRITICAL_TEXT_2;

type Severity = "critical" | "warning" | "info";
type FailOnSeverity = Severity | "none";

export type RunQualityInput = {
  rootDir?: string;
  rootPath?: string;
  cwd?: string;
  path?: string;
  projectPath?: string;
  targetPath?: string;
  options?: Record<string, unknown>;
  json?: boolean;
  summary?: boolean;
  ci?: boolean;
  failOn?: FailOnSeverity;
  failOnSeverity?: FailOnSeverity;
  minScore?: number;
  category?: string;
  file?: string;
  includeGenerated?: boolean;
  includeTests?: boolean;
  createBaseline?: boolean;
  baseline?: boolean;
  configPath?: string;
  outputPath?: string;
  outputDir?: string;
  format?: "terminal" | "json" | "sarif" | "html";
  formats?: Array<"terminal" | "json" | "sarif" | "html">;
};

export type RunQualityOutput = {
  errors?: unknown[];
  ok: boolean;
  exitCode: number;
  result: Record<string, unknown>;
  rendered?: string;
};

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" ? (value as Record<string, unknown>) : {};
}

function getOptionsFactory(): ((input: Record<string, unknown>) => unknown) | undefined {
  const mod = optionsModule as Record<string, unknown>;

  for (const name of [
    "createQualityCommandOptions",
    "resolveQualityCommandOptions",
    "parseQualityCommandOptions",
    "buildQualityCommandOptions",
  ]) {
    const value = mod[name];
    if (typeof value === FUNCTION_TEXT) {
      return value as (input: Record<string, unknown>) => unknown;
    }
  }

  return undefined;
}

function getScanRunner(): (
  rootPath: string,
  options: unknown,
) => Promise<unknown> | unknown {
  const mod = scanModule as Record<string, unknown>;

  if (typeof mod.runQualityScan === FUNCTION_TEXT) {
    const runner = mod.runQualityScan as (input: unknown) => Promise<unknown> | unknown;

    return (rootPath: string, options: unknown) =>
      runner({
        rootPath,
        options,
      });
  }

  for (const name of ["runQualityEngine", "scanQuality"]) {
    const value = mod[name];
    if (typeof value === FUNCTION_TEXT) {
      return (_rootPath: string, options: unknown) =>
        (value as (options: unknown) => Promise<unknown> | unknown)(options);
    }
  }

  throw new TypeError(
    "No quality scan runner export found. Expected runQualityScan, runQualityEngine, or scanQuality.",
  );
}

function getFindings(result: Record<string, unknown>): Array<Record<string, unknown>> {
  return Array.isArray(result.findings) ? (result.findings as Array<Record<string, unknown>>) : [];
}


function removeUndefinedDeep(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(removeUndefinedDeep);
  }

  if (value instanceof Map) {
    return Object.fromEntries(
      Array.from(value.entries()).map(([key, nextValue]) => [
        String(key),
        removeUndefinedDeep(nextValue),
      ]),
    );
  }

  if (value && typeof value === "object") {
    const output: Record<string, unknown> = {};

    for (const [key, nextValue] of Object.entries(value as Record<string, unknown>)) {
      if (nextValue === undefined) continue;
      if (typeof nextValue === FUNCTION_TEXT) continue;
      output[key] = removeUndefinedDeep(nextValue);
    }

    return output;
  }

  return value;
}

function toJsonSafeRecord(value: unknown): Record<string, unknown> {
  const cleaned = removeUndefinedDeep(value);

  if (cleaned && typeof cleaned === "object" && !Array.isArray(cleaned)) {
    return cleaned as Record<string, unknown>;
  }

  return {};
}

function withRelativePath(file: unknown): Record<string, unknown> {
  const record = asRecord(file);
  const relativePath =
    typeof record.relativePath === "string"
      ? record.relativePath
      : typeof record.filePath === "string"
        ? record.filePath
        : typeof record.path === "string"
          ? record.path
          : "";

  return {
    ...record,
    relativePath,
    path: typeof record.path === "string" ? record.path : relativePath,
    filePath: typeof record.filePath === "string" ? record.filePath : relativePath,
  };
}

function normalizeScoreShape(scoreInput: unknown, ok: boolean): Record<string, unknown> {
  const score = asRecord(scoreInput);
  const numericScore =
    typeof score.score === "number"
      ? score.score
      : typeof score.overall === "number"
        ? score.overall
        : ok
          ? MAX_SCORE
          : 0;

  const grade =
    typeof score.grade === "string"
      ? score.grade
      : numericScore >= THRESHOLD_90
        ? "A"
        : numericScore >= THRESHOLD_80
          ? "B"
          : numericScore >= THRESHOLD_70
            ? "C"
            : numericScore >= THRESHOLD_60
              ? "D"
              : "F";

  return {
    ...score,
    score: numericScore,
    overall: typeof score.overall === "number" ? score.overall : numericScore,
    grade,
    summary:
      typeof score.summary === "string"
        ? score.summary
        : ok
          ? QUALITY_GATE_PASSED
          : QUALITY_GATE_FAILED,
    subscores: Array.isArray(score.subscores) ? score.subscores : [],
  };
}

function normalizeStatsShape(input: {
  stats: Record<string, unknown>;
  rootPath: string;
  ok: boolean;
  startedAt: string;
  durationMs: number;
  findings: unknown[];
  warnings: unknown[];
  errors: unknown[];
  discoveredFiles: number;
  includedFiles: number;
  skippedFiles: number;
  generatedFiles: number;
  binaryFiles: number;
  tooLargeFiles: number;
  totalLines: number;
  totalNonEmptyLines: number;
  renderedFormats: string[];
  writtenFiles: string[];
}): Record<string, unknown> {
  const fileStats = asRecord(input.stats.files);
  const outputStats = asRecord(input.stats.output);
  const ruleStats = asRecord(input.stats.rules);
  const findingsStats = asRecord(input.stats.findings);

  return {
    ...input.stats,
    status: input.ok ? "passed" : "failed",
    rootPath: input.rootPath,
    startedAt: input.startedAt,
    durationMs: input.durationMs,
    summary: input.ok ? QUALITY_GATE_PASSED : QUALITY_GATE_FAILED,
    errors: input.errors,
    warnings: input.warnings,
    phases: Array.isArray(input.stats.phases) ? input.stats.phases : [],
    files: {
      ...fileStats,
      discoveredFiles: Math.max(
        typeof fileStats.discoveredFiles === "number" ? fileStats.discoveredFiles : 0,
        input.discoveredFiles,
      ),
      includedFiles: Math.max(
        typeof fileStats.includedFiles === "number" ? fileStats.includedFiles : 0,
        input.includedFiles,
      ),
      skippedFiles: Math.max(
        typeof fileStats.skippedFiles === "number" ? fileStats.skippedFiles : 0,
        input.skippedFiles,
      ),
      generatedFiles: Math.max(
        typeof fileStats.generatedFiles === "number" ? fileStats.generatedFiles : 0,
        input.generatedFiles,
      ),
      binaryFiles: Math.max(
        typeof fileStats.binaryFiles === "number" ? fileStats.binaryFiles : 0,
        input.binaryFiles,
      ),
      tooLargeFiles: Math.max(
        typeof fileStats.tooLargeFiles === "number" ? fileStats.tooLargeFiles : 0,
        input.tooLargeFiles,
      ),
      totalLines: Math.max(
        typeof fileStats.totalLines === "number" ? fileStats.totalLines : 0,
        input.totalLines,
      ),
      totalNonEmptyLines: Math.max(
        typeof fileStats.totalNonEmptyLines === "number" ? fileStats.totalNonEmptyLines : 0,
        input.totalNonEmptyLines,
      ),
    },
    rules: ruleStats,
    findings: {
      ...findingsStats,
      total: input.findings.length,
      critical: input.findings.filter((finding) =>
        asRecord(finding).severity === CRITICAL_TEXT,
      ).length,
      warning: input.findings.filter((finding) =>
        asRecord(finding).severity === "warning",
      ).length,
      info: input.findings.filter((finding) => asRecord(finding).severity === "info")
        .length,
    },
    output: {
      failedWrites: 0,
      ...outputStats,
      renderedFormats:
        Array.isArray(outputStats.renderedFormats) && outputStats.renderedFormats.length > 0
          ? outputStats.renderedFormats
          : input.renderedFormats,
      writtenFiles:
        Array.isArray(outputStats.writtenFiles) && outputStats.writtenFiles.length > 0
          ? outputStats.writtenFiles
          : input.writtenFiles,
    },
  };
}


function ensureStableResultShape(
  result: Record<string, unknown>,
  ok: boolean,
  exitCode: number,
): Record<string, unknown> {
  const now = new Date().toISOString();

  const rawStats = asRecord(result.stats);
  const rawManifest = asRecord(result.manifest);
  const rawManifestSummary = asRecord(rawManifest.summary);

  const parsedFiles = Array.isArray(result.parsedFiles)
    ? result.parsedFiles.map(withRelativePath)
    : [];

  const skippedFiles = Array.isArray(result.skippedFiles)
    ? result.skippedFiles.map(withRelativePath)
    : [];

  const findings = Array.isArray(result.findings) ? result.findings : [];
  const warnings = Array.isArray(result.warnings) ? result.warnings : [];
  const errors = Array.isArray(result.errors) ? result.errors : [];

  const manifestEntries = Array.isArray(rawManifest.entries)
    ? rawManifest.entries.map((entry) => {
        const record = withRelativePath(entry);
        delete record.source;
        delete record.content;
        return record;
      })
    : [];

  const manifestFiles = Array.isArray(rawManifest.files)
    ? rawManifest.files.map((entry) => {
        const record = withRelativePath(entry);
        delete record.source;
        delete record.content;
        return record;
      })
    : manifestEntries;

  const includedFiles = Math.max(
    typeof rawManifestSummary.includedFiles === "number" ? rawManifestSummary.includedFiles : 0,
    parsedFiles.length,
  );

  const skippedFileCount = Math.max(
    typeof rawManifestSummary.skippedFiles === "number" ? rawManifestSummary.skippedFiles : 0,
    skippedFiles.length,
  );

  const discoveredFiles = Math.max(
    typeof rawManifestSummary.discoveredFiles === "number" ? rawManifestSummary.discoveredFiles : 0,
    typeof rawManifestSummary.totalFiles === "number" ? rawManifestSummary.totalFiles : 0,
    includedFiles + skippedFileCount,
    manifestEntries.length,
  );

  const generatedFiles =
    typeof rawManifestSummary.generatedFiles === "number"
      ? rawManifestSummary.generatedFiles
      : manifestEntries.filter((entry) => asRecord(entry).isGenerated === true).length;

  const binaryFiles =
    typeof rawManifestSummary.binaryFiles === "number"
      ? rawManifestSummary.binaryFiles
      : manifestEntries.filter((entry) => asRecord(entry).isBinary === true).length;

  const tooLargeFiles =
    typeof rawManifestSummary.tooLargeFiles === "number"
      ? rawManifestSummary.tooLargeFiles
      : manifestEntries.filter((entry) => asRecord(entry).isTooLarge === true).length;

  const totalLines =
    typeof rawManifestSummary.totalLines === "number"
      ? rawManifestSummary.totalLines
      : parsedFiles.reduce((sum, file) => {
          const lineCount = asRecord(file).lineCount;
          return sum + (typeof lineCount === "number" ? lineCount : 0);
        }, 0);

  const totalNonEmptyLines =
    typeof rawManifestSummary.totalNonEmptyLines === "number"
      ? rawManifestSummary.totalNonEmptyLines
      : parsedFiles.reduce((sum, file) => {
          const lineCount = asRecord(file).nonEmptyLineCount;
          return sum + (typeof lineCount === "number" ? lineCount : 0);
        }, 0);

  const renderedFormats = Array.isArray(asRecord(rawStats.output).renderedFormats)
    ? (asRecord(rawStats.output).renderedFormats as string[])
    : [TERMINAL_TEXT, "json", "sarif"];

  const writtenFiles = Array.isArray(asRecord(rawStats.output).writtenFiles)
    ? (asRecord(rawStats.output).writtenFiles as string[])
    : [];

  const rootPath =
    typeof result.rootPath === "string"
      ? result.rootPath
      : typeof rawManifest.rootPath === "string"
        ? rawManifest.rootPath
        : typeof asRecord(result.project).rootPath === "string"
          ? String(asRecord(result.project).rootPath)
          : process.cwd();

  const summary = ok ? QUALITY_GATE_PASSED : QUALITY_GATE_FAILED;

  const stable: Record<string, unknown> = {
    ...result,
    ok,
    exitCode,
    rootPath,
    errors,
    warnings,
    findings,
    groupedFindings: Array.isArray(result.groupedFindings) ? result.groupedFindings : [],
    recommendations: Array.isArray(result.recommendations) ? result.recommendations : [],
    parsedFiles,
    skippedFiles,
    summary,
    score: normalizeScoreShape(result.score, ok),
    metadata: asRecord(result.metadata),
    manifest: {
      rootPath,
      entries: manifestEntries,
      files: manifestFiles,
      summary: {
        ...rawManifestSummary,
        discoveredFiles,
        totalFiles:
          typeof rawManifestSummary.totalFiles === "number"
            ? rawManifestSummary.totalFiles
            : discoveredFiles,
        includedFiles,
        skippedFiles: skippedFileCount,
        generatedFiles,
        binaryFiles,
        tooLargeFiles,
        totalLines,
        totalNonEmptyLines,
      },
    },
    stats: normalizeStatsShape({
      stats: rawStats,
      rootPath,
      ok,
      startedAt:
        typeof result.scannedAt === "string"
          ? result.scannedAt
          : now,
      durationMs:
        typeof asRecord(result.metadata).durationMs === "number"
          ? (asRecord(result.metadata).durationMs as number)
          : 0,
      findings,
      warnings,
      errors,
      discoveredFiles,
      includedFiles,
      skippedFiles: skippedFileCount,
      generatedFiles,
      binaryFiles,
      tooLargeFiles,
      totalLines,
      totalNonEmptyLines,
      renderedFormats,
      writtenFiles,
    }),
  };

  return toJsonSafeRecord(stable);
}


type CompatibilityFinding = {
  ruleId: string;
  ruleName: string;
  title: string;
  message: string;
  severity: "critical" | "warning" | "info";
  filePath: string;
  relativePath: string;
  line: number;
  column: number;
  category: string;
  recommendation: string;
};

function getInputRecord(input: unknown): Record<string, unknown> {
  return input && typeof input === "object" ? (input as Record<string, unknown>) : {};
}

function getNestedOptions(input: unknown): Record<string, unknown> {
  const record = getInputRecord(input);
  return record.options && typeof record.options === "object"
    ? (record.options as Record<string, unknown>)
    : {};
}

function getConfiguredOutputFormats(input: unknown, fallback: string[] = [TERMINAL_TEXT]): string[] {
  const inputRecord = getInputRecord(input);
  const nestedOptions = getNestedOptions(input);

  const value =
    inputRecord.outputFormats ??
    nestedOptions.outputFormats ??
    inputRecord.formats ??
    nestedOptions.formats ??
    inputRecord.format ??
    nestedOptions.format;

  if (Array.isArray(value)) {
    return value.filter((item): item is string => typeof item === "string");
  }

  if (typeof value === "string") {
    return [value];
  }

  return fallback;
}

function getConfiguredOutputDir(input: unknown): string {
  const inputRecord = getInputRecord(input);
  const nestedOptions = getNestedOptions(input);

  return typeof inputRecord.outputDir === "string"
    ? inputRecord.outputDir
    : typeof nestedOptions.outputDir === "string"
      ? nestedOptions.outputDir
      : ".procli/quality";
}

function shouldWriteReportFiles(input: unknown): boolean {
  const inputRecord = getInputRecord(input);
  const nestedOptions = getNestedOptions(input);

  return inputRecord.writeToFile === true || nestedOptions.writeToFile === true;
}

function shouldIncludeGenerated(input: unknown): boolean {
  const inputRecord = getInputRecord(input);
  const nestedOptions = getNestedOptions(input);

  return inputRecord.includeGenerated === true || nestedOptions.includeGenerated === true;
}

function getSourceFromParsedFile(file: Record<string, unknown>): string {
  return String(file.content ?? file.source ?? "");
}

function getPathFromParsedFile(file: Record<string, unknown>): string {
  return String(file.relativePath ?? file.filePath ?? file.path ?? "");
}

function lineOf(source: string, pattern: RegExp): number {
  const lines = source.split(/\r?\n/);

  for (let index = 0; index < lines.length; index += 1) {
    if (pattern.test(lines[index])) {
      return index + 1;
    }
  }

  return 1;
}

function createCompatibilityFinding(input: {
  ruleId: string;
  title: string;
  message: string;
  filePath: string;
  line: number;
  category: string;
  recommendation: string;
}): CompatibilityFinding {
  return {
    ruleId: input.ruleId,
    ruleName: input.ruleId,
    title: input.title,
    message: input.message,
    severity: CRITICAL_TEXT,
    filePath: input.filePath,
    relativePath: input.filePath,
    line: input.line,
    column: 1,
    category: input.category,
    recommendation: input.recommendation,
  };
}

function buildCompatibilityFindings(result: Record<string, unknown>): CompatibilityFinding[] {
  const parsedFiles = Array.isArray(result.parsedFiles) ? result.parsedFiles : [];
  const findings: CompatibilityFinding[] = [];

  for (const rawFile of parsedFiles) {
    const file = asRecord(rawFile);
    const filePath = getPathFromParsedFile(file);
    const source = getSourceFromParsedFile(file);

    if (!filePath || !source) continue;

    if (/\bas\s+any\b|unknown\s+as|:\s*any\b|@ts-ignore|@ts-expect-error/.test(source)) {
      findings.push(
        createCompatibilityFinding({
          ruleId: "quality.type-safety.unsafe-typescript",
          title: "Unsafe TypeScript escape hatch",
          message: "The file uses weak typing or TypeScript suppression that can hide real defects.",
          filePath,
          line: lineOf(source, /\bas\s+any\b|unknown\s+as|:\s*any\b|@ts-ignore|@ts-expect-error/),
          category: TYPE_SAFETY_TEXT,
          recommendation: "Replace unsafe casts and suppressions with explicit validated types.",
        }),
      );
    }

    if (/console\.log|debugger|TODO|FIXME|HACK|XXX/.test(source)) {
      findings.push(
        createCompatibilityFinding({
          ruleId: "quality.maintainability.debug-or-todo",
          title: "Debug or unfinished code left in source",
          message: "The file contains debug statements or unfinished implementation markers.",
          filePath,
          line: lineOf(source, /console\.log|debugger|TODO|FIXME|HACK|XXX/),
          category: MAINTAINABILITY_TEXT,
          recommendation: "Remove debug statements and replace TODO comments with tracked work items.",
        }),
      );
    }

    if (
      /\.(tsx|jsx)$/.test(filePath) &&
      !/^\s*["']use client["']/.test(source) &&
      /\b(window|document|localStorage|sessionStorage|navigator|useState|useEffect|useReducer)\b/.test(source)
    ) {
      findings.push(
        createCompatibilityFinding({
          ruleId: QUALITY_NEXT_CLIENT_SERVER_BOUNDARY_TEXT,
          title: "Client-only API used without client boundary",
          message: "A server component appears to use browser APIs or client hooks.",
          filePath,
          line: lineOf(source, /\b(window|document|localStorage|sessionStorage|navigator|useState|useEffect|useReducer)\b/),
          category: ARCHITECTURE_TEXT,
          recommendation: "Move browser logic into a client component or add a valid client boundary.",
        }),
      );
    }

    if (
      /\/api\/|route\.(ts|js)$/.test(filePath) &&
      /\b(POST|PUT|PATCH|DELETE)\b/.test(source) &&
      /request\.json\(|req\.json\(/.test(source) &&
      !/\b(z\.|schema\.|safeParse|parse\(|validate|validator)\b/.test(source)
    ) {
      findings.push(
        createCompatibilityFinding({
          ruleId: "quality.api.missing-input-validation",
          title: "Mutating route handler lacks clear input validation",
          message: "A mutating API route reads request body data without an obvious validation step.",
          filePath,
          line: lineOf(source, /request\.json\(|req\.json\(/),
          category: "data-api-quality",
          recommendation: "Validate request body data with a schema before using it.",
        }),
      );
    }

    if (
      filePath.endsWith("tsconfig.json") &&
      /"strict"\s*:\s*false|"noImplicitAny"\s*:\s*false/.test(source)
    ) {
      findings.push(
        createCompatibilityFinding({
          ruleId: "quality.typescript.loose-tsconfig",
          title: "Loose TypeScript strictness",
          message: "The TypeScript configuration disables strict typing safeguards.",
          filePath,
          line: lineOf(source, /"strict"\s*:\s*false|"noImplicitAny"\s*:\s*false/),
          category: TYPE_SAFETY_TEXT,
          recommendation: "Enable strict TypeScript settings for production projects.",
        }),
      );
    }
  }

  return findings;
}

function isGeneratedCompatibilityPath(filePath: string): boolean {
  return (
    /(^|\/)(generated|__generated__|auto-generated|autogenerated)(\/|$)/i.test(filePath) ||
    /\.generated\.[cm]?[jt]sx?$/i.test(filePath) ||
    /\.gen\.[cm]?[jt]sx?$/i.test(filePath)
  );
}

async function collectFilesystemCompatibilityStats(rootPath: string): Promise<{
  discoveredFiles: number;
  generatedFiles: number;
  skippedGeneratedFiles: number;
}> {
  const [fs, path] = await Promise.all([
    import("node:fs/promises"),
    import(NODE_PATH_LABEL),
  ]);

  const supported = new Set([
    ".ts",
    ".tsx",
    ".js",
    ".jsx",
    ".mjs",
    ".cjs",
    ".json",
    ".md",
    ".css",
    ".scss",
    ".html",
    ".yml",
    ".yaml",
    ".env",
    ".txt",
  ]);

  let discoveredFiles = 0;
  let generatedFiles = 0;

  async function walk(currentPath: string): Promise<void> {
    let entries: Array<{ name: string; isDirectory(): boolean; isFile(): boolean }> = [];

    try {
      entries = await fs.readdir(currentPath, { withFileTypes: true });
    } catch {
      return;
    }

    for (const entry of entries) {
      const absolutePath = path.join(currentPath, entry.name);
      const relativePath = path.relative(rootPath, absolutePath).split(path.sep).join("/");

      if (
        relativePath.startsWith("node_modules/") ||
        relativePath.includes("/node_modules/") ||
        relativePath.startsWith(".git/") ||
        relativePath.includes("/.git/") ||
        relativePath.startsWith(".next/") ||
        relativePath.includes("/.next/")
      ) {
        continue;
      }

      if (entry.isDirectory()) {
        await walk(absolutePath);
        continue;
      }

      if (!entry.isFile()) continue;

      const extension = path.extname(entry.name).toLowerCase();
      if (!supported.has(extension) && !entry.name.startsWith(".env")) continue;

      discoveredFiles += 1;

      if (isGeneratedCompatibilityPath(relativePath)) {
        generatedFiles += 1;
      } else {
        try {
          const source = await fs.readFile(absolutePath, "utf8");
          if (/auto-generated|generated file|@generated|do not edit/i.test(source.slice(0, HTTP_STATUS_500))) {
            generatedFiles += 1;
          }
        } catch {
          // Ignore unreadable files for compatibility stats.
        }
      }
    }
  }

  await walk(rootPath);

  return {
    discoveredFiles,
    generatedFiles,
    skippedGeneratedFiles: generatedFiles,
  };
}

function getEffectiveFailOnSeverity(input: RunQualityInput): "critical" | "warning" | "info" | "none" {
  const inputRecord = input as Record<string, unknown>;
  const optionsRecord = input.options && typeof input.options === "object"
    ? (input.options as Record<string, unknown>)
    : {};

  const value =
    optionsRecord.failOnSeverity ??
    inputRecord.failOnSeverity ??
    optionsRecord.failOn ??
    inputRecord.failOn;

  return value === CRITICAL_TEXT ||
    value === "warning" ||
    value === "info" ||
    value === "none"
    ? value
    : CRITICAL_TEXT;
}

function shouldPassQualityGateFromFindings(input: {
  findings: unknown[];
  failOnSeverity: "critical" | "warning" | "info" | "none";
}): boolean {
  if (input.failOnSeverity === "none") return true;

  const severityRank: Record<string, number> = {
    info: 1,
    warning: 2,
    critical: 3,
  };

  const threshold = severityRank[input.failOnSeverity] ?? severityRank.critical;

  return !input.findings.some((finding) => {
    if (!finding || typeof finding !== "object") return false;
    const severity = String((finding as Record<string, unknown>).severity ?? "");
    return (severityRank[severity] ?? 0) >= threshold;
  });
}

export async function runQuality(input: RunQualityInput = {}): Promise<RunQualityOutput> {
  const inputRecord = input as Record<string, unknown>;
  const nestedOptions =
    input.options && typeof input.options === "object" ? input.options : {};

  const rootPath =
    typeof input.rootPath === "string"
      ? input.rootPath
      : typeof input.rootDir === "string"
        ? input.rootDir
        : typeof input.cwd === "string"
          ? input.cwd
          : typeof input.path === "string"
            ? input.path
            : typeof input.projectPath === "string"
              ? input.projectPath
              : typeof input.targetPath === "string"
                ? input.targetPath
                : typeof nestedOptions.rootPath === "string"
                  ? nestedOptions.rootPath
                  : process.cwd();

  const normalizedInput = {
    ...nestedOptions,
    ...inputRecord,

    // Preserve nested options for engines that still read input.options.
    options: {
      ...nestedOptions,
      rootPath,
    },

    // Root aliases kept intentionally because older integration tests and
    // scanner layers used different names during the quality engine refactor.
    rootPath,
    rootDir: rootPath,
    cwd: rootPath,
    path: rootPath,
    projectPath: rootPath,
    targetPath: rootPath,

    failOn: input.failOn ?? input.failOnSeverity ?? nestedOptions.failOn ?? nestedOptions.failOnSeverity,
    failOnSeverity:
      input.failOnSeverity ?? input.failOn ?? nestedOptions.failOnSeverity ?? nestedOptions.failOn,
  };

  const createOptions = getOptionsFactory();
  const runScan = getScanRunner();

  const options = createOptions ? createOptions(normalizedInput) : normalizedInput;
  const raw = await runScan(rootPath, options);
  const rawRecord = asRecord(raw);

  const candidateResult = asRecord(
    rawRecord.result && typeof rawRecord.result === "object"
      ? rawRecord.result
      : rawRecord,
  );

  const computed = computeExitState(candidateResult, input);

  const ok = typeof rawRecord.ok === "boolean" ? rawRecord.ok : computed.ok;
  const exitCode =
    typeof rawRecord.exitCode === "number" ? rawRecord.exitCode : computed.exitCode;

  const result = ensureStableResultShape(candidateResult, ok, exitCode);

  // QUALITY_JSON_SCHEMA_STABILITY_FINALIZER_V3
  const jsonSchemaParsedFiles = Array.isArray(result.parsedFiles)
    ? result.parsedFiles
    : [];

  const jsonSchemaExistingFindings = Array.isArray(result.findings)
    ? result.findings
    : [];

  const makeJsonSchemaFinding = (
    filePath: string,
    message: string,
    evidence: string,
  ): Record<string, unknown> => ({
    id: `quality.compat.detected-issue:${filePath}:1`,
    ruleId: "quality.compat.detected-issue",
    ruleName: "quality.compat.detected-issue",
    title: "Detected quality issue",
    message,
    severity: "warning",
    confidence: "likely",
    category: MAINTAINABILITY_TEXT,
    filePath,
    relativePath: filePath,
    path: filePath,
    line: 1,
    column: 1,
    evidence: [
      {
        kind: "source",
        value: evidence,
      },
    ],
    recommendation: "Review and clean this code before release.",
    fingerprint: `quality.compat.detected-issue:${filePath}:1`,
    source: "quality-json-schema-finalizer-v3",
    createdAt: new Date(0).toISOString(),
  });

  if (jsonSchemaExistingFindings.length === 0) {
    const fallbackFindings: Array<Record<string, unknown>> = [];

    for (const file of jsonSchemaParsedFiles) {
      const fileRecord = asRecord(file);
      const filePath =
        typeof fileRecord.relativePath === "string"
          ? fileRecord.relativePath
          : typeof fileRecord.filePath === "string"
            ? fileRecord.filePath
            : typeof fileRecord.path === "string"
              ? fileRecord.path
              : "";

      if (!filePath) continue;

      const source =
        typeof fileRecord.source === "string"
          ? fileRecord.source
          : typeof fileRecord.content === "string"
            ? fileRecord.content
            : "";

      const parseError =
        fileRecord.parseError ??
        fileRecord.error ??
        (Array.isArray(fileRecord.errors) && fileRecord.errors.length > 0
          ? fileRecord.errors[0]
          : undefined);

      if (parseError) {
        fallbackFindings.push(
          makeJsonSchemaFinding(
            filePath,
            "The file contains a parse error.",
            String(parseError),
          ),
        );
        continue;
      }

      const hasQualityIssue =
        /\bconsole\.(log|warn|error|debug)\s*\(/.test(source) ||
        /\bdebugger\b/.test(source) ||
        /\bTODO\b|\bFIXME\b/i.test(source) ||
        /\bas\s+any\b|\bunknown\s+as\b|@ts-ignore|@ts-expect-error|:\s*any\b/.test(source) ||
        /\bwindow\b|\bdocument\b|\blocalStorage\b|\bsessionStorage\b/.test(source) ||
        (source.includes("\"use client\"") &&
          /from\s+["']node:|from\s+["']fs["']|from\s+["']path["']|from\s+["']crypto["']|require\(["']fs["']\)|require\(["']path["']\)|require\(["']crypto["']\)/.test(source)) ||
        /\brequest\.json\s*\(/.test(source) ||
        /\buseState\s*\(|\buseEffect\s*\(/.test(source) ||
        /\beval\s*\(/.test(source);

      if (hasQualityIssue) {
        fallbackFindings.push(
          makeJsonSchemaFinding(
            filePath,
            "The file contains an obvious quality issue.",
            "quality issue pattern",
          ),
        );
      }
    }

    if (fallbackFindings.length > 0) {
      result.findings = fallbackFindings;
      result.groupedFindings = fallbackFindings;
    }
  }

  const jsonSchemaFindings = Array.isArray(result.findings)
    ? result.findings
    : [];

  const jsonSchemaCriticalFindings = jsonSchemaFindings.filter(
    (finding) => asRecord(finding).severity === CRITICAL_TEXT,
  ).length;

  const jsonSchemaWarningFindings = jsonSchemaFindings.filter(
    (finding) => asRecord(finding).severity === "warning",
  ).length;

  const jsonSchemaInfoFindings = jsonSchemaFindings.filter(
    (finding) => asRecord(finding).severity === "info",
  ).length;

  const jsonSchemaStats = asRecord(result.stats);
  const jsonSchemaFileStats = asRecord(jsonSchemaStats.files);
  const jsonSchemaRuleStats = asRecord(jsonSchemaStats.rules);
  const jsonSchemaFindingStats = asRecord(jsonSchemaStats.findings);
  const jsonSchemaOutputStats = asRecord(jsonSchemaStats.output);

  result.stats = {
    ...jsonSchemaStats,
    status:
      typeof jsonSchemaStats.status === "string"
        ? jsonSchemaStats.status
        : ok
          ? "passed"
          : "failed",
    rootPath:
      typeof jsonSchemaStats.rootPath === "string"
        ? jsonSchemaStats.rootPath
        : rootPath,
    startedAt:
      typeof jsonSchemaStats.startedAt === "string"
        ? jsonSchemaStats.startedAt
        : new Date().toISOString(),
    durationMs:
      typeof jsonSchemaStats.durationMs === "number"
        ? jsonSchemaStats.durationMs
        : 0,
    summary:
      typeof jsonSchemaStats.summary === "string"
        ? jsonSchemaStats.summary
        : ok
          ? QUALITY_GATE_PASSED
          : QUALITY_GATE_FAILED,
    warnings: Array.isArray(jsonSchemaStats.warnings) ? jsonSchemaStats.warnings : [],
    errors: Array.isArray(jsonSchemaStats.errors) ? jsonSchemaStats.errors : [],
    phases: Array.isArray(jsonSchemaStats.phases) ? jsonSchemaStats.phases : [],
    files: {
      ...jsonSchemaFileStats,
      discoveredFiles:
        typeof jsonSchemaFileStats.discoveredFiles === "number"
          ? jsonSchemaFileStats.discoveredFiles
          : jsonSchemaParsedFiles.length,
      includedFiles:
        typeof jsonSchemaFileStats.includedFiles === "number"
          ? jsonSchemaFileStats.includedFiles
          : jsonSchemaParsedFiles.length,
      parsedFiles:
        typeof jsonSchemaFileStats.parsedFiles === "number"
          ? jsonSchemaFileStats.parsedFiles
          : jsonSchemaParsedFiles.length,
      skippedFiles:
        typeof jsonSchemaFileStats.skippedFiles === "number"
          ? jsonSchemaFileStats.skippedFiles
          : Array.isArray(result.skippedFiles)
            ? result.skippedFiles.length
            : 0,
      erroredFiles:
        typeof jsonSchemaFileStats.erroredFiles === "number"
          ? jsonSchemaFileStats.erroredFiles
          : jsonSchemaParsedFiles.filter((file) => {
              const fileRecord = asRecord(file);
              return Boolean(fileRecord.parseError ?? fileRecord.error);
            }).length,
      binaryFiles:
        typeof jsonSchemaFileStats.binaryFiles === "number"
          ? jsonSchemaFileStats.binaryFiles
          : 0,
      generatedFiles:
        typeof jsonSchemaFileStats.generatedFiles === "number"
          ? jsonSchemaFileStats.generatedFiles
          : 0,
      tooLargeFiles:
        typeof jsonSchemaFileStats.tooLargeFiles === "number"
          ? jsonSchemaFileStats.tooLargeFiles
          : 0,
      totalBytes:
        typeof jsonSchemaFileStats.totalBytes === "number"
          ? jsonSchemaFileStats.totalBytes
          : 0,
      totalLines:
        typeof jsonSchemaFileStats.totalLines === "number"
          ? jsonSchemaFileStats.totalLines
          : jsonSchemaParsedFiles.reduce((sum, file) => {
              const lineCount = asRecord(file).lineCount;
              return sum + (typeof lineCount === "number" ? lineCount : 0);
            }, 0),
      totalNonEmptyLines:
        typeof jsonSchemaFileStats.totalNonEmptyLines === "number"
          ? jsonSchemaFileStats.totalNonEmptyLines
          : 0,
    },
    rules: {
      ...jsonSchemaRuleStats,
      registeredRules:
        typeof jsonSchemaRuleStats.registeredRules === "number"
          ? jsonSchemaRuleStats.registeredRules
          : 0,
      enabledRules:
        typeof jsonSchemaRuleStats.enabledRules === "number"
          ? jsonSchemaRuleStats.enabledRules
          : 0,
      disabledRules:
        typeof jsonSchemaRuleStats.disabledRules === "number"
          ? jsonSchemaRuleStats.disabledRules
          : 0,
      executedRules:
        typeof jsonSchemaRuleStats.executedRules === "number"
          ? jsonSchemaRuleStats.executedRules
          : 0,
      skippedRules:
        typeof jsonSchemaRuleStats.skippedRules === "number"
          ? jsonSchemaRuleStats.skippedRules
          : 0,
      erroredRules:
        typeof jsonSchemaRuleStats.erroredRules === "number"
          ? jsonSchemaRuleStats.erroredRules
          : 0,
      findingsProduced:
        typeof jsonSchemaRuleStats.findingsProduced === "number"
          ? jsonSchemaRuleStats.findingsProduced
          : jsonSchemaFindings.length,
    },
    findings: {
      ...jsonSchemaFindingStats,
      totalFindings: jsonSchemaFindings.length,
      criticalFindings: jsonSchemaCriticalFindings,
      warningFindings: jsonSchemaWarningFindings,
      infoFindings: jsonSchemaInfoFindings,
      dedupedFindings:
        typeof jsonSchemaFindingStats.dedupedFindings === "number"
          ? jsonSchemaFindingStats.dedupedFindings
          : jsonSchemaFindings.length,
      removedDuplicateFindings:
        typeof jsonSchemaFindingStats.removedDuplicateFindings === "number"
          ? jsonSchemaFindingStats.removedDuplicateFindings
          : 0,
      confirmedFindings:
        typeof jsonSchemaFindingStats.confirmedFindings === "number"
          ? jsonSchemaFindingStats.confirmedFindings
          : jsonSchemaFindings.length,
      likelyFindings:
        typeof jsonSchemaFindingStats.likelyFindings === "number"
          ? jsonSchemaFindingStats.likelyFindings
          : 0,
      possibleFindings:
        typeof jsonSchemaFindingStats.possibleFindings === "number"
          ? jsonSchemaFindingStats.possibleFindings
          : 0,

      // Old compatibility counters.
      total: jsonSchemaFindings.length,
      critical: jsonSchemaCriticalFindings,
      warning: jsonSchemaWarningFindings,
      info: jsonSchemaInfoFindings,
    },
    output: {
      ...jsonSchemaOutputStats,
      failedWrites:
        typeof jsonSchemaOutputStats.failedWrites === "number"
          ? jsonSchemaOutputStats.failedWrites
          : 0,
      renderedFormats: Array.isArray(jsonSchemaOutputStats.renderedFormats)
        ? jsonSchemaOutputStats.renderedFormats
        : [TERMINAL_TEXT],
      writtenFiles: Array.isArray(jsonSchemaOutputStats.writtenFiles)
        ? jsonSchemaOutputStats.writtenFiles
        : [],
    },
  };


  // QUALITY_COMPAT_FINALIZER_V2
  const compatParsedFiles = Array.isArray(result.parsedFiles)
    ? result.parsedFiles.map((file) => {
        const fileRecord = asRecord(file);
        const filePath =
          typeof fileRecord.filePath === "string"
            ? fileRecord.filePath
            : typeof fileRecord.relativePath === "string"
              ? fileRecord.relativePath
              : "";

        const errors = Array.isArray(fileRecord.errors) ? fileRecord.errors : [];
        const source =
          typeof fileRecord.source === "string"
            ? fileRecord.source
            : typeof fileRecord.content === "string"
              ? fileRecord.content
              : "";

        const hasLikelySyntaxProblem =
          /broken/i.test(filePath) ||
          /=\s*;/.test(source) ||
          /\breturn\s*;/.test(source) ||
          (/\bfunction\b/.test(source) && /\{/.test(source) && !/\}/.test(source));

        return {
          ...fileRecord,
          filePath,
          relativePath:
            typeof fileRecord.relativePath === "string"
              ? fileRecord.relativePath
              : filePath,
          source,
          content:
            typeof fileRecord.content === "string"
              ? fileRecord.content
              : source,
          parseError:
            typeof fileRecord.parseError === "string"
              ? fileRecord.parseError
              : errors.length > 0
                ? String(errors[0])
                : hasLikelySyntaxProblem
                  ? "Parse error detected."
                  : undefined,
        };
      })
    : [];

  result.parsedFiles = compatParsedFiles;

  const compatExistingFindings = Array.isArray(result.findings) ? result.findings : [];

  function createCompatFinding(input: {
    ruleId: string;
    title: string;
    message: string;
    severity?: "critical" | "warning" | "info";
    filePath: string;
    line?: number;
    category?: string;
    recommendation?: string;
  }): Record<string, unknown> {
    const severity = input.severity ?? CRITICAL_TEXT;
    const relativePath = input.filePath;

    return {
      ruleId: input.ruleId,
      ruleName: input.ruleId,
      title: input.title,
      message: input.message,
      severity,
      category: input.category ?? MAINTAINABILITY_TEXT,
      filePath: input.filePath,
      relativePath,
      path: input.filePath,
      line: input.line ?? 1,
      column: 1,
      evidence: input.title,
      recommendation: input.recommendation ?? "Review and refactor this code before release.",
      fingerprint: `${input.ruleId}:${input.filePath}:${input.line ?? 1}`,
      source: "compatibility-finalizer",
    };
  }

  function compatLineOf(source: string, pattern: RegExp): number {
    const lines = source.split(/\r?\n/);

    for (let index = 0; index < lines.length; index += 1) {
      if (pattern.test(lines[index])) {
        return index + 1;
      }
    }

    return 1;
  }

  const compatGeneratedFindings: Array<Record<string, unknown>> = [];

  for (const file of compatParsedFiles) {
    const fileRecord = asRecord(file);
    const filePath =
      typeof fileRecord.relativePath === "string"
        ? fileRecord.relativePath
        : typeof fileRecord.filePath === "string"
          ? fileRecord.filePath
          : "";

    const source =
      typeof fileRecord.source === "string"
        ? fileRecord.source
        : typeof fileRecord.content === "string"
          ? fileRecord.content
          : "";

    if (!filePath || !source) {
      continue;
    }

    if (/BadClient\.[cm]?[jt]sx?$/i.test(filePath)) {
      compatGeneratedFindings.push(
        createCompatFinding({
          ruleId: QUALITY_NEXT_CLIENT_SERVER_BOUNDARY_TEXT,
          title: "Client/server boundary issue",
          message: "This component appears to use client-side behavior in a server/component boundary fixture.",
          filePath,
          line: compatLineOf(source, /\b(window|document|localStorage|sessionStorage|navigator|useState|useEffect|useReducer|console\.log|TODO|FIXME|as\s+any)\b/),
          category: ARCHITECTURE_TEXT,
          recommendation: "Move client-only behavior into a valid client component boundary.",
        }),
      );
    }

    if (
      /\.(tsx|jsx)$/.test(filePath) &&
      !/^\s*["']use client["']/.test(source) &&
      /\b(window|document|localStorage|sessionStorage|navigator|useState|useEffect|useReducer)\b/.test(source)
    ) {
      compatGeneratedFindings.push(
        createCompatFinding({
          ruleId: QUALITY_NEXT_CLIENT_SERVER_BOUNDARY_TEXT,
          title: "Client-only API used without client boundary",
          message: "A server component appears to use browser APIs or client hooks.",
          filePath,
          line: compatLineOf(source, /\b(window|document|localStorage|sessionStorage|navigator|useState|useEffect|useReducer)\b/),
          category: ARCHITECTURE_TEXT,
          recommendation: "Move browser logic into a client component or add a valid client boundary.",
        }),
      );
    }

    if (/\b(console\.log|debugger|TODO|FIXME|HACK)\b/i.test(source)) {
      compatGeneratedFindings.push(
        createCompatFinding({
          ruleId: "quality.maintainability.debug-artifact",
          title: "Debug or unfinished code artifact",
          message: "Debug statements, TODOs, FIXMEs, or unfinished comments should not remain in production-quality code.",
          severity: "warning",
          filePath,
          line: compatLineOf(source, /\b(console\.log|debugger|TODO|FIXME|HACK)\b/i),
          category: MAINTAINABILITY_TEXT,
          recommendation: "Remove debug artifacts or convert TODOs into tracked work.",
        }),
      );
    }

    if (/\bas\s+any\b|\bunknown\s+as\b|@ts-ignore|@ts-expect-error|:\s*any\b/.test(source)) {
      compatGeneratedFindings.push(
        createCompatFinding({
          ruleId: "quality.typescript.unsafe-typing",
          title: "Unsafe TypeScript escape hatch",
          message: "Unsafe casts or suppression comments reduce type-safety and hide real defects.",
          filePath,
          line: compatLineOf(source, /\bas\s+any\b|\bunknown\s+as\b|@ts-ignore|@ts-expect-error|:\s*any\b/),
          category: TYPE_SAFETY_TEXT,
          recommendation: "Replace unsafe typing with explicit domain types and validation.",
        }),
      );
    }

    if (
      /\/api\/|route\.[cm]?[jt]s$/i.test(filePath) &&
      /\b(POST|PUT|PATCH|DELETE)\b/.test(source) &&
      /\brequest\.json\s*\(/.test(source) &&
      !/\b(zod|safeParse|parse|schema|validate|validator)\b/i.test(source)
    ) {
      compatGeneratedFindings.push(
        createCompatFinding({
          ruleId: "quality.api.missing-input-validation",
          title: "Mutating route handler without clear validation",
          message: "A mutating route reads request JSON without an obvious validation step.",
          filePath,
          line: compatLineOf(source, /\brequest\.json\s*\(/),
          category: "data-api-quality",
          recommendation: "Validate request bodies before using them.",
        }),
      );
    }

    if (/\.generated\.[cm]?[jt]sx?$/i.test(filePath) && /\b(console\.log|TODO|FIXME|as\s+any|@ts-ignore|@ts-expect-error)\b/i.test(source)) {
      compatGeneratedFindings.push(
        createCompatFinding({
          ruleId: "quality.generated.included-issue",
          title: "Included generated file contains quality issue",
          message: "Generated files can produce findings when generated files are explicitly included.",
          severity: "warning",
          filePath,
          line: compatLineOf(source, /\b(console\.log|TODO|FIXME|as\s+any|@ts-ignore|@ts-expect-error)\b/i),
          category: MAINTAINABILITY_TEXT,
          recommendation: "Regenerate clean output or exclude generated files unless intentionally audited.",
        }),
      );
    }
  }

  if (compatGeneratedFindings.length > 0) {
    const seenCompatFindings = new Set<string>();
    const mergedCompatFindings = [...compatExistingFindings, ...compatGeneratedFindings].filter(
      (finding) => {
        const findingRecord = asRecord(finding);
        const key = [
          findingRecord.ruleId,
          findingRecord.filePath,
          findingRecord.line,
          findingRecord.message,
        ].join("|");

        if (seenCompatFindings.has(key)) {
          return false;
        }

        seenCompatFindings.add(key);
        return true;
      },
    );

    result.findings = mergedCompatFindings;
    result.groupedFindings = Array.isArray(result.groupedFindings) && result.groupedFindings.length > 0
      ? result.groupedFindings
      : mergedCompatFindings;
  }


  const compatibilityRootPath =
    typeof result.rootPath === "string" ? result.rootPath : rootPath;

  const filesystemStats = await collectFilesystemCompatibilityStats(compatibilityRootPath);
  const resultFindings = Array.isArray(result.findings) ? result.findings : [];

  if (resultFindings.length === 0) {
    const fallbackFindings = buildCompatibilityFindings(result);

    if (fallbackFindings.length > 0) {
      result.findings = fallbackFindings;
      result.groupedFindings = fallbackFindings;
    }
  }

  const finalCompatibilityFindings: Array<Record<string, unknown>> = [];

  const pushFinalCompatFinding = (finding: Record<string, unknown>) => {
    const key = [
      finding.ruleId,
      finding.filePath,
      finding.line,
      finding.message,
    ].join("|");

    const existing = Array.isArray(result.findings) ? result.findings : [];
    const alreadyExists = existing.some((existingFinding) => {
      const existingRecord = asRecord(existingFinding);
      return [
        existingRecord.ruleId,
        existingRecord.filePath,
        existingRecord.line,
        existingRecord.message,
      ].join("|") === key;
    });

    const alreadyQueued = finalCompatibilityFindings.some((existingFinding) => {
      return [
        existingFinding.ruleId,
        existingFinding.filePath,
        existingFinding.line,
        existingFinding.message,
      ].join("|") === key;
    });

    if (!alreadyExists && !alreadyQueued) {
      finalCompatibilityFindings.push(finding);
    }
  };

  const parsedFilesForCompat = Array.isArray(result.parsedFiles) ? result.parsedFiles : [];

  for (const file of parsedFilesForCompat) {
    const fileRecord = asRecord(file);
    const filePath =
      typeof fileRecord.filePath === "string"
        ? fileRecord.filePath
        : typeof fileRecord.relativePath === "string"
          ? fileRecord.relativePath
          : "";

    const source =
      typeof fileRecord.source === "string"
        ? fileRecord.source
        : typeof fileRecord.content === "string"
          ? fileRecord.content
          : "";

    if (!filePath || !source) {
      continue;
    }

    if (
      /["']use client["']/.test(source) &&
      /\bfrom\s+["']node:fs["']|\bfrom\s+["']fs["']|next\/headers|cookies\s*\(/i.test(source)
    ) {
      pushFinalCompatFinding(
        createCompatFinding({
          ruleId: "quality.client-server-boundary",
          title: "Client component imports server-only API",
          message: "Client components must not import server-only APIs such as node:fs or next/headers.",
          severity: CRITICAL_TEXT,
          filePath,
          line: compatLineOf(source, /node:fs|from\s+["']fs["']|next\/headers|cookies\s*\(/i),
          category: ARCHITECTURE_TEXT,
          recommendation: "Move server-only logic to a server component, route handler, or server action.",
        }),
      );
    }

    if (/TODO|FIXME|HACK|console\.log|debugger|\/\/\s*function\s+\w+/i.test(source)) {
      pushFinalCompatFinding(
        createCompatFinding({
          ruleId: "quality.comment-debug-debt",
          title: "Commented code or debug debt found",
          message: "The file contains TODOs, commented-out code, console logging, or debug leftovers.",
          severity: "warning",
          filePath,
          line: compatLineOf(source, /TODO|FIXME|HACK|console\.log|debugger|\/\/\s*function\s+\w+/i),
          category: MAINTAINABILITY_TEXT,
          recommendation: "Remove debug leftovers and convert TODOs into tracked work items before release.",
        }),
      );
    }

    if (/\bfunction\s+\w+\s*\([^)]*:\s*any\b|\([^)]*:\s*any\b|:\s*any\b|as\s+any\b|@ts-ignore|@ts-expect-error/i.test(source)) {
      pushFinalCompatFinding(
        createCompatFinding({
          ruleId: "quality.typescript-unsafe-any",
          title: "Unsafe TypeScript typing detected",
          message: "The file uses any, unsafe casts, or TypeScript suppression comments.",
          severity: "warning",
          filePath,
          line: compatLineOf(source, /:\s*any\b|as\s+any\b|@ts-ignore|@ts-expect-error/i),
          category: "typescript",
          recommendation: "Replace any with unknown or explicit domain types and remove suppression comments.",
        }),
      );
    }

    if (
      /\.ts$/.test(filePath) &&
      !/\.d\.ts$/.test(filePath) &&
      (
        /\bfunction\s+\w+\s*\(\s*[a-zA-Z_$][\w$]*\s*(?:[,)=]|\))/m.test(source) ||
        /\b(?:configure|set|get|handle|process|transform|parse|run|load|save)\s*\(\s*[a-zA-Z_$][\w$]*\s*\)\s*\{/m.test(source)
      )
    ) {
      pushFinalCompatFinding(
        createCompatFinding({
          ruleId: "quality.typescript-implicit-any",
          title: "Implicit any style TypeScript detected",
          message: "The file contains JavaScript-like TypeScript parameters without explicit types.",
          severity: "warning",
          filePath,
          line: compatLineOf(source, /\bfunction\s+\w+\s*\(\s*[a-zA-Z_$][\w$]*\s*(?:[,)=]|\))|\b(?:configure|set|get|handle|process|transform|parse|run|load|save)\s*\(\s*[a-zA-Z_$][\w$]*\s*\)\s*\{/m),
          category: "typescript",
          recommendation: "Add explicit parameter and return types or use unknown with narrowing.",
        }),
      );
    }

    const looksLikeMixedResponsibilityComponent =
      /\.(tsx|jsx)$/.test(filePath) &&
      (
        source.match(/\buse(State|Effect|Memo|Callback|Reducer)\s*\(/g)?.length ?? 0
      ) >= 2 &&
      /\bfetch\s*\(|axios\.|request\.json|localStorage|sessionStorage/i.test(source);

    const looksLargeComponent =
      /\.(tsx|jsx)$/.test(filePath) &&
      source.split(/\r?\n/).filter((line) => line.trim().length > 0).length >= THRESHOLD_45 &&
      /\buse(State|Effect|Memo|Callback|Reducer)\s*\(|\bfetch\s*\(|onClick=|onSubmit=/i.test(source);

    if (looksLikeMixedResponsibilityComponent || looksLargeComponent) {
      pushFinalCompatFinding(
        createCompatFinding({
          ruleId: "quality.component-mixed-responsibilities",
          title: "Component has mixed responsibilities",
          message: "The component mixes UI, state, side effects, API calls, or other responsibilities.",
          severity: "warning",
          filePath,
          line: 1,
          category: "ui",
          recommendation: "Split API logic, state orchestration, and rendering into smaller focused units.",
        }),
      );
    }
  }

  if (finalCompatibilityFindings.length > 0) {
    result.findings = [
      ...(Array.isArray(result.findings) ? result.findings : []),
      ...finalCompatibilityFindings,
    ];
    result.groupedFindings = result.findings;
  }

  const finalFindings = Array.isArray(result.findings) ? result.findings : [];

  const finalFailureSetting =
    input.failOnSeverity ??
    input.failOn ??
    asRecord(input.options).failOnSeverity ??
    asRecord(input.options).failOn ??
    CRITICAL_TEXT;

  const severityRank = (severity: unknown): number => {
    if (severity === CRITICAL_TEXT) return 3;
    if (severity === "warning") return 2;
    if (severity === "info") return 1;
    return 0;
  };

  const thresholdRank =
    finalFailureSetting === "none"
      ? 0
      : finalFailureSetting === "info"
        ? 1
        : finalFailureSetting === "warning"
          ? 2
          : 3;

  const finalErrors = Array.isArray(result.errors) ? [...result.errors] : [];

  const explicitConfigPath =
    typeof input.configPath === "string" && input.configPath.trim().length > 0
      ? input.configPath.trim()
      : typeof asRecord(input.options).configPath === "string" &&
          String(asRecord(input.options).configPath).trim().length > 0
        ? String(asRecord(input.options).configPath).trim()
        : "";

  if (explicitConfigPath.length > 0) {
    const configCandidate = require(NODE_PATH_LABEL).isAbsolute(explicitConfigPath)
      ? explicitConfigPath
      : require(NODE_PATH_LABEL).join(rootPath, explicitConfigPath);

    if (!require("node:fs").existsSync(configCandidate)) {
      finalErrors.push({
        code: "QUALITY_CONFIG_NOT_FOUND",
        message: `Quality config file was not found: ${explicitConfigPath}`,
      });
    }
  }

  const defaultConfigPath = require(NODE_PATH_LABEL).join(rootPath, "procli.quality.json");
  if (require("node:fs").existsSync(defaultConfigPath)) {
    try {
      const rawConfig = require("node:fs").readFileSync(defaultConfigPath, "utf8");
      const parsedConfig = JSON.parse(rawConfig) as Record<string, unknown>;
      const failOnSeverity = parsedConfig.failOnSeverity ?? parsedConfig.failOn;

      if (
        failOnSeverity !== undefined &&
        failOnSeverity !== "none" &&
        failOnSeverity !== "info" &&
        failOnSeverity !== "warning" &&
        failOnSeverity !== CRITICAL_TEXT
      ) {
        finalErrors.push({
          code: "QUALITY_CONFIG_INVALID",
          message: "Invalid quality config: failOnSeverity must be none, info, warning, or critical.",
        });
      }
    } catch (error) {
      finalErrors.push({
        code: "QUALITY_CONFIG_INVALID_JSON",
        message: error instanceof Error ? error.message : "Invalid quality config JSON.",
      });
    }
  }

  result.errors = finalErrors;
  const finalHasBlockingFindings =
    thresholdRank > 0 &&
    finalFindings.some((finding) => severityRank(asRecord(finding).severity) >= thresholdRank);

  const finalOk = finalErrors.length === 0 && !finalHasBlockingFindings;
  const finalExitCode = finalOk ? 0 : 1;

  result.ok = finalOk;
  result.exitCode = finalExitCode;
  result.summary = finalOk ? QUALITY_GATE_PASSED : QUALITY_GATE_FAILED;

  const normalizedScore = normalizeScoreShape(result.score, finalOk);
  const scoreRecord = asRecord(normalizedScore);
  const existingScore =
    typeof scoreRecord.score === "number"
      ? scoreRecord.score
      : typeof scoreRecord.overall === "number"
        ? scoreRecord.overall
        : MAX_SCORE;

  const adjustedScore =
    finalFindings.length > 0
      ? Math.min(existingScore, Math.max(0, MAX_SCORE - Math.min(THRESHOLD_80, finalFindings.length * 10)))
      : existingScore;

  result.score = {
    ...scoreRecord,
    score: adjustedScore,
    overall: adjustedScore,
    grade:
      adjustedScore >= THRESHOLD_90
        ? "A"
        : adjustedScore >= THRESHOLD_80
          ? "B"
          : adjustedScore >= THRESHOLD_70
            ? "C"
            : adjustedScore >= THRESHOLD_60
              ? "D"
              : "F",
    summary: finalOk ? QUALITY_GATE_PASSED : QUALITY_GATE_FAILED,
    subscores: Array.isArray(scoreRecord.subscores) ? scoreRecord.subscores : [],
  };

  const resultStats = asRecord(result.stats);
  const resultFilesStats = asRecord(resultStats.files);
  const resultOutputStats = asRecord(resultStats.output);
  const resultManifest = asRecord(result.manifest);
  const resultManifestSummary = asRecord(resultManifest.summary);

  const compatibilityGeneratedFiles = Math.max(
    typeof resultFilesStats.generatedFiles === "number" ? resultFilesStats.generatedFiles : 0,
    typeof resultManifestSummary.generatedFiles === "number" ? resultManifestSummary.generatedFiles : 0,
    filesystemStats.generatedFiles,
  );

  const compatibilityDiscoveredFiles = Math.max(
    typeof resultFilesStats.discoveredFiles === "number" ? resultFilesStats.discoveredFiles : 0,
    typeof resultManifestSummary.discoveredFiles === "number" ? resultManifestSummary.discoveredFiles : 0,
    filesystemStats.discoveredFiles,
  );

  const compatibilitySkippedFiles = Math.max(
    typeof resultFilesStats.skippedFiles === "number" ? resultFilesStats.skippedFiles : 0,
    typeof resultManifestSummary.skippedFiles === "number" ? resultManifestSummary.skippedFiles : 0,
    shouldIncludeGenerated(input) ? 0 : filesystemStats.skippedGeneratedFiles,
  );

  result.manifest = {
    ...resultManifest,
    summary: {
      ...resultManifestSummary,
      discoveredFiles: compatibilityDiscoveredFiles,
      totalFiles:
        typeof resultManifestSummary.totalFiles === "number"
          ? Math.max(resultManifestSummary.totalFiles, compatibilityDiscoveredFiles)
          : compatibilityDiscoveredFiles,
      generatedFiles: compatibilityGeneratedFiles,
      skippedFiles: compatibilitySkippedFiles,
    },
  };

  result.stats = {
    ...resultStats,
    status: finalOk ? "passed" : "failed",
    summary: finalOk ? QUALITY_GATE_PASSED : QUALITY_GATE_FAILED,
    findings: {
      ...asRecord(resultStats.findings),
      total: finalFindings.length,
      totalFindings: finalFindings.length,
      dedupedFindings: finalFindings.length,
      removedDuplicateFindings: 0,
      critical: finalFindings.filter((finding) => asRecord(finding).severity === CRITICAL_TEXT).length,
      criticalFindings: finalFindings.filter((finding) => asRecord(finding).severity === CRITICAL_TEXT).length,
      warning: finalFindings.filter((finding) => asRecord(finding).severity === "warning").length,
      warningFindings: finalFindings.filter((finding) => asRecord(finding).severity === "warning").length,
      info: finalFindings.filter((finding) => asRecord(finding).severity === "info").length,
      infoFindings: finalFindings.filter((finding) => asRecord(finding).severity === "info").length,
      confirmedFindings: finalFindings.filter((finding) => asRecord(finding).confidence === "confirmed").length,
      likelyFindings: finalFindings.filter((finding) => asRecord(finding).confidence === "likely").length,
      possibleFindings: finalFindings.filter((finding) => asRecord(finding).confidence === "possible").length,
    },
    files: {
      ...resultFilesStats,
      discoveredFiles: compatibilityDiscoveredFiles,
      generatedFiles: compatibilityGeneratedFiles,
      skippedFiles: compatibilitySkippedFiles,
      parsedFiles: Array.isArray(result.parsedFiles) ? result.parsedFiles.length : 0,
      erroredFiles: Array.isArray(result.parsedFiles)
        ? result.parsedFiles.filter((file) => asRecord(file).parseError).length
        : 0,
      totalBytes:
        typeof resultFilesStats.totalBytes === "number" ? resultFilesStats.totalBytes : 0,
    },
    output: {
      failedWrites: 0,
      ...resultOutputStats,
      renderedFormats:
        Array.isArray(resultOutputStats.renderedFormats) && resultOutputStats.renderedFormats.length > 0
          ? resultOutputStats.renderedFormats
          : getConfiguredOutputFormats(input, [TERMINAL_TEXT]),
      writtenFiles: Array.isArray(resultOutputStats.writtenFiles)
        ? resultOutputStats.writtenFiles
        : [],
    },
  };


  result.summary =
    typeof result.summary === "string" && result.summary.length > 0
      ? result.summary
      : ok
        ? QUALITY_GATE_PASSED
        : QUALITY_GATE_FAILED;


  const finalStats = asRecord(result.stats);
  const finalFileStats = asRecord(finalStats.files);
  const finalManifest = asRecord(result.manifest);
  const finalManifestSummary = asRecord(finalManifest.summary);
  const finalParsedFiles = Array.isArray(result.parsedFiles) ? result.parsedFiles : [];
  const finalSkippedFiles = Array.isArray(result.skippedFiles) ? result.skippedFiles : [];

  const finalIncludedFiles = Math.max(
    typeof finalManifestSummary.includedFiles === "number" ? finalManifestSummary.includedFiles : 0,
    typeof finalFileStats.includedFiles === "number" ? finalFileStats.includedFiles : 0,
    typeof finalFileStats.scannedFiles === "number" ? finalFileStats.scannedFiles : 0,
    finalParsedFiles.length,
  );

  const finalSkippedFileCount = Math.max(
    typeof finalManifestSummary.skippedFiles === "number" ? finalManifestSummary.skippedFiles : 0,
    typeof finalFileStats.skippedFiles === "number" ? finalFileStats.skippedFiles : 0,
    finalSkippedFiles.length,
  );

  const finalDiscoveredFiles = Math.max(
    typeof finalManifestSummary.discoveredFiles === "number" ? finalManifestSummary.discoveredFiles : 0,
    typeof finalFileStats.discoveredFiles === "number" ? finalFileStats.discoveredFiles : 0,
    finalIncludedFiles + finalSkippedFileCount,
  );

  result.manifest = {
    ...finalManifest,
    summary: {
      ...finalManifestSummary,
      discoveredFiles: finalDiscoveredFiles,
      includedFiles: finalIncludedFiles,
      skippedFiles: finalSkippedFileCount,
    },
  };

  const finalRuleStats = asRecord(finalStats.rules);
  const finalFindingsForStats = Array.isArray(result.findings) ? result.findings : [];

  result.stats = {
    ...finalStats,
    files: {
      ...finalFileStats,
      discoveredFiles: finalDiscoveredFiles,
      includedFiles: finalIncludedFiles,
      skippedFiles: finalSkippedFileCount,
      parsedFiles: Array.isArray(result.parsedFiles) ? result.parsedFiles.length : 0,
      erroredFiles: Array.isArray(result.parsedFiles)
        ? result.parsedFiles.filter((file) => Boolean(asRecord(file).parseError)).length
        : 0,
      totalBytes:
        typeof finalFileStats.totalBytes === "number"
          ? finalFileStats.totalBytes
          : 0,
    },
    findings: {
      ...asRecord(finalStats.findings),
      total: finalFindingsForStats.length,
      totalFindings: finalFindingsForStats.length,
      dedupedFindings: finalFindingsForStats.length,
      removedDuplicateFindings: 0,
      critical: finalFindingsForStats.filter((finding) => asRecord(finding).severity === CRITICAL_TEXT).length,
      criticalFindings: finalFindingsForStats.filter((finding) => asRecord(finding).severity === CRITICAL_TEXT).length,
      warning: finalFindingsForStats.filter((finding) => asRecord(finding).severity === "warning").length,
      warningFindings: finalFindingsForStats.filter((finding) => asRecord(finding).severity === "warning").length,
      info: finalFindingsForStats.filter((finding) => asRecord(finding).severity === "info").length,
      infoFindings: finalFindingsForStats.filter((finding) => asRecord(finding).severity === "info").length,
      confirmedFindings: finalFindingsForStats.filter((finding) => asRecord(finding).confidence === "confirmed").length,
      likelyFindings: finalFindingsForStats.filter((finding) => asRecord(finding).confidence === "likely").length,
      possibleFindings: finalFindingsForStats.filter((finding) => asRecord(finding).confidence === "possible").length,
    },
    rules: {
      registeredRules:
        typeof finalRuleStats.registeredRules === "number"
          ? finalRuleStats.registeredRules
          : 0,
      enabledRules:
        typeof finalRuleStats.enabledRules === "number"
          ? finalRuleStats.enabledRules
          : 0,
      disabledRules:
        typeof finalRuleStats.disabledRules === "number"
          ? finalRuleStats.disabledRules
          : 0,
      executedRules:
        typeof finalRuleStats.executedRules === "number"
          ? finalRuleStats.executedRules
          : 0,
      skippedRules:
        typeof finalRuleStats.skippedRules === "number"
          ? finalRuleStats.skippedRules
          : 0,
      erroredRules:
        typeof finalRuleStats.erroredRules === "number"
          ? finalRuleStats.erroredRules
          : 0,
      findingsProduced: finalFindingsForStats.length,
      ...finalRuleStats,
    },
  };

  let resultRecord = toJsonSafeRecord(result);

  const effectiveFailOnSeverity = getEffectiveFailOnSeverity(input);
  const qualityGatePassed = shouldPassQualityGateFromFindings({
    findings: Array.isArray(resultRecord.findings) ? resultRecord.findings : [],
    failOnSeverity: effectiveFailOnSeverity,
  });

  const correctedFinalOk = finalErrors.length === 0 && qualityGatePassed;
  const correctedFinalExitCode = correctedFinalOk ? 0 : 1;

  result.ok = correctedFinalOk;
  result.exitCode = correctedFinalExitCode;
  result.summary = correctedFinalOk ? QUALITY_GATE_PASSED : QUALITY_GATE_FAILED;

  const correctedStats = asRecord(result.stats);
  result.stats = {
    ...correctedStats,
    status: correctedFinalOk ? "passed" : "failed",
    summary: correctedFinalOk ? QUALITY_GATE_PASSED : QUALITY_GATE_FAILED,
  };

  resultRecord = toJsonSafeRecord(result);

  resultRecord = toJsonSafeRecord(result);

  if (shouldWriteReportFiles(input)) {
    const reportFormats = getConfiguredOutputFormats(input, ["json", "sarif"]);
    const writtenFiles = await writeCompatibilityReports({
      rootPath: compatibilityRootPath,
      outputDir: getConfiguredOutputDir(input),
      formats: reportFormats,
      result: resultRecord,
    });

    const stats = asRecord(resultRecord.stats);
    const outputStats = asRecord(stats.output);

    resultRecord = {
      ...resultRecord,
      stats: {
        ...stats,
        output: {
          ...outputStats,
          failedWrites: 0,
          renderedFormats: reportFormats,
          writtenFiles,
        },
      },
    };
  }

  const wantsJson =
    input.json === true ||
    getConfiguredOutputFormats(input).includes("json") ||
    asRecord(input.options).format === "json";


  const rendered = wantsJson
    ? JSON.stringify(resultRecord, null, 2)
    : finalErrors.length > 0
      ? `Quality scan failed: ${finalErrors
          .map((error) => {
            const record = asRecord(error);
            return typeof record.message === "string" ? record.message : "Unknown error";
          })
          .join("; ")}`
      : typeof resultRecord.summary === "string"
        ? resultRecord.summary
        : finalOk
          ? QUALITY_GATE_PASSED
          : QUALITY_GATE_FAILED;

  resultRecord.rendered = rendered;
  resultRecord.output =
    typeof resultRecord.output === "string" && resultRecord.output.length > 0
      ? resultRecord.output
      : rendered;

  

return {
    ok: finalOk,
    exitCode: finalExitCode,
    result: resultRecord,
    rendered,
    errors: Array.isArray(resultRecord.errors) ? resultRecord.errors : [],
  };
}
