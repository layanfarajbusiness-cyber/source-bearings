/**
 * File: safe-write-file.ts
 * Zone: core init
 * Layer: safe filesystem writer
 *
 * Responsibility:
 * - Safely write one generated file to disk.
 * - Prevent path traversal.
 * - Respect overwrite policy.
 * - Create parent directories.
 * - Block empty content and secret-looking content.
 *
 * Must not:
 * - Decide architecture.
 * - Add files not already approved by the file plan.
 * - Overwrite user files unless policy allows it.
 * - Write beyond the project root.
 * - Write real secrets.
 */

import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, relative, resolve } from "node:path";

const SKIP_IF_EXISTS_ID = "skip_if_exists";
const FORCE_ONLY_ID = "force_only";

export type OverwritePolicy =
  | "skip_if_exists"
  | "overwrite"
  | "always_safe"
  | "force_only";

export type FileContribution = {
  path: string;
  content: string;
  overwritePolicy?: OverwritePolicy;
};

export type SafeWriteDecision =
  | "created"
  | "overwritten"
  | "skipped_existing"
  | "skipped_empty_content"
  | "blocked_unsafe_path"
  | "blocked_secret_like_content"
  | "failed";

export type SafeWriteFileInput = {
  projectRoot: string;
  contribution: FileContribution;
  dryRun?: boolean;
  force?: boolean;
};

export type SafeWriteFileResult = {
  path: string;
  absolutePath: string | null;
  decision: SafeWriteDecision;
  written: boolean;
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

export function safeResolveInsideProjectRoot(
  projectRoot: string,
  relativePath: string,
): string {
  const normalized = normalizeRelativePath(relativePath);

  if (isUnsafeRelativePath(normalized)) {
    throw new Error(`Unsafe relative path rejected: ${relativePath}`);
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
    throw new Error(`Path escapes project root: ${relativePath}`);
  }

  return absolute;
}

async function fileExists(path: string): Promise<boolean> {
  try {
    await readFile(path, "utf8");
    return true;
  } catch {
    return false;
  }
}

function hasWritableContent(contribution: FileContribution): boolean {
  return (
    typeof contribution.content === "string" &&
    contribution.content.trim().length > 0
  );
}

function containsSecretLikeContent(content: string): boolean {
  const patterns = [
    /-----BEGIN (RSA |EC |OPENSSH )?PRIVATE KEY-----/u,
    /sk_live_[a-z0-9_]{12,}/iu,
    /sk_test_[a-z0-9_]{12,}/iu,
    /pk_live_[a-z0-9_]{12,}/iu,
    /whsec_[a-z0-9_]{12,}/iu,
    /AIza[0-9A-Za-z_-]{20,}/u,
    /eyJ[A-Za-z0-9_-]{20,}\.[A-Za-z0-9_-]{20,}\.[A-Za-z0-9_-]{10,}/u,
    /AKIA[0-9A-Z]{16}/u,
  ];

  return patterns.some((pattern) => pattern.test(content));
}

function shouldOverwrite(input: {
  exists: boolean;
  policy: OverwritePolicy;
  force: boolean;
}): boolean {
  if (!input.exists) return true;
  if (input.policy === "overwrite" || input.policy === "always_safe") return true;
  if (input.policy === FORCE_ONLY_ID) return input.force;
  return false;
}

function skippedExistingReason(policy: OverwritePolicy): string {
  if (policy === FORCE_ONLY_ID) {
    return "File already exists and overwrite policy is force_only. Re-run with force to overwrite.";
  }

  return "File already exists and overwrite policy is skip_if_exists.";
}

export async function safeWriteFile(
  input: SafeWriteFileInput,
): Promise<SafeWriteFileResult> {
  const dryRun = input.dryRun ?? false;
  const force = input.force ?? false;
  const relativePath = normalizeRelativePath(input.contribution.path);

  let absolutePath: string;

  try {
    absolutePath = safeResolveInsideProjectRoot(input.projectRoot, relativePath);
  } catch (error) {
    return {
      path: input.contribution.path,
      absolutePath: null,
      decision: "blocked_unsafe_path",
      written: false,
      dryRun,
      reason: error instanceof Error ? error.message : "Unsafe path rejected.",
    };
  }

  if (!hasWritableContent(input.contribution)) {
    return {
      path: relativePath,
      absolutePath,
      decision: "skipped_empty_content",
      written: false,
      dryRun,
      reason: "File contribution has no writable content.",
    };
  }

  if (containsSecretLikeContent(input.contribution.content ?? "")) {
    return {
      path: relativePath,
      absolutePath,
      decision: "blocked_secret_like_content",
      written: false,
      dryRun,
      reason: "File content appears to contain a real secret, token, or private key.",
    };
  }

  try {
    const exists = await fileExists(absolutePath);

    if (
      !shouldOverwrite({
        exists,
        policy: (input.contribution.overwritePolicy ?? SKIP_IF_EXISTS_ID),
        force,
      })
    ) {
      return {
        path: relativePath,
        absolutePath,
        decision: "skipped_existing",
        written: false,
        dryRun,
        reason: skippedExistingReason(input.contribution.overwritePolicy ?? SKIP_IF_EXISTS_ID),
      };
    }

    if (!dryRun) {
      await mkdir(dirname(absolutePath), { recursive: true });
      await writeFile(absolutePath, input.contribution.content ?? "", "utf8");
    }

    return {
      path: relativePath,
      absolutePath,
      decision: exists ? "overwritten" : "created",
      written: !dryRun,
      dryRun,
      reason: dryRun
        ? exists
          ? "Dry run: file would be overwritten."
          : "Dry run: file would be created."
        : exists
          ? "File overwritten."
          : "File created.",
    };
  } catch (error) {
    return {
      path: relativePath,
      absolutePath,
      decision: "failed",
      written: false,
      dryRun,
      reason: error instanceof Error ? error.message : "Unknown write failure.",
    };
  }
}