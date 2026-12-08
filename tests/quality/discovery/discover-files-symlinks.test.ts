import { mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { afterEach, describe, expect, test } from "vitest";
import { discoverFiles } from "@procli/quality/discovery/discover-files";

const tempDirs: string[] = [];

async function canSymlink(): Promise<boolean> {
  const dir = await mkdtemp(join(tmpdir(), "procli-symlink-probe-"));
  tempDirs.push(dir);
  try {
    await writeFile(join(dir, "target.txt"), "x", "utf8");
    await symlink(join(dir, "target.txt"), join(dir, "link.txt"), "file");
    return true;
  } catch {
    return false;
  }
}

afterEach(async () => {
  await Promise.all(
    tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })),
  );
});

describe("discoverFiles symlink safety", () => {
  test("handles loops, escapes, and in-tree file links", async () => {
    if (!(await canSymlink())) {
      // Environment does not permit symlinks; nothing to assert.
      return;
    }

    const outside = await mkdtemp(join(tmpdir(), "procli-outside-"));
    tempDirs.push(outside);
    await writeFile(join(outside, "secret.ts"), "export const s = 1;\n", "utf8");

    const root = await mkdtemp(join(tmpdir(), "procli-symroot-"));
    tempDirs.push(root);
    await mkdir(join(root, "src"), { recursive: true });
    await writeFile(join(root, "src", "index.ts"), "export const a = 1;\n", "utf8");
    await writeFile(join(root, "src", "real.ts"), "export const r = 1;\n", "utf8");

    // Directory symlink loop back to an ancestor.
    await symlink(root, join(root, "src", "loop"), "dir");
    // Directory symlink escaping the scan root.
    await symlink(outside, join(root, "escape"), "dir");
    // In-tree file symlink (should be followed).
    await symlink(join(root, "src", "real.ts"), join(root, "src", "alias.ts"), "file");
    // File symlink escaping the scan root (should be excluded).
    await symlink(join(outside, "secret.ts"), join(root, "src", "leak.ts"), "file");

    // The walk must terminate despite the loop.
    const manifest = await discoverFiles(root);
    const paths = new Set(manifest.entries.map((entry) => entry.relativePath));

    expect(paths.has("src/index.ts")).toBe(true);
    expect(paths.has("src/real.ts")).toBe(true);
    expect(paths.has("src/alias.ts")).toBe(true);
    expect(paths.has("src/leak.ts")).toBe(false);
    expect([...paths].some((p) => p.includes("escape"))).toBe(false);
    expect([...paths].some((p) => p.startsWith(".."))).toBe(false);
  });
});
