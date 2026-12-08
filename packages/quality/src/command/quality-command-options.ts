import type { QualityScanMode } from "../modes/quality-scan-mode.types";
const CRITICAL_TEXT_3 = "critical";

const CRITICAL_TEXT_2 = CRITICAL_TEXT_3;
const TERMINAL_TEXT = "terminal";

const CRITICAL_TEXT = CRITICAL_TEXT_2;
export type QualityOutputFormat = "terminal" | "json" | "summary" | "html" | "sarif";

export type QualitySeverityFilter = "all" | "critical" | "warning" | "info";

export type QualityFailOn = "none" | "critical" | "warning" | "info";

export type QualityCategoryFilter =
  | "all"
  | "structure"
  | "ui"
  | "state"
  | "api"
  | "typescript"
  | "codeQuality"
  | "performance"
  | "maintainability"
  | "testing"
  | "configuration"
  | "crossFile";

export type QualityCommandOptions = {
  mode?: QualityScanMode;
  outputFormat?: QualityOutputFormat;
  rootPath?: string;
  filePath?: string;
  category?: QualityCategoryFilter;
  severity?: QualitySeverityFilter;
  format?: QualityOutputFormat;
  outputPath?: string;
  configPath?: string;
  ci?: boolean;
  json?: boolean;
  summary?: boolean;
  criticalOnly?: boolean;
  warningOnly?: boolean;
  infoOnly?: boolean;
  failOn?: QualityFailOn;
  minScore?: number;
  createBaseline?: boolean;
  useBaseline?: boolean;
  baselinePath?: string;
  includeExperimental?: boolean;
  includeHeuristic?: boolean;
  showEvidence?: boolean;
  includeRaw?: boolean;
  includeRawFindings?: boolean;
  includeShadow?: boolean;
  includeShadowFindings?: boolean;
  agentJson?: boolean;
  color?: boolean;
  quiet?: boolean;
  debug?: boolean;
};

export type QualityCommandCompatibilityOptions = {
  rootDir: string;
  cwd: string;
  path: string;
  projectPath: string;
  targetPath: string;
  failOnSeverity: QualityFailOn;
};

export type NormalizedQualityCommandOptions = Required<
  Pick<
    QualityCommandOptions,
    | "category"
    | "severity"
    | "format"
    | "ci"
    | "json"
    | "summary"
    | "criticalOnly"
    | "warningOnly"
    | "infoOnly"
    | "failOn"
    | "createBaseline"
    | "useBaseline"
    | "includeExperimental"
    | "includeHeuristic"
    | "showEvidence"
    | "includeRaw"
    | "includeRawFindings"
    | "color"
    | "quiet"
    | "debug"
  >
> &
  Pick<
    QualityCommandOptions,
    "rootPath" | "filePath" | "outputPath" | "configPath" | "minScore" | "baselinePath"
  > &
  QualityCommandCompatibilityOptions;

export function normalizeQualityCommandOptions(
  options: QualityCommandOptions = {},
): NormalizedQualityCommandOptions {
  const severity = resolveSeverityFilter(options);
  const format = resolveOutputFormat(options);

  return {
    rootPath: options.rootPath,
    rootDir: options.rootPath ?? process.cwd(),
    cwd: options.rootPath ?? process.cwd(),
    path: options.rootPath ?? process.cwd(),
    projectPath: options.rootPath ?? process.cwd(),
    targetPath: options.rootPath ?? process.cwd(),
    failOnSeverity: normalizeQualityFailOn(options.failOn ?? (options.ci ? CRITICAL_TEXT : "none")),
    filePath: options.filePath,
    category: options.category ?? "all",
    severity,
    format,
    outputPath: options.outputPath,
    configPath: options.configPath,
    ci: options.ci ?? false,
    json: options.json ?? format === "json",
    summary: options.summary ?? format === "summary",
    criticalOnly: options.criticalOnly ?? severity === CRITICAL_TEXT,
    warningOnly: options.warningOnly ?? severity === "warning",
    infoOnly: options.infoOnly ?? severity === "info",
    failOn: options.failOn ?? (options.ci ? CRITICAL_TEXT : "none"),
    minScore: normalizeMinScore(options.minScore),
    createBaseline: options.createBaseline ?? false,
    useBaseline: options.useBaseline ?? false,
    baselinePath: options.baselinePath,
    includeExperimental: options.includeExperimental ?? false,
    includeHeuristic: options.includeHeuristic ?? true,
    showEvidence: options.showEvidence ?? true,
    includeRaw: options.includeRaw ?? false,
    includeRawFindings: options.includeRawFindings ?? options.includeRaw ?? false,
    color: options.ci === true ? false : options.color ?? !options.ci,
    quiet: options.quiet ?? false,
    debug: options.debug ?? false,
  };
}

export function resolveOutputFormat(
  options: QualityCommandOptions,
): QualityOutputFormat {
  if (options.json) {
    return "json";
  }

  if (options.summary) {
    return "summary";
  }

  return options.format ?? TERMINAL_TEXT;
}

export function resolveSeverityFilter(
  options: QualityCommandOptions,
): QualitySeverityFilter {
  const requestedFilters = [
    options.criticalOnly ? CRITICAL_TEXT : undefined,
    options.warningOnly ? "warning" : undefined,
    options.infoOnly ? "info" : undefined,
  ].filter(Boolean);

  if (requestedFilters.length > 1) {
    throw new Error(
      "Only one severity filter can be used at a time: critical, warning, or info.",
    );
  }

  if (requestedFilters.length === 1) {
    return requestedFilters[0] as QualitySeverityFilter;
  }

  return options.severity ?? "all";
}

export function shouldRunSingleFileScan(
  options: QualityCommandOptions,
): options is QualityCommandOptions & { filePath: string } {
  return typeof options.filePath === "string" && options.filePath.trim().length > 0;
}

export function shouldWriteReportFile(options: QualityCommandOptions): boolean {
  return typeof options.outputPath === "string" && options.outputPath.trim().length > 0;
}

export function isJsonLikeOutput(format: QualityOutputFormat | undefined): boolean {
  return format === "json" || format === "sarif";
}

export function isMachineReadableOutput(
  options: QualityCommandOptions,
): boolean {
  const format = resolveOutputFormat(options);

  return isJsonLikeOutput(format);
}

export function parseQualityCategoryFilter(
  value: unknown,
): QualityCategoryFilter | undefined {
  if (typeof value !== "string") {
    return undefined;
  }

  const normalized = value.trim();

  if (isQualityCategoryFilter(normalized)) {
    return normalized;
  }

  return undefined;
}

export function parseQualityOutputFormat(
  value: unknown,
): QualityOutputFormat | undefined {
  if (typeof value !== "string") {
    return undefined;
  }

  const normalized = value.trim();

  if (isQualityOutputFormat(normalized)) {
    return normalized;
  }

  return undefined;
}

export function parseQualityFailOn(value: unknown): QualityFailOn | undefined {
  if (typeof value !== "string") {
    return undefined;
  }

  const normalized = value.trim();

  if (isQualityFailOn(normalized)) {
    return normalized;
  }

  return undefined;
}

export function parseQualitySeverityFilter(
  value: unknown,
): QualitySeverityFilter | undefined {
  if (typeof value !== "string") {
    return undefined;
  }

  const normalized = value.trim();

  if (isQualitySeverityFilter(normalized)) {
    return normalized;
  }

  return undefined;
}

export function isQualityCategoryFilter(
  value: string,
): value is QualityCategoryFilter {
  return [
    "all",
    "structure",
    "ui",
    "state",
    "api",
    "typescript",
    "codeQuality",
    "performance",
    "maintainability",
    "testing",
    "configuration",
    "crossFile",
  ].includes(value);
}

export function isQualityOutputFormat(value: string): value is QualityOutputFormat {
  return [TERMINAL_TEXT, "json", "summary", "html", "sarif"].includes(value);
}

export function isQualitySeverityFilter(
  value: string,
): value is QualitySeverityFilter {
  return ["all", CRITICAL_TEXT, "warning", "info"].includes(value);
}

export function isQualityFailOn(value: string): value is QualityFailOn {
  return ["none", CRITICAL_TEXT, "warning", "info"].includes(value);
}

export function normalizeMinScore(value: number | undefined): number | undefined {
  if (value === undefined) {
    return undefined;
  }

  if (!Number.isFinite(value)) {
    throw new Error("--min-score must be a number between 0 and 100.");
  }

  const rounded = Math.round(value);

  if (rounded < 0 || rounded > 100) {
    throw new Error("--min-score must be between 0 and 100.");
  }

  return rounded;
}

export function shouldFailQualityCommand(input: {
  report: {
    summary: {
      overallScore: number;
      criticalCount: number;
      warningCount: number;
      infoCount: number;
      totalFindings: number;
    };
  };
  failOn?: QualityFailOn | string;
  failOnSeverity?: QualityFailOn | string;
  minScore?: number;
}): boolean {
  const summary = input.report.summary;
  const minScore = normalizeMinScore(input.minScore);

  if (typeof minScore === "number") {
    return summary.overallScore < minScore;
  }

  const failOn =
    parseQualityFailOn(input.failOn) ??
    parseQualityFailOn(input.failOnSeverity) ??
    CRITICAL_TEXT;

  switch (failOn) {
    case "none":
      return false;
    case "info":
      return summary.totalFindings > 0;
    case "warning":
      return summary.warningCount > 0 || summary.criticalCount > 0;
    case CRITICAL_TEXT:
      return summary.criticalCount > 0;
  }
}

export function getDefaultQualityCommandOptions(): NormalizedQualityCommandOptions {
  return normalizeQualityCommandOptions({});
}


function normalizeQualityFailOn(value: unknown): QualityFailOn {
  if (value === "none") return "none";
  if (value === "info") return "info";
  if (value === "warning") return "warning";
  if (value === CRITICAL_TEXT) return CRITICAL_TEXT;
  return CRITICAL_TEXT;
}

export function createQualityCommandOptions(
  input: Record<string, unknown> = {},
): NormalizedQualityCommandOptions {
  const defaults = getDefaultQualityCommandOptions();
  const defaultsRecord = defaults as Record<string, unknown>;

  const nestedOptions =
    input.options && typeof input.options === "object"
      ? (input.options as Record<string, unknown>)
      : {};

  const rootPath =
    typeof input.rootPath === "string"
      ? input.rootPath
      : typeof nestedOptions.rootPath === "string"
        ? nestedOptions.rootPath
        : typeof input.rootDir === "string"
          ? input.rootDir
          : typeof input.cwd === "string"
            ? input.cwd
            : typeof input.path === "string"
              ? input.path
              : typeof defaultsRecord.rootPath === "string"
                ? defaultsRecord.rootPath
                : process.cwd();

  const failOnSeverity = normalizeQualityFailOn(
    input.failOnSeverity ??
      input.failOn ??
      nestedOptions.failOnSeverity ??
      nestedOptions.failOn ??
      defaultsRecord.failOnSeverity ??
      defaultsRecord.failOn ??
      CRITICAL_TEXT,
  );

  return {
    ...defaults,
    ...nestedOptions,
    ...input,

    rootPath,
    rootDir: rootPath,
    cwd: rootPath,
    path: rootPath,
    projectPath: rootPath,
    targetPath: rootPath,

    failOnSeverity,
    failOn: normalizeQualityFailOn(
      input.failOn ?? nestedOptions.failOn ?? failOnSeverity,
    ),
  };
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
