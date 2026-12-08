import type { FileManifest } from "../discovery/file-manifest.types";
import type { ParsedFileResult } from "../parser/parser-result.types";
import type { ProjectProfile } from "../profiler/project-profile.types";
import type { FileContext } from "./file-context";
import {
  createScanStats,
  type ScanStats,
  type ScanStatsStatus,
} from "./scan-stats";
import { isCiEnvironment, isTestEnvironment } from "../config/quality-environment";

const THRESHOLD_16 = 16;
const THRESHOLD_33 = 33;
const THRESHOLD_36 = 36;
const THRESHOLD_1024 = 1024;
const THRESHOLD_5381 = 5381;

export type QualityScanMode =
  | "full"
  | "changed-files"
  | "baseline"
  | "ci"
  | "quick";

export type QualityScanRuntime =
  | "local"
  | "ci"
  | "test"
  | "unknown";

export type QualityScanTarget = {
  rootPath: string;
  includePatterns: string[];
  excludePatterns: string[];
  changedFiles: string[];
};

export type QualityScanEnvironment = {
  runtime: QualityScanRuntime;
  cwd: string;
  nodeEnv?: string;
  packageManager?: string;
  isCi: boolean;
  gitBranch?: string;
  gitCommit?: string;
};

export type QualityScanConfigSnapshot = {
  recommendations?: {
    maxItems?: number;
  };
  configPath?: string;
  ignorePath?: string;
  failOnSeverity?: "critical" | "warning" | "info" | "none";
  includeGenerated?: boolean;
  includeTests?: boolean;
  maxFileSizeBytes?: number;
  enabledRules: string[];
  disabledRules: string[];
  outputFormats: string[];
};

export type QualityScanContext = {
  id: string;
  mode: QualityScanMode;
  target: QualityScanTarget;
  environment: QualityScanEnvironment;
  config: QualityScanConfigSnapshot;
  manifest?: FileManifest;
  files: FileContext[];
  parsedFiles: ParsedFileResult[];
  profile?: ProjectProfile;
  stats: ScanStats;
  warnings: string[];
  errors: string[];
  metadata: Record<string, unknown>;
};

export type CreateQualityScanContextInput = {
  id?: string;
  mode?: QualityScanMode;
  rootPath?: string;
  includePatterns?: string[];
  excludePatterns?: string[];
  changedFiles?: string[];
  runtime?: QualityScanRuntime;
  cwd?: string;
  nodeEnv?: string;
  packageManager?: string;
  isCi?: boolean;
  gitBranch?: string;
  gitCommit?: string;
  config?: Partial<QualityScanConfigSnapshot>;
  manifest?: FileManifest;
  files?: FileContext[];
  parsedFiles?: ParsedFileResult[];
  profile?: ProjectProfile;
  stats?: ScanStats;
  warnings?: string[];
  errors?: string[];
  metadata?: Record<string, unknown>;
};

export type UpdateQualityScanContextInput = Partial<
  Omit<
    QualityScanContext,
    | "target"
    | "environment"
    | "config"
    | "files"
    | "parsedFiles"
    | "warnings"
    | "errors"
    | "metadata"
  >
> & {
  target?: Partial<QualityScanTarget>;
  environment?: Partial<QualityScanEnvironment>;
  config?: Partial<QualityScanConfigSnapshot>;
  files?: FileContext[];
  parsedFiles?: ParsedFileResult[];
  warnings?: string[];
  errors?: string[];
  metadata?: Record<string, unknown>;
};

export type QualityScanContextSummary = {
  id: string;
  mode: QualityScanMode;
  rootPath: string;
  status: ScanStatsStatus;
  fileCount: number;
  parsedFileCount: number;
  warningCount: number;
  errorCount: number;
  runtime: QualityScanRuntime;
  isCi: boolean;
};

export function createQualityScanContext(
  input: CreateQualityScanContextInput = {},
): QualityScanContext {
  const rootPath = normalizePath(input.rootPath ?? input.cwd ?? ".");
  const id = input.id ?? createScanContextId(rootPath);

  return {
    id,
    mode: input.mode ?? "full",
    target: {
      rootPath,
      includePatterns: normalizeStringArray(input.includePatterns ?? []),
      excludePatterns: normalizeStringArray(input.excludePatterns ?? []),
      changedFiles: normalizePathArray(input.changedFiles ?? []),
    },
    environment: {
      runtime: input.runtime ?? inferRuntime(input.isCi),
      cwd: normalizePath(input.cwd ?? rootPath),
      nodeEnv: normalizeOptionalText(input.nodeEnv),
      packageManager: normalizeOptionalText(input.packageManager),
      isCi: input.isCi ?? isCiEnvironment(),
      gitBranch: normalizeOptionalText(input.gitBranch),
      gitCommit: normalizeOptionalText(input.gitCommit),
    },
    config: createQualityScanConfigSnapshot(input.config),
    manifest: input.manifest,
    files: input.files ?? [],
    parsedFiles: input.parsedFiles ?? [],
    profile: input.profile,
    stats:
      input.stats ??
      createScanStats({
        rootPath,
      }),
    warnings: normalizeStringArray(input.warnings ?? []),
    errors: normalizeStringArray(input.errors ?? []),
    metadata: input.metadata ?? {},
  };
}

export function createQualityScanConfigSnapshot(
  input: Partial<QualityScanConfigSnapshot> = {},
): QualityScanConfigSnapshot {
  return {
    configPath: normalizeOptionalPath(input.configPath),
    ignorePath: normalizeOptionalPath(input.ignorePath),
    failOnSeverity: input.failOnSeverity ?? "critical",
    includeGenerated: input.includeGenerated ?? false,
    includeTests: input.includeTests ?? true,
    maxFileSizeBytes: input.maxFileSizeBytes ?? THRESHOLD_1024 * THRESHOLD_1024,
    enabledRules: normalizeStringArray(input.enabledRules ?? []),
    disabledRules: normalizeStringArray(input.disabledRules ?? []),
    outputFormats: normalizeStringArray(input.outputFormats ?? ["terminal"]),
  };
}

export function updateQualityScanContext(
  context: QualityScanContext,
  input: UpdateQualityScanContextInput,
): QualityScanContext {
  return {
    ...context,
    ...input,
    target: {
      ...context.target,
      ...(input.target ?? {}),
      rootPath: input.target?.rootPath
        ? normalizePath(input.target.rootPath)
        : context.target.rootPath,
      includePatterns: input.target?.includePatterns
        ? normalizeStringArray(input.target.includePatterns)
        : context.target.includePatterns,
      excludePatterns: input.target?.excludePatterns
        ? normalizeStringArray(input.target.excludePatterns)
        : context.target.excludePatterns,
      changedFiles: input.target?.changedFiles
        ? normalizePathArray(input.target.changedFiles)
        : context.target.changedFiles,
    },
    environment: {
      ...context.environment,
      ...(input.environment ?? {}),
      cwd: input.environment?.cwd
        ? normalizePath(input.environment.cwd)
        : context.environment.cwd,
      nodeEnv:
        input.environment?.nodeEnv !== undefined
          ? normalizeOptionalText(input.environment.nodeEnv)
          : context.environment.nodeEnv,
      packageManager:
        input.environment?.packageManager !== undefined
          ? normalizeOptionalText(input.environment.packageManager)
          : context.environment.packageManager,
      gitBranch:
        input.environment?.gitBranch !== undefined
          ? normalizeOptionalText(input.environment.gitBranch)
          : context.environment.gitBranch,
      gitCommit:
        input.environment?.gitCommit !== undefined
          ? normalizeOptionalText(input.environment.gitCommit)
          : context.environment.gitCommit,
    },
    config: {
      ...context.config,
      ...(input.config ?? {}),
      configPath:
        input.config?.configPath !== undefined
          ? normalizeOptionalPath(input.config.configPath)
          : context.config.configPath,
      ignorePath:
        input.config?.ignorePath !== undefined
          ? normalizeOptionalPath(input.config.ignorePath)
          : context.config.ignorePath,
      enabledRules: input.config?.enabledRules
        ? normalizeStringArray(input.config.enabledRules)
        : context.config.enabledRules,
      disabledRules: input.config?.disabledRules
        ? normalizeStringArray(input.config.disabledRules)
        : context.config.disabledRules,
      outputFormats: input.config?.outputFormats
        ? normalizeStringArray(input.config.outputFormats)
        : context.config.outputFormats,
    },
    files: input.files ?? context.files,
    parsedFiles: input.parsedFiles ?? context.parsedFiles,
    warnings: mergeStringArrays([
      ...context.warnings,
      ...(input.warnings ?? []),
    ]),
    errors: mergeStringArrays([
      ...context.errors,
      ...(input.errors ?? []),
    ]),
    metadata: {
      ...context.metadata,
      ...(input.metadata ?? {}),
    },
  };
}

export function withQualityScanFiles(
  context: QualityScanContext,
  files: FileContext[],
): QualityScanContext {
  return updateQualityScanContext(context, {
    files,
  });
}

export function withQualityScanParsedFiles(
  context: QualityScanContext,
  parsedFiles: ParsedFileResult[],
): QualityScanContext {
  return updateQualityScanContext(context, {
    parsedFiles,
  });
}

export function withQualityScanManifest(
  context: QualityScanContext,
  manifest: FileManifest,
): QualityScanContext {
  return updateQualityScanContext(context, {
    manifest,
  });
}

export function withQualityScanProfile(
  context: QualityScanContext,
  profile: ProjectProfile,
): QualityScanContext {
  return updateQualityScanContext(context, {
    profile,
  });
}

export function withQualityScanStats(
  context: QualityScanContext,
  stats: ScanStats,
): QualityScanContext {
  return updateQualityScanContext(context, {
    stats,
  });
}

export function addQualityScanWarning(
  context: QualityScanContext,
  warning: string,
): QualityScanContext {
  return updateQualityScanContext(context, {
    warnings: [warning],
  });
}

export function addQualityScanError(
  context: QualityScanContext,
  error: string,
): QualityScanContext {
  return updateQualityScanContext(context, {
    errors: [error],
  });
}

export function summarizeQualityScanContext(
  context: QualityScanContext,
): QualityScanContextSummary {
  return {
    id: context.id,
    mode: context.mode,
    rootPath: context.target.rootPath,
    status: context.stats.status,
    fileCount: context.files.length,
    parsedFileCount: context.parsedFiles.length,
    warningCount: context.warnings.length,
    errorCount: context.errors.length,
    runtime: context.environment.runtime,
    isCi: context.environment.isCi,
  };
}

export function getQualityScanRootPath(context: QualityScanContext): string {
  return context.target.rootPath;
}

export function getQualityScanFileByPath(
  context: QualityScanContext,
  filePath: string,
): FileContext | undefined {
  const normalizedPath = normalizePath(filePath);

  return context.files.find(
    (file) => normalizePath(file.filePath) === normalizedPath,
  );
}

export function getQualityScanParsedFileByPath(
  context: QualityScanContext,
  filePath: string,
): ParsedFileResult | undefined {
  const normalizedPath = normalizePath(filePath);

  return context.parsedFiles.find(
    (file) => normalizePath(file.filePath) === normalizedPath,
  );
}

export function getQualityScanSourceByPath(
  context: QualityScanContext,
  filePath: string,
): string | undefined {
  const file = getQualityScanFileByPath(context, filePath);

  return file?.source ?? file?.content;
}

export function getQualityScanFilesByExtension(
  context: QualityScanContext,
  extension: string,
): FileContext[] {
  const normalizedExtension = normalizeExtension(extension);

  return context.files.filter((file) =>
    normalizePath(file.filePath).endsWith(normalizedExtension),
  );
}

export function getQualityScanFilesByRole(
  context: QualityScanContext,
  role: string,
): FileContext[] {
  return context.files.filter((file) => getFileRoles(file).includes(role));
}

export function hasQualityScanErrors(context: QualityScanContext): boolean {
  return context.errors.length > 0 || context.stats.status === "failed";
}

export function hasQualityScanWarnings(context: QualityScanContext): boolean {
  return context.warnings.length > 0;
}

export function isQualityScanCi(context: QualityScanContext): boolean {
  return context.environment.isCi || context.mode === "ci";
}

export function isQualityRuleEnabled(
  context: QualityScanContext,
  ruleId: string,
): boolean {
  const normalizedRuleId = ruleId.trim();

  if (!normalizedRuleId) {
    return false;
  }

  if (context.config.disabledRules.includes(normalizedRuleId)) {
    return false;
  }

  if (context.config.enabledRules.length === 0) {
    return true;
  }

  return context.config.enabledRules.includes(normalizedRuleId);
}

export function createScanContextId(rootPath: string): string {
  const normalizedRoot = normalizePath(rootPath || ".");
  const timestamp = Date.now().toString(THRESHOLD_36);
  const hash = stableHash(normalizedRoot);

  return `quality-${timestamp}-${hash}`;
}

function inferRuntime(isCi: boolean | undefined): QualityScanRuntime {
  if (isCi ?? isCiEnvironment()) {
    return "ci";
  }

  if (isTestEnvironment()) {
    return "test";
  }

  return "local";
}

function getFileRoles(file: FileContext): string[] {
  const candidate = file as unknown as {
    role?: string;
    roles?: string[];
    classification?: {
      role?: string;
      roles?: string[];
    };
  };

  return [
    candidate.role,
    ...(candidate.roles ?? []),
    candidate.classification?.role,
    ...(candidate.classification?.roles ?? []),
  ].filter((role): role is string => typeof role === "string" && role.length > 0);
}

function normalizeExtension(extension: string): string {
  const normalized = extension.trim().toLowerCase();

  if (!normalized) {
    return "";
  }

  return normalized.startsWith(".") ? normalized : `.${normalized}`;
}

function normalizeOptionalPath(value: unknown): string | undefined {
  if (typeof value !== "string") {
    return undefined;
  }

  const normalized = normalizePath(value);

  return normalized ? normalized : undefined;
}

function normalizeOptionalText(value: unknown): string | undefined {
  if (typeof value !== "string") {
    return undefined;
  }

  const normalized = value.replace(/\s+/g, " ").trim();

  return normalized ? normalized : undefined;
}

function normalizeStringArray(values: string[]): string[] {
  return mergeStringArrays(values);
}

function normalizePathArray(values: string[]): string[] {
  return mergeStringArrays(values.map(normalizePath));
}

function mergeStringArrays(values: string[]): string[] {
  return [...new Set(values.map((value) => value.trim()).filter(Boolean))].sort(
    (left, right) => left.localeCompare(right),
  );
}

function normalizePath(filePath: string): string {
  return filePath
    .replace(/\\/g, "/")
    .replace(/\/+/g, "/")
    .replace(/^\.\//, "")
    .trim();
}

function stableHash(value: string): string {
  let hash = THRESHOLD_5381;

  for (let index = 0; index < value.length; index += 1) {
    hash = (hash * THRESHOLD_33) ^ value.charCodeAt(index);
  }

  return (hash >>> 0).toString(THRESHOLD_16).padStart(8, "0");
}
