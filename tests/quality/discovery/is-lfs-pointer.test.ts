import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { afterEach, describe, expect, test } from "vitest";
import { isGitLfsPointer } from "@procli/quality/discovery/is-lfs-pointer";
import { discoverFiles } from "@procli/quality/discovery/discover-files";

const tempDirs: string[] = [];
const POINTER =
  "version https://git-lfs.github.com/spec/v1\n" +
  `oid sha256:${"a".repeat(64)}\n` +
  "size 12345\n";

afterEach(async () => {
  await Promise.all(
    tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })),
  );
});

describe("isGitLfsPointer", () => {
  test("detects a valid pointer", () => {
    expect(isGitLfsPointer(POINTER)).toBe(true);
  });

  test("rejects ordinary source", () => {
    expect(isGitLfsPointer("export const a = 1;\n")).toBe(false);
  });

  test("requires the version line first", () => {
    expect(isGitLfsPointer(`// header\n${POINTER}`)).toBe(false);
  });

  test("requires oid and size", () => {
    expect(
      isGitLfsPointer(
        `version https://git-lfs.github.com/spec/v1\noid sha256:${"a".repeat(64)}\n`,
      ),
    ).toBe(false);
  });

  test("rejects oversized content", () => {
    expect(isGitLfsPointer(POINTER + "x".repeat(2000))).toBe(false);
  });
});

describe("discoverFiles LFS handling", () => {
  test("skips a pointer file regardless of extension", async () => {
    const root = await mkdtemp(join(tmpdir(), "procli-lfs-"));
    tempDirs.push(root);

    await writeFile(join(root, "model.ts"), POINTER, "utf8");
    await writeFile(join(root, "real.ts"), "export const a = 1;\n", "utf8");

    const manifest = await discoverFiles(root);
    const byPath = new Map(
      manifest.entries.map((entry) => [entry.relativePath, entry]),
    );

    expect(byPath.get("model.ts")?.status).toBe("skipped");
    expect(byPath.get("model.ts")?.skipKind).toBe("lfs-pointer");
    expect(byPath.get("real.ts")?.status).toBe("included");
  });
});
