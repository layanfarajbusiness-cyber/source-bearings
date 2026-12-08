const READ_ERROR_MESSAGE_2 = "read-error";

const UNSUPPORTED_EXTENSION_TEXT = "unsupported-extension";
const OUTSIDE_ROOT_TEXT = "outside-root";
const READ_ERROR_MESSAGE = READ_ERROR_MESSAGE_2;
const GENERATED_TEXT = "generated";
const TOO_LARGE_TEXT = "too-large";
const INCLUDED_TEXT = "included";

const READ_ERROR_TEXT = READ_ERROR_MESSAGE;
export type FileManifestStatus =
  | "included"
  | "skipped"
  | "read-error"
  | "unknown";

export type FileSkipReason =
  | "ignored"
  | "binary"
  | "generated"
  | "too-large"
  | "unsupported-extension"
  | "outside-root"
  | "read-error"
  | "unknown";

export type FileManifestEntry = {
  filePath: string;
  absolutePath: string;
  relativePath: string;
  extension: string;
  status: FileManifestStatus;
  skipReason?: FileSkipReason;
  skipMessage?: string;
  sizeBytes: number;
  lineCount: number;
  nonEmptyLineCount: number;
  isBinary: boolean;
  isGenerated: boolean;
  isIgnored: boolean;
  isTooLarge: boolean;
  isSupportedExtension: boolean;
  discoveredAt?: string;
  readAt?: string;
  error?: string;
};

export type FileManifestSummary = {
  totalFiles: number;
  includedFiles: number;
  skippedFiles: number;
  readErrorFiles: number;
  totalBytes: number;
  totalLines: number;
  totalNonEmptyLines: number;
  byExtension: Record<string, number>;
  byStatus: Record<FileManifestStatus, number>;
  bySkipReason: Record<FileSkipReason, number>;
};

export type FileManifest = {
  rootPath: string;
  entries: FileManifestEntry[];
  included: FileManifestEntry[];
  skipped: FileManifestEntry[];
  errored: FileManifestEntry[];
  summary: FileManifestSummary;
};

export type CreateFileManifestEntryInput = {
  filePath: string;
  absolutePath?: string;
  rootPath?: string;
  status?: FileManifestStatus;
  skipReason?: FileSkipReason;
  skipMessage?: string;
  sizeBytes?: number;
  lineCount?: number;
  nonEmptyLineCount?: number;
  isBinary?: boolean;
  isGenerated?: boolean;
  isIgnored?: boolean;
  isTooLarge?: boolean;
  isSupportedExtension?: boolean;
  discoveredAt?: string;
  readAt?: string;
  error?: string;
};

export type FileManifestFilter = {
  statuses?: FileManifestStatus[];
  skipReasons?: FileSkipReason[];
  extensions?: string[];
  includeSkipped?: boolean;
  includeErrored?: boolean;
};

const FILE_MANIFEST_STATUSES: FileManifestStatus[] = [
  INCLUDED_TEXT,
  "skipped",
  READ_ERROR_TEXT,
  "unknown",
];

const FILE_SKIP_REASONS: FileSkipReason[] = [
  "ignored",
  "binary",
  GENERATED_TEXT,
  TOO_LARGE_TEXT,
  UNSUPPORTED_EXTENSION_TEXT,
  OUTSIDE_ROOT_TEXT,
  READ_ERROR_TEXT,
  "unknown",
];

export function createFileManifestEntry(
  input: CreateFileManifestEntryInput,
): FileManifestEntry {
  const filePath = normalizePath(input.filePath);
  const rootPath = normalizePath(input.rootPath ?? "");
  const absolutePath = normalizePath(input.absolutePath ?? filePath);
  const relativePath = rootPath
    ? toRelativePath(absolutePath, rootPath)
    : filePath;

  const status = input.status ?? inferFileManifestStatus(input);

  return {
    filePath,
    absolutePath,
    relativePath,
    extension: getFileExtension(filePath),
    status,
    skipReason: input.skipReason,
    skipMessage: normalizeOptionalText(input.skipMessage),
    sizeBytes: normalizeNonNegativeInteger(input.sizeBytes),
    lineCount: normalizeNonNegativeInteger(input.lineCount),
    nonEmptyLineCount: normalizeNonNegativeInteger(input.nonEmptyLineCount),
    isBinary: input.isBinary ?? input.skipReason === "binary",
    isGenerated: input.isGenerated ?? input.skipReason === GENERATED_TEXT,
    isIgnored: input.isIgnored ?? input.skipReason === "ignored",
    isTooLarge: input.isTooLarge ?? input.skipReason === TOO_LARGE_TEXT,
    isSupportedExtension:
      input.isSupportedExtension ?? input.skipReason !== UNSUPPORTED_EXTENSION_TEXT,
    discoveredAt: normalizeOptionalText(input.discoveredAt),
    readAt: normalizeOptionalText(input.readAt),
    error: normalizeOptionalText(input.error),
  };
}

export function createIncludedFileManifestEntry(
  input: Omit<CreateFileManifestEntryInput, "status" | "skipReason">,
): FileManifestEntry {
  return createFileManifestEntry({
    ...input,
    status: INCLUDED_TEXT,
  });
}

export function createSkippedFileManifestEntry(
  input: CreateFileManifestEntryInput & {
    skipReason: FileSkipReason;
  },
): FileManifestEntry {
  return createFileManifestEntry({
    ...input,
    status: "skipped",
  });
}

export function createReadErrorFileManifestEntry(
  input: CreateFileManifestEntryInput & {
    error: string;
  },
): FileManifestEntry {
  return createFileManifestEntry({
    ...input,
    status: READ_ERROR_TEXT,
    skipReason: input.skipReason ?? READ_ERROR_TEXT,
  });
}

export function createFileManifest(
  entries: FileManifestEntry[],
  rootPath = "",
): FileManifest {
  const normalizedEntries = entries
    .map((entry) => normalizeFileManifestEntry(entry))
    .sort(compareFileManifestEntries);

  return {
    rootPath: normalizePath(rootPath),
    entries: normalizedEntries,
    included: normalizedEntries.filter((entry) => entry.status === INCLUDED_TEXT),
    skipped: normalizedEntries.filter((entry) => entry.status === "skipped"),
    errored: normalizedEntries.filter((entry) => entry.status === READ_ERROR_TEXT),
    summary: summarizeFileManifestEntries(normalizedEntries),
  };
}

export function normalizeFileManifestEntry(
  entry: FileManifestEntry,
): FileManifestEntry {
  return createFileManifestEntry(entry);
}

export function summarizeFileManifestEntries(
  entries: FileManifestEntry[],
): FileManifestSummary {
  const summary: FileManifestSummary = {
    totalFiles: entries.length,
    includedFiles: entries.filter((entry) => entry.status === INCLUDED_TEXT).length,
    skippedFiles: entries.filter((entry) => entry.status === "skipped").length,
    readErrorFiles: entries.filter((entry) => entry.status === READ_ERROR_TEXT).length,
    totalBytes: 0,
    totalLines: 0,
    totalNonEmptyLines: 0,
    byExtension: {},
    byStatus: createStatusCountRecord(),
    bySkipReason: createSkipReasonCountRecord(),
  };

  for (const entry of entries) {
    summary.totalBytes += entry.sizeBytes;
    summary.totalLines += entry.lineCount;
    summary.totalNonEmptyLines += entry.nonEmptyLineCount;

    const extension = entry.extension || "(none)";
    summary.byExtension[extension] = (summary.byExtension[extension] ?? 0) + 1;
    summary.byStatus[entry.status] += 1;

    if (entry.skipReason) {
      summary.bySkipReason[entry.skipReason] += 1;
    }
  }

  return summary;
}

export function filterFileManifestEntries(
  entries: FileManifestEntry[],
  filter: FileManifestFilter = {},
): FileManifestEntry[] {
  return entries.filter((entry) => {
    if (filter.statuses?.length && !filter.statuses.includes(entry.status)) {
      return false;
    }

    if (
      filter.skipReasons?.length &&
      (!entry.skipReason || !filter.skipReasons.includes(entry.skipReason))
    ) {
      return false;
    }

    if (
      filter.extensions?.length &&
      !filter.extensions.map(normalizeExtension).includes(entry.extension)
    ) {
      return false;
    }

    if (entry.status === "skipped" && filter.includeSkipped !== true) {
      return false;
    }

    if (entry.status === READ_ERROR_TEXT && filter.includeErrored !== true) {
      return false;
    }

    return true;
  });
}

export function getIncludedManifestEntries(
  entries: FileManifestEntry[],
): FileManifestEntry[] {
  return entries.filter((entry) => entry.status === INCLUDED_TEXT);
}

export function getSkippedManifestEntries(
  entries: FileManifestEntry[],
): FileManifestEntry[] {
  return entries.filter((entry) => entry.status === "skipped");
}

export function getErroredManifestEntries(
  entries: FileManifestEntry[],
): FileManifestEntry[] {
  return entries.filter((entry) => entry.status === READ_ERROR_TEXT);
}

export function getManifestEntryByPath(
  entries: FileManifestEntry[],
  filePath: string,
): FileManifestEntry | undefined {
  const normalizedPath = normalizePath(filePath);

  return entries.find(
    (entry) =>
      entry.filePath === normalizedPath ||
      entry.relativePath === normalizedPath ||
      entry.absolutePath === normalizedPath,
  );
}

export function hasManifestReadErrors(entries: FileManifestEntry[]): boolean {
  return entries.some((entry) => entry.status === READ_ERROR_TEXT);
}

export function hasManifestSkippedFiles(entries: FileManifestEntry[]): boolean {
  return entries.some((entry) => entry.status === "skipped");
}

export function compareFileManifestEntries(
  left: FileManifestEntry,
  right: FileManifestEntry,
): number {
  return (
    compareManifestStatus(left.status, right.status) ||
    left.relativePath.localeCompare(right.relativePath) ||
    left.filePath.localeCompare(right.filePath)
  );
}

export function normalizePath(filePath: string): string {
  return filePath.replace(/\\/g, "/").replace(/\/+/g, "/").replace(/^\.\//, "").trim();
}

function inferFileManifestStatus(
  input: CreateFileManifestEntryInput,
): FileManifestStatus {
  if (input.error || input.skipReason === READ_ERROR_TEXT) {
    return READ_ERROR_TEXT;
  }

  if (input.skipReason) {
    return "skipped";
  }

  return INCLUDED_TEXT;
}

function toRelativePath(absolutePath: string, rootPath: string): string {
  const normalizedAbsolutePath = normalizePath(absolutePath);
  const normalizedRootPath = normalizePath(rootPath);

  if (!normalizedRootPath) {
    return normalizedAbsolutePath;
  }

  if (normalizedAbsolutePath === normalizedRootPath) {
    return "";
  }

  if (normalizedAbsolutePath.startsWith(`${normalizedRootPath}/`)) {
    return normalizedAbsolutePath.slice(normalizedRootPath.length + 1);
  }

  return normalizedAbsolutePath;
}

function getFileExtension(filePath: string): string {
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

function normalizeOptionalText(value: unknown): string | undefined {
  if (typeof value !== "string") {
    return undefined;
  }

  const normalized = value.replace(/\s+/g, " ").trim();

  return normalized ? normalized : undefined;
}

function normalizeNonNegativeInteger(value: unknown): number {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    return 0;
  }

  return Math.max(0, Math.floor(value));
}

function createStatusCountRecord(): Record<FileManifestStatus, number> {
  return {
    included: 0,
    skipped: 0,
    [READ_ERROR_MESSAGE]: 0,
    unknown: 0,
  };
}

function createSkipReasonCountRecord(): Record<FileSkipReason, number> {
  return {
    ignored: 0,
    binary: 0,
    generated: 0,
    [TOO_LARGE_TEXT]: 0,
    [UNSUPPORTED_EXTENSION_TEXT]: 0,
    [OUTSIDE_ROOT_TEXT]: 0,
    [READ_ERROR_MESSAGE]: 0,
    unknown: 0,
  };
}

function compareManifestStatus(
  left: FileManifestStatus,
  right: FileManifestStatus,
): number {
  const rank: Record<FileManifestStatus, number> = {
    included: 1,
    skipped: 2,
    [READ_ERROR_MESSAGE]: 3,
    unknown: 4,
  };

  return rank[left] - rank[right];
}