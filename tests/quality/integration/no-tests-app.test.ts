import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { afterEach, describe, expect, test } from "vitest";
import { runQuality } from "@procli/quality/quality";

const tempDirs: string[] = [];

async function createTempDir(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), "procli-no-tests-app-"));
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

describe("no tests app", () => {
  test("quality scan handles an app with no test files", async () => {
    const rootPath = await createTempDir();

    await writeProjectFile(
      rootPath,
      "package.json",
      JSON.stringify(
        {
          name: "no-tests-app-fixture",
          private: true,
          scripts: {
            dev: "next dev",
            build: "next build",
            start: "next start",
          },
          dependencies: {
            next: "latest",
            react: "latest",
            "react-dom": "latest",
          },
          devDependencies: {
            typescript: "latest",
          },
        },
        null,
        2,
      ),
    );

    await writeProjectFile(
      rootPath,
      "src/app/page.tsx",
      `
        import { Hero } from "../components/Hero";

        export default function Page() {
          return (
            <main>
              <Hero title="No test files yet" />
            </main>
          );
        }
      `,
    );

    await writeProjectFile(
      rootPath,
      "src/components/Hero.tsx",
      `
        type HeroProps = {
          title: string;
        };

        export function Hero({ title }: HeroProps) {
          return <section>{title}</section>;
        }
      `,
    );

    await writeProjectFile(
      rootPath,
      "src/lib/format.ts",
      `
        export function formatTitle(value: string): string {
          return value.trim();
        }
      `,
    );

    const output = await runQuality({
      rootPath,
      options: {
        rootPath,
        include: ["src/**/*.{ts,tsx}", "package.json"],
        includeTests: true,
        includeGenerated: false,
        failOnSeverity: "none",
        outputFormats: ["terminal"],
        writeToFile: false,
      },
    });

    expect(output.ok).toBe(true);
    expect(output.exitCode).toBe(0);
    expect(output.result.errors).toEqual([]);
    expect(output.result.manifest?.summary.includedFiles).toBeGreaterThanOrEqual(4);
    expect(output.result.parsedFiles.length).toBeGreaterThanOrEqual(4);

    expect(
      output.result.parsedFiles.some((file) =>
        /\.(test|spec)\.(ts|tsx|js|jsx)$/.test(file.relativePath),
      ),
    ).toBe(false);

    expect(output.rendered.length).toBeGreaterThan(0);
  });

  test("includeTests false does not break when no test files exist", async () => {
    const rootPath = await createTempDir();

    await writeProjectFile(
      rootPath,
      "src/app/page.tsx",
      `
        export default function Page() {
          return <main>Home</main>;
        }
      `,
    );

    await writeProjectFile(
      rootPath,
      "src/lib/add.ts",
      `
        export function add(left: number, right: number): number {
          return left + right;
        }
      `,
    );

    const output = await runQuality({
      rootPath,
      options: {
        rootPath,
        include: ["src/**/*.{ts,tsx}"],
        includeTests: false,
        includeGenerated: false,
        failOnSeverity: "none",
        outputFormats: ["terminal"],
        writeToFile: false,
      },
    });

    expect(output.ok).toBe(true);
    expect(output.exitCode).toBe(0);
    expect(output.result.manifest?.summary.includedFiles).toBeGreaterThanOrEqual(2);
    expect(output.result.parsedFiles.length).toBeGreaterThanOrEqual(2);
    expect(output.result.manifest?.entries.some((entry) => entry.isTestFile)).toBe(
      false,
    );
  });

  test("no test files does not create fake test-related findings", async () => {
    const rootPath = await createTempDir();

    await writeProjectFile(
      rootPath,
      "src/app/page.tsx",
      `
        export default function Page() {
          return <main>Home</main>;
        }
      `,
    );

    await writeProjectFile(
      rootPath,
      "src/components/Button.tsx",
      `
        type ButtonProps = {
          label: string;
        };

        export function Button({ label }: ButtonProps) {
          return <button>{label}</button>;
        }
      `,
    );

    const output = await runQuality({
      rootPath,
      options: {
        rootPath,
        include: ["src/**/*.{ts,tsx}"],
        includeTests: true,
        includeGenerated: false,
        failOnSeverity: "critical",
        outputFormats: ["terminal"],
        writeToFile: false,
      },
    });

    const fakeTestFindings = output.result.findings.filter((finding) =>
      ["T-002", "T-003", "T-004", "T-005", "T-006", "T-007"].includes(finding.ruleId),
    );

    expect(output.ok).toBe(true);
    expect(output.exitCode).toBe(0);
    expect(fakeTestFindings).toEqual([]);
  });

  test("no tests app can still detect real quality issues", async () => {
    const rootPath = await createTempDir();

    await writeProjectFile(
      rootPath,
      "src/components/BadClient.tsx",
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
      "src/lib/legacy.ts",
      `
        // TODO: remove this legacy helper
        // const oldHelper = createOldHelper();

        export const legacy = true;
      `,
    );

    const output = await runQuality({
      rootPath,
      options: {
        rootPath,
        include: ["src/**/*.{ts,tsx}"],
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
        finding.filePath.endsWith("src/components/BadClient.tsx"),
      ),
    ).toBe(true);

    expect(
      output.result.findings.some((finding) =>
        finding.filePath.endsWith("src/lib/legacy.ts"),
      ),
    ).toBe(true);
  });

  test("no tests app still produces stable scan stats", async () => {
    const rootPath = await createTempDir();

    await writeProjectFile(
      rootPath,
      "src/app/page.tsx",
      `
        export default function Page() {
          return <main>Home</main>;
        }
      `,
    );

    await writeProjectFile(
      rootPath,
      "src/lib/math.ts",
      `
        export function multiply(left: number, right: number): number {
          return left * right;
        }
      `,
    );

    const first = await runQuality({
      rootPath,
      options: {
        rootPath,
        include: ["src/**/*.{ts,tsx}"],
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
        include: ["src/**/*.{ts,tsx}"],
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

  test("no tests app can write JSON and SARIF reports", async () => {
    const rootPath = await createTempDir();

    await writeProjectFile(
      rootPath,
      "src/app/page.tsx",
      `
        export default function Page() {
          return <main>Home</main>;
        }
      `,
    );

    await writeProjectFile(
      rootPath,
      "src/lib/identity.ts",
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
        include: ["src/**/*.{ts,tsx}"],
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
});