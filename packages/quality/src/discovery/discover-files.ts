import { lstat, readdir, realpath, stat } from "node:fs/promises";
import { lstatSync, readdirSync, realpathSync, statSync } from "node:fs";
import path from "node:path";
import {
  readSourceFileSafe,
  readSourceFileSyncSafe,
  type ReadSourceFileResult,
} from "./read-source-file-safe";
import { isGeneratedFile } from "./is-generated-file";
import { isBinaryFile } from "./is-binary-file";
import { isMinifiedSourceFile } from "./is-minified-file";
import { isGitLfsPointer } from "./is-lfs-pointer";
import { shouldSkipPath } from "../ignore/should-skip-path";
import {
  loadGitignoreMatcher,
  loadGitignoreMatcherSync,
} from "../ignore/load-gitignore";
import type { GitignoreMatcher } from "../ignore/gitignore-matcher";
import {
  type DiscoveredFileEntry,
  type DiscoveredFileStatus,
  type DiscoverFilesOptions,
  type DiscoveryManifest,
  type NormalizedDiscoverFilesOptions,
} from "./discover-files.types";

// Discovery options plus the loaded `.gitignore` matcher and the canonical root
// path, threaded through the walk so they are computed once per scan.
type DiscoveryContext = NormalizedDiscoverFilesOptions & {
  gitignoreMatcher?: GitignoreMatcher;
  rootRealPath?: string;
};

type ChildKind = "file" | "directory" | "skip";
import {
  normalizeDiscoverFileOptions,
} from "./discover-file-options";
import {
  createDiscoveryManifest,
  createFileManifest,
  createFileManifestSummary,
  dedupeManifestEntries,
  filterManifestEntries,
  getIncludedManifestEntries,
  getManifestEntryByPath,
  getSkippedManifestEntries,
  groupManifestEntriesByExtension,
  groupManifestEntriesByStatus,
  hasDiscoverableFiles,
  normalizeManifestEntry,
  shouldIncludeDiscoveredFile,
} from "./discovery-manifest";
import {
  getDiscoveryFileExtension,
  hasExcessivePathLength,
  isDiscoveryTestFilePath,
  normalizeDiscoveryPath,
  toNativeDiscoveryPath,
} from "./discovery-paths";

export type {
  DiscoveredFileEntry,
  DiscoveredFileStatus,
  DiscoverFilesOptions,
  DiscoveryManifest,
  FileManifest,
  FileManifestSummary,
} from "./discover-files.types";

export {
  createDiscoveryManifest,
  createFileManifest,
  createFileManifestSummary,
  dedupeManifestEntries,
  filterManifestEntries,
  getIncludedManifestEntries,
  getManifestEntryByPath,
  getSkippedManifestEntries,
  groupManifestEntriesByExtension,
  groupManifestEntriesByStatus,
  hasDiscoverableFiles,
  normalizeManifestEntry,
  shouldIncludeDiscoveredFile,
} from "./discovery-manifest";


export {
  getDiscoverableFileExtensions,
  normalizeDiscoverFileOptions,
} from "./discover-file-options";

export async function discoverFiles(
  rootPathOrOptions: string | DiscoverFilesOptions = {},
  maybeOptions: DiscoverFilesOptions = {},
): Promise<DiscoveryManifest> {
  const options = normalizeDiscoverFileOptions(
    typeof rootPathOrOptions === "string"
      ? { ...maybeOptions, rootPath: rootPathOrOptions }
      : rootPathOrOptions,
  );

  const entries: DiscoveredFileEntry[] = [];

  const context: DiscoveryContext = {
    ...options,
    gitignoreMatcher: options.respectGitignore
      ? await loadGitignoreMatcher({ rootPath: options.rootPath })
      : undefined,
    rootRealPath: await resolveRealPathAsync(options.rootPath),
  };

  await collectDiscoveryEntriesAsync(options.rootPath, entries, context);

  return createDiscoveryManifest(entries, {
    rootPath: options.rootPath,
  });
}

export function discoverFilesSync(
  rootPathOrOptions: string | DiscoverFilesOptions = {},
  maybeOptions: DiscoverFilesOptions = {},
): DiscoveryManifest {
  const options = normalizeDiscoverFileOptions(
    typeof rootPathOrOptions === "string"
      ? { ...maybeOptions, rootPath: rootPathOrOptions }
      : rootPathOrOptions,
  );

  const entries: DiscoveredFileEntry[] = [];

  const context: DiscoveryContext = {
    ...options,
    gitignoreMatcher: options.respectGitignore
      ? loadGitignoreMatcherSync({ rootPath: options.rootPath })
      : undefined,
    rootRealPath: resolveRealPathSync(options.rootPath),
  };

  collectDiscoveryEntriesSync(options.rootPath, entries, context);

  return createDiscoveryManifest(entries, {
    rootPath: options.rootPath,
  });
}


async function collectDiscoveryEntriesAsync(
  rootPath: string,
  entries: DiscoveredFileEntry[],
  options: DiscoveryContext,
): Promise<void> {
  const info = await stat(toNativeDiscoveryPath(rootPath)).catch(() => undefined);

  if (!info) {
    return;
  }

  if (info.isFile()) {
    const discoveryRoot = normalizeDiscoveryPath(path.dirname(rootPath));
    const entry = await createEntryFromFile(discoveryRoot, rootPath, options);

    if (entry) {
      entries.push(entry);
    }

    return;
  }

  if (info.isDirectory()) {
    await walkAsync(rootPath, rootPath, entries, options);
  }
}

function collectDiscoveryEntriesSync(
  rootPath: string,
  entries: DiscoveredFileEntry[],
  options: DiscoveryContext,
): void {
  let info: ReturnType<typeof statSync>;

  try {
    info = statSync(toNativeDiscoveryPath(rootPath));
  } catch {
    return;
  }

  if (info.isFile()) {
    const discoveryRoot = normalizeDiscoveryPath(path.dirname(rootPath));
    const entry = createEntryFromFileSync(discoveryRoot, rootPath, options);

    if (entry) {
      entries.push(entry);
    }

    return;
  }

  if (info.isDirectory()) {
    walkSync(rootPath, rootPath, entries, options);
  }
}

async function walkAsync(
  rootPath: string,
  currentPath: string,
  entries: DiscoveredFileEntry[],
  options: DiscoveryContext,
): Promise<void> {
  let children: string[] = [];

  try {
    children = await readdir(toNativeDiscoveryPath(currentPath));
  } catch {
    return;
  }

  for (const child of children) {
    const absolutePath = normalizeDiscoveryPath(path.join(currentPath, child));
    const kind = await classifyChildAsync(absolutePath, options.rootRealPath);

    if (kind === "skip") continue;

    if (kind === "directory") {
      await walkAsync(rootPath, absolutePath, entries, options);
      continue;
    }

    const entry = await createEntryFromFile(rootPath, absolutePath, options);
    if (entry) {
      entries.push(entry);
    }
  }
}

function walkSync(
  rootPath: string,
  currentPath: string,
  entries: DiscoveredFileEntry[],
  options: DiscoveryContext,
): void {
  let children: string[] = [];

  try {
    children = readdirSync(toNativeDiscoveryPath(currentPath));
  } catch {
    return;
  }

  for (const child of children) {
    const absolutePath = normalizeDiscoveryPath(path.join(currentPath, child));
    const kind = classifyChildSync(absolutePath, options.rootRealPath);

    if (kind === "skip") continue;

    if (kind === "directory") {
      walkSync(rootPath, absolutePath, entries, options);
      continue;
    }

    const entry = createEntryFromFileSync(rootPath, absolutePath, options);
    if (entry) {
      entries.push(entry);
    }
  }
}

// Classifies a directory child while guarding against symlink escapes and loops.
// A symlink is only followed when it resolves inside the scan root and points at
// a regular file; symlinked directories are never descended, which both prevents
// infinite loops and stops the walk from leaving the tree.
async function classifyChildAsync(
  absolutePath: string,
  rootRealPath: string | undefined,
): Promise<ChildKind> {
  let linkInfo;
  try {
    linkInfo = await lstat(toNativeDiscoveryPath(absolutePath));
  } catch {
    return "skip";
  }

  if (linkInfo.isSymbolicLink()) {
    let realTarget: string;
    try {
      realTarget = normalizeDiscoveryPath(
        await realpath(toNativeDiscoveryPath(absolutePath)),
      );
    } catch {
      return "skip";
    }

    if (!isInsideRoot(realTarget, rootRealPath)) {
      return "skip";
    }

    let targetInfo;
    try {
      targetInfo = await stat(toNativeDiscoveryPath(absolutePath));
    } catch {
      return "skip";
    }

    return targetInfo.isFile() ? "file" : "skip";
  }

  if (linkInfo.isDirectory()) return "directory";
  if (linkInfo.isFile()) return "file";
  return "skip";
}

function classifyChildSync(
  absolutePath: string,
  rootRealPath: string | undefined,
): ChildKind {
  let linkInfo: ReturnType<typeof lstatSync>;
  try {
    linkInfo = lstatSync(toNativeDiscoveryPath(absolutePath));
  } catch {
    return "skip";
  }

  if (linkInfo.isSymbolicLink()) {
    let realTarget: string;
    try {
      realTarget = normalizeDiscoveryPath(
        realpathSync(toNativeDiscoveryPath(absolutePath)),
      );
    } catch {
      return "skip";
    }

    if (!isInsideRoot(realTarget, rootRealPath)) {
      return "skip";
    }

    let targetInfo: ReturnType<typeof statSync>;
    try {
      targetInfo = statSync(toNativeDiscoveryPath(absolutePath));
    } catch {
      return "skip";
    }

    return targetInfo.isFile() ? "file" : "skip";
  }

  if (linkInfo.isDirectory()) return "directory";
  if (linkInfo.isFile()) return "file";
  return "skip";
}

function isInsideRoot(
  candidateRealPath: string,
  rootRealPath: string | undefined,
): boolean {
  if (!rootRealPath) return true;
  return (
    candidateRealPath === rootRealPath ||
    candidateRealPath.startsWith(`${rootRealPath}/`)
  );
}

async function resolveRealPathAsync(rootPath: string): Promise<string> {
  try {
    return normalizeDiscoveryPath(await realpath(toNativeDiscoveryPath(rootPath)));
  } catch {
    return normalizeDiscoveryPath(rootPath);
  }
}

function resolveRealPathSync(rootPath: string): string {
  try {
    return normalizeDiscoveryPath(realpathSync(toNativeDiscoveryPath(rootPath)));
  } catch {
    return normalizeDiscoveryPath(rootPath);
  }
}

async function createEntryFromFile(
  rootPath: string,
  absolutePath: string,
  options: DiscoveryContext,
): Promise<DiscoveredFileEntry | undefined> {
  const relativePath = normalizeDiscoveryPath(path.relative(toNativeDiscoveryPath(rootPath), toNativeDiscoveryPath(absolutePath)));

  if (options.gitignoreMatcher?.isIgnored(relativePath)) {
    return undefined;
  }

  if (hasExcessivePathLength(relativePath)) {
    return undefined;
  }

  const preSkip = shouldSkipPath({
    filePath: relativePath,
    include: options.include,
    exclude: [...options.exclude, ...options.ignorePatterns],
    includeGenerated: true,
    includeTests: true,
    includeBinary: true,
  });

  if (preSkip.kind === "not-included" || preSkip.kind === "config") {
    return undefined;
  }

  const read = await readSourceFileSafe({
    filePath: relativePath,
    rootPath,
    allowBinary: options.allowBinary,
    includeGenerated: true,
    maxFileSizeBytes: options.maxFileSizeBytes,
    supportedExtensions: options.supportedExtensions,
  });

  return createEntryFromReadResult(relativePath, absolutePath, read, options);
}

function createEntryFromFileSync(
  rootPath: string,
  absolutePath: string,
  options: DiscoveryContext,
): DiscoveredFileEntry | undefined {
  const relativePath = normalizeDiscoveryPath(path.relative(toNativeDiscoveryPath(rootPath), toNativeDiscoveryPath(absolutePath)));

  if (options.gitignoreMatcher?.isIgnored(relativePath)) {
    return undefined;
  }

  if (hasExcessivePathLength(relativePath)) {
    return undefined;
  }

  const preSkip = shouldSkipPath({
    filePath: relativePath,
    include: options.include,
    exclude: [...options.exclude, ...options.ignorePatterns],
    includeGenerated: true,
    includeTests: true,
    includeBinary: true,
  });

  if (preSkip.kind === "not-included" || preSkip.kind === "config") {
    return undefined;
  }

  const read = readSourceFileSyncSafe({
    filePath: relativePath,
    rootPath,
    allowBinary: options.allowBinary,
    includeGenerated: true,
    maxFileSizeBytes: options.maxFileSizeBytes,
    supportedExtensions: options.supportedExtensions,
  });

  return createEntryFromReadResult(relativePath, absolutePath, read, options);
}



function createEntryFromReadResult(
  relativePath: string,
  absolutePath: string,
  read: ReadSourceFileResult,
  options: DiscoveryContext,
): DiscoveredFileEntry {
  const generated = read.isGenerated || isGeneratedFile({
    filePath: relativePath,
    source: read.source,
  });

  const binary = read.isBinary || isBinaryFile({
    filePath: relativePath,
  });

  const skip = shouldSkipPath({
    filePath: relativePath,
    include: options.include,
    exclude: [...options.exclude, ...options.ignorePatterns],
    includeGenerated: options.includeGenerated,
    includeTests: options.includeTests,
    includeBinary: options.allowBinary,
  });

  let status: DiscoveredFileStatus = "included";
  let skipKind: string | undefined;
  let skipMessage: string | undefined;

  if (skip.skipped) {
    status = "skipped";
    skipKind = skip.kind;
    skipMessage = skip.reason;
  }

  if (generated && !options.includeGenerated) {
    status = "skipped";
    skipKind = "generated";
    skipMessage = "Generated file skipped.";
  }

  if (binary && !options.allowBinary) {
    status = "skipped";
    skipKind = "binary";
    skipMessage = "Binary file skipped.";
  }

  if (status !== "skipped" && isGitLfsPointer(read.source)) {
    status = "skipped";
    skipKind = "lfs-pointer";
    skipMessage = "Git LFS pointer file skipped.";
  }

  if (
    status !== "skipped" &&
    isMinifiedSourceFile({
      extension: getDiscoveryFileExtension(relativePath),
      source: read.source,
    })
  ) {
    status = "skipped";
    skipKind = "minified";
    skipMessage = "Minified or bundled output skipped.";
  }

  if (read.isTooLarge) {
    status = "skipped";
    skipKind = "too-large";
    skipMessage = read.error ?? "File is too large.";
  }

  return normalizeManifestEntry({
    filePath: relativePath,
    absolutePath,
    relativePath,
    extension: getDiscoveryFileExtension(relativePath),
    status,
    sizeBytes: read.sizeBytes,
    lineCount: read.lineCount,
    nonEmptyLineCount: read.nonEmptyLineCount,
    skipKind,
    skipMessage,
    isBinary: binary,
    isGenerated: generated,
    isTooLarge: read.isTooLarge,
    isSupportedExtension: read.isSupportedExtension,
    isTestFile: isDiscoveryTestFilePath(relativePath),
    source: read.source,
    metadata: {
      isBinary: binary,
      isGenerated: generated,
      isTooLarge: read.isTooLarge,
      isSupportedExtension: read.isSupportedExtension,
    },
    error: read.error,
  });
}
