import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { afterEach, describe, expect, test } from "vitest";
import { runQuality } from "@procli/quality/quality";

const tempDirs: string[] = [];

async function createTempDir(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), "procli-monorepo-basic-"));
  tempDirs.push(dir);
  return dir;
}

async function writeProjectFile(
  rootPath: string,
  relativePath: string,
  source: string,
): Promise<string> {
  const filePath = join(rootPath, relativePath);

  await mkdir(join(filePath, ".."), {
    recursive: true,
  });

  await writeFile(filePath, source.trimStart(), "utf8");

  return filePath;
}

afterEach(async () => {
  await Promise.all(
    tempDirs.splice(0).map((dir) =>
      rm(dir, {
        recursive: true,
        force: true,
      }),
    ),
  );
});

describe("monorepo basic", () => {
  test("quality scan handles a basic workspace monorepo", async () => {
    const rootPath = await createTempDir();

    await writeProjectFile(
      rootPath,
      "package.json",
      JSON.stringify(
        {
          name: "monorepo-basic-fixture",
          private: true,
          workspaces: ["apps/*", "packages/*"],
          scripts: {
            test: "vitest",
          },
          devDependencies: {
            typescript: "latest",
            vitest: "latest",
          },
        },
        null,
        2,
      ),
    );

    await writeProjectFile(
      rootPath,
      "apps/web/package.json",
      JSON.stringify(
        {
          name: "@fixture/web",
          private: true,
          dependencies: {
            next: "latest",
            react: "latest",
            "react-dom": "latest",
            "@fixture/ui": "workspace:*",
            "@fixture/shared": "workspace:*",
          },
        },
        null,
        2,
      ),
    );

    await writeProjectFile(
      rootPath,
      "packages/ui/package.json",
      JSON.stringify(
        {
          name: "@fixture/ui",
          private: true,
          main: "src/index.ts",
        },
        null,
        2,
      ),
    );

    await writeProjectFile(
      rootPath,
      "packages/shared/package.json",
      JSON.stringify(
        {
          name: "@fixture/shared",
          private: true,
          main: "src/index.ts",
        },
        null,
        2,
      ),
    );

    await writeProjectFile(
      rootPath,
      "apps/web/src/app/page.tsx",
      `
        import { Button } from "@fixture/ui";
        import { formatName } from "@fixture/shared";

        export default function Page() {
          return (
            <main>
              <Button label={formatName("Samir")} />
            </main>
          );
        }
      `,
    );

    await writeProjectFile(
      rootPath,
      "packages/ui/src/index.ts",
      `
        export { Button } from "./Button";
      `,
    );

    await writeProjectFile(
      rootPath,
      "packages/ui/src/Button.tsx",
      `
        type ButtonProps = {
          label: string;
        };

        export function Button({ label }: ButtonProps) {
          return <button>{label}</button>;
        }
      `,
    );

    await writeProjectFile(
      rootPath,
      "packages/shared/src/index.ts",
      `
        export function formatName(name: string): string {
          return name.trim();
        }
      `,
    );

    const output = await runQuality({
      rootPath,
      options: {
        rootPath,
        include: [
          "apps/**/*.{ts,tsx,json}",
          "packages/**/*.{ts,tsx,json}",
          "package.json",
        ],
        includeTests: true,
        includeGenerated: false,
        failOnSeverity: "none",
        outputFormats: ["terminal", "json"],
        writeToFile: false,
        prettyJson: true,
      },
    });

    expect(output.ok).toBe(true);
    expect(output.exitCode).toBe(0);
    expect(output.result.errors).toEqual([]);
    expect(output.result.manifest?.summary.includedFiles).toBeGreaterThanOrEqual(7);
    expect(output.result.parsedFiles.length).toBeGreaterThanOrEqual(7);

    const parsedPaths = output.result.parsedFiles.map((file) => file.relativePath);

    expect(parsedPaths).toEqual(
      expect.arrayContaining([
        "package.json",
        "apps/web/package.json",
        "packages/ui/package.json",
        "packages/shared/package.json",
        "apps/web/src/app/page.tsx",
        "packages/ui/src/index.ts",
        "packages/ui/src/Button.tsx",
        "packages/shared/src/index.ts",
      ]),
    );

    expect(output.rendered.length).toBeGreaterThan(0);
  });

  test("monorepo scan can target one app without scanning sibling packages", async () => {
    const rootPath = await createTempDir();

    await writeProjectFile(
      rootPath,
      "apps/web/src/app/page.tsx",
      `
        export default function Page() {
          return <main>Web</main>;
        }
      `,
    );

    await writeProjectFile(
      rootPath,
      "apps/admin/src/app/page.tsx",
      `
        "use client";

        import fs from "node:fs";

        export default function AdminPage() {
          return <main>{String(fs.existsSync("."))}</main>;
        }
      `,
    );

    await writeProjectFile(
      rootPath,
      "packages/shared/src/index.ts",
      `
        export const shared = true;
      `,
    );

    const output = await runQuality({
      rootPath,
      options: {
        rootPath,
        include: ["apps/web/**/*.{ts,tsx}"],
        includeTests: true,
        includeGenerated: false,
        failOnSeverity: "critical",
        outputFormats: ["terminal"],
        writeToFile: false,
      },
    });

    expect(output.ok).toBe(true);
    expect(output.exitCode).toBe(0);

    const parsedPaths = output.result.parsedFiles.map((file) => file.relativePath);

    expect(parsedPaths).toContain("apps/web/src/app/page.tsx");
    expect(parsedPaths).not.toContain("apps/admin/src/app/page.tsx");
    expect(parsedPaths).not.toContain("packages/shared/src/index.ts");

    expect(
      output.result.findings.some((finding) =>
        finding.filePath.endsWith("apps/admin/src/app/page.tsx"),
      ),
    ).toBe(false);
  });

  test("monorepo scan detects issues in selected workspace package", async () => {
    const rootPath = await createTempDir();

    await writeProjectFile(
      rootPath,
      "packages/ui/src/BadClient.tsx",
      `
        "use client";

        import fs from "node:fs";

        export function BadClient() {
          return <div>{String(fs.existsSync("."))}</div>;
        }
      `,
    );

    await writeProjectFile(
      rootPath,
      "packages/ui/src/legacy.ts",
      `
        // TODO: remove legacy helper
        // const oldHelper = createOldHelper();

        export const legacy = true;
      `,
    );

    await writeProjectFile(
      rootPath,
      "apps/web/src/app/page.tsx",
      `
        export default function Page() {
          return <main>Web</main>;
        }
      `,
    );

    const output = await runQuality({
      rootPath,
      options: {
        rootPath,
        include: ["packages/ui/**/*.{ts,tsx}"],
        includeTests: true,
        includeGenerated: false,
        failOnSeverity: "warning",
        outputFormats: ["terminal"],
        writeToFile: false,
      },
    });

    expect(output.ok).toBe(false);
    expect(output.exitCode).toBe(1);
    expect(output.result.findings.length).toBeGreaterThan(0);

    expect(
      output.result.findings.some((finding) =>
        finding.filePath.endsWith("packages/ui/src/BadClient.tsx"),
      ),
    ).toBe(true);

    expect(
      output.result.findings.some((finding) =>
        finding.filePath.endsWith("packages/ui/src/legacy.ts"),
      ),
    ).toBe(true);

    expect(
      output.result.findings.some((finding) =>
        finding.filePath.endsWith("apps/web/src/app/page.tsx"),
      ),
    ).toBe(false);
  });

  test("monorepo scan skips node_modules and build outputs inside workspaces", async () => {
    const rootPath = await createTempDir();

    await writeProjectFile(
      rootPath,
      "apps/web/src/app/page.tsx",
      `
        export default function Page() {
          return <main>Web</main>;
        }
      `,
    );

    await writeProjectFile(
      rootPath,
      "apps/web/node_modules/bad-package/index.ts",
      `
        "use client";

        import fs from "node:fs";

        export const bad = fs.existsSync(".");
      `,
    );

    await writeProjectFile(
      rootPath,
      "packages/ui/dist/generated.js",
      `
        // TODO: built output should be skipped
        export const built = true;
      `,
    );

    await writeProjectFile(
      rootPath,
      "packages/ui/src/Button.tsx",
      `
        export function Button() {
          return <button>OK</button>;
        }
      `,
    );

    const output = await runQuality({
      rootPath,
      options: {
        rootPath,
        include: ["apps/**/*.{ts,tsx}", "packages/**/*.{ts,tsx,js}"],
        includeTests: true,
        includeGenerated: false,
        failOnSeverity: "none",
        outputFormats: ["terminal"],
        writeToFile: false,
      },
    });

    expect(output.ok).toBe(true);
    expect(output.exitCode).toBe(0);

    const parsedPaths = output.result.parsedFiles.map((file) => file.relativePath);

    expect(parsedPaths).toContain("apps/web/src/app/page.tsx");
    expect(parsedPaths).toContain("packages/ui/src/Button.tsx");
    expect(parsedPaths).not.toContain("apps/web/node_modules/bad-package/index.ts");
    expect(parsedPaths).not.toContain("packages/ui/dist/generated.js");

    expect(
      output.result.manifest?.entries.some(
        (entry) =>
          entry.relativePath === "apps/web/node_modules/bad-package/index.ts" &&
          entry.status === "skipped",
      ),
    ).toBe(true);
  });

  test("monorepo scan handles package-level generated files", async () => {
    const rootPath = await createTempDir();

    await writeProjectFile(
      rootPath,
      "packages/api/src/index.ts",
      `
        export const api = true;
      `,
    );

    await writeProjectFile(
      rootPath,
      "packages/api/src/generated/client.ts",
      `
        // This file is auto-generated. Do not edit.

        // TODO: generated TODO should be skipped when generated files are excluded
        export const generatedClient = true;
      `,
    );

    await writeProjectFile(
      rootPath,
      "packages/ui/src/Button.tsx",
      `
        export function Button() {
          return <button>OK</button>;
        }
      `,
    );

    const output = await runQuality({
      rootPath,
      options: {
        rootPath,
        include: ["packages/**/*.{ts,tsx}"],
        includeTests: true,
        includeGenerated: false,
        failOnSeverity: "none",
        outputFormats: ["terminal"],
        writeToFile: false,
      },
    });

    expect(output.ok).toBe(true);
    expect(output.exitCode).toBe(0);

    const generatedEntry = output.result.manifest?.entries.find(
      (entry) => entry.relativePath === "packages/api/src/generated/client.ts",
    );

    expect(generatedEntry).toBeDefined();
    expect(generatedEntry?.isGenerated).toBe(true);
    expect(generatedEntry?.status).toBe("skipped");

    expect(
      output.result.parsedFiles.some(
        (file) => file.relativePath === "packages/api/src/generated/client.ts",
      ),
    ).toBe(false);

    expect(
      output.result.findings.some((finding) =>
        finding.filePath.endsWith("packages/api/src/generated/client.ts"),
      ),
    ).toBe(false);
  });

  test("monorepo scan can write reports from repository root", async () => {
    const rootPath = await createTempDir();

    await writeProjectFile(
      rootPath,
      "apps/web/src/app/page.tsx",
      `
        export default function Page() {
          return <main>Web</main>;
        }
      `,
    );

    await writeProjectFile(
      rootPath,
      "packages/shared/src/index.ts",
      `
        export function identity<T>(value: T): T {
          return value;
        }
      `,
    );

    const output = await runQuality({
      rootPath,
      options: {
        rootPath,
        include: ["apps/**/*.{ts,tsx}", "packages/**/*.{ts,tsx}"],
        includeTests: true,
        includeGenerated: false,
        failOnSeverity: "none",
        outputFormats: ["terminal", "json", "sarif"],
        writeToFile: true,
        outputDir: join(rootPath, ".procli/quality"),
        prettyJson: true,
      },
    });

    expect(output.ok).toBe(true);
    expect(output.exitCode).toBe(0);
    expect(output.result.stats.output.failedWrites).toBe(0);
    expect(output.result.stats.output.renderedFormats).toEqual(
      expect.arrayContaining(["terminal", "json", "sarif"]),
    );
    expect(output.result.stats.output.writtenFiles.length).toBeGreaterThanOrEqual(2);
  });

  test("monorepo scan remains stable across repeated runs", async () => {
    const rootPath = await createTempDir();

    await writeProjectFile(
      rootPath,
      "apps/web/src/app/page.tsx",
      `
        export default function Page() {
          return <main>Web</main>;
        }
      `,
    );

    await writeProjectFile(
      rootPath,
      "packages/shared/src/index.ts",
      `
        export const shared = true;
      `,
    );

    const first = await runQuality({
      rootPath,
      options: {
        rootPath,
        include: ["apps/**/*.{ts,tsx}", "packages/**/*.{ts,tsx}"],
        includeTests: true,
        includeGenerated: false,
        failOnSeverity: "none",
        outputFormats: ["terminal"],
        writeToFile: false,
      },
    });

    const second = await runQuality({
      rootPath,
      options: {
        rootPath,
        include: ["apps/**/*.{ts,tsx}", "packages/**/*.{ts,tsx}"],
        includeTests: true,
        includeGenerated: false,
        failOnSeverity: "none",
        outputFormats: ["terminal"],
        writeToFile: false,
      },
    });

    expect(first.ok).toBe(true);
    expect(second.ok).toBe(true);
    expect(second.result.manifest?.summary.includedFiles).toBe(
      first.result.manifest?.summary.includedFiles,
    );
    expect(second.result.parsedFiles.length).toBe(first.result.parsedFiles.length);
    expect(second.result.findings.length).toBe(first.result.findings.length);
    expect(second.result.score.score).toBe(first.result.score.score);
  });
});