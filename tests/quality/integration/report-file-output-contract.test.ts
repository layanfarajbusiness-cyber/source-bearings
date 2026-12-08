import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { afterEach, describe, expect, test } from "vitest";
import { runQuality } from "@procli/quality/quality";

const tempDirs: string[] = [];

async function createTempDir(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), "procli-report-file-output-"));
  tempDirs.push(dir);
  return dir;
}

async function writeProjectFile(
  rootPath: string,
  relativePath: string,
  source: string,
): Promise<void> {
  const filePath = join(rootPath, relativePath);
  await mkdir(join(filePath, ".."), { recursive: true });
  await writeFile(filePath, source.trimStart(), "utf8");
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

describe("report file output contract", () => {
  test("writeToFile writes parseable JSON and SARIF reports without mixing terminal text", async () => {
    const rootPath = await createTempDir();
    const outputDir = join(rootPath, ".procli/quality");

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
        include: ["src/**/*.ts"],
        includeTests: true,
        includeGenerated: false,
        failOnSeverity: "none",
        outputFormats: ["terminal", "json", "sarif"],
        writeToFile: true,
        outputDir,
        prettyJson: true,
      },
    });

    expect(output.ok).toBe(true);
    expect(output.result.stats.output.failedWrites).toBe(0);

    const writtenFiles = output.result.stats.output.writtenFiles;

    expect(writtenFiles).toEqual(
      expect.arrayContaining([
        join(outputDir, "quality-report.json"),
        join(outputDir, "quality-report.sarif"),
      ]),
    );

    const jsonSource = await readFile(join(outputDir, "quality-report.json"), "utf8");
    const sarifSource = await readFile(join(outputDir, "quality-report.sarif"), "utf8");

    expect(jsonSource).not.toContain("PROCLI QUALITY REPORT");
    expect(jsonSource).not.toContain("Quality Summary");

    const json = JSON.parse(jsonSource);
    const sarif = JSON.parse(sarifSource);

    expect(json).toEqual(
      expect.objectContaining({
        ok: expect.any(Boolean),
        exitCode: expect.any(Number),
        rootPath: expect.any(String),
        findings: expect.any(Array),
        score: expect.any(Object),
        stats: expect.any(Object),
        warnings: expect.any(Array),
        errors: expect.any(Array),
      }),
    );

    expect(sarif).toEqual(
      expect.objectContaining({
        version: "2.1.0",
        runs: expect.any(Array),
      }),
    );
  });

  test("writeToFile creates missing output directory", async () => {
    const rootPath = await createTempDir();
    const outputDir = join(rootPath, "reports/quality");

    await writeProjectFile(
      rootPath,
      "src/app/page.tsx",
      `
        export default function Page() {
          return <main>Home</main>;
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
        outputFormats: ["json"],
        writeToFile: true,
        outputDir,
        prettyJson: true,
      },
    });

    expect(output.ok).toBe(true);
    expect(output.result.stats.output.failedWrites).toBe(0);
    expect(output.result.stats.output.writtenFiles).toContain(
      join(outputDir, "quality-report.json"),
    );

    const jsonSource = await readFile(join(outputDir, "quality-report.json"), "utf8");
    expect(() => JSON.parse(jsonSource)).not.toThrow();
  });
});
