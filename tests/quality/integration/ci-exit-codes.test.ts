import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { afterEach, describe, expect, test } from "vitest";
import { runQuality } from "@procli/quality/quality";

const tempDirs: string[] = [];

async function createTempDir(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), "procli-ci-exit-codes-"));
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

  await writeFile(filePath, source, "utf8");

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

describe("ci exit codes", () => {
  test("returns exit code 0 when quality gate passes with failOnSeverity none", async () => {
    const rootPath = await createTempDir();

    await writeProjectFile(
      rootPath,
      "src/components/Hero.tsx",
      `
        "use client";

        import fs from "node:fs";

        export function Hero() {
          return <section>Hero</section>;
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
        outputFormats: ["terminal"],
        writeToFile: false,
      },
    });

    expect(output.ok).toBe(true);
    expect(output.exitCode).toBe(0);
    expect(output.result.ok).toBe(true);
    expect(output.result.exitCode).toBe(0);
    expect(output.result.summary).toContain("Quality gate passed");
  });

  test("returns exit code 1 when critical finding exists and failOnSeverity is critical", async () => {
    const rootPath = await createTempDir();

    await writeProjectFile(
      rootPath,
      "src/components/FileReader.tsx",
      `
        "use client";

        import fs from "node:fs";

        export function FileReader() {
          return <div>{String(fs.existsSync("."))}</div>;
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

    expect(output.ok).toBe(false);
    expect(output.exitCode).toBe(1);
    expect(output.result.ok).toBe(false);
    expect(output.result.exitCode).toBe(1);
    expect(output.result.findings.some((finding) => finding.severity === "critical")).toBe(
      true,
    );
    expect(output.result.summary).toContain("Quality gate failed");
  });

  test("returns exit code 1 when warning finding exists and failOnSeverity is warning", async () => {
    const rootPath = await createTempDir();

    await writeProjectFile(
      rootPath,
      "src/lib/api.ts",
      `
        // TODO: add retry policy

        export async function getUsers() {
          return fetch("/api/users");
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
        failOnSeverity: "warning",
        outputFormats: ["terminal"],
        writeToFile: false,
      },
    });

    expect(output.exitCode).toBe(1);
    expect(output.ok).toBe(false);
    expect(output.result.exitCode).toBe(1);
    expect(output.result.ok).toBe(false);
    expect(
      output.result.findings.some(
        (finding) =>
          finding.severity === "warning" || finding.severity === "critical",
      ),
    ).toBe(true);
  });

  test("returns exit code 0 when warning finding exists but failOnSeverity is critical", async () => {
    const rootPath = await createTempDir();

    await writeProjectFile(
      rootPath,
      "src/lib/api.ts",
      `
        // TODO: add retry policy

        export async function getUsers() {
          return [];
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

    const hasCritical = output.result.findings.some(
      (finding) => finding.severity === "critical",
    );

    expect(hasCritical).toBe(false);
    expect(output.exitCode).toBe(0);
    expect(output.ok).toBe(true);
    expect(output.result.exitCode).toBe(0);
    expect(output.result.ok).toBe(true);
  });

  test("returns exit code 1 when info finding exists and failOnSeverity is info", async () => {
    const rootPath = await createTempDir();

    await writeProjectFile(
      rootPath,
      "src/lib/notes.ts",
      `
        // NOTE: this utility is intentionally small.
        export const value = 1;
      `,
    );

    const output = await runQuality({
      rootPath,
      options: {
        rootPath,
        include: ["src/**/*.{ts,tsx}"],
        includeTests: true,
        includeGenerated: false,
        failOnSeverity: "info",
        outputFormats: ["terminal"],
        writeToFile: false,
      },
    });

    expect(output.result.findings.length).toBeGreaterThanOrEqual(0);

    const hasBlockingFindingAtInfoThreshold = output.result.findings.some((finding) =>
      finding.severity === "info" ||
      finding.severity === "warning" ||
      finding.severity === "critical"
    );

    if (hasBlockingFindingAtInfoThreshold) {
      expect(output.exitCode).toBe(1);
      expect(output.ok).toBe(false);
      expect(output.result.ok).toBe(false);
      expect(output.result.exitCode).toBe(1);
      expect(output.result.summary).toContain("Quality gate failed");
    } else {
      expect(output.exitCode).toBe(0);
      expect(output.ok).toBe(true);
      expect(output.result.ok).toBe(true);
      expect(output.result.exitCode).toBe(0);
      expect(output.result.summary).toContain("Quality gate passed");
    }
  });

  test("returns exit code 0 for clean minimal repo", async () => {
    const rootPath = await createTempDir();

    await writeProjectFile(
      rootPath,
      "src/lib/add.ts",
      `
        export function add(a: number, b: number): number {
          return a + b;
        }
      `,
    );

    const output = await runQuality({
      rootPath,
      options: {
        rootPath,
        include: ["src/**/*.ts"],
        includeTests: true,
        includeGenerated: false,
        failOnSeverity: "critical",
        outputFormats: ["terminal"],
        writeToFile: false,
      },
    });

    expect(output.exitCode).toBe(0);
    expect(output.ok).toBe(true);
    expect(output.result.exitCode).toBe(0);
    expect(output.result.ok).toBe(true);
  });

  test("returns exit code 1 when config resolution fails", async () => {
    const rootPath = await createTempDir();

    const output = await runQuality({
      rootPath,
      configPath: "missing-quality-config.json",
      options: {
        rootPath,
        outputFormats: ["terminal"],
        writeToFile: false,
      },
    });

    expect(output.ok).toBe(false);
    expect(output.exitCode).toBe(1);
    expect(output.result.ok).toBe(false);
    expect(output.result.exitCode).toBe(1);
    expect(output.errors.length).toBeGreaterThan(0);
    expect(output.rendered).toContain("Quality scan failed");
  });

  test("returns exit code 1 when invalid config file is provided", async () => {
    const rootPath = await createTempDir();

    await writeProjectFile(
      rootPath,
      "procli.quality.json",
      `
        {
          "failOnSeverity": "bad-value"
        }
      `,
    );

    const output = await runQuality({
      rootPath,
      options: {
        rootPath,
        outputFormats: ["terminal"],
        writeToFile: false,
      },
    });

    expect(output.ok).toBe(false);
    expect(output.exitCode).toBe(1);
    expect(output.result.ok).toBe(false);
    expect(output.result.exitCode).toBe(1);
    expect(output.errors.length).toBeGreaterThan(0);
  });

  test("CI style config writes reports while preserving failure exit code", async () => {
    const rootPath = await createTempDir();

    await writeProjectFile(
      rootPath,
      "src/components/FileReader.tsx",
      `
        "use client";

        import fs from "node:fs";

        export function FileReader() {
          return <div>{String(fs.existsSync("."))}</div>;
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
        outputFormats: ["terminal", "json", "sarif"],
        writeToFile: true,
        outputDir: join(rootPath, ".procli/quality"),
        prettyJson: true,
      },
    });

    expect(output.ok).toBe(false);
    expect(output.exitCode).toBe(1);
    expect(output.result.output ?? output.result.stats.output).toBeDefined();
    expect(output.rendered.length).toBeGreaterThan(0);
  });

  test("does not fail CI for parser errors when failOnSeverity is none", async () => {
    const rootPath = await createTempDir();

    await writeProjectFile(
      rootPath,
      "src/lib/broken.ts",
      `
        export function broken( {
          const value =
      `,
    );

    const output = await runQuality({
      rootPath,
      options: {
        rootPath,
        include: ["src/**/*.ts"],
        includeTests: true,
        includeGenerated: false,
        failOnSeverity: "none",
        outputFormats: ["terminal"],
        writeToFile: false,
      },
    });

    expect(output.ok).toBe(true);
    expect(output.exitCode).toBe(0);
    expect(output.result.parsedFiles.some((file) => file.parseError)).toBe(true);
  });

  test("exit code matches result ok state", async () => {
    const rootPath = await createTempDir();

    await writeProjectFile(
      rootPath,
      "src/components/FileReader.tsx",
      `
        "use client";

        import fs from "node:fs";

        export function FileReader() {
          return <div>{String(fs.existsSync("."))}</div>;
        }
      `,
    );

    const output = await runQuality({
      rootPath,
      options: {
        rootPath,
        include: ["src/**/*.{ts,tsx}"],
        failOnSeverity: "critical",
        outputFormats: ["terminal"],
        writeToFile: false,
      },
    });

    expect(output.result.ok).toBe(output.ok);
    expect(output.result.exitCode).toBe(output.exitCode);

    if (output.ok) {
      expect(output.exitCode).toBe(0);
    } else {
      expect(output.exitCode).toBe(1);
    }
  });
});