const UNSUPPORTED_TEXT = "unsupported";
const PARSE_ERROR_TEXT = "parse-error";
export type JsonValue = unknown;

export type JsonObject = Record<string, unknown>;

export type JsonParseStatus = "parsed" | "parse-error" | "unsupported";

export type JsonParseInput = {
  filePath?: string;
  relativePath?: string;
  rootPath?: string;
  source?: string;
};

export type JsonParseResult = {
  ok: boolean;
  status: JsonParseStatus;
  filePath: string;
  relativePath: string;
  rootPath?: string;
  source: string;
  value?: unknown;
  data?: unknown;
  error?: string;
  line?: number;
  column?: number;
  lineCount: number;
  nonEmptyLineCount: number;
  sizeBytes: number;
};

export type ParsedJsonFile = JsonParseResult & {
  ok: true;
  status: "parsed";
};

export type JsonParseSummary = {
  totalFiles: number;
  parsedFiles: number;
  erroredFiles: number;
  unsupportedFiles: number;
  hasErrors: boolean;
  hasParseErrors: boolean;
  totalLines: number;
  totalNonEmptyLines: number;
  totalBytes: number;
};

export type JsonParseBatchResult = {
  results: JsonParseResult[];
  parsedFiles: JsonParseResult[];
  erroredFiles: JsonParseResult[];
  unsupportedFiles: JsonParseResult[];
  byPath: Map<string, JsonParseResult>;
  summary: JsonParseSummary;
};

export function normalizeJsonParseInput(
  input: JsonParseInput = {},
): Required<JsonParseInput> {
  const filePath = normalizePath(input.filePath ?? input.relativePath ?? "unknown");
  const relativePath = normalizePath(input.relativePath ?? filePath);
  const rootPath = normalizeRootPath(input.rootPath ?? "");
  const source = normalizeJsonSource(input.source ?? "");

  return {
    filePath,
    relativePath,
    rootPath,
    source,
  };
}

export function parseJsonFile(input: JsonParseInput = {}): JsonParseResult {
  const normalized = normalizeJsonParseInput(input);

  if (!isJsonSupportedExtension(normalized.filePath)) {
    return normalizeJsonParseResult({
      ok: false,
      status: UNSUPPORTED_TEXT,
      ...normalized,
      error: "Unsupported JSON file extension.",
      sizeBytes: byteLength(normalized.source),
    });
  }

  if (normalized.source.trim().length === 0) {
    return createJsonParseError({
      ...normalized,
      source: input.source ?? normalized.source,
      error: "empty JSON source",
    });
  }

  try {
    const value = JSON.parse(normalized.source);

    return createJsonParseResult({
      ...normalized,
      value,
      data: value,
      sizeBytes: byteLength(normalized.source),
    });
  } catch (error) {
    return createJsonParseError({
      ...normalized,
      source: input.source ?? normalized.source,
      error,
    });
  }
}

export function parseJsonSource(input: JsonParseInput = {}): JsonParseResult {
  return parseJsonFile(input);
}

export function parseJsonFiles(inputs: JsonParseInput[] = []): JsonParseBatchResult {
  const results = inputs.map(parseJsonFile);
  const parsedFiles = results.filter((result) => result.ok);
  const erroredFiles = results.filter(hasJsonParseError);
  const unsupportedFiles = results.filter((result) => result.status === UNSUPPORTED_TEXT);

  return {
    results,
    parsedFiles,
    erroredFiles,
    unsupportedFiles,
    byPath: new Map(results.map((result) => [result.filePath, result])),
    summary: getJsonParseSummary(results),
  };
}

export function createJsonParseResult(
  input: JsonParseInput & {
    value?: unknown;
    data?: unknown;
    sizeBytes?: number;
  } = {},
): JsonParseResult {
  const normalized = normalizeJsonParseInput(input);
  const value = input.value ?? input.data;

  return normalizeJsonParseResult({
    ok: true,
    status: "parsed",
    ...normalized,
    value,
    data: input.data ?? value,
  });
}

export function createJsonParseError(
  input: JsonParseInput & {
    error?: unknown;
  } = {},
): JsonParseResult {
  const normalized = normalizeJsonParseInput(input);

  const rawSource =
    typeof input.source === "string"
      ? input.source.replace(/^\uFEFF/, "").replace(/\r\n/g, "\n").replace(/\r/g, "\n")
      : normalized.source;

  const message = normalizeErrorMessage(input.error, rawSource);
  const location = getJsonErrorLocation(message, rawSource);

  return normalizeJsonParseResult({
    ok: false,
    status: PARSE_ERROR_TEXT,
    filePath: normalized.filePath,
    relativePath: normalized.relativePath,
    rootPath: normalized.rootPath,
    source: rawSource,
    error: message,
    line: location.line,
    column: location.column,
  });
}

export function normalizeJsonParseResult(
  input: Partial<JsonParseResult> = {},
): JsonParseResult {
  const normalizedInput = normalizeJsonParseInput({
    filePath: input.filePath,
    relativePath: input.relativePath,
    rootPath: input.rootPath,
    source: input.source,
  });

  const status = normalizeStatus(input.status);
  const ok = status === "parsed" ? Boolean(input.ok ?? true) : false;
  const source = normalizedInput.source;

  const result: JsonParseResult = {
    ok,
    status,
    filePath: normalizedInput.filePath,
    relativePath: normalizedInput.relativePath,
    rootPath: normalizedInput.rootPath || undefined,
    source,
    value: input.value,
    data: input.data ?? input.value,
    lineCount: countLines(source),
    nonEmptyLineCount: countNonEmptyLines(source),
    sizeBytes: normalizeNonNegativeNumber(input.sizeBytes, 0),
  };

  if (!ok && input.error !== undefined) {
    result.error = nonEmpty(input.error, "Invalid JSON.");
  }

  if (input.line !== undefined) {
    result.line = normalizePositiveNumber(input.line, 1);
  }

  if (input.column !== undefined) {
    result.column = normalizePositiveNumber(input.column, 1);
  }

  return result;
}

export function hasJsonParseError(result: Partial<JsonParseResult> = {}): boolean {
  return result.status === PARSE_ERROR_TEXT;
}

export function getJsonParseSummary(
  results: Partial<JsonParseResult>[] = [],
): JsonParseSummary {
  const normalized = results.map(normalizeJsonParseResult);
  const erroredFiles = normalized.filter(hasJsonParseError).length;
  const unsupportedFiles = normalized.filter((result) => result.status === UNSUPPORTED_TEXT).length;
  const parsedFiles = normalized.filter((result) => result.ok).length;

  return {
    totalFiles: normalized.length,
    parsedFiles,
    erroredFiles,
    unsupportedFiles,
    hasErrors: erroredFiles > 0,
    hasParseErrors: erroredFiles > 0,
    totalLines: normalized.reduce((total, result) => total + result.lineCount, 0),
    totalNonEmptyLines: normalized.reduce(
      (total, result) => total + result.nonEmptyLineCount,
      0,
    ),
    totalBytes: normalized.reduce((total, result) => total + result.sizeBytes, 0),
  };
}

export function isJsonSupportedExtension(filePath: string): boolean {
  const normalized = normalizePath(filePath).toLowerCase();

  return (
    normalized.endsWith(".json") ||
    normalized.endsWith("package-lock.json") ||
    normalized.endsWith("tsconfig.json") ||
    normalized.endsWith("jsconfig.json")
  );
}

function normalizePath(path: string): string {
  const normalized = String(path ?? "")
    .trim()
    .replace(/\\/g, "/")
    .replace(/^\.\//, "");

  return normalized.length > 0 ? normalized : "unknown";
}

function normalizeRootPath(path: string): string {
  return String(path ?? "")
    .trim()
    .replace(/\\/g, "/")
    .replace(/^\.\//, "");
}

function normalizeJsonSource(source: string): string {
  return String(source ?? "")
    .replace(/^\uFEFF/, "")
    .replace(/\r\n/g, "\n")
    .replace(/\r/g, "\n");
}

function normalizeStatus(status: unknown): JsonParseStatus {
  if (status === "parsed" || status === PARSE_ERROR_TEXT || status === UNSUPPORTED_TEXT) {
    return status;
  }

  return PARSE_ERROR_TEXT;
}

function nonEmpty(value: unknown, fallback: string): string {
  const text = String(value ?? "").trim();
  return text.length > 0 ? text : fallback;
}

function normalizePositiveNumber(value: unknown, fallback: number): number {
  return Number.isFinite(value) && Number(value) > 0
    ? Math.round(Number(value))
    : fallback;
}

function normalizeErrorMessage(error: unknown, source: string): string {
  if (source.trim().length === 0) return "empty JSON source";
  if (error instanceof Error) return error.message;
  return nonEmpty(error, "Invalid JSON.");
}

function getJsonErrorLocation(
  message: string,
  source: string,
): { line: number; column: number } {
  const positionMatch = /position\s+(\d+)/i.exec(message);
  const position = positionMatch ? Number(positionMatch[1]) : 0;

  if (!Number.isFinite(position) || position <= 0) {
    return { line: 1, column: 1 };
  }

  const before = source.slice(0, position);
  const lines = before.split("\n");

  return {
    line: lines.length,
    column: (lines.at(-1)?.length ?? 0) + 1,
  };
}

function countLines(source: string): number {
  if (source.length === 0) return 0;
  const withoutFinalBlank = source.endsWith("\n") ? source.slice(0, -1) : source;
  if (withoutFinalBlank.length === 0) return 0;
  return withoutFinalBlank.split("\n").length;
}

function countNonEmptyLines(source: string): number {
  return source
    .split("\n")
    .filter((line) => line.trim().length > 0).length;
}


function normalizeNonNegativeNumber(value: unknown, fallback: number): number {
  return Number.isFinite(value) && Number(value) >= 0
    ? Math.round(Number(value))
    : fallback;
}

function byteLength(source: string): number {
  return Buffer.byteLength(source, "utf8");
}
