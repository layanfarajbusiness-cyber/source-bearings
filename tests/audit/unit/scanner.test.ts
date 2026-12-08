import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, test } from "vitest";
import { scanProject } from "@procli/audit/engine/scanner";

let tempDir: string;
const IGNORED_TEST_SOURCE = "test('ignored', () => " + "{});";

beforeEach(async () => {
  tempDir = await fs.mkdtemp(path.join(os.tmpdir(), "procli-scanner-"));
});

afterEach(async () => {
  await fs.rm(tempDir, { recursive: true, force: true });
});

describe("scanProject", () => {
  test("collects relevant TypeScript, JavaScript, env, gitignore, package, config, and middleware files", async () => {
    await writeFile(
      "src/app/page.tsx",
      "export default function Page() { return <main />; }",
    );
    await writeFile(
      "src/app/api/users/route.ts",
      "export async function GET() {}",
    );
    await writeFile("src/lib/service.js", "export function service() {}");
    await writeFile(".env.local", "SECRET=value");
    await writeFile(".gitignore", ".env.local");
    await writeFile("package.json", "{}");
    await writeFile("next.config.ts", "export default {};");
    await writeFile("middleware.ts", "export function middleware() {}");
    await writeFile("src/proxy.ts", "export default function proxy() {}");

    const files = await scanProject(tempDir);
    const paths = files.map((file) => file.path);

    expect(paths).toEqual([
      ".env.local",
      ".gitignore",
      "middleware.ts",
      "next.config.ts",
      "package.json",
      "src/app/api/users/route.ts",
      "src/app/page.tsx",
      "src/lib/service.js",
      "src/proxy.ts",
    ]);
  });

  test("skips build output, dependencies, git folder, coverage, labs, and test folders", async () => {
    await writeFile(
      "src/app/page.tsx",
      "export default function Page() { return <main />; }",
    );

    await writeFile("node_modules/pkg/index.ts", "const ignored = true;");
    await writeFile(".next/server/app/page.js", "const ignored = true;");
    await writeFile("dist/index.js", "const ignored = true;");
    await writeFile("dist-server/server/src/http/dev-server.js", "const ignored = true;");
    await writeFile("build/index.js", "const ignored = true;");
    await writeFile("coverage/report.js", "const ignored = true;");
    await writeFile(".git/config", "ignored");
    await writeFile(".audit-lab/public-repos/app/route.ts", "const ignored = true;");
    await writeFile(".quality-lab/public-repos/app/route.ts", "const ignored = true;");
    await writeFile("test/support.ts", "const ignored = true;");
    await writeFile("tests/support.ts", "const ignored = true;");
    await writeFile("__tests__/example.ts", "const ignored = true;");

    const files = await scanProject(tempDir);
    const paths = files.map((file) => file.path);

    expect(paths).toEqual(["src/app/page.tsx"]);
  });

  test("skips test and spec files", async () => {
    await writeFile(
      "src/app/page.tsx",
      "export default function Page() { return <main />; }",
    );

    await writeFile("src/app/page.test.tsx", IGNORED_TEST_SOURCE);
    await writeFile("src/app/page.spec.tsx", IGNORED_TEST_SOURCE);
    await writeFile("src/lib/example.test.ts", IGNORED_TEST_SOURCE);
    await writeFile("src/lib/example.spec.js", IGNORED_TEST_SOURCE);

    const files = await scanProject(tempDir);
    const paths = files.map((file) => file.path);

    expect(paths).toEqual(["src/app/page.tsx"]);
  });

  test("does not collect unrelated files", async () => {
    await writeFile("README.md", "# ignored");
    await writeFile("src/styles.css", "body {}");
    await writeFile("public/logo.svg", "<svg></svg>");
    await writeFile(
      "src/app/page.tsx",
      "export default function Page() { return <main />; }",
    );

    const files = await scanProject(tempDir);
    const paths = files.map((file) => file.path);

    expect(paths).toEqual(["src/app/page.tsx"]);
  });

  test("stores absolute path, relative path, file name, extension, and content", async () => {
    await writeFile("src/app/page.tsx", "hello");

    const files = await scanProject(tempDir);

    expect(files).toHaveLength(1);
    expect(files[0]).toMatchObject({
      absolutePath: path.join(tempDir, "src/app/page.tsx"),
      path: "src/app/page.tsx",
      fileName: "page.tsx",
      extension: ".tsx",
      content: "hello",
    });
  });

  test("does not follow symlinked files outside the scanned root", async () => {
    await writeFile("src/app/page.tsx", "export default function Page() {}");

    const externalDir = await fs.mkdtemp(
      path.join(os.tmpdir(), "procli-scanner-external-"),
    );
    const externalFile = path.join(externalDir, "secret-route.ts");
    await fs.writeFile(externalFile, "export const leaked = true;", "utf8");

    try {
      await fs.symlink(externalFile, path.join(tempDir, "src/app/link.ts"));
    } catch {
      await fs.rm(externalDir, { recursive: true, force: true });
      return;
    }

    const files = await scanProject(tempDir);

    await fs.rm(externalDir, { recursive: true, force: true });
    expect(files.map((file) => file.path)).toEqual(["src/app/page.tsx"]);
  });

  test("skips files over the configured static scan size limit", async () => {
    const previousLimit = process.env.PROCLI_AUDIT_MAX_FILE_BYTES;
    process.env.PROCLI_AUDIT_MAX_FILE_BYTES = "12";

    try {
      await writeFile("src/app/small.ts", "export {};");
      await writeFile("src/app/large.ts", "export const value = 'too-large';");

      const files = await scanProject(tempDir);

      expect(files.map((file) => file.path)).toEqual(["src/app/small.ts"]);
    } finally {
      if (previousLimit === undefined) {
        delete process.env.PROCLI_AUDIT_MAX_FILE_BYTES;
      } else {
        process.env.PROCLI_AUDIT_MAX_FILE_BYTES = previousLimit;
      }
    }
  });

  test("uses special extension values for env files and gitignore", async () => {
    await writeFile(".env.production", "SECRET=value");
    await writeFile(".gitignore", ".env.production");

    const files = await scanProject(tempDir);

    expect(files.map((file) => [file.path, file.extension])).toEqual([
      [".env.production", ".env.production"],
      [".gitignore", ".gitignore"],
    ]);
  });
});

async function writeFile(relativePath: string, content: string): Promise<void> {
  const absolutePath = path.join(tempDir, relativePath);

  await fs.mkdir(path.dirname(absolutePath), { recursive: true });
  await fs.writeFile(absolutePath, content, "utf8");
}
