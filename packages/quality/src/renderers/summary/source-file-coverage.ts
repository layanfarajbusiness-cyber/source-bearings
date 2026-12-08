import { readdirSync, type Dirent } from "node:fs";
import * as path from "node:path";

const SUPPORTED_SOURCE_EXTENSIONS = new Set([
  ".js",
  ".jsx",
  ".ts",
  ".tsx",
  ".mjs",
  ".cjs",
  ".mts",
  ".cts",
]);

const SKIPPED_SOURCE_DIRECTORIES = new Set([
  ".git",
  "node_modules",
  "dist",
  "build",
  ".next",
  ".turbo",
  "coverage",
]);

const MAX_SOURCE_DISCOVERY_DEPTH = 6;

const LIMITED_COVERAGE_SUMMARY_LINES = [
  "",
  "Coverage Notice",
  "- No supported JavaScript or TypeScript source files were found.",
  "- Procli could not evaluate project health for this folder.",
  "- Run Procli on the project root or add supported source files such as .js, .jsx, .ts, or .tsx.",
  "- Limited coverage: Procli is designed for JavaScript and TypeScript projects.",
];

export function appendLimitedCoverageSummaryMessage(
  lines: string[],
  rootDir: string,
): boolean {
  if (hasSupportedSourceFilesForSummary(rootDir)) {
    return false;
  }

  lines.push(...LIMITED_COVERAGE_SUMMARY_LINES);
  return true;
}

export function hasSupportedSourceFilesForSummary(rootDir: string): boolean {
  return walkForSupportedSource(rootDir, 0);
}

function walkForSupportedSource(dir: string, depth: number): boolean {
  if (depth > MAX_SOURCE_DISCOVERY_DEPTH) {
    return false;
  }

  let entries: Dirent[];

  try {
    entries = readdirSync(dir, { withFileTypes: true });
  } catch {
    return false;
  }

  for (const entry of entries) {
    if (entry.isDirectory()) {
      if (SKIPPED_SOURCE_DIRECTORIES.has(entry.name)) {
        continue;
      }

      if (walkForSupportedSource(path.join(dir, entry.name), depth + 1)) {
        return true;
      }

      continue;
    }

    if (
      entry.isFile() &&
      SUPPORTED_SOURCE_EXTENSIONS.has(path.extname(entry.name))
    ) {
      return true;
    }
  }

  return false;
}
