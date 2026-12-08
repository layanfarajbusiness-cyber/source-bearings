import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import path from "node:path";

const NOT_FOUND_TEXT = "not-found";

export const DEFAULT_PROCLI_IGNORE_FILE_NAMES = [
  ".procliignore",
  ".procli-ignore",
  ".qualityignore",
] as const;

export type ProcliIgnorePattern = {
  pattern: string;
  rawPattern: string;
  negated: boolean;
  enabled: boolean;
  source: "file" | "inline" | "generated";
  lineNumber?: number;
};

export type LoadedProcliIgnore = {
  ok: true;
  status: "loaded" | "empty";
  rootPath?: string;
  ignorePath?: string;
  patterns: ProcliIgnorePattern[];
  rawContent?: string;
  warnings?: string[];
};

export type MissingProcliIgnore = {
  ok: false;
  status: "not-found";
  rootPath?: string;
  ignorePath?: string;
  patterns: ProcliIgnorePattern[];
  error?: string;
};

export type ProcliIgnoreLoadResult = LoadedProcliIgnore | MissingProcliIgnore;

export type LoadProcliIgnoreOptions = {
  rootPath: string;
  ignorePath?: string;
};

export type ResolveProcliIgnorePathOptions = {
  rootPath: string;
  ignorePath?: string;
};

export function resolveProcliIgnorePath(
  options: ResolveProcliIgnorePathOptions,
): string {
  const rootPath = normalizePath(options.rootPath);
  const ignorePath = options.ignorePath ?? DEFAULT_PROCLI_IGNORE_FILE_NAMES[0];

  if (path.isAbsolute(ignorePath) || path.win32.isAbsolute(ignorePath)) {
    return normalizePath(ignorePath);
  }

  return normalizePath(path.join(rootPath, ignorePath));
}

export async function findProcliIgnoreFile(
  rootPath: string,
): Promise<string | undefined> {
  for (const fileName of DEFAULT_PROCLI_IGNORE_FILE_NAMES) {
    const candidate = resolveProcliIgnorePath({
      rootPath,
      ignorePath: fileName,
    });

    if (existsSync(candidate)) {
      return normalizePath(candidate);
    }
  }

  return undefined;
}

export async function loadProcliIgnore(
  options: LoadProcliIgnoreOptions,
): Promise<ProcliIgnoreLoadResult> {
  const ignorePath =
    options.ignorePath !== undefined
      ? resolveProcliIgnorePath(options)
      : await findProcliIgnoreFile(options.rootPath);

  if (!ignorePath) {
    return {
      ok: false,
      status: NOT_FOUND_TEXT,
      rootPath: normalizePath(options.rootPath),
      patterns: [],
      error: "No procli ignore file found",
    };
  }

  try {
    const rawContent = await readFile(ignorePath, "utf8");

    return normalizeLoadedProcliIgnore({
      ...parseProcliIgnoreSource(rawContent, {
        source: "file",
        preserveBlankLines: false,
      }),
      rootPath: normalizePath(options.rootPath),
      ignorePath,
      rawContent,
    });
  } catch (error) {
    return {
      ok: false,
      status: NOT_FOUND_TEXT,
      rootPath: normalizePath(options.rootPath),
      ignorePath: normalizePath(ignorePath),
      patterns: [],
      error: error instanceof Error ? error.message : String(error),
    };
  }
}

export async function loadProcliIgnoreIfExists(
  options: LoadProcliIgnoreOptions,
): Promise<LoadedProcliIgnore | undefined> {
  const loaded = await loadProcliIgnore(options);

  if (!loaded.ok) {
    return undefined;
  }

  return loaded;
}

export function parseProcliIgnoreSource(
  source: string,
  options: { source?: ProcliIgnorePattern["source"]; preserveBlankLines?: boolean } = {},
): LoadedProcliIgnore {
  const normalizedSource = String(source ?? "")
    .replace(/^\uFEFF/, "")
    .replace(/\r\n/g, "\n")
    .replace(/\r/g, "\n");

  const trimmedWhole = normalizedSource.trim();

  if (!trimmedWhole) {
    return {
      ok: true,
      status: "loaded",
      patterns: [],
      rawContent: source,
      warnings: ["Procli ignore file is empty."],
    };
  }

  const lines = normalizedSource.split("\n");

  while (lines.length > 0 && (lines[0] ?? "").trim() === "") {
    lines.shift();
  }

  while (lines.length > 0 && (lines[lines.length - 1] ?? "").trim() === "") {
    lines.pop();
  }

  const patterns: ProcliIgnorePattern[] = [];

  for (let index = 0; index < lines.length; index += 1) {
    const trimmed = (lines[index] ?? "").trim();

    if (trimmed.length === 0 && options.preserveBlankLines === false) {
      continue;
    }

    const negated = trimmed.startsWith("!");
    const rawPattern = normalizeIgnorePattern(trimmed);
    const pattern = negated ? normalizeIgnorePattern(rawPattern.slice(1)) : rawPattern;

    patterns.push({
      pattern,
      rawPattern,
      negated,
      enabled: trimmed.length > 0 && !trimmed.startsWith("#"),
      source: options.source ?? "inline",
      lineNumber: index + 1,
    });
  }

  return {
    ok: true,
    status: "loaded",
    patterns,
    rawContent: source,
    warnings: [],
  };
}


export function normalizeLoadedProcliIgnore(
  input: Partial<LoadedProcliIgnore> & {
    ok?: boolean;
    status?: string;
    patterns?: Array<Partial<ProcliIgnorePattern> | string>;
  },
): LoadedProcliIgnore {
  const patterns = (input.patterns ?? [])
    .map((pattern, index) => normalizeProcliIgnorePattern(pattern, index))
    .filter((pattern): pattern is ProcliIgnorePattern => pattern !== undefined);

  return {
    ok: true,
    status: "loaded",
    rootPath: input.rootPath ? normalizePath(input.rootPath) : undefined,
    ignorePath: input.ignorePath ? normalizePath(input.ignorePath) : undefined,
    patterns,
    rawContent: input.rawContent,
    warnings: (input.warnings ?? [])
      .map((warning) => String(warning).trim())
      .filter((warning) => warning.length > 0),
  };
}

export function createEmptyProcliIgnore(options: {
  rootPath?: string;
  ignorePath?: string;
} = {}): LoadedProcliIgnore {
  return {
    ok: true,
    status: "empty",
    rootPath: options.rootPath ? normalizePath(options.rootPath) : undefined,
    ignorePath: options.ignorePath ? normalizePath(options.ignorePath) : undefined,
    patterns: [],
    rawContent: "",
    warnings: ["No ignore file found."],
  } as LoadedProcliIgnore;
}

export function createProcliIgnoreFileContent(patterns: string[]): string {
  const sourcePatterns = patterns.slice();
  const lines: string[] = [];

  for (const rawPattern of sourcePatterns) {
    const pattern = normalizeIgnorePattern(rawPattern);

    if (pattern.length === 0) {
      lines.push("");
      continue;
    }

    if (
      pattern.startsWith("#") &&
      lines.length > 0 &&
      lines[lines.length - 1] !== ""
    ) {
      lines.push("");
    }

    lines.push(pattern);
  }

  if (lines.length === 0) {
    return "";
  }

  return `${lines.join("\n")}\n`;
}


export function hasLoadedProcliIgnore(
  ignore: ProcliIgnoreLoadResult | undefined,
): boolean {
  return Boolean(
    ignore &&
      ignore.ok === true &&
      ignore.status === "loaded" &&
      ignore.patterns.length > 0,
  );
}

export function getLoadedProcliIgnorePatternCount(
  ignore: ProcliIgnoreLoadResult | undefined,
): number {
  if (!ignore || !ignore.ok) {
    return 0;
  }

  return ignore.patterns.filter(
    (pattern) =>
      pattern.enabled !== false &&
      pattern.pattern.trim().length > 0 &&
      !pattern.pattern.trim().startsWith("#"),
  ).length;
}


function normalizeProcliIgnorePattern(
  input: Partial<ProcliIgnorePattern> | string,
  index: number,
): ProcliIgnorePattern | undefined {
  const rawPattern =
    typeof input === "string"
      ? input
      : input.rawPattern ?? input.pattern ?? "";

  const normalizedRawPattern = normalizeIgnorePattern(rawPattern);
  const negated =
    typeof input === "string"
      ? normalizedRawPattern.startsWith("!")
      : input.negated ?? normalizedRawPattern.startsWith("!");

  const pattern =
    typeof input === "string"
      ? negated
        ? normalizeIgnorePattern(normalizedRawPattern.slice(1))
        : normalizedRawPattern
      : normalizeIgnorePattern(
          input.pattern ??
            (negated ? normalizedRawPattern.slice(1) : normalizedRawPattern),
        );

  return {
    pattern,
    rawPattern: normalizedRawPattern,
    negated,
    enabled:
      typeof input === "string"
        ? pattern.trim().length > 0 && !pattern.trim().startsWith("#")
        : input.enabled ??
          (pattern.trim().length > 0 && !pattern.trim().startsWith("#")),
    source: typeof input === "string" ? "inline" : input.source ?? "inline",
    lineNumber: typeof input === "string" ? index + 1 : input.lineNumber ?? index + 1,
  };
}


function normalizeIgnorePattern(pattern: string): string {
  return String(pattern ?? "")
    .replace(/\\/g, "/")
    .replace(/\/+/g, "/")
    .trim();
}

function normalizePath(filePath: string): string {
  return String(filePath ?? "")
    .replace(/\\/g, "/")
    .replace(/\/+/g, "/")
    .replace(/^\.\/+/, "");
}
