import { existsSync, readFileSync } from "node:fs";
import { readFile } from "node:fs/promises";
import path from "node:path";
import {
  createGitignoreMatcher,
  parseGitignore,
  type GitignoreMatcher,
} from "./gitignore-matcher";

// Loads the repository-root `.gitignore` into a matcher. Missing or unreadable
// ignore files yield an empty (never-ignores) matcher so discovery never crashes
// on a repo without one.

export const DEFAULT_GITIGNORE_FILE_NAME = ".gitignore";

export type LoadGitignoreOptions = {
  rootPath: string;
  fileName?: string;
};

function resolveGitignorePath(options: LoadGitignoreOptions): string {
  const fileName = options.fileName ?? DEFAULT_GITIGNORE_FILE_NAME;
  return path.join(toNativePath(options.rootPath), fileName);
}

export async function loadGitignoreMatcher(
  options: LoadGitignoreOptions,
): Promise<GitignoreMatcher> {
  const gitignorePath = resolveGitignorePath(options);

  try {
    if (!existsSync(gitignorePath)) {
      return createGitignoreMatcher([]);
    }

    const content = await readFile(gitignorePath, "utf8");
    return createGitignoreMatcher(parseGitignore(content, { source: ".gitignore" }));
  } catch {
    // A `.gitignore` we cannot read must not fail the scan; fall back to no rules.
    return createGitignoreMatcher([]);
  }
}

export function loadGitignoreMatcherSync(
  options: LoadGitignoreOptions,
): GitignoreMatcher {
  const gitignorePath = resolveGitignorePath(options);

  try {
    if (!existsSync(gitignorePath)) {
      return createGitignoreMatcher([]);
    }

    const content = readFileSync(gitignorePath, "utf8");
    return createGitignoreMatcher(parseGitignore(content, { source: ".gitignore" }));
  } catch {
    return createGitignoreMatcher([]);
  }
}

function toNativePath(filePath: string): string {
  return String(filePath ?? "").split("/").join(path.sep);
}
