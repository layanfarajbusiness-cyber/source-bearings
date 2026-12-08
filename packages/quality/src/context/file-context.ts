import {
  createFileContextMetrics,
  inferFileContextStatus,
} from "./file-context-metrics";
import {
  createFileContextClassification,
  inferIsApiFile,
  inferIsClientFile,
  inferIsConfigFile,
  inferIsRouteFile,
  inferIsServerFile,
  inferIsTestFile,
} from "./file-context-classification";
import type {
  CreateFileContextInput,
  FileContext,
  FileContextClassification,
  FileContextLanguage,
  FileContextLayer,
  FileContextMetrics,
  FileContextRole,
  FileContextRuntime,
  FileContextStatus,
  FileContextSummary,
} from "./file-context.types";
import type { FileManifestEntry } from "../discovery/file-manifest.types";
import type { ParsedFileResult } from "../parser/parser-result.types";
const PARSE_ERROR_MESSAGE = "parse-error";

const READ_ERROR_TEXT = "read-error";
export type {
  CreateFileContextInput,
  FileContext,
  FileContextClassification,
  FileContextLanguage,
  FileContextLayer,
  FileContextMetrics,
  FileContextRole,
  FileContextRuntime,
  FileContextStatus,
  FileContextSummary,
} from "./file-context.types";



export function createFileContext(input: CreateFileContextInput): FileContext {
  const filePath = normalizePath(input.filePath);
  const source = input.source ?? input.content;
  const classification = createFileContextClassification({
    filePath,
    source,
    input: input.classification,
  });

  const metrics = createFileContextMetrics({
    source,
    parsed: input.parsed,
    manifest: input.manifest,
    input: input.metrics,
  });

  const extension = input.extension ?? getExtension(filePath);

  return {
    filePath,
    absolutePath: normalizePath(input.absolutePath ?? input.manifest?.absolutePath ?? filePath),
    relativePath: normalizePath(input.relativePath ?? input.manifest?.relativePath ?? filePath),
    extension,
    status: input.status ?? inferFileContextStatus(input),
    source,
    content: source,
    manifest: input.manifest,
    parsed: input.parsed,
    classification,
    metrics,
    isIgnored: input.isIgnored ?? Boolean(input.manifest?.isIgnored),
    isGenerated: input.isGenerated ?? Boolean(input.manifest?.isGenerated),
    isTestFile: input.isTestFile ?? inferIsTestFile(filePath, classification),
    isClientFile: input.isClientFile ?? inferIsClientFile(filePath, source, classification),
    isServerFile: input.isServerFile ?? inferIsServerFile(filePath, source, classification),
    isRouteFile: input.isRouteFile ?? inferIsRouteFile(filePath, classification),
    isApiFile: input.isApiFile ?? inferIsApiFile(filePath, classification),
    isConfigFile: input.isConfigFile ?? inferIsConfigFile(filePath, classification),
    isEmpty: input.isEmpty ?? metrics.nonEmptyLineCount === 0,
    errors: normalizeStringArray(input.errors ?? collectParsedErrors(input.parsed)),
    warnings: normalizeStringArray(input.warnings ?? []),
    metadata: input.metadata ?? {},
  };
}

export function createFileContexts(
  inputs: CreateFileContextInput[],
): FileContext[] {
  return inputs.map(createFileContext).sort(compareFileContexts);
}

export function createFileContextFromManifestEntry(
  entry: FileManifestEntry,
  input: Partial<CreateFileContextInput> = {},
): FileContext {
  return createFileContext({
    ...input,
    filePath: input.filePath ?? entry.filePath,
    absolutePath: input.absolutePath ?? entry.absolutePath,
    relativePath: input.relativePath ?? entry.relativePath,
    extension: input.extension ?? entry.extension,
    manifest: entry,
    status:
      input.status ??
      (entry.status === "included"
        ? "ready"
        : entry.status === READ_ERROR_TEXT
          ? READ_ERROR_TEXT
          : "skipped"),
    isIgnored: input.isIgnored ?? entry.isIgnored,
    isGenerated: input.isGenerated ?? entry.isGenerated,
    isEmpty: input.isEmpty ?? entry.nonEmptyLineCount === 0,
    metrics: {
      sizeBytes: entry.sizeBytes,
      lineCount: entry.lineCount,
      nonEmptyLineCount: entry.nonEmptyLineCount,
      ...input.metrics,
    },
    errors: input.errors ?? (entry.error ? [entry.error] : []),
  });
}

export function createFileContextFromParsedFile(
  parsed: ParsedFileResult,
  input: Partial<CreateFileContextInput> = {},
): FileContext {
  return createFileContext({
    ...input,
    filePath: input.filePath ?? parsed.filePath,
    source: input.source ?? parsed.source,
    parsed,
    status: input.status ?? (parsed.ok ? "ready" : PARSE_ERROR_MESSAGE),
  });
}

export function updateFileContext(
  context: FileContext,
  input: Partial<CreateFileContextInput>,
): FileContext {
  return createFileContext({
    ...context,
    ...input,
    filePath: input.filePath ?? context.filePath,
    absolutePath: input.absolutePath ?? context.absolutePath,
    relativePath: input.relativePath ?? context.relativePath,
    extension: input.extension ?? context.extension,
    source: input.source ?? context.source,
    content: input.content ?? context.content,
    manifest: input.manifest ?? context.manifest,
    parsed: input.parsed ?? context.parsed,
    classification: {
      ...context.classification,
      ...(input.classification ?? {}),
    },
    metrics: {
      ...context.metrics,
      ...(input.metrics ?? {}),
    },
    errors: input.errors ?? context.errors,
    warnings: input.warnings ?? context.warnings,
    metadata: {
      ...context.metadata,
      ...(input.metadata ?? {}),
    },
  });
}

export function summarizeFileContext(context: FileContext): FileContextSummary {
  return {
    filePath: context.filePath,
    status: context.status,
    role: context.classification.role,
    layer: context.classification.layer,
    runtime: context.classification.runtime,
    language: context.classification.language,
    lineCount: context.metrics.lineCount,
    isGenerated: context.isGenerated,
    isTestFile: context.isTestFile,
    isClientFile: context.isClientFile,
    isServerFile: context.isServerFile,
    errorCount: context.errors.length,
    warningCount: context.warnings.length,
  };
}

export function getFileContextSource(context: FileContext): string {
  return context.source ?? context.content ?? "";
}

export function hasFileContextSource(context: FileContext): boolean {
  return getFileContextSource(context).length > 0;
}

export function isFileContextReady(context: FileContext): boolean {
  return context.status === "ready" && !context.isIgnored && !context.isGenerated;
}

export function isFileContextSkipped(context: FileContext): boolean {
  return context.status === "skipped" || context.isIgnored || context.isGenerated;
}

export function hasFileContextErrors(context: FileContext): boolean {
  return context.errors.length > 0 || context.status === PARSE_ERROR_MESSAGE || context.status === READ_ERROR_TEXT;
}

export function getFileContextRole(context: FileContext): FileContextRole {
  return context.classification.role;
}

export function getFileContextRoles(context: FileContext): FileContextRole[] {
  return context.classification.roles;
}

export function hasFileContextRole(
  context: FileContext,
  role: FileContextRole | string,
): boolean {
  return context.classification.roles.includes(role as FileContextRole);
}

export function filterReadyFileContexts(files: FileContext[]): FileContext[] {
  return files.filter(isFileContextReady);
}

export function filterFileContextsByRole(
  files: FileContext[],
  role: FileContextRole | string,
): FileContext[] {
  return files.filter((file) => hasFileContextRole(file, role));
}

export function filterFileContextsByLayer(
  files: FileContext[],
  layer: FileContextLayer | string,
): FileContext[] {
  return files.filter((file) => file.classification.layer === layer);
}

export function filterFileContextsByExtension(
  files: FileContext[],
  extension: string,
): FileContext[] {
  const normalizedExtension = normalizeExtension(extension);

  return files.filter((file) => file.extension === normalizedExtension);
}

export function compareFileContexts(left: FileContext, right: FileContext): number {
  return (
    fileContextStatusRank(left.status) - fileContextStatusRank(right.status) ||
    left.filePath.localeCompare(right.filePath)
  );
}

function collectParsedErrors(parsed: ParsedFileResult | undefined): string[] {
  if (!parsed) {
    return [];
  }

  const candidate = parsed as unknown as {
    error?: string;
    errors?: Array<string | { message?: string; rawMessage?: string }>;
  };

  return [
    candidate.error,
    ...(candidate.errors ?? []).map((error) =>
      typeof error === "string" ? error : error.message ?? error.rawMessage ?? "",
    ),
  ].filter((error): error is string => typeof error === "string" && error.trim().length > 0);
}

function fileContextStatusRank(status: FileContextStatus): number {
  const rank: Record<FileContextStatus, number> = {
    ready: 1,
    skipped: 2,
    [PARSE_ERROR_MESSAGE]: 3,
    "read-error": 4,
    unknown: 5,
  };

  return rank[status];
}

function getExtension(filePath: string): string {
  const basename = normalizePath(filePath).split("/").pop() ?? "";

  if (
    basename === ".env" ||
    basename === ".gitignore" ||
    basename === ".dockerignore" ||
    basename === ".editorconfig" ||
    basename === ".npmrc" ||
    basename === ".prettierrc" ||
    basename === ".eslintrc"
  ) {
    return basename;
  }

  const match = /\.[A-Za-z0-9]+$/.exec(basename);

  return match?.[0]?.toLowerCase() ?? "";
}

function normalizeExtension(extension: string): string {
  const normalized = extension.trim().toLowerCase();

  if (!normalized) {
    return "";
  }

  return normalized.startsWith(".") ? normalized : `.${normalized}`;
}

function normalizeStringArray(values: string[]): string[] {
  return [...new Set(values.map((value) => value.replace(/\s+/g, " ").trim()).filter(Boolean))].sort(
    (left, right) => left.localeCompare(right),
  );
}

function uniqueSorted<T extends string>(values: T[]): T[] {
  return [...new Set(values.filter(Boolean))].sort((left, right) =>
    left.localeCompare(right),
  );
}

function normalizePath(filePath: string): string {
  return filePath
    .replace(/\\/g, "/")
    .replace(/\/+/g, "/")
    .replace(/^\.\//, "")
    .trim();
}