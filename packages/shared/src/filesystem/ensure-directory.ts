/**
 * File: ensure-directory.ts
 * Zone: core init
 * Layer: filesystem utility
 *
 * Responsibility:
 * - Ensure a directory exists before writing files.
 * - Create nested parent directories safely.
 * - Reject unsafe or empty directory paths.
 *
 * Must not:
 * - Decide architecture.
 * - Write files.
 * - Delete files.
 * - Overwrite files.
 * - Write outside the project root.
 */

import { mkdir } from "node:fs/promises";
import { relative, resolve } from "node:path";

export type EnsureDirectoryInput = {
  projectRoot: string;
  directoryPath: string;
  dryRun?: boolean;
};

export type EnsureDirectoryResult = {
  directoryPath: string;
  absolutePath: string | null;
  ensured: boolean;
  dryRun: boolean;
  reason: string;
};

function normalizeRelativePath(path: string): string {
  return path
    .replace(/\\/g, "/")
    .replace(/^\/+/u, "")
    .replace(/\/+/g, "/")
    .trim();
}

function isUnsafeRelativePath(path: string): boolean {
  const normalized = normalizeRelativePath(path);

  return (
    normalized.length === 0 ||
    normalized === "." ||
    normalized === ".." ||
    normalized.startsWith("../") ||
    normalized.includes("/../") ||
    normalized.includes("\0")
  );
}

export function resolveDirectoryInsideProjectRoot(
  projectRoot: string,
  directoryPath: string,
): string {
  const normalized = normalizeRelativePath(directoryPath);

  if (isUnsafeRelativePath(normalized)) {
    throw new Error(`Unsafe directory path rejected: ${directoryPath}`);
  }

  const root = resolve(projectRoot);
  const absolute = resolve(root, normalized);
  const rel = relative(root, absolute);

  if (
    rel.length === 0 ||
    rel === ".." ||
    rel.startsWith("..") ||
    resolve(absolute) === root
  ) {
    throw new Error(`Directory path escapes project root: ${directoryPath}`);
  }

  return absolute;
}

export async function ensureDirectory(
  input: EnsureDirectoryInput,
): Promise<EnsureDirectoryResult> {
  const dryRun = input.dryRun ?? false;
  const normalized = normalizeRelativePath(input.directoryPath);

  let absolutePath: string;

  try {
    absolutePath = resolveDirectoryInsideProjectRoot(
      input.projectRoot,
      normalized,
    );
  } catch (error) {
    return {
      directoryPath: input.directoryPath,
      absolutePath: null,
      ensured: false,
      dryRun,
      reason:
        error instanceof Error
          ? error.message
          : "Unsafe directory path rejected.",
    };
  }

  if (!dryRun) {
    await mkdir(absolutePath, { recursive: true });
  }

  return {
    directoryPath: normalized,
    absolutePath,
    ensured: !dryRun,
    dryRun,
    reason: dryRun
      ? "Dry run: directory would be created if missing."
      : "Directory exists or was created.",
  };
}

export function procliDirectories(_projectRoot?: string): string[] {
  return [".procli"];
}

export async function ensureDirectories(directories: readonly string[]): Promise<void> {
  for (const directory of directories) {
    await ensureDirectory({ projectRoot: process.cwd(), directoryPath: directory });
  }
}

