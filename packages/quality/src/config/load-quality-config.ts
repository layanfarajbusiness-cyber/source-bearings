import { readFile } from "node:fs/promises";
import { extname } from "node:path";
import {
  createQualityConfig,
  type PartialQualityConfig,
  type QualityConfig,
} from "./quality-config.types";

const PARSE_ERROR_MESSAGE = "parse-error";
const NOT_FOUND_TEXT = "not-found";

export type LoadQualityConfigStatus =
  | "loaded"
  | "not-found"
  | "unsupported-format"
  | "parse-error"
  | "read-error"
  | "invalid-shape";

export type LoadQualityConfigInput = {
  configPath: string;
};

export type LoadQualityConfigOptions = {
  allowJsonc?: boolean;
  encoding?: BufferEncoding;
};

export type LoadQualityConfigResult = {
  ok: boolean;
  status: LoadQualityConfigStatus;
  configPath: string;
  config?: QualityConfig;
  rawConfig?: PartialQualityConfig;
  source?: string;
  error?: string;
  warnings: string[];
};

const DEFAULT_ENCODING: BufferEncoding = "utf8";

export async function loadQualityConfig(
  input: LoadQualityConfigInput,
  options: LoadQualityConfigOptions = {},
): Promise<LoadQualityConfigResult> {
  const configPath = normalizePath(input.configPath);
  const encoding = options.encoding ?? DEFAULT_ENCODING;

  try {
    const source = await readFile(configPath, encoding);
    const parsed = parseQualityConfigSource(configPath, source, options);

    if (!parsed.ok) {
      return {
        ok: false,
        status: parsed.status,
        configPath,
        source,
        error: parsed.error,
        warnings: parsed.warnings,
      };
    }

    if (!isRecord(parsed.value)) {
      return {
        ok: false,
        status: "invalid-shape",
        configPath,
        source,
        error: "Quality config must be a JSON object.",
        warnings: parsed.warnings,
      };
    }

    const rawConfig = parsed.value as PartialQualityConfig;

    return {
      ok: true,
      status: "loaded",
      configPath,
      config: createQualityConfig(rawConfig),
      rawConfig,
      source,
      warnings: parsed.warnings,
    };
  } catch (error) {
    return {
      ok: false,
      status: isFileNotFoundError(error) ? NOT_FOUND_TEXT : "read-error",
      configPath,
      error: formatError(error),
      warnings: [],
    };
  }
}

export async function loadQualityConfigIfExists(
  configPath: string | undefined,
  options: LoadQualityConfigOptions = {},
): Promise<LoadQualityConfigResult | undefined> {
  if (!configPath) {
    return undefined;
  }

  const result = await loadQualityConfig(
    {
      configPath,
    },
    options,
  );

  return result.status === NOT_FOUND_TEXT ? undefined : result;
}

export function parseQualityConfigSource(
  configPath: string,
  source: string,
  options: LoadQualityConfigOptions = {},
): {
  ok: boolean;
  status: LoadQualityConfigStatus;
  value?: unknown;
  error?: string;
  warnings: string[];
} {
  const normalizedPath = normalizePath(configPath);
  const extension = extname(normalizedPath).toLowerCase();
  const warnings: string[] = [];

  if (!isSupportedConfigExtension(extension, normalizedPath)) {
    return {
      ok: false,
      status: "unsupported-format",
      error: `Unsupported quality config format: ${extension || "(none)"}. Use JSON or JSONC.`,
      warnings,
    };
  }

  const preparedSource =
    options.allowJsonc === false
      ? stripBom(source)
      : stripJsonComments(stripBom(source));

  if (preparedSource.trim().length === 0) {
    return {
      ok: false,
      status: PARSE_ERROR_MESSAGE,
      error: "Quality config file is empty.",
      warnings,
    };
  }

  if (options.allowJsonc !== false && preparedSource !== stripBom(source)) {
    warnings.push("JSONC comments were removed before parsing.");
  }

  try {
    return {
      ok: true,
      status: "loaded",
      value: JSON.parse(removeTrailingCommas(preparedSource)),
      warnings,
    };
  } catch (error) {
    return {
      ok: false,
      status: PARSE_ERROR_MESSAGE,
      error: `Failed to parse quality config JSON: ${formatError(error)}`,
      warnings,
    };
  }
}

export function isSupportedQualityConfigPath(configPath: string): boolean {
  return isSupportedConfigExtension(
    extname(configPath).toLowerCase(),
    normalizePath(configPath),
  );
}

export function normalizeLoadedQualityConfig(
  rawConfig: unknown,
): QualityConfig | undefined {
  if (!isRecord(rawConfig)) {
    return undefined;
  }

  return createQualityConfig(rawConfig as PartialQualityConfig);
}

function isSupportedConfigExtension(
  extension: string,
  configPath: string,
): boolean {
  if (extension === ".json" || extension === ".jsonc") {
    return true;
  }

  const fileName = configPath.split("/").pop() ?? "";

  return fileName === ".qualityrc" || fileName === ".procli-quality";
}

function stripBom(source: string): string {
  return source.replace(/^\uFEFF/, "");
}

function stripJsonComments(source: string): string {
  let output = "";
  let index = 0;
  let inString = false;
  let stringQuote = "";
  let escaped = false;

  while (index < source.length) {
    const char = source[index];
    const nextChar = source[index + 1];

    if (inString) {
      output += char;

      if (escaped) {
        escaped = false;
      } else if (char === "\\") {
        escaped = true;
      } else if (char === stringQuote) {
        inString = false;
        stringQuote = "";
      }

      index += 1;
      continue;
    }

    if (char === '"' || char === "'") {
      inString = true;
      stringQuote = char;
      output += char;
      index += 1;
      continue;
    }

    if (char === "/" && nextChar === "/") {
      index += 2;

      while (index < source.length && source[index] !== "\n") {
        index += 1;
      }

      continue;
    }

    if (char === "/" && nextChar === "*") {
      index += 2;

      while (
        index < source.length &&
        !(source[index] === "*" && source[index + 1] === "/")
      ) {
        index += 1;
      }

      index += 2;
      continue;
    }

    output += char;
    index += 1;
  }

  return output;
}

function removeTrailingCommas(source: string): string {
  let output = "";
  let index = 0;
  let inString = false;
  let stringQuote = "";
  let escaped = false;

  while (index < source.length) {
    const char = source[index];

    if (inString) {
      output += char;

      if (escaped) {
        escaped = false;
      } else if (char === "\\") {
        escaped = true;
      } else if (char === stringQuote) {
        inString = false;
        stringQuote = "";
      }

      index += 1;
      continue;
    }

    if (char === '"' || char === "'") {
      inString = true;
      stringQuote = char;
      output += char;
      index += 1;
      continue;
    }

    if (char === ",") {
      const nextNonWhitespace = findNextNonWhitespace(source, index + 1);

      if (nextNonWhitespace === "}" || nextNonWhitespace === "]") {
        index += 1;
        continue;
      }
    }

    output += char;
    index += 1;
  }

  return output;
}

function findNextNonWhitespace(source: string, startIndex: number): string | undefined {
  for (let index = startIndex; index < source.length; index += 1) {
    const char = source[index];

    if (char && !/\s/.test(char)) {
      return char;
    }
  }

  return undefined;
}

function isFileNotFoundError(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    (error as { code?: unknown }).code === "ENOENT"
  );
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function formatError(error: unknown): string {
  if (error instanceof Error) {
    return `${error.name}: ${error.message}`;
  }

  return String(error);
}

function normalizePath(filePath: string): string {
  return filePath
    .replace(/\\/g, "/")
    .replace(/\/+/g, "/")
    .replace(/^\.\//, "")
    .trim();
}