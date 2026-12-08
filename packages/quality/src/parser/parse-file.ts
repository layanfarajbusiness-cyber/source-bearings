import {
  hasJsTsParseError,
  isJsTsSupportedExtension,
  parseJsTs,
  parseJsTsExports,
  parseJsTsImports,
  type ParsedExport,
  type ParsedFileLanguage,
  type ParsedFunction,
  type ParsedImport,
} from "./parse-js-ts";
import {
  parseCallExpressions,
  parseComments,
  parseIdentifiers,
  parseJsxElements,
  type ParsedCallExpression,
  type ParsedComment,
  type ParsedJsxElement,
} from "./parse-file-text-extractors";
import {
  formatError,
  inferLanguage,
  inferRoles,
  normalizePath,
  normalizeSource,
} from "./parse-file-paths";
import {
  createMetrics,
  normalizeMetrics,
  type ParseFileMetrics,
} from "./parse-file-metrics";
import { mergeParsedFunctions } from "./parse-file-function-fallbacks";
import type {
  ParseFileInput,
  ParseFileOptions,
  ParsedFileResult,
  ParseFilesResult,
  ParseFileSummary,
} from "./parse-file.types";

export type { ParsedFileLanguage, ParsedImport, ParsedExport, ParsedFunction };
export type {
  ParsedCallExpression,
  ParsedComment,
  ParsedJsxElement,
} from "./parse-file-text-extractors";
export type { ParseFileMetrics } from "./parse-file-metrics";

export type {
  ParsedFileRole,
  ParseFileStatus,
  ParseFileInput,
  ParseFileOptions,
  ParsedFileResult,
  ParseFilesResult,
  ParseFileSummary,
} from "./parse-file.types";

export function parseFile(
  input: ParseFileInput,
  options: ParseFileOptions = {},
): ParsedFileResult {
  const normalized = normalizeParseFileInput({
    ...input,
    rootPath: input.rootPath ?? options.rootPath,
  });

  const language = normalized.language ?? inferLanguage(normalized.filePath);

  if (isJsTsSupportedExtension(normalized.filePath)) {
    const result = parseJsTs({
      filePath: normalized.filePath,
      rootPath: normalized.rootPath,
      source: normalized.source,
      language: language as ParsedFileLanguage,
    });

    if (hasJsTsParseError(result)) {
      return createParseFileError({
        filePath: normalized.filePath,
        relativePath: normalized.relativePath,
        rootPath: normalized.rootPath,
        absolutePath: normalized.absolutePath,
        source: normalized.source,
        language,
        error: result.error ?? "Parse error",
      });
    }

    return createParseFileResult({
      filePath: normalized.filePath,
      relativePath: normalized.relativePath,
      rootPath: normalized.rootPath,
      absolutePath: normalized.absolutePath,
      source: normalized.source,
      language,
      ast: result.ast ?? {
        type: "Program",
        filePath: normalized.filePath,
      },
      imports: result.imports,
      exports: result.exports,
      functions: mergeParsedFunctions(result.functions, normalized.source),
      identifiers: parseIdentifiers(normalized.source),
      comments: parseComments(normalized.source),
      callExpressions: parseCallExpressions(normalized.source),
      jsxElements: parseJsxElements(normalized.source),
    });
  }

  if (language === "json") {
    try {
      JSON.parse(normalized.source || "{}");
      return createTextResult(normalized, language);
    } catch (error) {
      return createParseFileError({
        ...normalized,
        language,
        error: formatError(error),
      });
    }
  }

  return createTextResult(normalized, language);
}

export const parseSourceFile = parseFile;
export const parseFileSource = parseFile;

export function parseFiles(files: ParseFileInput[]): ParseFilesResult {
  const results = files.map((file) => parseFile(file));
  const parsedFiles = results.filter((result) => result.ok);
  const erroredFiles = results.filter((result) => !result.ok);
  const byPath = new Map(results.map((result) => [result.filePath, result]));

  return {
    results,
    parsedFiles,
    erroredFiles,
    byPath,
    summary: getParseFileSummary(results),
  };
}

export function getParsedOkFiles(results: ParsedFileResult[]): ParsedFileResult[] {
  return results.filter((result) => result.ok);
}

export function getParseFailures(results: ParsedFileResult[]): ParsedFileResult[] {
  return results.filter((result) => !result.ok);
}

export function createParseFileResult(input: Partial<ParsedFileResult> & {
  filePath: string;
  source: string;
  language?: ParsedFileResult["language"];
}): ParsedFileResult {
  const filePath = normalizePath(input.filePath);
  const source = normalizeSource(input.source);

  return normalizeParseFileResult({
    ok: true,
    status: "parsed",
    filePath,
    absolutePath: input.absolutePath,
    relativePath: input.relativePath ?? filePath,
    rootPath: input.rootPath,
    language: input.language ?? inferLanguage(filePath),
    roles: input.roles ?? inferRoles(filePath),
    source,
    ast: input.ast,
    imports: input.imports ?? [],
    exports: input.exports ?? parseJsTsExports(source),
    functions: input.functions ?? [],
    identifiers: input.identifiers ?? parseIdentifiers(source),
    comments: input.comments ?? parseComments(source),
    callExpressions: input.callExpressions ?? parseCallExpressions(source),
    jsxElements: input.jsxElements ?? parseJsxElements(source),
    metrics: input.metrics ?? createMetrics({
      source,
      imports: input.imports ?? [],
      exports: input.exports ?? [],
      functions: input.functions ?? [],
      jsxElements: input.jsxElements ?? [],
    }),
  });
}

export function createParseFileError(input: Partial<ParsedFileResult> & {
  filePath: string;
  source: string;
  language?: ParsedFileResult["language"];
  error: string;
}): ParsedFileResult {
  const filePath = normalizePath(input.filePath);
  const source = normalizeSource(input.source);

  return normalizeParseFileResult({
    ok: false,
    status: "parse-error",
    filePath,
    absolutePath: input.absolutePath,
    relativePath: input.relativePath ?? filePath,
    rootPath: input.rootPath,
    language: input.language ?? inferLanguage(filePath),
    roles: input.roles ?? inferRoles(filePath),
    source,
    ast: undefined,
    parseError: input.error,
    imports: [],
    exports: [],
    functions: [],
    identifiers: [],
    comments: parseComments(source),
    callExpressions: [],
    jsxElements: [],
    metrics: createMetrics({
      source,
      imports: [],
      exports: [],
      functions: [],
      jsxElements: [],
    }),
  });
}

export function normalizeParseFileInput(input: ParseFileInput): ParseFileInput & {
  filePath: string;
  relativePath: string;
  source: string;
} {
  const filePath = normalizePath(input.filePath);
  const source = normalizeSource(input.source ?? input.content ?? "");

  return {
    ...input,
    filePath,
    absolutePath: input.absolutePath,
    relativePath: normalizePath(input.relativePath ?? filePath),
    rootPath: input.rootPath ? normalizePath(input.rootPath) : undefined,
    source,
    language: input.language ?? inferLanguage(filePath),
  };
}

export function normalizeParseFileResult(input: Partial<ParsedFileResult> & {
  ok: boolean;
  filePath: string;
  source?: string;
}): ParsedFileResult {
  const filePath = normalizePath(input.filePath);
  const source = normalizeSource(input.source ?? "");
  const imports = input.imports ?? [];
  const exports = input.exports ?? [];
  const functions = input.functions ?? [];
  const jsxElements = input.jsxElements ?? [];

  return {
    ok: input.ok,
    status: input.status ?? (input.ok ? "parsed" : "parse-error"),
    filePath,
    absolutePath: input.absolutePath,
    relativePath: normalizePath(input.relativePath ?? filePath),
    rootPath: input.rootPath ? normalizePath(input.rootPath) : undefined,
    language: input.language ?? inferLanguage(filePath),
    roles: input.roles ?? inferRoles(filePath),
    source,
    ast: input.ast,
    parseError:
      typeof input.parseError === "string" && input.parseError.trim()
        ? input.parseError.trim()
        : undefined,
    imports,
    exports,
    functions,
    identifiers: input.identifiers ?? parseIdentifiers(source),
    comments: input.comments ?? parseComments(source),
    callExpressions: input.callExpressions ?? parseCallExpressions(source),
    jsxElements,
    metrics: normalizeMetrics(
      input.metrics ??
        createMetrics({
          source,
          imports,
          exports,
          functions,
          jsxElements,
        }),
      source,
    ),
  };
}

export function isParsedFileResult(value: unknown): value is ParsedFileResult {
  return Boolean(
    value &&
      typeof value === "object" &&
      (value as { ok?: unknown }).ok === true &&
      (value as { status?: unknown }).status === "parsed",
  );
}

export function hasParseError(value: unknown): boolean {
  return Boolean(
    value &&
      typeof value === "object" &&
      ((value as { ok?: unknown }).ok === false ||
        typeof (value as { parseError?: unknown }).parseError === "string"),
  );
}

export function getParseFileSummary(results: ParsedFileResult[]): ParseFileSummary {
  return {
    totalFiles: results.length,
    parsedFiles: results.filter((result) => result.ok).length,
    erroredFiles: results.filter((result) => !result.ok).length,
    totalImports: results.reduce((sum, result) => sum + result.imports.length, 0),
    totalExports: results.reduce((sum, result) => sum + result.exports.length, 0),
    totalFunctions: results.reduce((sum, result) => sum + result.functions.length, 0),
    hasParseErrors: results.some((result) => !result.ok),
  };
}

function createTextResult(
  input: ReturnType<typeof normalizeParseFileInput>,
  language: ParsedFileResult["language"],
): ParsedFileResult {
  const imports = language === "unknown" ? [] : parseJsTsImports(input.source);
  const exports = language === "unknown" ? [] : parseJsTsExports(input.source);

  return createParseFileResult({
    filePath: input.filePath,
    absolutePath: input.absolutePath,
    relativePath: input.relativePath,
    rootPath: input.rootPath,
    source: input.source,
    language,
    ast: language === "json" ? { type: "JsonDocument" } : undefined,
    imports,
    exports,
    functions: [],
    identifiers: parseIdentifiers(input.source),
    comments: parseComments(input.source),
    callExpressions: parseCallExpressions(input.source),
    jsxElements: parseJsxElements(input.source),
  });
}
