import type {
  ParsedExport,
  ParsedFileLanguage,
  ParsedFileRole,
  ParsedImport,
  ParseFileStatus,
} from "./parse-file";
import type {
  JsTsParseResult,
  ParsedComponent,
  ParsedFunction,
  ParsedHook,
  ParsedSymbol,
  ParsedTypeShape,
} from "./parse-js-ts";
import type { ParsedJsonFile } from "./parse-json-file";
import type { ParseError, ParseErrorReport } from "./parse-errors";

export type ParserKind =
  | "generic"
  | "js-ts"
  | "json"
  | "markdown"
  | "style"
  | "unknown";

export type ParserResultStatus =
  | "parsed"
  | "skipped"
  | "empty"
  | "binary"
  | "too-large"
  | "unsupported"
  | "error"
  | "invalid-json"
  | "invalid-syntax";

export type ParserFileInput = {
  filePath?: string;
  path?: string;
  content?: string;
  source?: string;
  sizeBytes?: number;
};

export type ParserFileMetadata = {
  isEmpty: boolean;
  isLikelyBinary: boolean;
  isGenerated: boolean;
  isTest: boolean;
  hasJsx: boolean;
  hasUseClient: boolean;
  hasUseServer: boolean;
  hasTopLevelAwait?: boolean;
  hasDefaultExport?: boolean;
  hasNamedExports?: boolean;
  hasScripts?: boolean;
  hasDependencies?: boolean;
  hasDevDependencies?: boolean;
  hasCompilerOptions?: boolean;
  hasPathAliases?: boolean;
};

export type ParsedFileResult = {
  ok: boolean;
  status: ParseFileStatus | ParserResultStatus;
  parserKind: ParserKind;
  filePath: string;
  language: ParsedFileLanguage;
  roles: ParsedFileRole[];
  source: string;
  content: string;
  sizeBytes: number;
  lineCount: number;
  nonEmptyLineCount: number;
  extension: string;
  imports: ParsedImport[];
  exports: ParsedExport[];
  symbols: ParsedSymbol[];
  functions: ParsedFunction[];
  components: ParsedComponent[];
  hooks: ParsedHook[];
  typeShapes: ParsedTypeShape[];
  json?: ParsedJsonFile;
  jsTs?: JsTsParseResult;
  metadata: ParserFileMetadata;
  errors: ParseError[];
  error?: string;
};

export type ParserResultSummary = {
  totalFiles: number;
  parsedFiles: number;
  skippedFiles: number;
  errorFiles: number;
  totalLines: number;
  totalNonEmptyLines: number;
  totalImports: number;
  totalExports: number;
  totalSymbols: number;
  totalComponents: number;
  totalHooks: number;
  totalTypeShapes: number;
  byStatus: Record<string, number>;
  byLanguage: Record<string, number>;
  byRole: Record<string, number>;
  byParserKind: Record<ParserKind, number>;
};

export type ParserRunResult = {
  files: ParsedFileResult[];
  okFiles: ParsedFileResult[];
  skippedFiles: ParsedFileResult[];
  errorFiles: ParsedFileResult[];
  errors: ParseError[];
  errorReport: ParseErrorReport;
  summary: ParserResultSummary;
};

export type ParserResultFilter = {
  statuses?: string[];
  languages?: ParsedFileLanguage[];
  roles?: ParsedFileRole[];
  parserKinds?: ParserKind[];
  filePaths?: string[];
  onlyOk?: boolean;
  onlyWithErrors?: boolean;
};

export type ParserResultSortMode =
  | "file"
  | "status"
  | "language"
  | "role"
  | "parser-kind"
  | "size"
  | "lines"
  | "imports"
  | "exports"
  | "errors";

export type ParserResultSortOptions = {
  mode?: ParserResultSortMode;
  direction?: "asc" | "desc";
};

export function createEmptyParsedFileResult(input: {
  filePath: string;
  source?: string;
  content?: string;
  status?: ParserResultStatus;
  parserKind?: ParserKind;
  language?: ParsedFileLanguage;
  roles?: ParsedFileRole[];
  error?: string;
}): ParsedFileResult {
  const source = input.source ?? input.content ?? "";
  const lines = splitLines(source);

  return {
    ok: input.status === "parsed",
    status: input.status ?? "skipped",
    parserKind: input.parserKind ?? "unknown",
    filePath: normalizeParserPath(input.filePath),
    language: input.language ?? "unknown",
    roles: input.roles ?? ["unknown"],
    source,
    content: source,
    sizeBytes: getByteSize(source),
    lineCount: lines.length,
    nonEmptyLineCount: lines.filter((line) => line.trim().length > 0).length,
    extension: getExtension(input.filePath),
    imports: [],
    exports: [],
    symbols: [],
    functions: [],
    components: [],
    hooks: [],
    typeShapes: [],
    metadata: {
      isEmpty: source.trim().length === 0,
      isLikelyBinary: false,
      isGenerated: false,
      isTest: false,
      hasJsx: false,
      hasUseClient: false,
      hasUseServer: false,
    },
    errors: [],
    error: input.error,
  };
}

export function normalizeParsedFileResult(
  result: Partial<ParsedFileResult>,
): ParsedFileResult {
  const source = result.source ?? result.content ?? "";
  const filePath = normalizeParserPath(result.filePath ?? "");
  const lines = splitLines(source);

  return {
    ok: Boolean(result.ok),
    status: result.status ?? "skipped",
    parserKind: result.parserKind ?? "unknown",
    filePath,
    language: result.language ?? "unknown",
    roles: normalizeRoles(result.roles),
    source,
    content: source,
    sizeBytes: result.sizeBytes ?? getByteSize(source),
    lineCount: result.lineCount ?? lines.length,
    nonEmptyLineCount:
      result.nonEmptyLineCount ??
      lines.filter((line) => line.trim().length > 0).length,
    extension: result.extension ?? getExtension(filePath),
    imports: result.imports ?? [],
    exports: result.exports ?? [],
    symbols: result.symbols ?? [],
    functions: result.functions ?? [],
    components: result.components ?? [],
    hooks: result.hooks ?? [],
    typeShapes: result.typeShapes ?? [],
    json: result.json,
    jsTs: result.jsTs,
    metadata: {
      isEmpty: result.metadata?.isEmpty ?? source.trim().length === 0,
      isLikelyBinary: result.metadata?.isLikelyBinary ?? false,
      isGenerated: result.metadata?.isGenerated ?? false,
      isTest: result.metadata?.isTest ?? false,
      hasJsx: result.metadata?.hasJsx ?? false,
      hasUseClient: result.metadata?.hasUseClient ?? false,
      hasUseServer: result.metadata?.hasUseServer ?? false,
      hasTopLevelAwait: result.metadata?.hasTopLevelAwait,
      hasDefaultExport: result.metadata?.hasDefaultExport,
      hasNamedExports: result.metadata?.hasNamedExports,
      hasScripts: result.metadata?.hasScripts,
      hasDependencies: result.metadata?.hasDependencies,
      hasDevDependencies: result.metadata?.hasDevDependencies,
      hasCompilerOptions: result.metadata?.hasCompilerOptions,
      hasPathAliases: result.metadata?.hasPathAliases,
    },
    errors: result.errors ?? [],
    error: result.error,
  };
}

export function summarizeParserResults(
  files: ParsedFileResult[],
): ParserResultSummary {
  const summary: ParserResultSummary = {
    totalFiles: files.length,
    parsedFiles: files.filter((file) => file.ok).length,
    skippedFiles: files.filter((file) => !file.ok && file.status !== "error").length,
    errorFiles: files.filter((file) => file.status === "error" || file.errors.length > 0).length,
    totalLines: 0,
    totalNonEmptyLines: 0,
    totalImports: 0,
    totalExports: 0,
    totalSymbols: 0,
    totalComponents: 0,
    totalHooks: 0,
    totalTypeShapes: 0,
    byStatus: {},
    byLanguage: {},
    byRole: {},
    byParserKind: {
      generic: 0,
      "js-ts": 0,
      json: 0,
      markdown: 0,
      style: 0,
      unknown: 0,
    },
  };

  for (const file of files) {
    summary.totalLines += file.lineCount;
    summary.totalNonEmptyLines += file.nonEmptyLineCount;
    summary.totalImports += file.imports.length;
    summary.totalExports += file.exports.length;
    summary.totalSymbols += file.symbols.length;
    summary.totalComponents += file.components.length;
    summary.totalHooks += file.hooks.length;
    summary.totalTypeShapes += file.typeShapes.length;

    incrementRecord(summary.byStatus, String(file.status));
    incrementRecord(summary.byLanguage, file.language);
    incrementRecord(summary.byParserKind, file.parserKind);

    for (const role of file.roles) {
      incrementRecord(summary.byRole, role);
    }
  }

  return summary;
}

export function buildParserRunResult(
  files: ParsedFileResult[],
  errorReport: ParseErrorReport,
): ParserRunResult {
  const normalizedFiles = files.map(normalizeParsedFileResult);
  const errors = [
    ...normalizedFiles.flatMap((file) => file.errors),
    ...errorReport.errors,
  ];

  return {
    files: normalizedFiles,
    okFiles: normalizedFiles.filter((file) => file.ok),
    skippedFiles: normalizedFiles.filter((file) => !file.ok && file.errors.length === 0),
    errorFiles: normalizedFiles.filter((file) => file.errors.length > 0 || file.status === "error"),
    errors,
    errorReport,
    summary: summarizeParserResults(normalizedFiles),
  };
}

export function filterParserResults(
  files: ParsedFileResult[],
  filter: ParserResultFilter = {},
): ParsedFileResult[] {
  return files.filter((file) => {
    if (filter.onlyOk === true && !file.ok) {
      return false;
    }

    if (filter.onlyWithErrors === true && file.errors.length === 0 && !file.error) {
      return false;
    }

    if (filter.statuses?.length && !filter.statuses.includes(String(file.status))) {
      return false;
    }

    if (filter.languages?.length && !filter.languages.includes(file.language)) {
      return false;
    }

    if (
      filter.roles?.length &&
      !filter.roles.some((role) => file.roles.includes(role))
    ) {
      return false;
    }

    if (
      filter.parserKinds?.length &&
      !filter.parserKinds.includes(file.parserKind)
    ) {
      return false;
    }

    if (
      filter.filePaths?.length &&
      !filter.filePaths.map(normalizeParserPath).includes(file.filePath)
    ) {
      return false;
    }

    return true;
  });
}

export function sortParserResults(
  files: ParsedFileResult[],
  options: ParserResultSortOptions = {},
): ParsedFileResult[] {
  const mode = options.mode ?? "file";
  const direction = options.direction ?? "asc";
  const multiplier = direction === "asc" ? 1 : -1;

  return [...files].sort((left, right) => {
    const comparison = compareParserResults(left, right, mode);

    if (comparison !== 0) {
      return comparison * multiplier;
    }

    return left.filePath.localeCompare(right.filePath);
  });
}

export function compareParserResults(
  left: ParsedFileResult,
  right: ParsedFileResult,
  mode: ParserResultSortMode = "file",
): number {
  switch (mode) {
    case "status":
      return String(left.status).localeCompare(String(right.status));

    case "language":
      return left.language.localeCompare(right.language);

    case "role":
      return (left.roles[0] ?? "unknown").localeCompare(
        right.roles[0] ?? "unknown",
      );

    case "parser-kind":
      return left.parserKind.localeCompare(right.parserKind);

    case "size":
      return left.sizeBytes - right.sizeBytes;

    case "lines":
      return left.lineCount - right.lineCount;

    case "imports":
      return left.imports.length - right.imports.length;

    case "exports":
      return left.exports.length - right.exports.length;

    case "errors":
      return left.errors.length - right.errors.length;

    case "file":
    default:
      return left.filePath.localeCompare(right.filePath);
  }
}

export function getParsedFileByPath(
  files: ParsedFileResult[],
  filePath: string,
): ParsedFileResult | undefined {
  const normalizedPath = normalizeParserPath(filePath);

  return files.find((file) => file.filePath === normalizedPath);
}

export function getParsedFilesByRole(
  files: ParsedFileResult[],
  role: ParsedFileRole,
): ParsedFileResult[] {
  return files.filter((file) => file.roles.includes(role));
}

export function getParsedFilesByLanguage(
  files: ParsedFileResult[],
  language: ParsedFileLanguage,
): ParsedFileResult[] {
  return files.filter((file) => file.language === language);
}

export function getOkParsedFiles(files: ParsedFileResult[]): ParsedFileResult[] {
  return files.filter((file) => file.ok);
}

export function getErroredParsedFiles(
  files: ParsedFileResult[],
): ParsedFileResult[] {
  return files.filter((file) => file.errors.length > 0 || file.error);
}

export function hasParserErrors(files: ParsedFileResult[]): boolean {
  return files.some((file) => file.errors.length > 0 || file.error);
}

export function isParsedFileResult(value: unknown): value is ParsedFileResult {
  if (typeof value !== "object" || value === null) {
    return false;
  }

  const candidate = value as Partial<ParsedFileResult>;

  return (
    typeof candidate.ok === "boolean" &&
    typeof candidate.filePath === "string" &&
    typeof candidate.source === "string" &&
    Array.isArray(candidate.roles)
  );
}

export function normalizeParserPath(filePath: string): string {
  return filePath.replace(/\\/g, "/").replace(/^\.\//, "").trim();
}

function normalizeRoles(
  roles: ParsedFileRole[] | undefined,
): ParsedFileRole[] {
  if (!roles?.length) {
    return ["unknown"];
  }

  return [...new Set(roles)].sort((left, right) => left.localeCompare(right));
}

function incrementRecord(record: Record<string, number>, key: string): void {
  const normalizedKey = key || "unknown";
  record[normalizedKey] = (record[normalizedKey] ?? 0) + 1;
}

function getExtension(filePath: string): string {
  const match = /\.[A-Za-z0-9]+$/.exec(filePath);

  return match?.[0]?.toLowerCase() ?? "";
}

function getByteSize(value: string): number {
  return new TextEncoder().encode(value).length;
}

function splitLines(source: string): string[] {
  return source.replace(/\r\n/g, "\n").replace(/\r/g, "\n").split("\n");
}