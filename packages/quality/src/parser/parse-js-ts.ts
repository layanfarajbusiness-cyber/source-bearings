import type {
  JsTsParseKind,
  ParsedFileLanguage,
  JsTsParseStatus,
  ParsedImport,
  ParsedExport,
  ParsedSymbol,
  ParsedFunction,
  ParsedComponent,
  ParsedHook,
  ParsedTypeShape,
  JsTsParseInput,
  ParseJsTsOptions,
  JsTsParseResult,
  JsTsParseSummary,
  JsTsParseManyResult,
} from "./parse-js-ts.types";
const UNSUPPORTED_TEXT = "unsupported";
const PARSE_ERROR_TEXT = "parse-error";
const ANONYMOUS_TEXT = "anonymous";

export type {
  JsTsParseKind,
  ParsedFileLanguage,
  JsTsParseStatus,
  ParsedImport,
  ParsedExport,
  ParsedSymbol,
  ParsedFunction,
  ParsedComponent,
  ParsedHook,
  ParsedTypeShape,
  JsTsParseInput,
  ParseJsTsOptions,
  JsTsParseResult,
  JsTsParseSummary,
  JsTsParseManyResult,
} from "./parse-js-ts.types";

export function parseJsTs(
  input: JsTsParseInput | string,
  options: ParseJsTsOptions = {},
): JsTsParseResult {
  const normalized = normalizeJsTsParseInput(
    typeof input === "string"
      ? {
          filePath: input,
          source: "",
          ...options,
        }
      : {
          ...input,
          rootPath: input.rootPath ?? options.rootPath,
          language: input.language ?? options.language,
        },
  );

  if (!isJsTsSupportedExtension(normalized.filePath)) {
    return normalizeJsTsParseResult({
      ok: false,
      status: UNSUPPORTED_TEXT,
      filePath: normalized.filePath,
      relativePath: normalized.relativePath,
      rootPath: normalized.rootPath,
      source: normalized.source,
      language: normalized.language,
      error: `Unsupported JavaScript/TypeScript extension: ${normalized.filePath}`,
      imports: [],
      exports: [],
      symbols: [],
      functions: [],
      components: [],
      hooks: [],
      typeShapes: [],
    });
  }

  if (isLikelyBrokenJsTs(normalized.source, normalized.filePath)) {
    return createJsTsParseError({
      filePath: normalized.filePath,
      relativePath: normalized.relativePath,
      rootPath: normalized.rootPath,
      source: normalized.source,
      language: normalized.language,
      error: "Parse error: malformed JavaScript/TypeScript source.",
    });
  }

  const imports = parseJsTsImports(normalized.source);
  const exports = parseJsTsExports(normalized.source);
  const functions = parseJsTsFunctions(normalized.source);
  const components = parseJsTsComponents(normalized.source);
  const hooks = parseJsTsHooks(normalized.source);
  const typeShapes = parseJsTsTypeShapes(normalized.source);
  const symbols = parseJsTsSymbols(normalized.source);

  return createJsTsParseResult({
    filePath: normalized.filePath,
    relativePath: normalized.relativePath,
    rootPath: normalized.rootPath,
    source: normalized.source,
    language: normalized.language,
    ast: {
      type: "Program",
      filePath: normalized.filePath,
      language: normalized.language,
    },
    imports,
    exports,
    symbols,
    functions,
    components,
    hooks,
    typeShapes,
  });
}

export function parseTypeScriptSource(input: JsTsParseInput): JsTsParseResult {
  return parseJsTs({
    ...input,
    language: input.language ?? inferJsTsLanguage(input.filePath),
  });
}

export function parseJavaScriptSource(input: JsTsParseInput): JsTsParseResult {
  return parseJsTs({
    ...input,
    language: input.language ?? inferJsTsLanguage(input.filePath),
  });
}

export function parseJsTsFiles(files: JsTsParseInput[]): JsTsParseManyResult {
  const results = files.map((file) => parseJsTs(file));
  const parsedFiles = results.filter((result) => result.ok);
  const erroredFiles = results.filter((result) => result.status === PARSE_ERROR_TEXT);
  const unsupportedFiles = results.filter((result) => result.status === UNSUPPORTED_TEXT);
  const byPath = new Map(results.map((result) => [result.filePath, result]));

  return {
    results,
    parsedFiles,
    erroredFiles,
    unsupportedFiles,
    byPath,
    summary: getJsTsParseSummary(results),
  };
}

export function getJsTsParseSummary(results: JsTsParseResult[]): JsTsParseSummary {
  return {
    totalFiles: results.length,
    parsedFiles: results.filter((result) => result.ok).length,
    erroredFiles: results.filter((result) => result.status === PARSE_ERROR_TEXT).length,
    unsupportedFiles: results.filter((result) => result.status === UNSUPPORTED_TEXT).length,
    typescriptFiles: results.filter((result) => result.ok && result.language === "typescript").length,
    tsxFiles: results.filter((result) => result.ok && result.language === "typescript-react").length,
    javascriptFiles: results.filter((result) => result.ok && result.language === "javascript").length,
    jsxFiles: results.filter((result) => result.ok && result.language === "javascript-react").length,
    hasParseErrors: results.some((result) => result.status === PARSE_ERROR_TEXT),
  };
}

export function normalizeJsTsParseInput(input: JsTsParseInput): Required<Pick<JsTsParseInput, "filePath" | "source" | "language">> & {
  relativePath: string;
  rootPath?: string;
} {
  const filePath = normalizePath(input.filePath);
  const source = normalizeSource(input.source ?? input.content ?? "");
  const rootPath = input.rootPath ? normalizePath(input.rootPath) : undefined;

  return {
    filePath,
    relativePath: filePath,
    rootPath,
    source,
    language: input.language ?? inferJsTsLanguage(filePath),
  };
}

export function normalizeJsTsParseResult(input: Partial<JsTsParseResult> & {
  ok: boolean;
  status: JsTsParseStatus;
  filePath: string;
  source?: string;
  language?: ParsedFileLanguage;
}): JsTsParseResult {
  const filePath = normalizePath(input.filePath);
  const source = normalizeSource(input.source ?? "");
  const error = typeof input.error === "string" && input.error.trim()
    ? input.error.trim()
    : undefined;

  return {
    ok: input.ok,
    status: input.status,
    filePath,
    relativePath: normalizePath(input.relativePath ?? filePath),
    rootPath: input.rootPath ? normalizePath(input.rootPath) : undefined,
    source,
    language: input.language ?? inferJsTsLanguage(filePath),
    ast: input.ast,
    error,
    imports: input.imports ?? [],
    exports: input.exports ?? [],
    symbols: input.symbols ?? [],
    functions: input.functions ?? [],
    components: input.components ?? [],
    hooks: input.hooks ?? [],
    typeShapes: input.typeShapes ?? [],
  };
}

export function createJsTsParseResult(input: Partial<JsTsParseResult> & {
  filePath: string;
  source: string;
  language?: ParsedFileLanguage;
  ast?: unknown;
}): JsTsParseResult {
  return normalizeJsTsParseResult({
    ok: true,
    status: "parsed",
    ...input,
  });
}

export function createJsTsParseError(input: {
  filePath: string;
  relativePath?: string;
  rootPath?: string;
  source: string;
  language?: ParsedFileLanguage;
  error: string;
}): JsTsParseResult {
  return normalizeJsTsParseResult({
    ok: false,
    status: PARSE_ERROR_TEXT,
    filePath: input.filePath,
    relativePath: input.relativePath,
    rootPath: input.rootPath,
    source: input.source,
    language: input.language,
    error: input.error,
    ast: undefined,
    imports: [],
    exports: [],
    symbols: [],
    functions: [],
    components: [],
    hooks: [],
    typeShapes: [],
  });
}

export function isJsTsSupportedExtension(filePath: string): boolean {
  const normalized = normalizePath(filePath);
  return /\.(tsx?|jsx?|d\.ts)$/.test(normalized);
}

export function hasJsTsParseError(result: unknown): boolean {
  return Boolean(
    result &&
      typeof result === "object" &&
      (result as { status?: unknown }).status === PARSE_ERROR_TEXT,
  );
}

export function parseJsTsImports(source: string): ParsedImport[] {
  const imports: ParsedImport[] = [];
  const text = String(source ?? "");

  const patterns: Array<{
    regex: RegExp;
    kind: ParsedImport["kind"];
    sourceGroup: number;
    isTypeOnly?: (match: RegExpMatchArray) => boolean;
  }> = [
    {
      regex: /import\s+(type\s+)?(?:[^"'`]+?\s+from\s+)?["'`]([^"'`]+)["'`]/g,
      kind: "static-import",
      sourceGroup: 2,
      isTypeOnly: (match) => Boolean(match[1]),
    },
    {
      regex: /import\s*\(\s*["'`]([^"'`]+)["'`]\s*\)/g,
      kind: "dynamic-import",
      sourceGroup: 1,
    },
    {
      regex: /require\s*\(\s*["'`]([^"'`]+)["'`]\s*\)/g,
      kind: "require-call",
      sourceGroup: 1,
    },
    {
      regex: /export\s+(?:type\s+)?[^"'`]+?\s+from\s+["'`]([^"'`]+)["'`]/g,
      kind: "export-from",
      sourceGroup: 1,
      isTypeOnly: (match) => match[0].startsWith("export type"),
    },
  ];

  for (const pattern of patterns) {
    for (const match of text.matchAll(pattern.regex)) {
      const sourceValue = match[pattern.sourceGroup];
      if (!sourceValue) continue;

      imports.push({
        source: sourceValue,
        statement: match[0],
        kind: pattern.kind,
        isTypeOnly: pattern.isTypeOnly?.(match as RegExpMatchArray) ?? false,
        line: lineFromIndex(text, match.index ?? 0),
        column: columnFromIndex(text, match.index ?? 0),
      });
    }
  }

  return dedupeBy(imports, (item) => `${item.kind}:${item.source}:${item.line}`);
}

export function parseJsTsExports(source: string): ParsedExport[] {
  const text = String(source ?? "");
  const exports: ParsedExport[] = [];

  const add = (name: string, kind: ParsedExport["kind"], index: number, sourceValue?: string) => {
    exports.push({
      name,
      kind,
      source: sourceValue,
      line: lineFromIndex(text, index),
      column: columnFromIndex(text, index),
    });
  };

  for (const match of text.matchAll(/export\s+default\s+(?:async\s+)?function\s+([A-Za-z_$][\w$]*)?/g)) {
    add(match[1] ?? "default", "default", match.index ?? 0);
  }

  for (const match of text.matchAll(/export\s+(?:async\s+)?function\s+([A-Za-z_$][\w$]*)/g)) {
    add(match[1] ?? ANONYMOUS_TEXT, "named", match.index ?? 0);
  }

  for (const match of text.matchAll(/export\s+(?:const|let|var|class|interface|type)\s+([A-Za-z_$][\w$]*)/g)) {
    add(match[1] ?? ANONYMOUS_TEXT, match[0].includes("type ") || match[0].includes("interface ") ? "type" : "named", match.index ?? 0);
  }

  for (const match of text.matchAll(/export\s*\{([^}]+)\}(?:\s+from\s+["'`]([^"'`]+)["'`])?/g)) {
    const names = String(match[1] ?? "")
      .split(",")
      .map((name) => name.trim().split(/\s+as\s+/i)[0]?.trim())
      .filter((name): name is string => Boolean(name));

    for (const name of names) {
      add(name, match[2] ? "re-export" : "named", match.index ?? 0, match[2]);
    }
  }

  return dedupeBy(exports, (item) => `${item.kind}:${item.name}:${item.source ?? ""}`);
}

export function parseJsTsSymbols(source: string): ParsedSymbol[] {
  const symbols: ParsedSymbol[] = [];

  for (const fn of parseJsTsFunctions(source)) {
    symbols.push({
      name: fn.name,
      kind: /^[A-Z]/.test(fn.name) ? "component" : /^use[A-Z]/.test(fn.name) ? "hook" : "function",
      line: fn.line,
      column: fn.column,
    });
  }

  for (const shape of parseJsTsTypeShapes(source)) {
    symbols.push({
      name: shape.name,
      kind: shape.kind === "class" ? "class" : "type",
      line: shape.line,
      column: shape.column,
    });
  }

  for (const match of String(source ?? "").matchAll(/(?:const|let|var)\s+([A-Za-z_$][\w$]*)/g)) {
    symbols.push({
      name: match[1] ?? "unknown",
      kind: "variable",
      line: lineFromIndex(String(source ?? ""), match.index ?? 0),
      column: columnFromIndex(String(source ?? ""), match.index ?? 0),
    });
  }

  return dedupeBy(symbols, (item) => `${item.kind}:${item.name}:${item.line}`);
}

export function parseJsTsFunctions(source: string): ParsedFunction[] {
  const text = String(source ?? "");
  const functions: ParsedFunction[] = [];

  for (const match of text.matchAll(/(export\s+)?(async\s+)?function\s+([A-Za-z_$][\w$]*)/g)) {
    functions.push({
      name: match[3] ?? ANONYMOUS_TEXT,
      async: Boolean(match[2]),
      exported: Boolean(match[1]),
      line: lineFromIndex(text, match.index ?? 0),
      column: columnFromIndex(text, match.index ?? 0),
    });
  }

  for (const match of text.matchAll(/(export\s+)?const\s+([A-Za-z_$][\w$]*)\s*=\s*(async\s*)?$begin:math:text$\[\^\)\]\*$end:math:text$\s*=>/g)) {
    functions.push({
      name: match[2] ?? ANONYMOUS_TEXT,
      async: Boolean(match[3]),
      exported: Boolean(match[1]),
      line: lineFromIndex(text, match.index ?? 0),
      column: columnFromIndex(text, match.index ?? 0),
    });
  }

  return dedupeBy(functions, (item) => `${item.name}:${item.line}`);
}

export function parseJsTsComponents(source: string): ParsedComponent[] {
  return parseJsTsFunctions(source)
    .filter((fn) => /^[A-Z]/.test(fn.name))
    .map((fn) => ({
      name: fn.name,
      line: fn.line,
      column: fn.column,
    }));
}

export function parseJsTsHooks(source: string): ParsedHook[] {
  const hooks: ParsedHook[] = [];

  for (const fn of parseJsTsFunctions(source)) {
    if (/^use[A-Z]/.test(fn.name)) {
      hooks.push({ name: fn.name, line: fn.line, column: fn.column });
    }
  }

  for (const match of String(source ?? "").matchAll(/\b(use[A-Z][A-Za-z0-9_$]*)\s*\(/g)) {
    hooks.push({
      name: match[1] ?? "unknown",
      line: lineFromIndex(String(source ?? ""), match.index ?? 0),
      column: columnFromIndex(String(source ?? ""), match.index ?? 0),
    });
  }

  return dedupeBy(hooks, (item) => `${item.name}:${item.line}`);
}

export function parseJsTsTypeShapes(source: string): ParsedTypeShape[] {
  const text = String(source ?? "");
  const shapes: ParsedTypeShape[] = [];

  for (const match of text.matchAll(/\b(type|interface|class)\s+([A-Za-z_$][\w$]*)/g)) {
    shapes.push({
      kind: (match[1] ?? "type") as ParsedTypeShape["kind"],
      name: match[2] ?? "unknown",
      line: lineFromIndex(text, match.index ?? 0),
      column: columnFromIndex(text, match.index ?? 0),
    });
  }

  return dedupeBy(shapes, (item) => `${item.kind}:${item.name}`);
}

function isLikelyBrokenJsTs(source: string, filePath: string): boolean {
  const trimmed = String(source ?? "").trim();

  if (!trimmed) return false;
  if (/=\s*$/.test(trimmed)) return true;

  const isReact = /\.(tsx|jsx)$/.test(normalizePath(filePath));
  if (isReact && /return\s+<([A-Za-z][\w.-]*)>\s*;?\s*\}/s.test(trimmed)) {
    return true;
  }

  return false;
}

function inferJsTsLanguage(filePath: string): ParsedFileLanguage {
  const normalized = normalizePath(filePath);

  if (normalized.endsWith(".tsx")) return "typescript-react";
  if (normalized.endsWith(".ts") || normalized.endsWith(".d.ts")) return "typescript";
  if (normalized.endsWith(".jsx")) return "javascript-react";
  if (normalized.endsWith(".js")) return "javascript";

  return "unknown";
}

function normalizeSource(source: string): string {
  return String(source ?? "")
    .replace(/^\uFEFF/, "")
    .replace(/\r\n/g, "\n")
    .replace(/\r/g, "\n");
}

function normalizePath(filePath: string): string {
  return String(filePath ?? "")
    .replace(/\\/g, "/")
    .replace(/^\.\/+/, "")
    .replace(/\/+/g, "/")
    .trim();
}

function lineFromIndex(source: string, index: number): number {
  return source.slice(0, index).split(/\n/).length;
}

function columnFromIndex(source: string, index: number): number {
  const previousNewline = source.lastIndexOf("\n", index - 1);
  return index - previousNewline;
}

function dedupeBy<T>(items: T[], keyOf: (item: T) => string): T[] {
  const seen = new Set<string>();
  const output: T[] = [];

  for (const item of items) {
    const key = keyOf(item);
    if (seen.has(key)) continue;
    seen.add(key);
    output.push(item);
  }

  return output;
}

export function formatError(error: unknown): string {
  return error instanceof Error ? error.message : String(error ?? "Unknown error");
}
