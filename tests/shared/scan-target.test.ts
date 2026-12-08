import { mkdtemp, mkdir, realpath, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, test } from "vitest";
import {
  normalizeScanTarget,
  qualityIncludePatternsForTarget,
  resolveTargetPathInsideRoot,
  ScanTargetValidationError,
  validateBranchName,
} from "@procli/shared/scan-target";

const tempDirs: string[] = [];

async function createTempDir(prefix: string) {
  const dir = await mkdtemp(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(async () => {
  await Promise.all(
    tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })),
  );
});

describe("scan target validation", () => {
  test("normalizes repository, directory, and file targets", () => {
    expect(normalizeScanTarget({ branch: "feature/auth", scopeType: "repository", path: "src" })).toEqual({
      branch: "feature/auth",
      scopeType: "repository",
    });

    expect(normalizeScanTarget({ branch: "main", scopeType: "directory", path: "./src/api" })).toEqual({
      branch: "main",
      scopeType: "directory",
      path: "src/api",
    });

    expect(normalizeScanTarget({ branch: "main", scopeType: "file", path: "src/api/users.ts" })).toEqual({
      branch: "main",
      scopeType: "file",
      path: "src/api/users.ts",
    });
  });

  test("rejects invalid branches and traversal paths", () => {
    expect(() => validateBranchName("feature/auth;rm -rf")).toThrow(ScanTargetValidationError);
    expect(() => normalizeScanTarget({ branch: "main", scopeType: "directory", path: "/tmp/src" })).toThrow(
      ScanTargetValidationError,
    );
    expect(() => normalizeScanTarget({ branch: "main", scopeType: "directory", path: "../src" })).toThrow(
      ScanTargetValidationError,
    );
    expect(() => normalizeScanTarget({ branch: "main", scopeType: "directory", path: "src/%2e%2e/secrets" })).toThrow(
      ScanTargetValidationError,
    );
    expect(() => normalizeScanTarget({ branch: "main", scopeType: "directory", path: "src/api/.." })).toThrow(
      ScanTargetValidationError,
    );
  });

  test("resolves valid nested paths and rejects type mismatches and unsupported files", async () => {
    const root = await createTempDir("procli-scan-target-");
    await mkdir(join(root, "src", "api"), { recursive: true });
    await writeFile(join(root, "src", "api", "users.ts"), "export const users = [];");
    await writeFile(join(root, "src", "api", "image.png"), "not-source");

    await expect(
      resolveTargetPathInsideRoot({
        rootPath: root,
        product: "quality",
        target: { branch: "main", scopeType: "directory", path: "src/api" },
      }),
    ).resolves.toBe(await realpath(join(root, "src", "api")));

    await expect(
      resolveTargetPathInsideRoot({
        rootPath: root,
        product: "quality",
        target: { branch: "main", scopeType: "file", path: "src/api" },
      }),
    ).rejects.toMatchObject({ code: "SCAN_PATH_TYPE_MISMATCH" });

    await expect(
      resolveTargetPathInsideRoot({
        rootPath: root,
        product: "audit",
        target: { branch: "main", scopeType: "file", path: "src/api/image.png" },
      }),
    ).rejects.toMatchObject({ code: "UNSUPPORTED_FILE_TYPE" });
  });

  test("rejects symlink escapes outside the repository root", async () => {
    const root = await createTempDir("procli-scan-target-root-");
    const outside = await createTempDir("procli-scan-target-outside-");
    await mkdir(join(outside, "secret"), { recursive: true });
    await symlink(join(outside, "secret"), join(root, "linked-secret"), "junction");

    await expect(
      resolveTargetPathInsideRoot({
        rootPath: root,
        product: "quality",
        target: { branch: "main", scopeType: "directory", path: "linked-secret" },
      }),
    ).rejects.toMatchObject({ code: "SCAN_PATH_NOT_ALLOWED" });
  });

  test("builds include patterns for partial quality scans", () => {
    expect(qualityIncludePatternsForTarget({ branch: "main", scopeType: "repository" })).toBeUndefined();
    expect(qualityIncludePatternsForTarget({ branch: "main", scopeType: "directory", path: "src/api" })).toEqual([
      "src/api/**",
    ]);
    expect(qualityIncludePatternsForTarget({ branch: "main", scopeType: "file", path: "src/api/users.ts" })).toEqual([
      "src/api/users.ts",
    ]);
  });
});
