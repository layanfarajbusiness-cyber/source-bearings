import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { describe, expect, test, afterEach } from "vitest";
import {
  isSupportedQualityConfigPath,
  loadQualityConfig,
  loadQualityConfigIfExists,
  normalizeLoadedQualityConfig,
  parseQualityConfigSource,
} from "@procli/quality/config/load-quality-config";
import type { PartialQualityConfig } from "@procli/quality/config/quality-config.types";

const tempDirs: string[] = [];

async function createTempDir(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), "procli-load-quality-config-"));
  tempDirs.push(dir);
  return dir;
}

async function writeTextFile(
  dir: string,
  fileName: string,
  source: string,
): Promise<string> {
  const filePath = join(dir, fileName);
  await writeFile(filePath, source, "utf8");
  return filePath;
}

async function writeJsonFile(
  dir: string,
  fileName: string,
  value: unknown,
): Promise<string> {
  return writeTextFile(dir, fileName, `${JSON.stringify(value, null, 2)}\n`);
}

function createConfigFixture(
  overrides: PartialQualityConfig = {},
): PartialQualityConfig {
  return {
    rootPath: "./apps/web",
    include: ["src/**/*.{ts,tsx}"],
    exclude: ["node_modules/**", "dist/**"],
    includeGenerated: false,
    includeTests: true,
    maxFileSizeBytes: 500_000,
    failOnSeverity: "critical",
    enabledRules: ["B-001", "D-007"],
    disabledRules: ["E-001"],
    ruleOverrides: {
      "B-001": {
        enabled: true,
        severity: "warning",
        options: {
          maxLines: 220,
        },
      },
    },
    output: {
      formats: ["terminal", "json"],
      writeToFile: true,
      outputDir: ".procli/quality",
      prettyJson: true,
    },
    baseline: {
      enabled: true,
      path: ".procli/quality/baseline.json",
      update: false,
    },
    ...overrides,
  };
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

describe("load-quality-config", () => {
  test("loads a valid JSON quality config from disk", async () => {
    const dir = await createTempDir();
    const configPath = await writeJsonFile(
      dir,
      "procli.quality.json",
      createConfigFixture(),
    );

    const result = await loadQualityConfig({
      configPath,
    });

    expect(result.ok).toBe(true);
    expect(result.status).toBe("loaded");
    expect(result.configPath).toBe(configPath.replace(/\\/g, "/"));
    expect(result.config?.rootPath).toBe("./apps/web");
    expect(result.config?.include).toEqual(["src/**/*.{ts,tsx}"]);
    expect(result.config?.exclude).toEqual(["node_modules/**", "dist/**"]);
    expect(result.config?.includeGenerated).toBe(false);
    expect(result.config?.includeTests).toBe(true);
    expect(result.config?.maxFileSizeBytes).toBe(500_000);
    expect(result.config?.failOnSeverity).toBe("critical");
    expect(result.config?.enabledRules).toEqual(["B-001", "D-007"]);
    expect(result.config?.disabledRules).toEqual(["E-001"]);
    expect(result.config?.ruleOverrides["B-001"]).toEqual({
      enabled: true,
      severity: "warning",
      options: {
        maxLines: 220,
      },
    });
    expect(result.config?.output).toEqual({
      formats: ["terminal", "json"],
      writeToFile: true,
      outputDir: ".procli/quality",
      prettyJson: true,
    });
    expect(result.config?.baseline).toEqual({
      enabled: true,
      path: ".procli/quality/baseline.json",
      update: false,
    });
    expect(result.rawConfig?.rootPath).toBe("./apps/web");
    expect(result.source).toContain('"rootPath"');
    expect(result.warnings).toEqual([]);
  });

  test("loads partial config and fills defaults", async () => {
    const dir = await createTempDir();
    const configPath = await writeJsonFile(dir, "procli.quality.json", {
      include: ["src/**/*.ts"],
      output: {
        formats: ["json"],
      },
    });

    const result = await loadQualityConfig({
      configPath,
    });

    expect(result.ok).toBe(true);
    expect(result.config?.rootPath).toBe(".");
    expect(result.config?.include).toEqual(["src/**/*.ts"]);
    expect(result.config?.includeGenerated).toBe(false);
    expect(result.config?.includeTests).toBe(true);
    expect(result.config?.failOnSeverity).toBe("critical");
    expect(result.config?.output).toEqual({
      formats: ["json"],
      writeToFile: false,
      outputDir: ".procli/quality",
      prettyJson: true,
    });
    expect(result.config?.baseline).toEqual({
      enabled: false,
      path: ".procli/quality/baseline.json",
      update: false,
    });
  });

  test("returns not-found when config file does not exist", async () => {
    const dir = await createTempDir();
    const configPath = join(dir, "missing.json");

    const result = await loadQualityConfig({
      configPath,
    });

    expect(result.ok).toBe(false);
    expect(result.status).toBe("not-found");
    expect(result.config).toBeUndefined();
    expect(result.rawConfig).toBeUndefined();
    expect(result.error).toContain("ENOENT");
    expect(result.warnings).toEqual([]);
  });

  test("loadQualityConfigIfExists returns undefined for missing config", async () => {
    const dir = await createTempDir();
    const configPath = join(dir, "missing.json");

    const result = await loadQualityConfigIfExists(configPath);

    expect(result).toBeUndefined();
  });

  test("loadQualityConfigIfExists returns result when file exists", async () => {
    const dir = await createTempDir();
    const configPath = await writeJsonFile(
      dir,
      "procli.quality.json",
      createConfigFixture(),
    );

    const result = await loadQualityConfigIfExists(configPath);

    expect(result?.ok).toBe(true);
    expect(result?.status).toBe("loaded");
    expect(result?.config?.rootPath).toBe("./apps/web");
  });

  test("loadQualityConfigIfExists returns undefined for undefined path", async () => {
    const result = await loadQualityConfigIfExists(undefined);

    expect(result).toBeUndefined();
  });

  test("returns parse-error for invalid JSON", async () => {
    const dir = await createTempDir();
    const configPath = await writeTextFile(
      dir,
      "procli.quality.json",
      "{ invalid json",
    );

    const result = await loadQualityConfig({
      configPath,
    });

    expect(result.ok).toBe(false);
    expect(result.status).toBe("parse-error");
    expect(result.error).toContain("Failed to parse quality config JSON");
    expect(result.source).toBe("{ invalid json");
  });

  test("returns parse-error for empty config file", async () => {
    const dir = await createTempDir();
    const configPath = await writeTextFile(dir, "procli.quality.json", "   \n");

    const result = await loadQualityConfig({
      configPath,
    });

    expect(result.ok).toBe(false);
    expect(result.status).toBe("parse-error");
    expect(result.error).toBe("Quality config file is empty.");
  });

  test("returns invalid-shape when parsed config is not an object", async () => {
    const dir = await createTempDir();
    const configPath = await writeJsonFile(dir, "procli.quality.json", []);

    const result = await loadQualityConfig({
      configPath,
    });

    expect(result.ok).toBe(false);
    expect(result.status).toBe("invalid-shape");
    expect(result.error).toBe("Quality config must be a JSON object.");
  });

  test("returns unsupported-format for unsupported extension", async () => {
    const dir = await createTempDir();
    const configPath = await writeJsonFile(
      dir,
      "procli.quality.yaml",
      createConfigFixture(),
    );

    const result = await loadQualityConfig({
      configPath,
    });

    expect(result.ok).toBe(false);
    expect(result.status).toBe("unsupported-format");
    expect(result.error).toContain("Unsupported quality config format");
  });

  test("loads JSONC comments by default", async () => {
    const dir = await createTempDir();
    const configPath = await writeTextFile(
      dir,
      "procli.quality.jsonc",
      `
      {
        // scan app source only
        "rootPath": "./apps/web",
        "include": ["src/**/*.ts"],
        /*
          Write JSON report.
        */
        "output": {
          "formats": ["json"],
          "writeToFile": true
        }
      }
      `,
    );

    const result = await loadQualityConfig({
      configPath,
    });

    expect(result.ok).toBe(true);
    expect(result.status).toBe("loaded");
    expect(result.config?.rootPath).toBe("./apps/web");
    expect(result.config?.include).toEqual(["src/**/*.ts"]);
    expect(result.config?.output.formats).toEqual(["json"]);
    expect(result.config?.output.writeToFile).toBe(true);
    expect(result.warnings).toContain("JSONC comments were removed before parsing.");
  });

  test("fails JSONC comments when allowJsonc is false", async () => {
    const dir = await createTempDir();
    const configPath = await writeTextFile(
      dir,
      "procli.quality.jsonc",
      `
      {
        // comment
        "rootPath": "."
      }
      `,
    );

    const result = await loadQualityConfig(
      {
        configPath,
      },
      {
        allowJsonc: false,
      },
    );

    expect(result.ok).toBe(false);
    expect(result.status).toBe("parse-error");
    expect(result.error).toContain("Failed to parse quality config JSON");
  });

  test("removes trailing commas before parsing", async () => {
    const dir = await createTempDir();
    const configPath = await writeTextFile(
      dir,
      "procli.quality.json",
      `
      {
        "rootPath": "./apps/web",
        "include": ["src/**/*.ts",],
        "output": {
          "formats": ["terminal",],
        },
      }
      `,
    );

    const result = await loadQualityConfig({
      configPath,
    });

    expect(result.ok).toBe(true);
    expect(result.config?.rootPath).toBe("./apps/web");
    expect(result.config?.include).toEqual(["src/**/*.ts"]);
    expect(result.config?.output.formats).toEqual(["terminal"]);
  });

  test("handles BOM in config file", async () => {
    const dir = await createTempDir();
    const configPath = await writeTextFile(
      dir,
      "procli.quality.json",
      `\uFEFF${JSON.stringify({
        rootPath: "./apps/web",
      })}`,
    );

    const result = await loadQualityConfig({
      configPath,
    });

    expect(result.ok).toBe(true);
    expect(result.config?.rootPath).toBe("./apps/web");
  });

  test("supports .qualityrc file name without extension", async () => {
    const dir = await createTempDir();
    const configPath = await writeJsonFile(
      dir,
      ".qualityrc",
      createConfigFixture({
        rootPath: "./packages/app",
      }),
    );

    const result = await loadQualityConfig({
      configPath,
    });

    expect(result.ok).toBe(true);
    expect(result.config?.rootPath).toBe("./packages/app");
  });

  test("supports .procli-quality file name without extension", async () => {
    const dir = await createTempDir();
    const configPath = await writeJsonFile(
      dir,
      ".procli-quality",
      createConfigFixture({
        rootPath: "./packages/app",
      }),
    );

    const result = await loadQualityConfig({
      configPath,
    });

    expect(result.ok).toBe(true);
    expect(result.config?.rootPath).toBe("./packages/app");
  });

  test("parseQualityConfigSource parses valid JSON", () => {
    const parsed = parseQualityConfigSource(
      "procli.quality.json",
      JSON.stringify(createConfigFixture()),
    );

    expect(parsed.ok).toBe(true);
    expect(parsed.status).toBe("loaded");
    expect(parsed.value).toMatchObject({
      rootPath: "./apps/web",
      include: ["src/**/*.{ts,tsx}"],
    });
    expect(parsed.warnings).toEqual([]);
  });

  test("parseQualityConfigSource parses JSONC and reports warning", () => {
    const parsed = parseQualityConfigSource(
      "procli.quality.jsonc",
      `
      {
        // hello
        "rootPath": "."
      }
      `,
    );

    expect(parsed.ok).toBe(true);
    expect(parsed.status).toBe("loaded");
    expect(parsed.value).toMatchObject({
      rootPath: ".",
    });
    expect(parsed.warnings).toContain("JSONC comments were removed before parsing.");
  });

  test("parseQualityConfigSource ignores comment syntax inside strings", () => {
    const parsed = parseQualityConfigSource(
      "procli.quality.jsonc",
      JSON.stringify({
        rootPath: "./apps/web",
        output: {
          outputDir: "reports//quality",
        },
        ruleOverrides: {
          "B-001": {
            options: {
              pattern: "/* not a real comment */",
            },
          },
        },
      }),
    );

    expect(parsed.ok).toBe(true);
    expect(parsed.value).toMatchObject({
      output: {
        outputDir: "reports//quality",
      },
      ruleOverrides: {
        "B-001": {
          options: {
            pattern: "/* not a real comment */",
          },
        },
      },
    });
  });

  test("parseQualityConfigSource removes trailing commas in nested objects and arrays", () => {
    const parsed = parseQualityConfigSource(
      "procli.quality.json",
      `
      {
        "include": [
          "src/**/*.ts",
        ],
        "ruleOverrides": {
          "B-001": {
            "severity": "warning",
          },
        },
      }
      `,
    );

    expect(parsed.ok).toBe(true);
    expect(parsed.value).toMatchObject({
      include: ["src/**/*.ts"],
      ruleOverrides: {
        "B-001": {
          severity: "warning",
        },
      },
    });
  });

  test("parseQualityConfigSource returns parse-error for empty source", () => {
    const parsed = parseQualityConfigSource("procli.quality.json", "  \n");

    expect(parsed.ok).toBe(false);
    expect(parsed.status).toBe("parse-error");
    expect(parsed.error).toBe("Quality config file is empty.");
  });

  test("parseQualityConfigSource returns parse-error for invalid JSON", () => {
    const parsed = parseQualityConfigSource("procli.quality.json", "{ nope");

    expect(parsed.ok).toBe(false);
    expect(parsed.status).toBe("parse-error");
    expect(parsed.error).toContain("Failed to parse quality config JSON");
  });

  test("parseQualityConfigSource returns unsupported-format for unsupported path", () => {
    const parsed = parseQualityConfigSource("quality.yml", "rootPath: .");

    expect(parsed.ok).toBe(false);
    expect(parsed.status).toBe("unsupported-format");
    expect(parsed.error).toContain("Unsupported quality config format");
  });

  test("checks supported quality config paths", () => {
    expect(isSupportedQualityConfigPath("procli.quality.json")).toBe(true);
    expect(isSupportedQualityConfigPath("procli.quality.jsonc")).toBe(true);
    expect(isSupportedQualityConfigPath(".qualityrc")).toBe(true);
    expect(isSupportedQualityConfigPath(".procli-quality")).toBe(true);

    expect(isSupportedQualityConfigPath("quality.yml")).toBe(false);
    expect(isSupportedQualityConfigPath("quality.yaml")).toBe(false);
    expect(isSupportedQualityConfigPath("quality.ts")).toBe(false);
  });

  test("normalizeLoadedQualityConfig returns config for object", () => {
    const config = normalizeLoadedQualityConfig({
      rootPath: "./apps/web",
      include: ["src/**/*.tsx"],
      output: {
        formats: ["summary"],
      },
    });

    expect(config).toBeDefined();
    expect(config?.rootPath).toBe("./apps/web");
    expect(config?.include).toEqual(["src/**/*.tsx"]);
    expect(config?.output.formats).toEqual(["summary"]);
    expect(config?.output.writeToFile).toBe(false);
  });

  test("normalizeLoadedQualityConfig returns undefined for invalid raw value", () => {
    expect(normalizeLoadedQualityConfig(null)).toBeUndefined();
    expect(normalizeLoadedQualityConfig([])).toBeUndefined();
    expect(normalizeLoadedQualityConfig("bad")).toBeUndefined();
  });

  test("normalizes Windows config path", async () => {
    const parsed = parseQualityConfigSource(
      "C:\\repo\\procli.quality.json",
      JSON.stringify({
        rootPath: ".",
      }),
    );

    expect(parsed.ok).toBe(true);
  });
});