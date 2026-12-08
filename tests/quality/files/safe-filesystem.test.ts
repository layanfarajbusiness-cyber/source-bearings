import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, test } from "vitest";
import {
  ensureDirectories,
  ensureDirectory,
  procliDirectories,
  resolveDirectoryInsideProjectRoot,
} from "@procli/shared/filesystem/ensure-directory";
import {
  safeResolveInsideProjectRoot,
  safeWriteFile,
} from "@procli/shared/filesystem/safe-write-file";

const tempRoots: string[] = [];

function createTempRoot(): string {
  const root = mkdtempSync(join(tmpdir(), "procli-safe-fs-"));
  tempRoots.push(root);
  return root;
}

afterEach(() => {
  while (tempRoots.length > 0) {
    const root = tempRoots.pop();

    if (root) {
      rmSync(root, { recursive: true, force: true });
    }
  }
});

describe("safe filesystem helpers", () => {
  test("resolves safe paths inside the project root and rejects escapes", () => {
    const root = createTempRoot();

    expect(safeResolveInsideProjectRoot(root, "reports/quality.json")).toBe(
      join(root, "reports", "quality.json"),
    );
    expect(resolveDirectoryInsideProjectRoot(root, "reports")).toBe(
      join(root, "reports"),
    );
    expect(() => safeResolveInsideProjectRoot(root, "../outside.txt")).toThrow(
      "Unsafe relative path rejected",
    );
    expect(() => resolveDirectoryInsideProjectRoot(root, "")).toThrow(
      "Unsafe directory path rejected",
    );
  });

  test("ensures directories and supports dry runs", async () => {
    const root = createTempRoot();

    const dryRun = await ensureDirectory({
      projectRoot: root,
      directoryPath: "reports/quality",
      dryRun: true,
    });
    const created = await ensureDirectory({
      projectRoot: root,
      directoryPath: "reports/quality",
    });

    expect(dryRun).toMatchObject({
      ensured: false,
      dryRun: true,
    });
    expect(created).toMatchObject({
      directoryPath: "reports/quality",
      ensured: true,
    });
    expect(existsSync(join(root, "reports", "quality"))).toBe(true);
  });

  test("writes files according to overwrite policy", async () => {
    const root = createTempRoot();
    const first = await safeWriteFile({
      projectRoot: root,
      contribution: {
        path: "reports/quality.txt",
        content: "first",
      },
    });
    const skipped = await safeWriteFile({
      projectRoot: root,
      contribution: {
        path: "reports/quality.txt",
        content: "second",
      },
    });
    const overwritten = await safeWriteFile({
      projectRoot: root,
      contribution: {
        path: "reports/quality.txt",
        content: "second",
        overwritePolicy: "overwrite",
      },
    });

    expect(first.decision).toBe("created");
    expect(skipped.decision).toBe("skipped_existing");
    expect(overwritten.decision).toBe("overwritten");
    expect(readFileSync(join(root, "reports", "quality.txt"), "utf8")).toBe(
      "second",
    );
  });

  test("blocks unsafe, empty, and secret-like writes", async () => {
    const root = createTempRoot();

    await expect(
      safeWriteFile({
        projectRoot: root,
        contribution: {
          path: "../secret.txt",
          content: "safe",
        },
      }),
    ).resolves.toMatchObject({ decision: "blocked_unsafe_path" });

    await expect(
      safeWriteFile({
        projectRoot: root,
        contribution: {
          path: "empty.txt",
          content: "   ",
        },
      }),
    ).resolves.toMatchObject({ decision: "skipped_empty_content" });

    await expect(
      safeWriteFile({
        projectRoot: root,
        contribution: {
          path: "token.txt",
          content: "sk_live_12345678901234567890",
        },
      }),
    ).resolves.toMatchObject({ decision: "blocked_secret_like_content" });
  });

  test("returns failed decisions for filesystem write failures", async () => {
    const root = createTempRoot();
    writeFileSync(join(root, "not-a-directory"), "content");

    const result = await safeWriteFile({
      projectRoot: root,
      contribution: {
        path: "not-a-directory/report.txt",
        content: "content",
      },
    });

    expect(result.decision).toBe("failed");
    expect(result.reason.length).toBeGreaterThan(0);
  });

  test("keeps compatibility helpers focused on procli directories", async () => {
    expect(procliDirectories()).toEqual([".procli"]);

    const root = createTempRoot();
    const originalCwd = process.cwd();

    process.chdir(root);
    try {
      await ensureDirectories(procliDirectories());
      expect(existsSync(join(root, ".procli"))).toBe(true);
    } finally {
      process.chdir(originalCwd);
    }
  });
});

