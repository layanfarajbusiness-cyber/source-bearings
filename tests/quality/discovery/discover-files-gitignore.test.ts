import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { afterEach, describe, expect, test } from "vitest";
import {
  discoverFiles,
  discoverFilesSync,
} from "@procli/quality/discovery/discover-files";

const tempDirs: string[] = [];

async function createProject(): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), "procli-gitignore-disc-"));
  tempDirs.push(root);

  await mkdir(join(root, "src"), { recursive: true });
  await mkdir(join(root, "secret"), { recursive: true });

  await writeFile(
    join(root, ".gitignore"),
    "secret/\n*.local.ts\n!keep.local.ts\n",
    "utf8",
  );
  await writeFile(join(root, "src", "index.ts"), "export const a = 1;\n", "utf8");
  await writeFile(
    join(root, "src", "app.local.ts"),
    "export const b = 2;\n",
    "utf8",
  );
  await writeFile(join(root, "keep.local.ts"), "export const c = 3;\n", "utf8");
  await writeFile(
    join(root, "secret", "creds.ts"),
    "export const s = 'x';\n",
    "utf8",
  );

  return root;
}

afterEach(async () => {
  await Promise.all(
    tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })),
  );
});

describe("discoverFiles gitignore support", () => {
  test("respects the repository .gitignore by default", async () => {
    const root = await createProject();
    const manifest = await discoverFiles(root);
    const paths = new Set(manifest.entries.map((entry) => entry.relativePath));

    expect(paths.has("src/index.ts")).toBe(true);
    expect(paths.has("src/app.local.ts")).toBe(false);
    expect(paths.has("secret/creds.ts")).toBe(false);
    // A later negation rule re-includes the file.
    expect(paths.has("keep.local.ts")).toBe(true);
  });

  test("respectGitignore: false disables gitignore filtering", async () => {
    const root = await createProject();
    const manifest = await discoverFiles({ rootPath: root, respectGitignore: false });
    const paths = new Set(manifest.entries.map((entry) => entry.relativePath));

    expect(paths.has("secret/creds.ts")).toBe(true);
    expect(paths.has("src/app.local.ts")).toBe(true);
  });

  test("the sync walker applies the same gitignore rules", async () => {
    const root = await createProject();
    const manifest = discoverFilesSync(root);
    const paths = new Set(manifest.entries.map((entry) => entry.relativePath));

    expect(paths.has("src/index.ts")).toBe(true);
    expect(paths.has("secret/creds.ts")).toBe(false);
  });

  test("a project without a .gitignore is unaffected", async () => {
    const root = await mkdtemp(join(tmpdir(), "procli-no-gitignore-"));
    tempDirs.push(root);
    await writeFile(join(root, "index.ts"), "export const a = 1;\n", "utf8");

    const manifest = await discoverFiles(root);
    const paths = new Set(manifest.entries.map((entry) => entry.relativePath));

    expect(paths.has("index.ts")).toBe(true);
  });
});
