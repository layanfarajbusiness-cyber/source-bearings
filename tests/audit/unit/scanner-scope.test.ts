import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, test } from "vitest";
import { scanProject } from "@procli/audit/engine/scanner";

const tempDirs: string[] = [];

async function createRepo() {
  const root = await mkdtemp(join(tmpdir(), "procli-audit-scope-"));
  tempDirs.push(root);
  await mkdir(join(root, "src", "api"), { recursive: true });
  await mkdir(join(root, "src", "ui"), { recursive: true });
  await writeFile(join(root, "package.json"), JSON.stringify({ scripts: {} }));
  await writeFile(join(root, "src", "api", "users.ts"), "export const users = [];");
  await writeFile(join(root, "src", "ui", "Dashboard.tsx"), "export function Dashboard() { return null; }");
  await writeFile(join(root, "src", "api", "image.png"), "not-source");
  return root;
}

afterEach(async () => {
  await Promise.all(
    tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })),
  );
});

describe("audit scanner scope", () => {
  test("limits directory scans to the requested scope", async () => {
    const root = await createRepo();
    const files = await scanProject(root, { scopePath: "src/api" });

    expect(files.map((file) => file.path)).toEqual(["src/api/users.ts"]);
  });

  test("scans one file with repository-relative paths", async () => {
    const root = await createRepo();
    const files = await scanProject(root, { scopePath: "src/api/users.ts" });

    expect(files.map((file) => file.path)).toEqual(["src/api/users.ts"]);
  });

  test("rejects scope escapes and unsupported files without scanning the repository", async () => {
    const root = await createRepo();

    await expect(scanProject(root, { scopePath: "../outside" })).resolves.toEqual([]);
    await expect(scanProject(root, { scopePath: "src/api/image.png" })).resolves.toEqual([]);
  });
});
