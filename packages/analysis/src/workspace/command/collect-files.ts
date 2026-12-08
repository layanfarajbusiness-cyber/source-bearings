/**
 * Local repo snapshot collector for the `procli workspace` CLI.
 *
 * Walks a project directory and returns the `SourceFile[]` snapshot the manifest
 * extractor consumes. Mirrors the exclusion posture of the rest of the engine:
 * generated/vendor folders, secrets, lockfiles, and binaries are skipped, and
 * nothing is executed — files are only read.
 */
import { readdir, readFile, stat } from "node:fs/promises";
import { basename, extname, join, relative, sep } from "node:path";
import type { SourceFile } from "../extract";

const EXCLUDED_DIRECTORIES = new Set([
  ".git",
  ".hg",
  ".svn",
  ".next",
  ".nuxt",
  ".turbo",
  ".vercel",
  ".netlify",
  "node_modules",
  "dist",
  "dist-server",
  "build",
  "coverage",
  ".cache",
  "out",
  "tmp",
  "temp",
  "vendor",
  ".idea",
  ".vscode",
]);

/**
 * Source extensions the extractors understand.
 *
 * Stylesheets are included because a component's appearance is part of what the
 * static UI *is*: the style extractor resolves `styles.card` and
 * `className="btn"` back to the rule that defines them, and it can only do that
 * if the stylesheet is in the snapshot. They are read, never executed, like
 * every other file here.
 */
const INCLUDED_EXTENSIONS = new Set([
  ".ts",
  ".tsx",
  ".js",
  ".jsx",
  ".mjs",
  ".cjs",
  ".vue",
  ".svelte",
  ".py",
  ".go",
  ".rb",
  ".java",
  ".php",
  ".rs",
  ".json",
  ".yml",
  ".yaml",
  ".prisma",
  ".css",
  ".scss",
  ".sass",
  ".less",
]);

const INCLUDED_FILENAMES = new Set([
  "package.json",
  "tsconfig.json",
  ".env.example",
  ".env.sample",
  ".env.template",
]);

const MAX_FILE_BYTES = 512 * 1024;

export interface CollectFilesOptions {
  /** Cap on the number of files read (safety valve for very large repos). */
  maxFiles?: number;
}

export interface CollectFilesResult {
  files: SourceFile[];
  scannedDirCount: number;
  skippedLargeCount: number;
}

function shouldIncludeFile(path: string): boolean {
  const name = basename(path);
  if (name.startsWith(".env") && !INCLUDED_FILENAMES.has(name)) return false;
  // Generated bundles carry no authored provenance worth pointing a reader at.
  if (/\.min\.(css|js)$/.test(name)) return false;
  if (name.endsWith(".pem") || name.endsWith(".key") || name.endsWith(".crt")) {
    return false;
  }
  if (INCLUDED_FILENAMES.has(name)) return true;
  return INCLUDED_EXTENSIONS.has(extname(name));
}

/**
 * Reads a repo snapshot from disk. Paths are POSIX-normalized, repo-relative.
 */
export async function collectSourceFiles(
  rootDir: string,
  options: CollectFilesOptions = {},
): Promise<CollectFilesResult> {
  const maxFiles = options.maxFiles ?? 5000;
  const files: SourceFile[] = [];
  let scannedDirCount = 0;
  let skippedLargeCount = 0;

  async function walk(directory: string): Promise<void> {
    if (files.length >= maxFiles) return;
    scannedDirCount += 1;

    let entries;
    try {
      entries = await readdir(directory, { withFileTypes: true });
    } catch {
      return;
    }

    for (const entry of entries) {
      if (files.length >= maxFiles) return;
      const absolutePath = join(directory, entry.name);

      if (entry.isDirectory()) {
        if (!EXCLUDED_DIRECTORIES.has(entry.name)) {
          await walk(absolutePath);
        }
        continue;
      }
      if (!entry.isFile()) continue;
      if (!shouldIncludeFile(absolutePath)) continue;

      let fileStat;
      try {
        fileStat = await stat(absolutePath);
      } catch {
        continue;
      }
      if (fileStat.size <= 0) continue;
      if (fileStat.size > MAX_FILE_BYTES) {
        skippedLargeCount += 1;
        continue;
      }

      let content: string;
      try {
        content = await readFile(absolutePath, "utf8");
      } catch {
        continue;
      }

      files.push({
        path: relative(rootDir, absolutePath).split(sep).join("/"),
        content,
      });
    }
  }

  await walk(rootDir);
  files.sort((a, b) => a.path.localeCompare(b.path));
  return { files, scannedDirCount, skippedLargeCount };
}
