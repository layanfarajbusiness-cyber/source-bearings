import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { afterEach, describe, expect, test } from "vitest";
import {
  createReadSourceFileError,
  createReadSourceFileResult,
  getReadSourceFileSummary,
  isReadableSourceFileResult,
  normalizeReadSourceFileOptions,
  normalizeReadSourceFileResult,
  readSourceFileSafe,
  readSourceFilesSafe,
  readSourceFileSyncSafe,
} from "@procli/quality/discovery/read-source-file-safe";

const tempDirs: string[] = [];

async function createTempDir(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), "procli-read-source-file-safe-"));
  tempDirs.push(dir);
  return dir;
}

async function writeProjectFile(
  rootPath: string,
  relativePath: string,
  source: string | Buffer,
): Promise<string> {
  const filePath = join(rootPath, relativePath);
  await mkdir(join(filePath, ".."), {
    recursive: true,
  });
  await writeFile(filePath, source);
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

describe("read-source-file-safe", () => {
  test("reads a normal source file safely", async () => {
    const rootPath = await createTempDir();
    const filePath = await writeProjectFile(
      rootPath,
      "src/lib/api.ts",
      "export const api = {};\n",
    );

    const result = await readSourceFileSafe({
      filePath,
      rootPath,
    });

    expect(result.ok).toBe(true);
    expect(result.status).toBe("read");
    expect(result.filePath).toBe(filePath.replace(/\\/g, "/"));
    expect(result.relativePath).toBe("src/lib/api.ts");
    expect(result.source).toBe("export const api = {};\n");
    expect(result.sizeBytes).toBeGreaterThan(0);
    expect(result.lineCount).toBe(1);
    expect(result.nonEmptyLineCount).toBe(1);
    expect(result.isBinary).toBe(false);
    expect(result.isTooLarge).toBe(false);
    expect(result.error).toBeUndefined();
  });

  test("normalizes line endings and removes BOM", async () => {
    const rootPath = await createTempDir();
    const filePath = await writeProjectFile(
      rootPath,
      "src/lib/windows.ts",
      "\uFEFFexport const a = 1;\r\n\r\nexport const b = 2;\r\n",
    );

    const result = await readSourceFileSafe({
      filePath,
      rootPath,
    });

    expect(result.ok).toBe(true);
    expect(result.source).toBe("export const a = 1;\n\nexport const b = 2;\n");
    expect(result.lineCount).toBe(3);
    expect(result.nonEmptyLineCount).toBe(2);
  });

  test("returns not-found result for missing file", async () => {
    const rootPath = await createTempDir();
    const filePath = join(rootPath, "src/missing.ts");

    const result = await readSourceFileSafe({
      filePath,
      rootPath,
    });

    expect(result.ok).toBe(false);
    expect(result.status).toBe("not-found");
    expect(result.source).toBe("");
    expect(result.error).toContain("ENOENT");
  });

  test("skips binary files", async () => {
    const rootPath = await createTempDir();
    const filePath = await writeProjectFile(
      rootPath,
      "public/logo.png",
      Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x00, 0x01]),
    );

    const result = await readSourceFileSafe({
      filePath,
      rootPath,
    });

    expect(result.ok).toBe(false);
    expect(result.status).toBe("binary");
    expect(result.source).toBe("");
    expect(result.isBinary).toBe(true);
    expect(result.error).toContain("binary");
  });

  test("can allow binary files when configured", async () => {
    const rootPath = await createTempDir();
    const filePath = await writeProjectFile(
      rootPath,
      "public/logo.png",
      Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x00, 0x01]),
    );

    const result = await readSourceFileSafe({
      filePath,
      rootPath,
      allowBinary: true,
    });

    expect(result.ok).toBe(true);
    expect(result.status).toBe("read");
    expect(result.isBinary).toBe(true);
    expect(result.source.length).toBeGreaterThanOrEqual(0);
  });

  test("skips files larger than maxFileSizeBytes", async () => {
    const rootPath = await createTempDir();
    const filePath = await writeProjectFile(
      rootPath,
      "src/large.ts",
      "x".repeat(200),
    );

    const result = await readSourceFileSafe({
      filePath,
      rootPath,
      maxFileSizeBytes: 50,
    });

    expect(result.ok).toBe(false);
    expect(result.status).toBe("too-large");
    expect(result.source).toBe("");
    expect(result.isTooLarge).toBe(true);
    expect(result.sizeBytes).toBe(200);
    expect(result.error).toContain("larger than");
  });

  test("can read large files when maxFileSizeBytes allows it", async () => {
    const rootPath = await createTempDir();
    const filePath = await writeProjectFile(
      rootPath,
      "src/large.ts",
      "x".repeat(200),
    );

    const result = await readSourceFileSafe({
      filePath,
      rootPath,
      maxFileSizeBytes: 500,
    });

    expect(result.ok).toBe(true);
    expect(result.status).toBe("read");
    expect(result.source).toHaveLength(200);
    expect(result.isTooLarge).toBe(false);
  });

  test("reads source file synchronously", async () => {
    const rootPath = await createTempDir();
    const filePath = await writeProjectFile(
      rootPath,
      "src/sync.ts",
      "export const sync = true;\n",
    );

    const result = readSourceFileSyncSafe({
      filePath,
      rootPath,
    });

    expect(result.ok).toBe(true);
    expect(result.status).toBe("read");
    expect(result.source).toBe("export const sync = true;\n");
    expect(result.relativePath).toBe("src/sync.ts");
  });

  test("sync reader returns safe error for missing file", async () => {
    const rootPath = await createTempDir();

    const result = readSourceFileSyncSafe({
      filePath: join(rootPath, "missing.ts"),
      rootPath,
    });

    expect(result.ok).toBe(false);
    expect(result.status).toBe("not-found");
    expect(result.error).toContain("ENOENT");
  });

  test("reads multiple files safely", async () => {
    const rootPath = await createTempDir();

    const first = await writeProjectFile(rootPath, "src/a.ts", "export const a = 1;");
    const second = await writeProjectFile(rootPath, "src/b.ts", "export const b = 2;");
    const binary = await writeProjectFile(
      rootPath,
      "public/logo.png",
      Buffer.from([0, 1, 2]),
    );

    const result = await readSourceFilesSafe({
      rootPath,
      files: [first, second, binary],
    });

    expect(result.results).toHaveLength(3);
    expect(result.byPath.get("src/a.ts")?.ok).toBe(true);
    expect(result.byPath.get("src/b.ts")?.ok).toBe(true);
    expect(result.byPath.get("public/logo.png")?.status).toBe("binary");
    expect(result.summary.totalFiles).toBe(3);
    expect(result.summary.readFiles).toBe(2);
    expect(result.summary.binaryFiles).toBe(1);
  });

  test("readSourceFilesSafe handles empty file list", async () => {
    const rootPath = await createTempDir();

    const result = await readSourceFilesSafe({
      rootPath,
      files: [],
    });

    expect(result.results).toEqual([]);
    expect(result.byPath.size).toBe(0);
    expect(result.summary.totalFiles).toBe(0);
    expect(result.summary.readFiles).toBe(0);
    expect(result.summary.hasErrors).toBe(false);
  });

  test("creates a successful read result", () => {
    const result = createReadSourceFileResult({
      filePath: "./src/app/page.tsx",
      rootPath: "/repo",
      source: "export default function Page() {}\n",
      sizeBytes: 34,
      isBinary: false,
      isTooLarge: false,
    });

    expect(result.ok).toBe(true);
    expect(result.status).toBe("read");
    expect(result.filePath).toBe("src/app/page.tsx");
    expect(result.relativePath).toBe("src/app/page.tsx");
    expect(result.lineCount).toBe(1);
    expect(result.nonEmptyLineCount).toBe(1);
  });

  test("creates a safe read error result", () => {
    const result = createReadSourceFileError({
      filePath: "./src/missing.ts",
      rootPath: "/repo",
      status: "not-found",
      error: "ENOENT: no such file",
      sizeBytes: 0,
      isBinary: false,
      isTooLarge: false,
    });

    expect(result.ok).toBe(false);
    expect(result.status).toBe("not-found");
    expect(result.filePath).toBe("src/missing.ts");
    expect(result.source).toBe("");
    expect(result.error).toBe("ENOENT: no such file");
  });

  test("normalizes read source file options", () => {
    const options = normalizeReadSourceFileOptions({
      filePath: "./src/app/page.tsx",
      rootPath: "./repo",
      encoding: "utf8",
      maxFileSizeBytes: -10,
      allowBinary: true,
    });

    expect(options.filePath).toBe("src/app/page.tsx");
    expect(options.rootPath).toBe("repo");
    expect(options.encoding).toBe("utf8");
    expect(options.maxFileSizeBytes).toBe(0);
    expect(options.allowBinary).toBe(true);
  });

  test("normalizes read source file result", () => {
    const result = normalizeReadSourceFileResult({
      ok: true,
      status: "read",
      filePath: "./src/app/page.tsx",
      absolutePath: "/repo/src/app/page.tsx",
      relativePath: "./src/app/page.tsx",
      source: "\uFEFFline 1\r\nline 2\r\n",
      sizeBytes: -1,
      lineCount: -1,
      nonEmptyLineCount: -1,
      isBinary: false,
      isTooLarge: false,
      error: " ",
    });

    expect(result.filePath).toBe("src/app/page.tsx");
    expect(result.relativePath).toBe("src/app/page.tsx");
    expect(result.source).toBe("line 1\nline 2\n");
    expect(result.sizeBytes).toBe(0);
    expect(result.lineCount).toBe(2);
    expect(result.nonEmptyLineCount).toBe(2);
    expect(result.error).toBeUndefined();
  });

  test("isReadableSourceFileResult returns true only for readable source", () => {
    expect(
      isReadableSourceFileResult({
        ok: true,
        status: "read",
        source: "export const x = 1;",
      }),
    ).toBe(true);

    expect(
      isReadableSourceFileResult({
        ok: false,
        status: "not-found",
        source: "",
      }),
    ).toBe(false);

    expect(isReadableSourceFileResult(null)).toBe(false);
  });

  test("summarizes read source file results", () => {
    const results = [
      normalizeReadSourceFileResult({
        ok: true,
        status: "read",
        filePath: "src/a.ts",
        absolutePath: "/repo/src/a.ts",
        relativePath: "src/a.ts",
        source: "export const a = 1;",
        sizeBytes: 20,
        lineCount: 1,
        nonEmptyLineCount: 1,
        isBinary: false,
        isTooLarge: false,
      }),
      normalizeReadSourceFileResult({
        ok: false,
        status: "binary",
        filePath: "public/logo.png",
        absolutePath: "/repo/public/logo.png",
        relativePath: "public/logo.png",
        source: "",
        sizeBytes: 10,
        lineCount: 0,
        nonEmptyLineCount: 0,
        isBinary: true,
        isTooLarge: false,
        error: "Binary file skipped.",
      }),
      normalizeReadSourceFileResult({
        ok: false,
        status: "too-large",
        filePath: "src/large.ts",
        absolutePath: "/repo/src/large.ts",
        relativePath: "src/large.ts",
        source: "",
        sizeBytes: 999,
        lineCount: 0,
        nonEmptyLineCount: 0,
        isBinary: false,
        isTooLarge: true,
        error: "Too large.",
      }),
    ];

    const summary = getReadSourceFileSummary(results);

    expect(summary.totalFiles).toBe(3);
    expect(summary.readFiles).toBe(1);
    expect(summary.failedFiles).toBe(2);
    expect(summary.binaryFiles).toBe(1);
    expect(summary.tooLargeFiles).toBe(1);
    expect(summary.totalBytes).toBe(1029);
    expect(summary.totalLines).toBe(1);
    expect(summary.totalNonEmptyLines).toBe(1);
    expect(summary.hasErrors).toBe(true);
  });

  test("normalizes Windows paths", async () => {
    const rootPath = await createTempDir();
    const filePath = await writeProjectFile(
      rootPath,
      "src/components/Hero.tsx",
      "export function Hero() { return <div />; }",
    );

    const result = await readSourceFileSafe({
      filePath: filePath.replace(/\//g, "\\"),
      rootPath,
    });

    expect(result.ok).toBe(true);
    expect(result.relativePath).toBe("src/components/Hero.tsx");
  });
});