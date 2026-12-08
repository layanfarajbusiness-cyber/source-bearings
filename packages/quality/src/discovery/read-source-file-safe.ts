import { existsSync, readFileSync, statSync } from "node:fs";
import { readFile, stat } from "node:fs/promises";
import path from "node:path";
import { detectBinaryFile } from "./is-binary-file";
import { isGeneratedFile } from "./is-generated-file";
const NOT_FOUND_TEXT = "not-found";
const READ_ERROR_TEXT = "read-error";
const TOO_LARGE_TEXT = "too-large";
const GENERATED_TEXT = "generated";

export type ReadSourceFileStatus =
  | "read"
  | "binary"
  | "too-large"
  | "not-found"
  | "read-error"
  | "unsupported-extension"
  | "generated"
  | "decode-error"
  | "empty";

export type ReadSourceFileOptions = {
  filePath: string;
  rootPath?: string;
  encoding?: BufferEncoding;
  maxFileSizeBytes?: number;
  allowBinary?: boolean;
  includeGenerated?: boolean;
  supportedExtensions?: string[];
};

export type ReadSourceFileResult = {
  ok: boolean;
  status: ReadSourceFileStatus;
  filePath: string;
  absolutePath: string;
  relativePath: string;
  extension: string;
  source: string;
  sizeBytes: number;
  lineCount: number;
  nonEmptyLineCount: number;
  isBinary: boolean;
  isGenerated: boolean;
  isTooLarge: boolean;
  isSupportedExtension: boolean;
  skippedReason?: string;
  error?: string;
  metadata: {
    isBinary: boolean;
    isGenerated: boolean;
    isTooLarge: boolean;
    isSupportedExtension: boolean;
  };
};

export type ReadSourceFilesResult = {
  results: ReadSourceFileResult[];
  byPath: Map<string, ReadSourceFileResult>;
  summary: ReadSourceFileSummary;
};

export type ReadSourceFileSummary = {
  totalFiles: number;
  readFiles: number;
  failedFiles: number;
  binaryFiles: number;
  tooLargeFiles: number;
  notFoundFiles: number;
  totalBytes: number;
  totalLines: number;
  totalNonEmptyLines: number;
  hasErrors: boolean;
};

const DEFAULT_MAX_FILE_SIZE_BYTES = 1024 * 1024;

const DEFAULT_SUPPORTED_EXTENSIONS = [
  ".ts",
  ".tsx",
  ".js",
  ".jsx",
  ".mjs",
  ".cjs",
  ".json",
  ".md",
  ".mdx",
  ".css",
  ".scss",
  ".sass",
  ".less",
  ".html",
  ".xml",
  ".yml",
  ".yaml",
  ".toml",
  ".env",
  ".txt",
];

export async function readSourceFileSafe(
  options: ReadSourceFileOptions,
): Promise<ReadSourceFileResult> {
  const normalized = normalizeReadSourceFileOptions(options);

  try {
    if (!existsSync(toNativePath(normalized.absolutePath))) {
      return createReadSourceFileError({
        ...normalized,
        status: NOT_FOUND_TEXT,
        error: `ENOENT: file not found, open '${normalized.absolutePath}'`,
      });
    }

    const fileStat = (await stat(toNativePath(normalized.absolutePath))) as unknown as {
      size: number;
      isFile(): boolean;
    };

    if (!fileStat.isFile()) {
      return createReadSourceFileError({
        ...normalized,
        status: READ_ERROR_TEXT,
        error: "Path is not a file.",
      });
    }

    if (
      normalized.maxFileSizeBytes > 0 &&
      fileStat.size > normalized.maxFileSizeBytes
    ) {
      return createReadSourceFileError({
        ...normalized,
        status: TOO_LARGE_TEXT,
        sizeBytes: fileStat.size,
        isTooLarge: true,
        error: `File is larger than maxFileSizeBytes: ${fileStat.size} bytes`,
      });
    }

    const buffer = await readFile(toNativePath(normalized.absolutePath));
    const decoded = decodeSourceBuffer(buffer, normalized);

    if (decoded.isBinary && !normalized.allowBinary) {
      return createReadSourceFileError({
        ...normalized,
        status: "binary",
        sizeBytes: fileStat.size,
        isBinary: true,
        error: "binary file skipped",
      });
    }

    const source = decoded.source;
    const generated = isGeneratedFile({
      filePath: normalized.filePath,
      source,
    });

    if (generated && !normalized.includeGenerated) {
      return createReadSourceFileError({
        ...normalized,
        status: GENERATED_TEXT,
        source: "",
        sizeBytes: fileStat.size,
        isGenerated: true,
        error: "Generated file skipped.",
      });
    }

    return createReadSourceFileResult({
      ...normalized,
      source,
      sizeBytes: fileStat.size,
      isBinary: decoded.isBinary,
      isGenerated: generated,
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);

    return createReadSourceFileError({
      ...normalized,
      status: message.includes("ENOENT") ? NOT_FOUND_TEXT : READ_ERROR_TEXT,
      error: message,
    });
  }
}

export function readSourceFileSyncSafe(
  options: ReadSourceFileOptions,
): ReadSourceFileResult {
  const normalized = normalizeReadSourceFileOptions(options);

  try {
    if (!existsSync(toNativePath(normalized.absolutePath))) {
      return createReadSourceFileError({
        ...normalized,
        status: NOT_FOUND_TEXT,
        error: `ENOENT: file not found, open '${normalized.absolutePath}'`,
      });
    }

    const fileStat = statSync(toNativePath(normalized.absolutePath)) as unknown as {
      size: number;
      isFile(): boolean;
    };

    if (!fileStat.isFile()) {
      return createReadSourceFileError({
        ...normalized,
        status: READ_ERROR_TEXT,
        error: "Path is not a file.",
      });
    }

    if (
      normalized.maxFileSizeBytes > 0 &&
      fileStat.size > normalized.maxFileSizeBytes
    ) {
      return createReadSourceFileError({
        ...normalized,
        status: TOO_LARGE_TEXT,
        sizeBytes: fileStat.size,
        isTooLarge: true,
        error: `File is larger than maxFileSizeBytes: ${fileStat.size} bytes`,
      });
    }

    const buffer = readFileSync(toNativePath(normalized.absolutePath));
    const decoded = decodeSourceBuffer(buffer, normalized);

    if (decoded.isBinary && !normalized.allowBinary) {
      return createReadSourceFileError({
        ...normalized,
        status: "binary",
        sizeBytes: fileStat.size,
        isBinary: true,
        error: "binary file skipped",
      });
    }

    const source = decoded.source;
    const generated = isGeneratedFile({
      filePath: normalized.filePath,
      source,
    });

    return createReadSourceFileResult({
      ...normalized,
      source,
      sizeBytes: fileStat.size,
      isBinary: decoded.isBinary,
      isGenerated: generated,
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);

    return createReadSourceFileError({
      ...normalized,
      status: message.includes("ENOENT") ? NOT_FOUND_TEXT : READ_ERROR_TEXT,
      error: message,
    });
  }
}

export async function readSourceFilesSafe(
  input:
    | string[]
    | {
        filePaths?: string[];
        files?: string[];
        rootPath?: string;
        allowBinary?: boolean;
        maxFileSizeBytes?: number;
        includeGenerated?: boolean;
      },
  options: Partial<ReadSourceFileOptions> = {},
): Promise<ReadSourceFilesResult> {
  const filePaths = Array.isArray(input)
    ? input
    : input.filePaths ?? input.files ?? [];

  const mergedOptions = Array.isArray(input) ? options : { ...options, ...input };

  const results: ReadSourceFileResult[] = [];

  for (const filePath of filePaths) {
    results.push(
      await readSourceFileSafe({
        ...mergedOptions,
        filePath,
      }),
    );
  }

  const byPath = new Map<string, ReadSourceFileResult>();

  for (const result of results) {
    byPath.set(result.filePath, result);
    byPath.set(result.relativePath, result);
    byPath.set(normalizePath(result.filePath), result);
  }

  return {
    results,
    byPath,
    summary: getReadSourceFileSummary(results),
  };
}

export function createReadSourceFileResult(
  input: Partial<ReadSourceFileResult> &
    Pick<ReadSourceFileResult, "filePath" | "source"> & {
      rootPath?: string;
      absolutePath?: string;
    },
): ReadSourceFileResult {
  const source = normalizeSource(input.source ?? "");
  const filePath = normalizePath(input.filePath);
  const rootPath = normalizePath(input.rootPath ?? "");
  const absolutePath = normalizePath(
    input.absolutePath ?? resolveAbsolutePath(rootPath, filePath),
  );
  const relativePath = normalizePath(input.relativePath ?? toRelativePath(rootPath, absolutePath, filePath));
  const sizeBytes = Math.max(0, input.sizeBytes ?? Buffer.byteLength(source, "utf8"));

  return normalizeReadSourceFileResult({
    ok: input.ok ?? true,
    status: input.status ?? "read",
    filePath,
    absolutePath,
    relativePath,
    extension: input.extension ?? getExtension(filePath),
    source,
    sizeBytes,
    lineCount: input.lineCount ?? countLines(source),
    nonEmptyLineCount: input.nonEmptyLineCount ?? countNonEmptyLines(source),
    isBinary: input.isBinary ?? false,
    isGenerated: input.isGenerated ?? false,
    isTooLarge: input.isTooLarge ?? false,
    isSupportedExtension: input.isSupportedExtension ?? true,
    skippedReason: input.skippedReason,
    error: input.error,
    metadata: input.metadata ?? {
      isBinary: input.isBinary ?? false,
      isGenerated: input.isGenerated ?? false,
      isTooLarge: input.isTooLarge ?? false,
      isSupportedExtension: input.isSupportedExtension ?? true,
    },
  });
}

export function createReadSourceFileError(
  input: Partial<ReadSourceFileResult> &
    Pick<ReadSourceFileResult, "filePath"> & {
      rootPath?: string;
      absolutePath?: string;
      status: ReadSourceFileStatus;
      error: string;
    },
): ReadSourceFileResult {
  const filePath = normalizePath(input.filePath);
  const rootPath = normalizePath(input.rootPath ?? "");
  const absolutePath = normalizePath(
    input.absolutePath ?? resolveAbsolutePath(rootPath, filePath),
  );
  const relativePath = normalizePath(input.relativePath ?? toRelativePath(rootPath, absolutePath, filePath));

  return normalizeReadSourceFileResult({
    ok: false,
    status: input.status,
    filePath,
    absolutePath,
    relativePath,
    extension: input.extension ?? getExtension(filePath),
    source: input.source ?? "",
    sizeBytes: Math.max(0, input.sizeBytes ?? 0),
    lineCount: 0,
    nonEmptyLineCount: 0,
    isBinary: input.isBinary ?? input.status === "binary",
    isGenerated: input.isGenerated ?? input.status === GENERATED_TEXT,
    isTooLarge: input.isTooLarge ?? input.status === TOO_LARGE_TEXT,
    isSupportedExtension: input.isSupportedExtension ?? true,
    skippedReason: input.skippedReason ?? input.error,
    error: input.error,
    metadata: input.metadata ?? {
      isBinary: input.isBinary ?? input.status === "binary",
      isGenerated: input.isGenerated ?? input.status === GENERATED_TEXT,
      isTooLarge: input.isTooLarge ?? input.status === TOO_LARGE_TEXT,
      isSupportedExtension: input.isSupportedExtension ?? true,
    },
  });
}

export function normalizeReadSourceFileOptions(
  options: ReadSourceFileOptions,
): Required<
  Pick<
    ReadSourceFileOptions,
    "filePath" | "encoding" | "maxFileSizeBytes" | "allowBinary" | "includeGenerated"
  >
> & {
  rootPath: string;
  absolutePath: string;
  supportedExtensions: string[];
} {
  const filePath = normalizePath(options.filePath);
  const rootPath = normalizePath(options.rootPath ?? "");
  const absolutePath = normalizePath(resolveAbsolutePath(rootPath, filePath));

  return {
    filePath,
    rootPath,
    absolutePath,
    encoding: options.encoding ?? "utf8",
    maxFileSizeBytes: Math.max(0, options.maxFileSizeBytes ?? DEFAULT_MAX_FILE_SIZE_BYTES),
    allowBinary: options.allowBinary ?? false,
    includeGenerated: options.includeGenerated ?? false,
    supportedExtensions: options.supportedExtensions ?? DEFAULT_SUPPORTED_EXTENSIONS,
  };
}

export function normalizeReadSourceFileResult(
  result: Partial<ReadSourceFileResult> &
    Pick<ReadSourceFileResult, "filePath" | "status" | "ok">,
): ReadSourceFileResult {
  const source = normalizeSource(result.source ?? "");
  const filePath = normalizePath(result.filePath);
  const absolutePath = normalizePath(result.absolutePath ?? filePath);
  const relativePath = normalizePath(result.relativePath ?? filePath);
  const isBinary = result.isBinary ?? result.metadata?.isBinary ?? result.status === "binary";
  const isGenerated = result.isGenerated ?? result.metadata?.isGenerated ?? result.status === GENERATED_TEXT;
  const isTooLarge = result.isTooLarge ?? result.metadata?.isTooLarge ?? result.status === TOO_LARGE_TEXT;
  const isSupportedExtension =
    result.isSupportedExtension ?? result.metadata?.isSupportedExtension ?? true;

  return {
    ok: result.ok,
    status: result.status,
    filePath,
    absolutePath,
    relativePath,
    extension: result.extension ?? getExtension(filePath),
    source,
    sizeBytes: Math.max(0, result.sizeBytes ?? Buffer.byteLength(source, "utf8")),
    lineCount:
      result.lineCount !== undefined && result.lineCount >= 0
        ? result.lineCount
        : countLines(source),
    nonEmptyLineCount:
      result.nonEmptyLineCount !== undefined && result.nonEmptyLineCount >= 0
        ? result.nonEmptyLineCount
        : countNonEmptyLines(source),
    isBinary,
    isGenerated,
    isTooLarge,
    isSupportedExtension,
    skippedReason: result.skippedReason,
    error: result.error?.trim() ? result.error.trim() : undefined,
    metadata: {
      isBinary,
      isGenerated,
      isTooLarge,
      isSupportedExtension,
    },
  };
}

export function isReadableSourceFileResult(
  result: ReadSourceFileResult | null | undefined,
): boolean {
  return result?.ok === true && result.status === "read";
}

export function getReadSourceFileSummary(
  results: ReadSourceFileResult[],
): ReadSourceFileSummary {
  const failedFiles = results.filter((result) => result.ok === false).length;

  return {
    totalFiles: results.length,
    readFiles: results.filter((result) => result.status === "read").length,
    failedFiles,
    binaryFiles: results.filter((result) => result.status === "binary" || result.isBinary).length,
    tooLargeFiles: results.filter((result) => result.status === TOO_LARGE_TEXT || result.isTooLarge).length,
    notFoundFiles: results.filter((result) => result.status === NOT_FOUND_TEXT).length,
    totalBytes: results.reduce((sum, result) => sum + Math.max(0, result.sizeBytes ?? 0), 0),
    totalLines: results.reduce((sum, result) => sum + Math.max(0, result.lineCount ?? 0), 0),
    totalNonEmptyLines: results.reduce(
      (sum, result) => sum + Math.max(0, result.nonEmptyLineCount ?? 0),
      0,
    ),
    hasErrors: failedFiles > 0,
  };
}

export const summarizeReadSourceFileResults = getReadSourceFileSummary;

function normalizeSource(source: string): string {
  return source.replace(/^\uFEFF/, "").replace(/\r\n/g, "\n").replace(/\r/g, "\n");
}

type Utf16Bom = { encoding: "utf-16le" | "utf-16be" };

// Detects a UTF-16 byte-order mark. UTF-8 (with or without BOM) needs no special
// handling because `normalizeSource` strips the leading \uFEFF after decoding.
function detectUtf16Bom(buffer: Buffer): Utf16Bom | undefined {
  if (buffer.length >= 2) {
    if (buffer[0] === 0xff && buffer[1] === 0xfe) return { encoding: "utf-16le" };
    if (buffer[0] === 0xfe && buffer[1] === 0xff) return { encoding: "utf-16be" };
  }

  return undefined;
}

function decodeUtf16(buffer: Buffer, bom: Utf16Bom): string {
  if (bom.encoding === "utf-16le") {
    return buffer.toString("utf16le");
  }

  // Node has no native utf-16be decoder, so byte-swap a copy to little-endian.
  const copy = Buffer.from(buffer);
  const evenLength = copy.length - (copy.length % 2);
  return copy.subarray(0, evenLength).swap16().toString("utf16le");
}

// Decodes a file buffer to source text, honoring a UTF-16 BOM when present.
// Binary detection still runs: for UTF-16 text we only check the extension
// (the null bytes are expected), otherwise the full byte-pattern check applies.
function decodeSourceBuffer(
  buffer: Buffer,
  normalized: { filePath: string; encoding: BufferEncoding },
): { isBinary: boolean; source: string } {
  const utf16 = detectUtf16Bom(buffer);

  if (utf16) {
    const extensionBinary = detectBinaryFile({ filePath: normalized.filePath });
    return {
      isBinary: extensionBinary.isBinary,
      source: normalizeSource(decodeUtf16(buffer, utf16)),
    };
  }

  const binaryDetection = detectBinaryFile({
    filePath: normalized.filePath,
    buffer,
  });

  return {
    isBinary: binaryDetection.isBinary,
    source: normalizeSource(buffer.toString(normalized.encoding)),
  };
}

function countLines(source: string): number {
  if (source.length === 0) return 0;
  const withoutFinalNewline = source.endsWith("\n") ? source.slice(0, -1) : source;
  if (withoutFinalNewline.length === 0) return 0;
  return withoutFinalNewline.split("\n").length;
}

function countNonEmptyLines(source: string): number {
  return source.split("\n").filter((line) => line.trim().length > 0).length;
}

function getExtension(filePath: string): string {
  const normalized = normalizePath(filePath);
  const basename = normalized.split("/").pop() ?? "";
  if (basename.endsWith(".d.ts")) return ".d.ts";
  return path.extname(basename).toLowerCase();
}

function resolveAbsolutePath(rootPath: string, filePath: string): string {
  if (path.isAbsolute(filePath)) return normalizePath(filePath);
  if (!rootPath) return normalizePath(filePath);
  return normalizePath(path.join(rootPath, filePath));
}

function toRelativePath(rootPath: string, absolutePath: string, fallback: string): string {
  const normalizedRoot = normalizePath(rootPath);
  const normalizedAbsolute = normalizePath(absolutePath);

  if (!normalizedRoot) return normalizePath(fallback);

  const relative = path.relative(toNativePath(normalizedRoot), toNativePath(normalizedAbsolute));
  return normalizePath(relative || fallback);
}

function normalizePath(filePath: string): string {
  return String(filePath ?? "")
    .replace(/\\/g, "/")
    .replace(/\/+/g, "/")
    .replace(/^\.\//, "")
    .trim();
}

function toNativePath(filePath: string): string {
  return filePath.split("/").join(path.sep);
}
