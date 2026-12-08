export type DiscoveredFileStatus = "included" | "skipped";

export type DiscoveredFileEntry = {
  filePath: string;
  absolutePath: string;
  relativePath: string;
  extension: string;
  status: DiscoveredFileStatus;
  sizeBytes: number;
  lineCount: number;
  nonEmptyLineCount: number;
  skipKind?: string;
  skipMessage?: string;
  isBinary: boolean;
  isGenerated: boolean;
  isTooLarge: boolean;
  isSupportedExtension: boolean;
  isTestFile: boolean;
  ok: boolean;
  statusReason?: string;
  source?: string;
  metadata?: {
    isBinary: boolean;
    isGenerated: boolean;
    isTooLarge: boolean;
    isSupportedExtension: boolean;
  };
  error?: string;
};

export type FileManifestSummary = {
  totalFiles: number;
  includedFiles: number;
  skippedFiles: number;
  binaryFiles: number;
  generatedFiles: number;
  tooLargeFiles: number;
  totalBytes: number;
  totalLines: number;
  totalNonEmptyLines: number;
  byStatus: Record<string, number>;
  byExtension: Record<string, number>;
  includedCount: number;
  skippedCount: number;
};

export type DiscoveryManifest = {
  rootPath: string;
  entries: DiscoveredFileEntry[];
  files: DiscoveredFileEntry[];
  byPath: Map<string, DiscoveredFileEntry>;
  summary: FileManifestSummary;
  manifest: {
    entries: DiscoveredFileEntry[];
  };
};

export type FileManifest = DiscoveryManifest;

export type DiscoverFilesOptions = {
  rootPath?: string;
  include?: string[];
  exclude?: string[];
  ignorePatterns?: string[];
  includeDefaultIgnores?: boolean;
  includeGenerated?: boolean;
  includeTests?: boolean;
  allowBinary?: boolean;
  maxFileSizeBytes?: number;
  supportedExtensions?: string[];
  /** Respect the repository-root `.gitignore` during discovery. Defaults to true. */
  respectGitignore?: boolean;
};

export type NormalizedDiscoverFilesOptions = Required<
  Pick<
    DiscoverFilesOptions,
    | "rootPath"
    | "include"
    | "exclude"
    | "ignorePatterns"
    | "includeDefaultIgnores"
    | "includeGenerated"
    | "includeTests"
    | "allowBinary"
    | "maxFileSizeBytes"
    | "supportedExtensions"
    | "respectGitignore"
  >
>;
