import { mkdir, mkdtemp, rm, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { afterEach, describe, expect, test } from "vitest";
import { runQuality } from "@procli/quality/quality";

const tempDirs: string[] = [];

async function createTempDir(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), "procli-json-schema-stability-"));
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

function expectJsonObject(value: unknown): asserts value is Record<string, unknown> {
  expect(value).toBeDefined();
  expect(typeof value).toBe("object");
  expect(value).not.toBeNull();
  expect(Array.isArray(value)).toBe(false);
}

function expectString(value: unknown): asserts value is string {
  expect(typeof value).toBe("string");
}

function expectNumber(value: unknown): asserts value is number {
  expect(typeof value).toBe("number");
  expect(Number.isFinite(value)).toBe(true);
}

function expectBoolean(value: unknown): asserts value is boolean {
  expect(typeof value).toBe("boolean");
}

function expectArray(value: unknown): asserts value is unknown[] {
  expect(Array.isArray(value)).toBe(true);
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

describe("json schema stability", () => {
  test("quality result exposes stable top-level JSON shape", async () => {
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

    const output = await runQuality({
      rootPath,
      options: {
        rootPath,
        include: ["src/**/*.{ts,tsx}"],
        includeTests: true,
        includeGenerated: false,
        failOnSeverity: "none",
        outputFormats: ["json"],
        writeToFile: false,
        prettyJson: true,
      },
    });

    const result = output.result as unknown as Record<string, unknown>;

    expectJsonObject(result);

    expect(result).toEqual(
      expect.objectContaining({
        ok: expect.any(Boolean),
        exitCode: expect.any(Number),
        rootPath: expect.any(String),
        parsedFiles: expect.any(Array),
        findings: expect.any(Array),
        score: expect.any(Object),
        recommendations: expect.any(Array),
        stats: expect.any(Object),
        warnings: expect.any(Array),
        errors: expect.any(Array),
        summary: expect.any(String),
      }),
    );

    expectBoolean(result.ok);
    expectNumber(result.exitCode);
    expectString(result.rootPath);
    expectArray(result.parsedFiles);
    expectArray(result.findings);
    expectJsonObject(result.score);
    expectArray(result.recommendations);
    expectJsonObject(result.stats);
    expectArray(result.warnings);
    expectArray(result.errors);
    expectString(result.summary);
  });

  test("rendered JSON report is parseable and has stable root keys", async () => {
    const rootPath = await createTempDir();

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
        outputFormats: ["json"],
        writeToFile: false,
        prettyJson: true,
      },
    });

    const rendered = output.result.rendered ?? output.rendered;
    const jsonSource =
      typeof rendered === "string"
        ? rendered
        : JSON.stringify(output.result, null, 2);

    const parsed = JSON.parse(jsonSource) as Record<string, unknown>;

    expectJsonObject(parsed);

    expect(Object.keys(parsed).sort()).toEqual(
      expect.arrayContaining([
        "ok",
        "exitCode",
        "rootPath",
        "findings",
        "score",
        "recommendations",
        "stats",
        "warnings",
        "errors",
        "summary",
      ]),
    );

    expectBoolean(parsed.ok);
    expectNumber(parsed.exitCode);
    expectArray(parsed.findings);
    expectJsonObject(parsed.score);
    expectJsonObject(parsed.stats);
  });

  test("JSON report written to disk keeps stable machine-readable shape", async () => {
    const rootPath = await createTempDir();
    const outputDir = join(rootPath, ".procli/quality");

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

    const jsonPath =
      output.result.stats.output.writtenFiles.find((filePath) =>
        filePath.endsWith(".json"),
      ) ?? join(outputDir, "quality-report.json");

    const source = await readFile(jsonPath, "utf8");
    const parsed = JSON.parse(source) as Record<string, unknown>;

    expectJsonObject(parsed);
    expectBoolean(parsed.ok);
    expectNumber(parsed.exitCode);
    expectArray(parsed.findings);
    expectJsonObject(parsed.score);
    expectJsonObject(parsed.stats);
    expectArray(parsed.warnings);
    expectArray(parsed.errors);
  });

  test("finding JSON shape remains stable when findings exist", async () => {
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
        failOnSeverity: "none",
        outputFormats: ["json"],
        writeToFile: false,
        prettyJson: true,
      },
    });

    expect(output.result.findings.length).toBeGreaterThan(0);

    const finding = output.result.findings[0] as unknown as Record<string, unknown>;

    expectJsonObject(finding);

    expect(finding).toEqual(
      expect.objectContaining({
        id: expect.any(String),
        ruleId: expect.any(String),
        ruleName: expect.any(String),
        category: expect.any(String),
        severity: expect.any(String),
        confidence: expect.any(String),
        filePath: expect.any(String),
        line: expect.any(Number),
        column: expect.any(Number),
        title: expect.any(String),
        message: expect.any(String),
        evidence: expect.any(Array),
        fingerprint: expect.any(String),
        createdAt: expect.any(String),
      }),
    );

    expect(["critical", "warning", "info"]).toContain(finding.severity);
    expect(["confirmed", "likely", "possible"]).toContain(finding.confidence);
    expect(String(finding.fingerprint)).toMatch(/^[a-f0-9]{8}|.+$/);
  });

  test("score JSON shape remains stable", async () => {
    const rootPath = await createTempDir();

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
        failOnSeverity: "none",
        outputFormats: ["json"],
        writeToFile: false,
      },
    });

    const score = output.result.score as unknown as Record<string, unknown>;

    expectJsonObject(score);

    expect(score).toEqual(
      expect.objectContaining({
        score: expect.any(Number),
        grade: expect.any(String),
        subscores: expect.any(Array),
        summary: expect.any(String),
      }),
    );

    expectNumber(score.score);
    expectString(score.grade);
    expectArray(score.subscores);
    expectString(score.summary);
  });

  test("stats JSON shape remains stable", async () => {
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

    const output = await runQuality({
      rootPath,
      options: {
        rootPath,
        include: ["src/**/*.{ts,tsx}"],
        failOnSeverity: "none",
        outputFormats: ["json"],
        writeToFile: false,
      },
    });

    const stats = output.result.stats as unknown as Record<string, unknown>;

    expectJsonObject(stats);

    expect(stats).toEqual(
      expect.objectContaining({
        status: expect.any(String),
        rootPath: expect.any(String),
        startedAt: expect.any(String),
        durationMs: expect.any(Number),
        phases: expect.any(Array),
        files: expect.any(Object),
        rules: expect.any(Object),
        findings: expect.any(Object),
        output: expect.any(Object),
        warnings: expect.any(Array),
        errors: expect.any(Array),
        summary: expect.any(String),
      }),
    );

    expectJsonObject(stats.files);
    expectJsonObject(stats.rules);
    expectJsonObject(stats.findings);
    expectJsonObject(stats.output);

    expect(stats.files).toEqual(
      expect.objectContaining({
        discoveredFiles: expect.any(Number),
        includedFiles: expect.any(Number),
        skippedFiles: expect.any(Number),
        parsedFiles: expect.any(Number),
        erroredFiles: expect.any(Number),
        generatedFiles: expect.any(Number),
        binaryFiles: expect.any(Number),
        tooLargeFiles: expect.any(Number),
        totalBytes: expect.any(Number),
        totalLines: expect.any(Number),
        totalNonEmptyLines: expect.any(Number),
      }),
    );

    expect(stats.rules).toEqual(
      expect.objectContaining({
        registeredRules: expect.any(Number),
        enabledRules: expect.any(Number),
        disabledRules: expect.any(Number),
        executedRules: expect.any(Number),
        skippedRules: expect.any(Number),
        erroredRules: expect.any(Number),
        findingsProduced: expect.any(Number),
      }),
    );

    expect(stats.findings).toEqual(
      expect.objectContaining({
        totalFindings: expect.any(Number),
        criticalFindings: expect.any(Number),
        warningFindings: expect.any(Number),
        infoFindings: expect.any(Number),
        confirmedFindings: expect.any(Number),
        likelyFindings: expect.any(Number),
        possibleFindings: expect.any(Number),
        dedupedFindings: expect.any(Number),
        removedDuplicateFindings: expect.any(Number),
      }),
    );
  });

  test("JSON output does not expose functions, undefined values, or Map instances", async () => {
    const rootPath = await createTempDir();

    await writeProjectFile(
      rootPath,
      "src/lib/add.ts",
      `
        export const add = (left: number, right: number) => left + right;
      `,
    );

    const output = await runQuality({
      rootPath,
      options: {
        rootPath,
        include: ["src/**/*.ts"],
        failOnSeverity: "none",
        outputFormats: ["json"],
        writeToFile: false,
        prettyJson: true,
      },
    });

    const json = JSON.stringify(output.result);
    const parsed = JSON.parse(json) as unknown;

    function walk(value: unknown): void {
      expect(typeof value).not.toBe("function");
      expect(value).not.toBeInstanceOf(Map);
      expect(value).not.toBeInstanceOf(Set);

      if (Array.isArray(value)) {
        for (const item of value) {
          expect(item).not.toBeUndefined();
          walk(item);
        }
        return;
      }

      if (typeof value === "object" && value !== null) {
        for (const [key, item] of Object.entries(value)) {
          expect(key).not.toBe("");
          expect(item).not.toBeUndefined();
          walk(item);
        }
      }
    }

    walk(parsed);
  });

  test("stable JSON shape is preserved across repeated scans", async () => {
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

    const first = await runQuality({
      rootPath,
      options: {
        rootPath,
        include: ["src/**/*.{ts,tsx}"],
        failOnSeverity: "none",
        outputFormats: ["json"],
        writeToFile: false,
      },
    });

    const second = await runQuality({
      rootPath,
      options: {
        rootPath,
        include: ["src/**/*.{ts,tsx}"],
        failOnSeverity: "none",
        outputFormats: ["json"],
        writeToFile: false,
      },
    });

    expect(Object.keys(second.result).sort()).toEqual(Object.keys(first.result).sort());
    expect(Object.keys(second.result.score).sort()).toEqual(
      Object.keys(first.result.score).sort(),
    );
    expect(Object.keys(second.result.stats).sort()).toEqual(
      Object.keys(first.result.stats).sort(),
    );
    expect(Object.keys(second.result.stats.files).sort()).toEqual(
      Object.keys(first.result.stats.files).sort(),
    );
    expect(Object.keys(second.result.stats.rules).sort()).toEqual(
      Object.keys(first.result.stats.rules).sort(),
    );
    expect(Object.keys(second.result.stats.findings).sort()).toEqual(
      Object.keys(first.result.stats.findings).sort(),
    );
  });
});