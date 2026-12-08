export const BINARY_FILE_EXTENSIONS = [
  ".png",
  ".jpg",
  ".jpeg",
  ".gif",
  ".webp",
  ".ico",
  ".svgz",
  ".pdf",
  ".zip",
  ".tar",
  ".gz",
  ".rar",
  ".7z",
  ".exe",
  ".dll",
  ".so",
  ".dylib",
  ".wasm",
  ".woff",
  ".woff2",
  ".ttf",
  ".otf",
  ".mp3",
  ".mp4",
  ".mov",
  ".avi",
  ".bin",
] as const;

export const TEXT_FILE_EXTENSIONS = [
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
  ".sql",
  ".sh",
  ".bash",
  ".zsh",
  ".py",
  ".go",
  ".rs",
  ".java",
  ".kt",
  ".cs",
  ".php",
  ".rb",
] as const;

export type BinaryFileInput =
  | string
  | {
      filePath: string;
      source?: string;
      bytes?: Uint8Array;
      buffer?: Buffer;
    };

export type NormalizedBinaryFileInput = {
  filePath: string;
  extension: string;
  source?: string;
  bytes?: Uint8Array;
  buffer?: Buffer;
};

export type BinaryFileDetection = {
  filePath: string;
  extension: string;
  isBinary: boolean;
  isText: boolean;
  reason: string;
};

export function normalizeBinaryFileInput(
  input: BinaryFileInput,
): NormalizedBinaryFileInput {
  const objectInput = typeof input === "string" ? { filePath: input } : input;
  const filePath = normalizePath(objectInput.filePath);

  return {
    filePath,
    extension: getFileExtension(filePath),
    source: objectInput.source,
    bytes: objectInput.bytes,
    buffer: objectInput.buffer,
  };
}

export function getFileExtension(filePath: string): string {
  const normalized = normalizePath(filePath);
  const basename = normalized.split("/").pop() ?? "";
  const lower = basename.toLowerCase();

  const generatedSuffixes = [
    ".generated.ts",
    ".generated.tsx",
    ".codegen.ts",
    ".pb.ts",
    ".grpc.ts",
  ];

  for (const suffix of generatedSuffixes) {
    if (lower.endsWith(suffix)) return suffix;
  }

  const index = lower.lastIndexOf(".");
  return index >= 0 ? lower.slice(index) : "";
}

export function hasBinaryFileExtension(filePath: string): boolean {
  const extension = getFileExtension(filePath);
  return BINARY_FILE_EXTENSIONS.includes(extension as never);
}

export function hasTextFileExtension(filePath: string): boolean {
  const extension = getFileExtension(filePath);
  return TEXT_FILE_EXTENSIONS.includes(extension as never);
}

export function isTextFile(filePath: string): boolean {
  return hasTextFileExtension(filePath);
}

export function isBinaryFile(input: BinaryFileInput): boolean {
  return detectBinaryFile(input).isBinary;
}

export function detectBinaryFile(input: BinaryFileInput): BinaryFileDetection {
  const normalized = normalizeBinaryFileInput(input);

  const bytes = normalized.bytes ?? normalized.buffer;
  if (bytes && hasBinaryBytePattern(bytes)) {
    return {
      filePath: normalized.filePath,
      extension: normalized.extension,
      isBinary: true,
      isText: false,
      reason: "binary byte pattern",
    };
  }

  if (hasBinaryFileExtension(normalized.filePath)) {
    return {
      filePath: normalized.filePath,
      extension: normalized.extension,
      isBinary: true,
      isText: false,
      reason: `binary extension ${normalized.extension}`,
    };
  }

  if (hasTextFileExtension(normalized.filePath)) {
    return {
      filePath: normalized.filePath,
      extension: normalized.extension,
      isBinary: false,
      isText: true,
      reason: "text extension",
    };
  }

  return {
    filePath: normalized.filePath,
    extension: normalized.extension,
    isBinary: false,
    isText: true,
    reason: "default text",
  };
}

export function isLikelyBinaryContent(bytes: Uint8Array | Buffer): boolean {
  return containsNullByte(bytes);
}

function containsNullByte(bytes: Uint8Array | Buffer): boolean {
  const limit = Math.min(bytes.length, 8000);

  for (let index = 0; index < limit; index += 1) {
    if (bytes[index] === 0) return true;
  }

  return false;
}

function normalizePath(filePath: string): string {
  return String(filePath ?? "")
    .replace(/\\/g, "/")
    .replace(/\/+/g, "/")
    .replace(/^\.\//, "")
    .trim();
}


export type BinaryFileKind =
  | "image"
  | "font"
  | "document"
  | "archive"
  | "executable"
  | "media"
  | "wasm"
  | "text"
  | "unknown";

export function isBinaryBuffer(buffer: Uint8Array | Buffer): boolean {
  return hasBinaryBytePattern(buffer);
}

export function hasBinaryBytePattern(buffer: Uint8Array | Buffer): boolean {
  if (!buffer || buffer.length === 0) return false;

  const limit = Math.min(buffer.length, 8000);
  let suspiciousControlBytes = 0;

  for (let index = 0; index < limit; index += 1) {
    const byte = buffer[index];

    if (byte === 0) return true;

    const isAllowedControlByte = byte === 9 || byte === 10 || byte === 13;
    if (byte < 32 && !isAllowedControlByte) {
      suspiciousControlBytes += 1;
    }
  }

  return suspiciousControlBytes / Math.max(limit, 1) > 0.1;
}

export function isProbablyTextBuffer(buffer: Uint8Array | Buffer): boolean {
  return !hasBinaryBytePattern(buffer);
}

export function isBinaryFileExtension(extension: string): boolean {
  const normalized = normalizeExtension(extension);
  return BINARY_FILE_EXTENSIONS.includes(normalized as never);
}

export function isTextFileExtension(extension: string): boolean {
  const normalized = normalizeExtension(extension);
  return TEXT_FILE_EXTENSIONS.includes(normalized as never);
}

export function detectBinaryFileKind(input: string | BinaryFileInput): BinaryFileKind {
  const filePath = typeof input === "string" ? input : input.filePath;
  const extension = getFileExtension(filePath);

  if ([".png", ".jpg", ".jpeg", ".gif", ".webp", ".ico", ".svgz"].includes(extension)) {
    return "image";
  }

  if ([".woff", ".woff2", ".ttf", ".otf"].includes(extension)) {
    return "font";
  }

  if ([".pdf"].includes(extension)) {
    return "document";
  }

  if ([".zip", ".tar", ".gz", ".rar", ".7z"].includes(extension)) {
    return "archive";
  }

  if ([".exe", ".dll", ".so", ".dylib"].includes(extension)) {
    return "executable";
  }

  if ([".mp3", ".mp4", ".mov", ".avi"].includes(extension)) {
    return "media";
  }

  if (extension === ".wasm") {
    return "wasm";
  }

  if (isTextFileExtension(extension)) {
    return "text";
  }

  return "unknown";
}

export function getBinaryFileReason(input: BinaryFileInput): string {
  const detection = detectBinaryFile(input);

  if (detection.isBinary) {
    return detection.reason;
  }

  return detection.reason.includes("text") ? detection.reason : "text file";
}

function normalizeExtension(extension: string): string {
  const normalized = String(extension ?? "").trim().toLowerCase();
  return normalized.startsWith(".") ? normalized : `.${normalized}`;
}
