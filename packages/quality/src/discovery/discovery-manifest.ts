import { shouldSkipPath } from "../ignore/should-skip-path";
import {
  type DiscoveredFileEntry,
  type DiscoveredFileStatus,
  type DiscoveryManifest,
  type FileManifestSummary,
} from "./discover-files.types";
import {
  getDiscoveryFileExtension,
  isDiscoveryTestFilePath,
  normalizeDiscoveryPath,
} from "./discovery-paths";
const INCLUDED_TEXT = "included";

export function normalizeManifestEntry(
  entry: Partial<DiscoveredFileEntry> & {
    filePath: string;
    absolutePath?: string;
  },
): DiscoveredFileEntry {
  const filePath = normalizeDiscoveryPath(entry.filePath);
  const relativePath = normalizeDiscoveryPath(entry.relativePath ?? filePath);
  const absolutePath = normalizeDiscoveryPath(entry.absolutePath ?? filePath);
  const sizeBytes = Math.max(0, entry.sizeBytes ?? 0);
  const lineCount = Math.max(0, entry.lineCount ?? 0);
  const nonEmptyLineCount = Math.max(0, entry.nonEmptyLineCount ?? 0);

  return {
    filePath,
    absolutePath,
    relativePath,
    extension: entry.extension ?? getDiscoveryFileExtension(filePath),
    status: entry.status ?? INCLUDED_TEXT,
    sizeBytes,
    lineCount,
    nonEmptyLineCount,
    skipKind: entry.skipKind,
    skipMessage: entry.skipMessage,
    isBinary: entry.isBinary ?? false,
    isGenerated: entry.isGenerated ?? false,
    isTooLarge: entry.isTooLarge ?? false,
    isSupportedExtension: entry.isSupportedExtension ?? true,
    isTestFile: entry.isTestFile ?? isDiscoveryTestFilePath(filePath),
    ok: entry.status === INCLUDED_TEXT,
    statusReason: entry.skipMessage,
    source: entry.source ?? "",
    metadata: entry.metadata ?? {
      isBinary: entry.isBinary ?? false,
      isGenerated: entry.isGenerated ?? false,
      isTooLarge: entry.isTooLarge ?? false,
      isSupportedExtension: entry.isSupportedExtension ?? true,
    },
    error: entry.error,
  };
}

// Removes physically-duplicate entries (same absolute path) while preserving
// order and keeping the first occurrence. Paths that differ only by case are
// distinct files on a case-sensitive filesystem and are intentionally kept.
export function dedupeManifestEntries(
  entries: DiscoveredFileEntry[],
): DiscoveredFileEntry[] {
  const seen = new Set<string>();
  const deduped: DiscoveredFileEntry[] = [];

  for (const entry of entries) {
    const key = entry.absolutePath || entry.relativePath || entry.filePath;
    if (seen.has(key)) continue;
    seen.add(key);
    deduped.push(entry);
  }

  return deduped;
}

export function createDiscoveryManifest(
  entries: DiscoveredFileEntry[],
  options: { rootPath?: string } = {},
): DiscoveryManifest {
  const normalizedEntries = dedupeManifestEntries(entries.map(normalizeManifestEntry));
  const byPath = new Map<string, DiscoveredFileEntry>();

  for (const entry of normalizedEntries) {
    byPath.set(entry.filePath, entry);
    byPath.set(entry.relativePath, entry);
    byPath.set(normalizeDiscoveryPath(entry.filePath), entry);
  }

  return {
    rootPath: normalizeDiscoveryPath(options.rootPath ?? ""),
    entries: normalizedEntries,
    files: normalizedEntries,
    byPath,
    summary: createFileManifestSummary(normalizedEntries),
    manifest: {
      entries: normalizedEntries,
    },
  };
}

export const createFileManifest = createDiscoveryManifest;

export function createFileManifestSummary(
  entries: DiscoveredFileEntry[],
): FileManifestSummary {
  const byStatus = groupCount(entries, (entry) => entry.status);
  const byExtension = groupCount(entries, (entry) => entry.extension || "<none>");

  return {
    totalFiles: entries.length,
    includedFiles: entries.filter((entry) => entry.status === INCLUDED_TEXT).length,
    skippedFiles: entries.filter((entry) => entry.status === "skipped").length,
    binaryFiles: entries.filter((entry) => entry.isBinary).length,
    generatedFiles: entries.filter((entry) => entry.isGenerated).length,
    tooLargeFiles: entries.filter((entry) => entry.isTooLarge).length,
    totalBytes: entries.reduce((sum, entry) => sum + Math.max(0, entry.sizeBytes), 0),
    totalLines: entries.reduce((sum, entry) => sum + Math.max(0, entry.lineCount), 0),
    totalNonEmptyLines: entries.reduce(
      (sum, entry) => sum + Math.max(0, entry.nonEmptyLineCount),
      0,
    ),
    byStatus,
    byExtension,
    includedCount: entries.filter((entry) => entry.status === INCLUDED_TEXT).length,
    skippedCount: entries.filter((entry) => entry.status === "skipped").length,
  };
}

export function getManifestEntryByPath(
  manifest: DiscoveryManifest,
  filePath: string,
): DiscoveredFileEntry | undefined {
  return manifest.byPath.get(normalizeDiscoveryPath(filePath));
}

export function filterManifestEntries(
  manifestOrEntries: DiscoveryManifest | DiscoveredFileEntry[],
  filters: {
    status?: DiscoveredFileStatus;
    extensions?: string[];
    testFiles?: boolean;
  } = {},
): DiscoveredFileEntry[] {
  const entries = Array.isArray(manifestOrEntries)
    ? manifestOrEntries
    : manifestOrEntries.entries;

  return entries.filter((entry) => {
    if (filters.status && entry.status !== filters.status) return false;

    if (
      filters.extensions &&
      filters.extensions.length > 0 &&
      !filters.extensions.includes(entry.extension)
    ) {
      return false;
    }

    if (filters.testFiles === true && !entry.isTestFile) return false;
    if (filters.testFiles === false && entry.isTestFile) return false;

    return true;
  });
}

export function getIncludedManifestEntries(
  manifest: DiscoveryManifest,
): DiscoveredFileEntry[] {
  return filterManifestEntries(manifest, { status: INCLUDED_TEXT });
}

export function getSkippedManifestEntries(
  manifest: DiscoveryManifest,
): DiscoveredFileEntry[] {
  return filterManifestEntries(manifest, { status: "skipped" });
}

export function groupManifestEntriesByStatus(
  entries: DiscoveredFileEntry[],
): Record<string, DiscoveredFileEntry[]> {
  return groupBy(entries, (entry) => entry.status);
}

export function groupManifestEntriesByExtension(
  entries: DiscoveredFileEntry[],
): Record<string, DiscoveredFileEntry[]> {
  return groupBy(entries, (entry) => entry.extension || "<none>");
}

export function shouldIncludeDiscoveredFile(input: {
  relativePath: string;
  include?: string[];
  exclude?: string[];
  includeGenerated?: boolean;
  includeTests?: boolean;
  allowBinary?: boolean;
  isGenerated?: boolean;
  isBinary?: boolean;
  isTooLarge?: boolean;
  isSupportedExtension?: boolean;
}): boolean {
  if (input.isTooLarge) return false;
  if (input.isSupportedExtension === false) return false;
  if (input.isBinary && input.allowBinary !== true) return false;
  if (input.isGenerated && input.includeGenerated !== true) return false;

  const skip = shouldSkipPath({
    filePath: input.relativePath,
    include: input.include,
    exclude: input.exclude,
    includeGenerated: input.includeGenerated,
    includeTests: input.includeTests,
    includeBinary: input.allowBinary,
  });

  return !skip.skipped;
}

export function hasDiscoverableFiles(manifest: {
  entries?: DiscoveredFileEntry[];
  files?: DiscoveredFileEntry[];
}): boolean {
  const entries = manifest.entries ?? manifest.files ?? [];
  return entries.some((entry) => entry.status === INCLUDED_TEXT);
}

function groupBy<T>(
  items: T[],
  getKey: (item: T) => string,
): Record<string, T[]> {
  const groups: Record<string, T[]> = {};

  for (const item of items) {
    const key = getKey(item);
    groups[key] ??= [];
    groups[key].push(item);
  }

  return groups;
}

function groupCount<T>(
  items: T[],
  getKey: (item: T) => string,
): Record<string, number> {
  const groups: Record<string, number> = {};

  for (const item of items) {
    const key = getKey(item);
    groups[key] = (groups[key] ?? 0) + 1;
  }

  return groups;
}
