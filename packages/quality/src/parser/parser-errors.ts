const UNSUPPORTED_EXTENSION_TEXT = "unsupported-extension";
const MISSING_FILE_PATH_MESSAGE = "missing-file-path";
const PARSER_EXCEPTION_TEXT = "parser-exception";
const INVALID_SYNTAX_MESSAGE = "invalid-syntax";
const ENCODING_ERROR_MESSAGE = "encoding-error";
const INVALID_JSON_MESSAGE = "invalid-json";
const BINARY_FILE_TEXT = "binary-file";
const EMPTY_FILE_TEXT_2 = "empty-file";
const TOO_LARGE_TEXT = "too-large";
const THRESHOLD_16 = 16;
const THRESHOLD_33 = 33;
const THRESHOLD_5381 = 5381;

const PARSER_EXCEPTION = PARSER_EXCEPTION_TEXT;
const INVALID_SYNTAX = INVALID_SYNTAX_MESSAGE;
const INVALID_JSON = INVALID_JSON_MESSAGE;
const MISSING_FILE_PATH = MISSING_FILE_PATH_MESSAGE;
const EMPTY_FILE_TEXT = EMPTY_FILE_TEXT_2;
export type ParseErrorSeverity = "info" | "warning" | "error";

export type ParseErrorKind =
  | "missing-file-path"
  | "empty-file"
  | "unsupported-extension"
  | "binary-file"
  | "too-large"
  | "invalid-json"
  | "invalid-syntax"
  | "encoding-error"
  | "parser-exception"
  | "unknown";

export type ParseError = {
  id: string;
  kind: ParseErrorKind;
  severity: ParseErrorSeverity;
  filePath: string;
  line?: number;
  column?: number;
  message: string;
  rawMessage?: string;
  suggestion: string;
  source?: string;
};

export type ParseErrorInput = {
  kind?: ParseErrorKind;
  severity?: ParseErrorSeverity;
  filePath?: string;
  line?: number;
  column?: number;
  message?: string;
  rawMessage?: string;
  source?: string;
};

export type ParseErrorSummary = {
  total: number;
  byKind: Record<ParseErrorKind, number>;
  bySeverity: Record<ParseErrorSeverity, number>;
  byFilePath: Record<string, number>;
  blockingCount: number;
};

export type ParseErrorReport = {
  errors: ParseError[];
  summary: ParseErrorSummary;
  hasBlockingErrors: boolean;
};

const PARSE_ERROR_KIND_ORDER: ParseErrorKind[] = [
  MISSING_FILE_PATH,
  EMPTY_FILE_TEXT,
  UNSUPPORTED_EXTENSION_TEXT,
  BINARY_FILE_TEXT,
  TOO_LARGE_TEXT,
  INVALID_JSON,
  INVALID_SYNTAX,
  ENCODING_ERROR_MESSAGE,
  PARSER_EXCEPTION,
  "unknown",
];

const SEVERITY_RANK: Record<ParseErrorSeverity, number> = { error: 3, warning: 2, info: 1 };

export function createParseError(input: ParseErrorInput): ParseError {
  const kind = input.kind ?? inferParseErrorKind(input.rawMessage ?? input.message ?? "");
  const filePath = normalizePath(input.filePath ?? "unknown");
  const message = normalizeText(input.message ?? input.rawMessage ?? getDefaultMessage(kind));

  return {
    id: stableHash(
      [
        kind,
        filePath,
        input.line ?? "file",
        input.column ?? "col",
        message,
      ].join(":"),
    ),
    kind,
    severity: input.severity ?? inferParseErrorSeverity(kind),
    filePath,
    line: normalizeOptionalPositiveInteger(input.line),
    column: normalizeOptionalPositiveInteger(input.column),
    message,
    rawMessage: normalizeOptionalText(input.rawMessage),
    suggestion: getParseErrorSuggestion(kind),
    source: normalizeOptionalText(input.source),
  };
}

export function normalizeParseErrors(errors: ParseErrorInput[]): ParseErrorReport {
  const normalizedErrors = dedupeParseErrors(
    errors.map(createParseError).sort(compareParseErrors),
  );

  return {
    errors: normalizedErrors,
    summary: summarizeParseErrors(normalizedErrors),
    hasBlockingErrors: normalizedErrors.some((error) => error.severity === "error"),
  };
}

export function parseErrorFromUnknown(
  error: unknown,
  filePath = "unknown",
  kind: ParseErrorKind = PARSER_EXCEPTION,
): ParseError {
  if (error instanceof SyntaxError) {
    return createParseError({
      kind: INVALID_SYNTAX,
      severity: "error",
      filePath,
      message: error.message,
      rawMessage: error.stack ?? error.message,
    });
  }

  if (error instanceof Error) {
    return createParseError({
      kind,
      severity: inferParseErrorSeverity(kind),
      filePath,
      message: error.message,
      rawMessage: error.stack ?? error.message,
    });
  }

  return createParseError({
    kind,
    severity: inferParseErrorSeverity(kind),
    filePath,
    message: String(error),
    rawMessage: String(error),
  });
}

export function parseJsonError(
  error: unknown,
  filePath = "unknown.json",
): ParseError {
  const rawMessage = error instanceof Error ? error.message : String(error);
  const location = inferJsonErrorLocation(rawMessage);

  return createParseError({
    kind: INVALID_JSON,
    severity: "error",
    filePath,
    line: location.line,
    column: location.column,
    message: rawMessage,
    rawMessage,
  });
}

export function parseSyntaxError(
  error: unknown,
  filePath = "unknown",
): ParseError {
  const rawMessage = error instanceof Error ? error.message : String(error);
  const location = inferSyntaxErrorLocation(rawMessage);

  return createParseError({
    kind: INVALID_SYNTAX,
    severity: "error",
    filePath,
    line: location.line,
    column: location.column,
    message: rawMessage,
    rawMessage,
  });
}

export function summarizeParseErrors(errors: ParseError[]): ParseErrorSummary {
  const byKind = PARSE_ERROR_KIND_ORDER.reduce<Record<ParseErrorKind, number>>(
    (summary, kind) => {
      summary[kind] = 0;
      return summary;
    },
    {
      [MISSING_FILE_PATH_MESSAGE]: 0,
      [EMPTY_FILE_TEXT_2]: 0,
      [UNSUPPORTED_EXTENSION_TEXT]: 0,
      [BINARY_FILE_TEXT]: 0,
      [TOO_LARGE_TEXT]: 0,
      [INVALID_JSON_MESSAGE]: 0,
      [INVALID_SYNTAX_MESSAGE]: 0,
      [ENCODING_ERROR_MESSAGE]: 0,
      [PARSER_EXCEPTION_TEXT]: 0,
      unknown: 0,
    },
  );

  const bySeverity: Record<ParseErrorSeverity, number> = { error: 0, warning: 0, info: 0 };

  const byFilePath: Record<string, number> = {};

  for (const error of errors) {
    byKind[error.kind] += 1;
    bySeverity[error.severity] += 1;
    byFilePath[error.filePath] = (byFilePath[error.filePath] ?? 0) + 1;
  }

  return {
    total: errors.length,
    byKind,
    bySeverity,
    byFilePath,
    blockingCount: errors.filter((error) => error.severity === "error").length,
  };
}

export function formatParseError(error: ParseError): string {
  const location = formatParseErrorLocation(error);

  return [
    `${error.severity.toUpperCase()} ${error.kind}`,
    location,
    error.message,
    `Suggestion: ${error.suggestion}`,
  ]
    .filter(Boolean)
    .join(" — ");
}

export function formatParseErrorReport(report: ParseErrorReport): string {
  const lines: string[] = [];

  lines.push("Parse Error Report");
  lines.push("==================");
  lines.push("");
  lines.push(`Total errors: ${report.summary.total}`);
  lines.push(`Blocking errors: ${report.summary.blockingCount}`);
  lines.push(
    `Errors: ${report.summary.bySeverity.error} | Warnings: ${report.summary.bySeverity.warning} | Info: ${report.summary.bySeverity.info}`,
  );
  lines.push("");

  if (report.errors.length === 0) {
    lines.push("No parse errors.");
    return lines.join("\n");
  }

  for (const error of report.errors) {
    lines.push(`- ${formatParseError(error)}`);
  }

  return lines.join("\n");
}

export function hasBlockingParseErrors(errors: ParseError[]): boolean {
  return errors.some((error) => error.severity === "error");
}

export function getParseErrorsByFilePath(
  errors: ParseError[],
  filePath: string,
): ParseError[] {
  const normalizedPath = normalizePath(filePath);

  return errors.filter((error) => error.filePath === normalizedPath);
}

export function getParseErrorsByKind(
  errors: ParseError[],
  kind: ParseErrorKind,
): ParseError[] {
  return errors.filter((error) => error.kind === kind);
}

export function compareParseErrors(left: ParseError, right: ParseError): number {
  return (
    SEVERITY_RANK[right.severity] - SEVERITY_RANK[left.severity] ||
    left.filePath.localeCompare(right.filePath) ||
    (left.line ?? 0) - (right.line ?? 0) ||
    (left.column ?? 0) - (right.column ?? 0) ||
    left.kind.localeCompare(right.kind) ||
    left.message.localeCompare(right.message)
  );
}

function dedupeParseErrors(errors: ParseError[]): ParseError[] {
  const byId = new Map<string, ParseError>();

  for (const error of errors) {
    const existing = byId.get(error.id);

    if (!existing) {
      byId.set(error.id, error);
      continue;
    }

    byId.set(error.id, chooseStrongerParseError(existing, error));
  }

  return [...byId.values()].sort(compareParseErrors);
}

function chooseStrongerParseError(
  left: ParseError,
  right: ParseError,
): ParseError {
  return SEVERITY_RANK[right.severity] > SEVERITY_RANK[left.severity]
    ? right
    : left;
}

function inferParseErrorKind(message: string): ParseErrorKind {
  const normalizedMessage = message.toLowerCase();

  if (!normalizedMessage.trim()) {
    return "unknown";
  }

  if (normalizedMessage.includes("file path") || normalizedMessage.includes("path is missing")) {
    return MISSING_FILE_PATH;
  }

  if (normalizedMessage.includes("empty")) {
    return EMPTY_FILE_TEXT;
  }

  if (normalizedMessage.includes("unsupported")) {
    return UNSUPPORTED_EXTENSION_TEXT;
  }

  if (normalizedMessage.includes("binary")) {
    return BINARY_FILE_TEXT;
  }

  if (normalizedMessage.includes("too large") || normalizedMessage.includes("file size")) {
    return TOO_LARGE_TEXT;
  }

  if (
    normalizedMessage.includes("json") ||
    normalizedMessage.includes("unexpected token") ||
    normalizedMessage.includes("unexpected end of json")
  ) {
    return INVALID_JSON;
  }

  if (
    normalizedMessage.includes("syntax") ||
    normalizedMessage.includes("unexpected") ||
    normalizedMessage.includes("parse")
  ) {
    return INVALID_SYNTAX;
  }

  if (
    normalizedMessage.includes("encoding") ||
    normalizedMessage.includes("utf") ||
    normalizedMessage.includes("decode")
  ) {
    return ENCODING_ERROR_MESSAGE;
  }

  return PARSER_EXCEPTION;
}

function inferParseErrorSeverity(kind: ParseErrorKind): ParseErrorSeverity {
  if (
    kind === MISSING_FILE_PATH ||
    kind === INVALID_JSON ||
    kind === INVALID_SYNTAX ||
    kind === ENCODING_ERROR_MESSAGE ||
    kind === PARSER_EXCEPTION
  ) {
    return "error";
  }

  if (
    kind === BINARY_FILE_TEXT ||
    kind === TOO_LARGE_TEXT ||
    kind === UNSUPPORTED_EXTENSION_TEXT
  ) {
    return "warning";
  }

  return "info";
}

function getDefaultMessage(kind: ParseErrorKind): string {
  switch (kind) {
    case MISSING_FILE_PATH:
      return "File path is missing.";

    case EMPTY_FILE_TEXT:
      return "File is empty.";

    case UNSUPPORTED_EXTENSION_TEXT:
      return "File extension is not supported by the parser.";

    case BINARY_FILE_TEXT:
      return "File appears to be binary.";

    case TOO_LARGE_TEXT:
      return "File is too large to parse safely.";

    case INVALID_JSON:
      return "JSON file could not be parsed.";

    case INVALID_SYNTAX:
      return "Source file syntax could not be parsed.";

    case ENCODING_ERROR_MESSAGE:
      return "File encoding could not be read safely.";

    case PARSER_EXCEPTION:
      return "Parser failed with an exception.";

    case "unknown":
    default:
      return "Unknown parse error.";
  }
}

function getParseErrorSuggestion(kind: ParseErrorKind): string {
  switch (kind) {
    case MISSING_FILE_PATH:
      return "Provide a normalized file path before parsing.";

    case EMPTY_FILE_TEXT:
      return "Skip the file or add real content before analysis.";

    case UNSUPPORTED_EXTENSION_TEXT:
      return "Add this extension to the supported parser list only if the file is source-like text.";

    case BINARY_FILE_TEXT:
      return "Exclude binary assets from quality analysis.";

    case TOO_LARGE_TEXT:
      return "Increase the parser size limit only if the file is intentionally source code, otherwise exclude it.";

    case INVALID_JSON:
      return "Fix invalid JSON syntax, remove illegal comments unless JSONC is supported, and check trailing commas.";

    case INVALID_SYNTAX:
      return "Fix the syntax error before running quality analysis on this file.";

    case ENCODING_ERROR_MESSAGE:
      return "Read the file as UTF-8 text or exclude it if it is not source code.";

    case PARSER_EXCEPTION:
      return "Capture the failing file and parser input, then add a regression test for this parser failure.";

    case "unknown":
    default:
      return "Review the file manually and decide whether it should be parsed or skipped.";
  }
}

function inferJsonErrorLocation(message: string): {
  line?: number;
  column?: number;
} {
  const lineColumnMatch =
    /line\s+(\d+).*column\s+(\d+)/i.exec(message) ??
    /at\s+(\d+):(\d+)/i.exec(message);

  if (lineColumnMatch?.[1] && lineColumnMatch[2]) {
    return {
      line: Number.parseInt(lineColumnMatch[1], 10),
      column: Number.parseInt(lineColumnMatch[2], 10),
    };
  }

  const positionMatch = /position\s+(\d+)/i.exec(message);

  if (positionMatch?.[1]) {
    return {
      column: Number.parseInt(positionMatch[1], 10),
    };
  }

  return {};
}

function inferSyntaxErrorLocation(message: string): {
  line?: number;
  column?: number;
} {
  const match =
    /\((\d+):(\d+)\)/.exec(message) ??
    /line\s+(\d+).*column\s+(\d+)/i.exec(message) ??
    /at\s+(\d+):(\d+)/i.exec(message);

  if (!match?.[1] || !match[2]) {
    return {};
  }

  return {
    line: Number.parseInt(match[1], 10),
    column: Number.parseInt(match[2], 10),
  };
}

function formatParseErrorLocation(error: ParseError): string {
  if (error.line && error.column) {
    return `${error.filePath}:${error.line}:${error.column}`;
  }

  if (error.line) {
    return `${error.filePath}:${error.line}`;
  }

  return error.filePath;
}

function normalizeOptionalPositiveInteger(value: unknown): number | undefined {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    return undefined;
  }

  const normalized = Math.floor(value);

  return normalized > 0 ? normalized : undefined;
}

function normalizeOptionalText(value: unknown): string | undefined {
  if (typeof value !== "string") {
    return undefined;
  }

  const normalized = normalizeText(value);

  return normalized ? normalized : undefined;
}

function normalizeText(value: string): string {
  return value.replace(/\s+/g, " ").trim();
}

function normalizePath(filePath: string): string {
  return filePath.replace(/\\/g, "/").replace(/^\.\//, "").trim();
}

function stableHash(value: string): string {
  let hash = THRESHOLD_5381;

  for (let index = 0; index < value.length; index += 1) {
    hash = (hash * THRESHOLD_33) ^ value.charCodeAt(index);
  }

  return (hash >>> 0).toString(THRESHOLD_16).padStart(8, "0");
}

export function formatParserError(error: unknown): string {
  return error instanceof Error ? error.message : String(error ?? "Unknown error");
}
