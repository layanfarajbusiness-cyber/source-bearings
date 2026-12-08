import type { FileManifest } from "../discovery/file-manifest.types";
import type { ParsedFileResult } from "../parser/parser-result.types";
import type { ProjectProfile } from "../profiler/project-profile.types";
import {
  buildFileStatsFromEntries,
  createScanStats,
  startScanPhase,
  completeScanPhase,
  updateScanStats,
  type ScanStats,
} from "./scan-stats";
import {
  createFileContext,
  createFileContextFromManifestEntry,
  createFileContextFromParsedFile,
  type FileContext,
} from "./file-context";
import {
  createQualityScanContext,
  type CreateQualityScanContextInput,
  type QualityScanContext,
  type QualityScanMode,
  type QualityScanRuntime,
} from "./quality-scan-context";


const READ_ERROR_MESSAGE = "read-error";

export type BuildQualityScanContextInput = {
  rootPath: string;
  mode?: QualityScanMode;
  runtime?: QualityScanRuntime;
  cwd?: string;
  nodeEnv?: string;
  packageManager?: string;
  isCi?: boolean;
  gitBranch?: string;
  gitCommit?: string;
  includePatterns?: string[];
  excludePatterns?: string[];
  changedFiles?: string[];
  manifest?: FileManifest;
  parsedFiles?: ParsedFileResult[];
  profile?: ProjectProfile;
  files?: FileContext[];
  config?: CreateQualityScanContextInput["config"];
  warnings?: string[];
  errors?: string[];
  metadata?: Record<string, unknown>;
};

export type BuildQualityScanContextOptions = {
  includeSkippedFiles?: boolean;
  includeParseErrorFiles?: boolean;
  preferParsedFileSource?: boolean;
  attachManifestToParsedFiles?: boolean;
};

export type BuildQualityScanContextResult = {
  context: QualityScanContext;
  filesCreated: number;
  parsedFilesAttached: number;
  manifestEntriesAttached: number;
  warnings: string[];
  summary: string;
};

const DEFAULT_BUILD_OPTIONS: Required<BuildQualityScanContextOptions> = {
  includeSkippedFiles: false,
  includeParseErrorFiles: true,
  preferParsedFileSource: true,
  attachManifestToParsedFiles: true,
};

export function buildQualityScanContext(
  input: BuildQualityScanContextInput,
  options: BuildQualityScanContextOptions = {},
): BuildQualityScanContextResult {
  const resolvedOptions = {
    ...DEFAULT_BUILD_OPTIONS,
    ...options,
  };

  const warnings: string[] = [];
  const rootPath = normalizePath(input.rootPath || input.cwd || ".");
  const stats = createInitialStats(rootPath);
  const files = buildFileContextsForScan(input, resolvedOptions);
  const parsedFilesAttached = countFilesWithParsedData(files);
  const manifestEntriesAttached = countFilesWithManifestData(files);

  if (input.manifest && input.manifest.summary.readErrorFiles > 0) {
    warnings.push(
      `Manifest contains ${input.manifest.summary.readErrorFiles} file read error(s).`,
    );
  }

  if (input.parsedFiles) {
    const parseErrorCount = input.parsedFiles.filter((file) => !file.ok).length;

    if (parseErrorCount > 0) {
      warnings.push(`Parser produced ${parseErrorCount} parse error file(s).`);
    }
  }
  const context = createQualityScanContext({
    rootPath,
    mode: input.mode,
    runtime: input.runtime,
    cwd: input.cwd ?? rootPath,
    nodeEnv: input.nodeEnv,
    packageManager: input.packageManager,
    isCi: input.isCi,
    gitBranch: input.gitBranch,
    gitCommit: input.gitCommit,
    includePatterns: input.includePatterns,
    excludePatterns: input.excludePatterns,
    changedFiles: input.changedFiles,
    config: input.config,
    manifest: input.manifest,
    files,
    parsedFiles: input.parsedFiles ?? [],
    profile: input.profile,
    stats: buildStatsForContext({
      stats,
      manifest: input.manifest,
      files,
      parsedFiles: input.parsedFiles ?? [],
      warnings: [...(input.warnings ?? []), ...warnings],
      errors: input.errors ?? [],
    }),
    warnings: [...(input.warnings ?? []), ...warnings],
    errors: input.errors ?? [],
    metadata: {
      ...(input.metadata ?? {}),
      buildQualityScanContext: {
        filesCreated: files.length,
        parsedFilesAttached,
        manifestEntriesAttached,
      },
    },
  });

  const summary = buildContextBuildSummary({
    filesCreated: files.length,
    parsedFilesAttached,
    manifestEntriesAttached,
    warningCount: warnings.length,
  });

  return {
    context,
    filesCreated: files.length,
    parsedFilesAttached,
    manifestEntriesAttached,
    warnings,
    summary,
  };
}

export function buildFileContextsForScan(
  input: Pick<
    BuildQualityScanContextInput,
    "files" | "manifest" | "parsedFiles"
  >,
  options: BuildQualityScanContextOptions = {},
): FileContext[] {
  const resolvedOptions = {
    ...DEFAULT_BUILD_OPTIONS,
    ...options,
  };

  if (input.files?.length) {
    return mergeProvidedFileContexts(input.files, input, resolvedOptions);
  }

  const byPath = new Map<string, FileContext>();

  if (input.manifest) {
    for (const entry of input.manifest.entries) {
      if (!resolvedOptions.includeSkippedFiles && entry.status === "skipped") {
        continue;
      }

      if (!resolvedOptions.includeParseErrorFiles && entry.status === READ_ERROR_MESSAGE) {
        continue;
      }

      const fileContext = createFileContextFromManifestEntry(entry);
      byPath.set(normalizePath(fileContext.filePath), fileContext);
    }
  }

  for (const parsedFile of input.parsedFiles ?? []) {
    if (!resolvedOptions.includeParseErrorFiles && !parsedFile.ok) {
      continue;
    }

    const filePath = normalizePath(parsedFile.filePath);
    const existing = byPath.get(filePath);
    const manifestEntry = resolvedOptions.attachManifestToParsedFiles
      ? findManifestEntry(input.manifest, filePath)
      : undefined;

    if (existing) {
      byPath.set(
        filePath,
        createFileContext({
          ...existing,
          filePath: existing.filePath,
          absolutePath: existing.absolutePath,
          relativePath: existing.relativePath,
          source:
            resolvedOptions.preferParsedFileSource
              ? parsedFile.source
              : existing.source ?? parsedFile.source,
          content:
            resolvedOptions.preferParsedFileSource
              ? parsedFile.source
              : existing.content ?? parsedFile.source,
          parsed: parsedFile,
          manifest: existing.manifest ?? manifestEntry,
          status: parsedFile.ok ? "ready" : "parse-error",
        }),
      );
    } else {
      byPath.set(
        filePath,
        createFileContextFromParsedFile(parsedFile, {
          manifest: manifestEntry,
        }),
      );
    }
  }

  return [...byPath.values()].sort(compareFileContextsByPath);
}

export function buildQualityScanContextFromManifest(
  input: Omit<BuildQualityScanContextInput, "parsedFiles" | "files"> & {
    manifest: FileManifest;
  },
  options: BuildQualityScanContextOptions = {},
): BuildQualityScanContextResult {
  return buildQualityScanContext(input, options);
}

export function buildQualityScanContextFromParsedFiles(
  input: Omit<BuildQualityScanContextInput, "manifest" | "files"> & {
    parsedFiles: ParsedFileResult[];
  },
  options: BuildQualityScanContextOptions = {},
): BuildQualityScanContextResult {
  return buildQualityScanContext(input, options);
}

export function attachParsedFilesToContext(
  context: QualityScanContext,
  parsedFiles: ParsedFileResult[],
  options: BuildQualityScanContextOptions = {},
): QualityScanContext {
  const files = buildFileContextsForScan(
    {
      files: context.files,
      manifest: context.manifest,
      parsedFiles,
    },
    options,
  );

  return {
    ...context,
    files,
    parsedFiles,
    stats: buildStatsForContext({
      stats: context.stats,
      manifest: context.manifest,
      files,
      parsedFiles,
      warnings: context.warnings,
      errors: context.errors,
    }),
  };
}

export function attachManifestToContext(
  context: QualityScanContext,
  manifest: FileManifest,
  options: BuildQualityScanContextOptions = {},
): QualityScanContext {
  const files = buildFileContextsForScan(
    {
      files: context.files,
      manifest,
      parsedFiles: context.parsedFiles,
    },
    options,
  );

  return {
    ...context,
    manifest,
    files,
    stats: buildStatsForContext({
      stats: context.stats,
      manifest,
      files,
      parsedFiles: context.parsedFiles,
      warnings: context.warnings,
      errors: context.errors,
    }),
  };
}

export function attachProfileToContext(
  context: QualityScanContext,
  profile: ProjectProfile,
): QualityScanContext {
  return {
    ...context,
    profile,
    metadata: {
      ...context.metadata,
      profileAttached: true,
    },
  };
}

function mergeProvidedFileContexts(
  files: FileContext[],
  input: Pick<BuildQualityScanContextInput, "manifest" | "parsedFiles">,
  options: Required<BuildQualityScanContextOptions>,
): FileContext[] {
  const byPath = new Map<string, FileContext>();

  for (const file of files) {
    const filePath = normalizePath(file.filePath);
    const parsed = findParsedFile(input.parsedFiles, filePath);
    const manifest = findManifestEntry(input.manifest, filePath);

    byPath.set(
      filePath,
      createFileContext({
        ...file,
        filePath,
        source:
          options.preferParsedFileSource && parsed
            ? parsed.source
            : file.source ?? parsed?.source,
        content:
          options.preferParsedFileSource && parsed
            ? parsed.source
            : file.content ?? parsed?.source,
        parsed: file.parsed ?? parsed,
        manifest: file.manifest ?? manifest,
      }),
    );
  }

  for (const parsed of input.parsedFiles ?? []) {
    const filePath = normalizePath(parsed.filePath);

    if (byPath.has(filePath)) {
      continue;
    }

    if (!options.includeParseErrorFiles && !parsed.ok) {
      continue;
    }

    byPath.set(
      filePath,
      createFileContextFromParsedFile(parsed, {
        manifest: findManifestEntry(input.manifest, filePath),
      }),
    );
  }

  for (const entry of input.manifest?.entries ?? []) {
    const filePath = normalizePath(entry.filePath);

    if (byPath.has(filePath)) {
      continue;
    }

    if (!options.includeSkippedFiles && entry.status === "skipped") {
      continue;
    }

    if (!options.includeParseErrorFiles && entry.status === READ_ERROR_MESSAGE) {
      continue;
    }

    byPath.set(filePath, createFileContextFromManifestEntry(entry));
  }

  return [...byPath.values()].sort(compareFileContextsByPath);
}

function createInitialStats(rootPath: string): ScanStats {
  const stats = createScanStats({
    rootPath,
  });

  const phase = completeScanPhase(
    startScanPhase("config", {
      itemCount: 1,
    }),
    {
      itemCount: 1,
    },
  );

  return updateScanStats(stats, {
    status: "running",
    phases: [phase],
  });
}

function buildStatsForContext(input: {
  stats: ScanStats;
  manifest?: FileManifest;
  files: FileContext[];
  parsedFiles: ParsedFileResult[];
  warnings: string[];
  errors: string[];
}): ScanStats {
  const fileStats = input.manifest
    ? buildFileStatsFromEntries(input.manifest.entries)
    : buildFileStatsFromFileContexts(input.files);

  const parsingPhase = completeScanPhase(
    startScanPhase("parsing", {
      itemCount: input.parsedFiles.length,
    }),
    {
      itemCount: input.parsedFiles.length,
      errorCount: input.parsedFiles.filter((file) => !file.ok).length,
    },
  );

  return updateScanStats(input.stats, {
    status: input.errors.length > 0 ? "failed" : "running",
    files: {
      ...fileStats,
      parsedFiles: input.parsedFiles.filter((file) => file.ok).length,
      erroredFiles:
        fileStats.erroredFiles + input.parsedFiles.filter((file) => !file.ok).length,
    },
    phases: [parsingPhase],
    warnings: input.warnings,
    errors: input.errors,
  });
}

function buildFileStatsFromFileContexts(files: FileContext[]) {
  return {
    discoveredFiles: files.length,
    includedFiles: files.filter((file) => file.status === "ready").length,
    skippedFiles: files.filter((file) => file.status === "skipped").length,
    parsedFiles: files.filter((file) => file.parsed?.ok).length,
    erroredFiles: files.filter(
      (file) => file.status === "parse-error" || file.status === READ_ERROR_MESSAGE,
    ).length,
    generatedFiles: files.filter((file) => file.isGenerated).length,
    binaryFiles: files.filter((file) => file.manifest?.isBinary).length,
    tooLargeFiles: files.filter((file) => file.manifest?.isTooLarge).length,
    totalBytes: files.reduce((total, file) => total + file.metrics.sizeBytes, 0),
    totalLines: files.reduce((total, file) => total + file.metrics.lineCount, 0),
    totalNonEmptyLines: files.reduce(
      (total, file) => total + file.metrics.nonEmptyLineCount,
      0,
    ),
  };
}

function findManifestEntry(
  manifest: FileManifest | undefined,
  filePath: string,
) {
  if (!manifest) {
    return undefined;
  }

  const normalizedPath = normalizePath(filePath);

  return manifest.entries.find(
    (entry) =>
      normalizePath(entry.filePath) === normalizedPath ||
      normalizePath(entry.relativePath) === normalizedPath ||
      normalizePath(entry.absolutePath) === normalizedPath,
  );
}

function findParsedFile(
  parsedFiles: ParsedFileResult[] | undefined,
  filePath: string,
): ParsedFileResult | undefined {
  if (!parsedFiles) {
    return undefined;
  }

  const normalizedPath = normalizePath(filePath);

  return parsedFiles.find(
    (file) => normalizePath(file.filePath) === normalizedPath,
  );
}

function countFilesWithParsedData(files: FileContext[]): number {
  return files.filter((file) => Boolean(file.parsed)).length;
}

function countFilesWithManifestData(files: FileContext[]): number {
  return files.filter((file) => Boolean(file.manifest)).length;
}

function compareFileContextsByPath(left: FileContext, right: FileContext): number {
  return left.filePath.localeCompare(right.filePath);
}

function buildContextBuildSummary(input: {
  filesCreated: number;
  parsedFilesAttached: number;
  manifestEntriesAttached: number;
  warningCount: number;
}): string {
  return [
    `Built quality scan context.`,
    `Files: ${input.filesCreated}.`,
    `Parsed attached: ${input.parsedFilesAttached}.`,
    `Manifest entries attached: ${input.manifestEntriesAttached}.`,
    `Warnings: ${input.warningCount}.`,
  ].join(" ");
}

function normalizePath(filePath: string): string {
  return filePath
    .replace(/\\/g, "/")
    .replace(/\/+/g, "/")
    .replace(/^\.\//, "")
    .trim();
}
