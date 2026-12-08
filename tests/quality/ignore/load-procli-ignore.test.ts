import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { afterEach, describe, expect, test } from "vitest";
import {
  DEFAULT_PROCLI_IGNORE_FILE_NAMES,
  createEmptyProcliIgnore,
  createProcliIgnoreFileContent,
  findProcliIgnoreFile,
  getLoadedProcliIgnorePatternCount,
  hasLoadedProcliIgnore,
  loadProcliIgnore,
  loadProcliIgnoreIfExists,
  normalizeLoadedProcliIgnore,
  parseProcliIgnoreSource,
  resolveProcliIgnorePath,
} from "@procli/quality/ignore/load-procli-ignore";

const tempDirs: string[] = [];

async function createTempDir(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), "procli-load-ignore-"));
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

describe("load-procli-ignore", () => {
  test("loads a .procliignore file from disk", async () => {
    const rootPath = await createTempDir();

    const ignorePath = await writeProjectFile(
      rootPath,
      ".procliignore",
      `
# Build output
dist/**
coverage/**

# Generated files
src/generated/**
!src/generated/keep.ts
      `,
    );

    const result = await loadProcliIgnore({
      rootPath,
    });

    expect(result.ok).toBe(true);
    expect(result.status).toBe("loaded");
    expect(result.ignorePath).toBe(ignorePath.replace(/\\/g, "/"));
    expect(result.patterns.map((pattern) => pattern.pattern)).toEqual([
      "# Build output",
      "dist/**",
      "coverage/**",
      "# Generated files",
      "src/generated/**",
      "src/generated/keep.ts",
    ]);
    expect(result.patterns[0]?.enabled).toBe(false);
    expect(result.patterns[5]?.negated).toBe(true);
    expect(result.warnings).toEqual([]);
  });

  test("returns not-found when ignore file does not exist", async () => {
    const rootPath = await createTempDir();

    const result = await loadProcliIgnore({
      rootPath,
    });

    expect(result.ok).toBe(false);
    expect(result.status).toBe("not-found");
    expect(result.ignorePath).toBeUndefined();
    expect(result.patterns).toEqual([]);
    expect(result.error).toContain("No procli ignore file found");
  });

  test("loads explicit ignore path", async () => {
    const rootPath = await createTempDir();

    const ignorePath = await writeProjectFile(
      rootPath,
      "config/custom.ignore",
      `
node_modules/**
.procli/**
      `,
    );

    const result = await loadProcliIgnore({
      rootPath,
      ignorePath: "config/custom.ignore",
    });

    expect(result.ok).toBe(true);
    expect(result.status).toBe("loaded");
    expect(result.ignorePath).toBe(ignorePath.replace(/\\/g, "/"));
    expect(result.patterns.map((pattern) => pattern.pattern)).toEqual([
      "node_modules/**",
      ".procli/**",
    ]);
  });

  test("returns not-found for missing explicit ignore path", async () => {
    const rootPath = await createTempDir();

    const result = await loadProcliIgnore({
      rootPath,
      ignorePath: "missing.ignore",
    });

    expect(result.ok).toBe(false);
    expect(result.status).toBe("not-found");
    expect(result.error).toContain("ENOENT");
  });

  test("loadProcliIgnoreIfExists returns undefined for missing ignore file", async () => {
    const rootPath = await createTempDir();

    const result = await loadProcliIgnoreIfExists({
      rootPath,
    });

    expect(result).toBeUndefined();
  });

  test("loadProcliIgnoreIfExists returns loaded result when file exists", async () => {
    const rootPath = await createTempDir();

    await writeProjectFile(rootPath, ".procliignore", "dist/**\n");

    const result = await loadProcliIgnoreIfExists({
      rootPath,
    });

    expect(result?.ok).toBe(true);
    expect(result?.status).toBe("loaded");
    expect(result?.patterns).toHaveLength(1);
  });

  test("finds default ignore file names in priority order", async () => {
    const rootPath = await createTempDir();

    await writeProjectFile(rootPath, ".qualityignore", "quality/**\n");
    const procliIgnorePath = await writeProjectFile(
      rootPath,
      ".procliignore",
      "procli/**\n",
    );

    const found = await findProcliIgnoreFile(rootPath);

    expect(found).toBe(procliIgnorePath.replace(/\\/g, "/"));
  });

  test("returns undefined when no default ignore file exists", async () => {
    const rootPath = await createTempDir();

    const found = await findProcliIgnoreFile(rootPath);

    expect(found).toBeUndefined();
  });

  test("parses ignore source into normalized patterns", () => {
    const parsed = parseProcliIgnoreSource(`
# comment
dist/**
coverage/**

!coverage/keep.info
    `);

    expect(parsed.ok).toBe(true);
    expect(parsed.status).toBe("loaded");
    expect(parsed.patterns.map((pattern) => pattern.pattern)).toEqual([
      "# comment",
      "dist/**",
      "coverage/**",
      "",
      "coverage/keep.info",
    ]);
    expect(parsed.patterns[0]?.enabled).toBe(false);
    expect(parsed.patterns[3]?.enabled).toBe(false);
    expect(parsed.patterns[4]?.negated).toBe(true);
  });

  test("parses empty ignore source as loaded empty ignore", () => {
    const parsed = parseProcliIgnoreSource("   \n");

    expect(parsed.ok).toBe(true);
    expect(parsed.status).toBe("loaded");
    expect(parsed.patterns).toEqual([]);
    expect(parsed.warnings).toContain("Procli ignore file is empty.");
  });

  test("handles BOM and Windows line endings", () => {
    const parsed = parseProcliIgnoreSource(
      "\uFEFFdist/**\r\ncoverage/**\r\n!coverage/keep.info\r\n",
    );

    expect(parsed.ok).toBe(true);
    expect(parsed.patterns.map((pattern) => pattern.pattern)).toEqual([
      "dist/**",
      "coverage/**",
      "coverage/keep.info",
    ]);
    expect(parsed.patterns[2]?.negated).toBe(true);
  });

  test("normalizes loaded ignore object", () => {
    const loaded = normalizeLoadedProcliIgnore({
      ok: true,
      status: "loaded",
      rootPath: "./repo",
      ignorePath: "./repo/.procliignore",
      patterns: [
        {
          pattern: " dist/** ",
          rawPattern: " dist/** ",
          source: "file",
          negated: false,
          enabled: true,
        },
        {
          pattern: " src/generated/keep.ts ",
          rawPattern: "!src/generated/keep.ts",
          source: "file",
          negated: true,
          enabled: true,
        },
      ],
      warnings: [" warning "],
      error: " ",
      source: "dist/**",
    });

    expect(loaded.rootPath).toBe("repo");
    expect(loaded.ignorePath).toBe("repo/.procliignore");
    expect(loaded.patterns[0]?.pattern).toBe("dist/**");
    expect(loaded.patterns[1]?.pattern).toBe("src/generated/keep.ts");
    expect(loaded.patterns[1]?.negated).toBe(true);
    expect(loaded.warnings).toEqual(["warning"]);
    expect(loaded.error).toBeUndefined();
  });

  test("creates empty procli ignore", () => {
    const ignore = createEmptyProcliIgnore({
      rootPath: "./repo",
      ignorePath: "./repo/.procliignore",
      warning: "No ignore file found.",
    });

    expect(ignore.ok).toBe(true);
    expect(ignore.status).toBe("empty");
    expect(ignore.rootPath).toBe("repo");
    expect(ignore.ignorePath).toBe("repo/.procliignore");
    expect(ignore.patterns).toEqual([]);
    expect(ignore.warnings).toEqual(["No ignore file found."]);
    expect(ignore.error).toBeUndefined();
  });

  test("creates procli ignore file content", () => {
    const content = createProcliIgnoreFileContent([
      "dist/**",
      "coverage/**",
      "",
      "# Keep generated type entrypoint",
      "!src/generated/index.ts",
    ]);

    expect(content).toBe(
      [
        "dist/**",
        "coverage/**",
        "",
        "# Keep generated type entrypoint",
        "!src/generated/index.ts",
        "",
      ].join("\n"),
    );
  });

  test("resolves ignore path from root path", () => {
    const resolved = resolveProcliIgnorePath({
      rootPath: "/repo/procli",
      ignorePath: ".procliignore",
    });

    expect(resolved).toBe("/repo/procli/.procliignore");
  });

  test("resolves absolute ignore path unchanged except normalization", () => {
    const resolved = resolveProcliIgnorePath({
      rootPath: "/repo/procli",
      ignorePath: "/tmp/.procliignore",
    });

    expect(resolved).toBe("/tmp/.procliignore");
  });

  test("uses default ignore file name when ignore path is missing", () => {
    const resolved = resolveProcliIgnorePath({
      rootPath: "/repo/procli",
    });

    expect(resolved).toBe("/repo/procli/.procliignore");
  });

  test("hasLoadedProcliIgnore returns true only for loaded ignore with patterns", () => {
    expect(
      hasLoadedProcliIgnore({
        ok: true,
        status: "loaded",
        patterns: [
          {
            pattern: "dist/**",
            rawPattern: "dist/**",
            source: "file",
            negated: false,
            enabled: true,
          },
        ],
      }),
    ).toBe(true);

    expect(
      hasLoadedProcliIgnore({
        ok: true,
        status: "loaded",
        patterns: [],
      }),
    ).toBe(false);

    expect(
      hasLoadedProcliIgnore({
        ok: false,
        status: "not-found",
        patterns: [],
      }),
    ).toBe(false);
  });

  test("gets loaded pattern count", () => {
    expect(
      getLoadedProcliIgnorePatternCount({
        ok: true,
        status: "loaded",
        patterns: [
          {
            pattern: "dist/**",
            rawPattern: "dist/**",
            source: "file",
            negated: false,
            enabled: true,
          },
          {
            pattern: "# comment",
            rawPattern: "# comment",
            source: "file",
            negated: false,
            enabled: false,
          },
          {
            pattern: "coverage/**",
            rawPattern: "coverage/**",
            source: "file",
            negated: false,
            enabled: true,
          },
        ],
      }),
    ).toBe(2);
  });

  test("default ignore file names are stable", () => {
    expect(DEFAULT_PROCLI_IGNORE_FILE_NAMES).toEqual(
      expect.arrayContaining([
        ".procliignore",
        ".procli-ignore",
        ".qualityignore",
      ]),
    );
  });

  test("normalizes Windows paths while loading", async () => {
    const rootPath = await createTempDir();

    const ignorePath = await writeProjectFile(
      rootPath,
      ".procliignore",
      "src\\generated\\**\n",
    );

    const result = await loadProcliIgnore({
      rootPath: rootPath.replace(/\//g, "\\"),
      ignorePath: ignorePath.replace(/\//g, "\\"),
    });

    expect(result.ok).toBe(true);
    expect(result.patterns[0]?.pattern).toBe("src/generated/**");
  });

  test("does not mutate source pattern array when creating content", () => {
    const patterns = ["dist/**", "coverage/**"];

    const content = createProcliIgnoreFileContent(patterns);

    expect(patterns).toEqual(["dist/**", "coverage/**"]);
    expect(content).toBe("dist/**\ncoverage/**\n");
  });
});