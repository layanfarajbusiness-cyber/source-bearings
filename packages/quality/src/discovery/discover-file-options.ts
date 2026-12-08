import {
  type DiscoverFilesOptions,
  type NormalizedDiscoverFilesOptions,
} from "./discover-files.types";
import { normalizeDiscoveryPath } from "./discovery-paths";

export const DISCOVERABLE_FILE_EXTENSIONS = [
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

export function normalizeDiscoverFileOptions(
  options: DiscoverFilesOptions = {},
): NormalizedDiscoverFilesOptions {
  return {
    rootPath: normalizeDiscoveryPath(options.rootPath ?? process.cwd()),
    include: [...(options.include ?? [])],
    exclude: [...(options.exclude ?? [])],
    ignorePatterns: [...(options.ignorePatterns ?? [])],
    includeDefaultIgnores: options.includeDefaultIgnores ?? true,
    includeGenerated: options.includeGenerated ?? false,
    includeTests: options.includeTests ?? true,
    allowBinary: options.allowBinary ?? false,
    maxFileSizeBytes: Math.max(0, options.maxFileSizeBytes ?? 1024 * 1024),
    supportedExtensions: [...(options.supportedExtensions ?? DISCOVERABLE_FILE_EXTENSIONS)],
    respectGitignore: options.respectGitignore ?? true,
  };
}

export function getDiscoverableFileExtensions(): string[] {
  return [...DISCOVERABLE_FILE_EXTENSIONS];
}
