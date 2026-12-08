import type { QualityScanMode } from "../../modes/quality-scan-mode.types";
const FAILONSEVERITY_TEXT = "failOnSeverity";
const THRESHOLD_92 = 92;
const THRESHOLD_1024 = 1024;

const CRITICAL_TEXT = "critical";
const TERMINAL_TEXT = "terminal";
export type QualitySeverity = "critical" | "warning" | "info" | "none";
export type QualityOutputFormat = "terminal" | "json" | "sarif" | "markdown";

export type QualityCommandOptions = {
  mode?: QualityScanMode;
  rootPath: string;
  configPath?: string;
  include: string[];
  exclude: string[];
  includeTests: boolean;
  includeGenerated: boolean;
  maxFileSizeBytes: number;
  failOnSeverity: QualitySeverity;
  outputFormats: QualityOutputFormat[];
  writeToFile: boolean;
  outputDir?: string;
  prettyJson: boolean;
  baseline: boolean;
  compareBaseline: boolean;
  baselinePath?: string;
  quiet: boolean;
  verbose: boolean;
};

export const DEFAULT_QUALITY_COMMAND_OPTIONS: QualityCommandOptions = {
  rootPath: ".",
  include: [],
  exclude: [],
  includeTests: true,
  includeGenerated: false,
  maxFileSizeBytes: THRESHOLD_1024 * THRESHOLD_1024,
  failOnSeverity: CRITICAL_TEXT,
  outputFormats: [TERMINAL_TEXT],
  writeToFile: false,
  prettyJson: true,
  baseline: false,
  compareBaseline: false,
  quiet: false,
  verbose: false,
};

const VALID_SEVERITIES: QualitySeverity[] = [CRITICAL_TEXT, "warning", "info", "none"];

const VALID_SCAN_MODES: QualityScanMode[] = ["quick", "standard", "deep"];

function isQualityScanMode(value: string): value is QualityScanMode {
  return VALID_SCAN_MODES.includes(value as QualityScanMode);
}

const VALID_OUTPUT_FORMATS: QualityOutputFormat[] = [
  TERMINAL_TEXT,
  "json",
  "sarif",
  "markdown",
];

function hasOwn(value: object, key: string): boolean {
  return Object.prototype.hasOwnProperty.call(value, key);
}

function normalizePath(value: unknown, fallback = ""): string {
  const raw = String(value ?? fallback)
    .trim()
    .split(String.fromCharCode(THRESHOLD_92))
    .join("/");

  if (raw === "./procli/quality") {
    return ".procli/quality";
  }

  if (raw.startsWith("./procli/quality/")) {
    return `.procli/quality/${raw.slice("./procli/quality/".length)}`;
  }

  if (raw === "procli/quality") {
    return ".procli/quality";
  }

  if (raw.startsWith("procli/quality/")) {
    return `.procli/quality/${raw.slice("procli/quality/".length)}`;
  }

  if (raw.startsWith("./")) {
    return raw.slice(2);
  }

  return raw;
}

function normalizeMaybePath(value: unknown): string | undefined {
  if (value === undefined || value === null) return undefined;

  const normalized = normalizePath(value);
  return normalized.length > 0 ? normalized : undefined;
}

function normalizePositiveNumber(value: unknown, fallback: number): number {
  if (typeof value === "number" && Number.isFinite(value)) {
    return Math.max(0, value);
  }

  if (typeof value === "string" && value.trim()) {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? Math.max(0, parsed) : fallback;
  }

  return fallback;
}

function splitCommaList(value: string): string[] {
  const result: string[] = [];
  let current = "";
  let braceDepth = 0;

  for (const char of value) {
    if (char === "{") braceDepth += 1;
    if (char === "}") braceDepth = Math.max(0, braceDepth - 1);

    if (char === "," && braceDepth === 0) {
      if (current.trim()) result.push(current.trim());
      current = "";
      continue;
    }

    current += char;
  }

  if (current.trim()) result.push(current.trim());
  return result;
}

function collectListValues(value: unknown): string[] {
  if (Array.isArray(value)) {
    return value.flatMap((item) => collectListValues(item));
  }

  if (typeof value === "string") {
    return splitCommaList(value);
  }

  if (value === undefined || value === null) {
    return [];
  }

  return [String(value)];
}

function normalizeStringList(value: unknown): string[] {
  const seen = new Set<string>();
  const result: string[] = [];

  for (const item of collectListValues(value)) {
    const normalized = normalizePath(item);
    if (!normalized || seen.has(normalized)) continue;

    seen.add(normalized);
    result.push(normalized);
  }

  return result;
}

export function normalizeQualitySeverity(value: unknown): QualitySeverity {
  const normalized = String(value ?? "").trim().toLowerCase();

  return VALID_SEVERITIES.includes(normalized as QualitySeverity)
    ? (normalized as QualitySeverity)
    : CRITICAL_TEXT;
}

export function normalizeQualityOutputFormat(
  value: unknown,
): QualityOutputFormat | undefined {
  const normalized = String(value ?? "").trim().toLowerCase();

  return VALID_OUTPUT_FORMATS.includes(normalized as QualityOutputFormat)
    ? (normalized as QualityOutputFormat)
    : undefined;
}

export function normalizeQualityOutputFormats(value: unknown): QualityOutputFormat[] {
  const seen = new Set<QualityOutputFormat>();
  const result: QualityOutputFormat[] = [];

  for (const item of collectListValues(value)) {
    const normalized = normalizeQualityOutputFormat(item);
    if (!normalized || seen.has(normalized)) continue;

    seen.add(normalized);
    result.push(normalized);
  }

  return result.length > 0 ? result : [TERMINAL_TEXT];
}

function normalizePartialOptions(
  input: Partial<QualityCommandOptions> = {},
): Partial<QualityCommandOptions> {
  const normalized: Partial<QualityCommandOptions> = {};

  if (hasOwn(input, "rootPath")) normalized.rootPath = normalizePath(input.rootPath, ".");
  if (hasOwn(input, "configPath")) normalized.configPath = normalizeMaybePath(input.configPath);
  if (hasOwn(input, "include")) normalized.include = normalizeStringList(input.include);
  if (hasOwn(input, "exclude")) normalized.exclude = normalizeStringList(input.exclude);
  if (hasOwn(input, "includeTests")) normalized.includeTests = input.includeTests === true;
  if (hasOwn(input, "includeGenerated")) normalized.includeGenerated = input.includeGenerated === true;

  if (hasOwn(input, "maxFileSizeBytes")) {
    normalized.maxFileSizeBytes = normalizePositiveNumber(input.maxFileSizeBytes, 0);
  }

  if (hasOwn(input, FAILONSEVERITY_TEXT)) {
    normalized.failOnSeverity = normalizeQualitySeverity(input.failOnSeverity);
  }

  if (hasOwn(input, "outputFormats")) {
    normalized.outputFormats = normalizeQualityOutputFormats(input.outputFormats);
  }

  if (hasOwn(input, "writeToFile")) normalized.writeToFile = input.writeToFile === true;
  if (hasOwn(input, "outputDir")) normalized.outputDir = normalizeMaybePath(input.outputDir);
  if (hasOwn(input, "prettyJson")) normalized.prettyJson = input.prettyJson === true;
  if (hasOwn(input, "baseline")) normalized.baseline = input.baseline === true;
  if (hasOwn(input, "compareBaseline")) normalized.compareBaseline = input.compareBaseline === true;
  if (hasOwn(input, "baselinePath")) normalized.baselinePath = normalizeMaybePath(input.baselinePath);
  if (hasOwn(input, "quiet")) normalized.quiet = input.quiet === true;
  if (hasOwn(input, "verbose")) normalized.verbose = input.verbose === true;

  return normalized;
}

export function createQualityCommandOptions(
  input: Partial<QualityCommandOptions> = {},
): QualityCommandOptions {
  return {
    ...DEFAULT_QUALITY_COMMAND_OPTIONS,
    ...normalizePartialOptions(input),
  };
}

export function normalizeQualityCommandOptions(
  input: Partial<QualityCommandOptions> = {},
): QualityCommandOptions {
  return createQualityCommandOptions(input);
}

export function mergeQualityCommandOptions(
  base: Partial<QualityCommandOptions> = {},
  overrides: Partial<QualityCommandOptions> = {},
): QualityCommandOptions {
  return createQualityCommandOptions({
    ...createQualityCommandOptions(base),
    ...normalizePartialOptions(overrides),
  });
}

export function resolveQualityCommandOptions(input: {
  defaults?: Partial<QualityCommandOptions>;
  config?: Partial<QualityCommandOptions>;
  cli?: Partial<QualityCommandOptions>;
} = {}): QualityCommandOptions {
  return createQualityCommandOptions({
    ...DEFAULT_QUALITY_COMMAND_OPTIONS,
    ...normalizePartialOptions(input.defaults),
    ...normalizePartialOptions(input.config),
    ...normalizePartialOptions(input.cli),
  });
}

export function parseQualityCommandArgs(args: string[] = []): Partial<QualityCommandOptions> {
  const options: Partial<QualityCommandOptions> = {};
  const include: string[] = [];
  const exclude: string[] = [];
  const outputFormats: string[] = [];

  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index];

    const nextValue = (): string | undefined => {
      const next = args[index + 1];
      if (!next || next.startsWith("--")) return undefined;
      index += 1;
      return next;
    };

    if (arg === "--root" || arg === "--root-path") {
      options.rootPath = nextValue();
      continue;
    }

    if (arg === "--config" || arg === "--config-path") {
      options.configPath = nextValue();
      continue;
    }
    if (arg === "--mode" || arg === "--scan-mode") {
      const value = nextValue();
      if (value && isQualityScanMode(value)) {
        options.mode = value;
      }
      continue;
    }


    if (arg === "--include") {
      include.push(...collectListValues(nextValue()));
      continue;
    }

    if (arg === "--exclude") {
      exclude.push(...collectListValues(nextValue()));
      continue;
    }

    if (
      arg === "--severity" ||
      arg === "--fail-on" ||
      arg === "--fail-on-severity" ||
      arg === "--failOnSeverity"
    ) {
      options.failOnSeverity = normalizeQualitySeverity(nextValue());
      continue;
    }

    if (arg === "--format" || arg === "--output-format" || arg === "--output") {
      outputFormats.push(...collectListValues(nextValue()));
      continue;
    }

    if (arg === "--output-dir" || arg === "--outputDir") {
      options.outputDir = nextValue();
      options.writeToFile = true;
      continue;
    }

    if (arg === "--baseline-path" || arg === "--baselinePath") {
      options.baselinePath = nextValue();
      continue;
    }

    if (arg === "--max-file-size" || arg === "--max-file-size-bytes") {
      options.maxFileSizeBytes = normalizePositiveNumber(nextValue(), 0);
      continue;
    }

    if (arg === "--include-tests" || arg === "--tests") options.includeTests = true;
    if (arg === "--no-include-tests" || arg === "--no-tests") options.includeTests = false;

    if (arg === "--include-generated" || arg === "--generated") options.includeGenerated = true;
    if (arg === "--no-include-generated" || arg === "--no-generated") {
      options.includeGenerated = false;
    }

    if (arg === "--write" || arg === "--write-to-file") options.writeToFile = true;
    if (arg === "--no-write" || arg === "--no-write-to-file") options.writeToFile = false;

    if (arg === "--pretty-json") options.prettyJson = true;
    if (arg === "--no-pretty-json") options.prettyJson = false;

    if (arg === "--baseline") options.baseline = true;
    if (arg === "--compare-baseline") options.compareBaseline = true;
    if (arg === "--quiet") options.quiet = true;
    if (arg === "--verbose") options.verbose = true;
  }

  if (include.length > 0) options.include = include;
  if (exclude.length > 0) options.exclude = exclude;
  if (outputFormats.length > 0) options.outputFormats = outputFormats as QualityOutputFormat[];

  return normalizePartialOptions(options);
}

export function validateQualityCommandOptions(
  input: Partial<QualityCommandOptions> = {},
): { ok: boolean; errors: string[]; warnings: string[] } {
  const errors: string[] = [];
  const warnings: string[] = [];

  const rootPath = hasOwn(input, "rootPath")
    ? normalizePath(input.rootPath)
    : DEFAULT_QUALITY_COMMAND_OPTIONS.rootPath;

  if (!rootPath) errors.push("rootPath is required.");

  if (
    hasOwn(input, FAILONSEVERITY_TEXT) &&
    !VALID_SEVERITIES.includes(String(input.failOnSeverity).trim().toLowerCase() as QualitySeverity)
  ) {
    errors.push("Invalid failOnSeverity value.");
  }

  if (hasOwn(input, "outputFormats")) {
    for (const format of collectListValues(input.outputFormats)) {
      if (!normalizeQualityOutputFormat(format)) {
        errors.push(`Invalid output format: ${format}`);
      }
    }
  }

  if (input.writeToFile === true && !normalizeMaybePath(input.outputDir)) {
    errors.push("outputDir is required when writeToFile is enabled.");
  }

  if (input.quiet === true && input.verbose === true) {
    warnings.push("quiet and verbose are both enabled.");
  }

  return {
    ok: errors.length === 0,
    errors,
    warnings,
  };
}

export function shouldFailQualityCommand(input: {
  findings?: Array<{ severity?: string }>;
  failOnSeverity?: QualitySeverity;
} = {}): boolean {
  const findings = Array.isArray(input.findings) ? input.findings : [];
  const threshold = normalizeQualitySeverity(input.failOnSeverity);

  if (threshold === "none") return false;

  return findings.some((finding) => {
    if (threshold === CRITICAL_TEXT) return finding.severity === CRITICAL_TEXT;
    if (threshold === "warning") {
      return finding.severity === CRITICAL_TEXT || finding.severity === "warning";
    }

    return (
      finding.severity === CRITICAL_TEXT ||
      finding.severity === "warning" ||
      finding.severity === "info"
    );
  });
}

export type QualityCommandRunContext = {
  commandName: "procli quality";
  cwd: string;
  startedAt: string;
  options: QualityCommandOptions;
};

export type QualityCommandOptionSummary = {
  rootPath: string;
  includePatternCount: number;
  excludePatternCount: number;
  outputFormatCount: number;
  writesFiles: boolean;
  includesTests: boolean;
  includesGenerated: boolean;
  failOnSeverity: QualityCommandOptions["failOnSeverity"];
  usesBaseline: boolean;
  comparesBaseline: boolean;
  isVerbose: boolean;
  isQuiet: boolean;
};

export function createQualityCommandRunContext(input: {
  cwd?: string;
  startedAt?: string;
  options?: Partial<QualityCommandOptions>;
} = {}): QualityCommandRunContext {
  return {
    commandName: "procli quality",
    cwd: normalizePath(input.cwd, ".") || ".",
    startedAt: input.startedAt ?? new Date().toISOString(),
    options: createQualityCommandOptions(input.options),
  };
}

export function getQualityCommandOptionSummary(
  input: Partial<QualityCommandOptions> = {},
): QualityCommandOptionSummary {
  const options = createQualityCommandOptions(input);

  return {
    rootPath: options.rootPath,
    includePatternCount: options.include.length,
    excludePatternCount: options.exclude.length,
    outputFormatCount: options.outputFormats.length,
    writesFiles: options.writeToFile,
    includesTests: options.includeTests,
    includesGenerated: options.includeGenerated,
    failOnSeverity: options.failOnSeverity,
    usesBaseline: options.baseline,
    comparesBaseline: options.compareBaseline,
    isVerbose: options.verbose,
    isQuiet: options.quiet,
  };
}

export function isQualityCommandOptionEnabled(
  options: Partial<QualityCommandOptions>,
  key: keyof QualityCommandOptions,
): boolean {
  return options[key] === true;
}


function normalizeScanMode(value: unknown): QualityScanMode | undefined {
  const normalized = String(value ?? "").trim().toLowerCase();

  if (
    normalized === "quick" ||
    normalized === "standard" ||
    normalized === "deep"
  ) {
    return normalized;
  }

  return undefined;
}
