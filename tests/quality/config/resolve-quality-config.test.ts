import { existsSync } from "node:fs";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { tmpdir } from "node:os";
import { afterEach, describe, expect, test } from "vitest";
import {
  applyQualityCliOverrides,
  getQualityConfigBaseDir,
  mergeQualityConfigs,
  mergeTwoQualityConfigs,
  resolveConfigPath,
  resolveQualityConfig,
  resolveQualityConfigPathFromBase,
  shouldUseDefaultQualityConfig,
} from "@procli/quality/config/resolve-quality-config";
import {
  createQualityConfig,
  DEFAULT_QUALITY_CONFIG,
  type QualityConfig,
  type PartialQualityConfig,
} from "@procli/quality/config/quality-config.types";

const tempDirs: string[] = [];

async function createTempDir(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), "procli-resolve-quality-config-"));
  tempDirs.push(dir);
  return dir;
}

async function writeJsonFile(
  dir: string,
  fileName: string,
  value: unknown,
): Promise<string> {
  const filePath = join(dir, fileName);
  await writeFile(filePath, `${JSON.stringify(value, null, 2)}\n`, "utf8");
  return filePath;
}

function normalizePath(filePath: string): string {
  return filePath
    .replace(/\\/g, "/")
    .replace(/\/+/g, "/")
    .replace(/^\.\//, "")
    .trim();
}

function createConfigFixture(
  overrides: PartialQualityConfig = {},
): PartialQualityConfig {
  return {
    rootPath: ".",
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

describe("resolve-quality-config", () => {
  test("resolves default config when no config file exists", async () => {
    const dir = await createTempDir();

    const result = await resolveQualityConfig({
      rootPath: dir,
    });

    expect(result.ok).toBe(true);
    expect(result.source).toBe("default");
    expect(result.configPath).toBeUndefined();
    expect(result.rootPath).toBe(normalizePath(resolve(dir)));
    expect(result.config.rootPath).toBe(normalizePath(resolve(dir)));
    expect(result.config.include).toEqual(DEFAULT_QUALITY_CONFIG.include);
    expect(result.config.exclude).toEqual(DEFAULT_QUALITY_CONFIG.exclude);
    expect(result.errors).toEqual([]);
    expect(result.loaded).toBeUndefined();
    expect(shouldUseDefaultQualityConfig(result)).toBe(true);
  });

  test("discovers procli.quality.json automatically", async () => {
    const dir = await createTempDir();
    const configPath = await writeJsonFile(
      dir,
      "procli.quality.json",
      createConfigFixture({
        include: ["app/**/*.tsx"],
        failOnSeverity: "warning",
      }),
    );

    const result = await resolveQualityConfig({
      rootPath: dir,
    });

    expect(result.ok).toBe(true);
    expect(result.source).toBe("file");
    expect(result.configPath).toBe(normalizePath(resolve(configPath)));
    expect(result.loaded?.ok).toBe(true);
    expect(result.config.include).toEqual(["app/**/*.tsx"]);
    expect(result.config.failOnSeverity).toBe("warning");
    expect(result.config.rootPath).toBe(normalizePath(resolve(dir)));
    expect(shouldUseDefaultQualityConfig(result)).toBe(false);
  });

  test("discovers supported config file names in priority order", async () => {
    const dir = await createTempDir();

    const first = await writeJsonFile(dir, "procli-quality.json", {
      include: ["second/**/*.ts"],
    });

    await writeJsonFile(dir, ".procli-quality.json", {
      include: ["third/**/*.ts"],
    });

    const resultWithoutFirstName = await resolveQualityConfig({
      rootPath: dir,
    });

    expect(resultWithoutFirstName.configPath).toBe(normalizePath(resolve(first)));
    expect(resultWithoutFirstName.config.include).toEqual(["second/**/*.ts"]);

    const highestPriority = await writeJsonFile(dir, "procli.quality.json", {
      include: ["first/**/*.ts"],
    });

    const resultWithHighestPriority = await resolveQualityConfig({
      rootPath: dir,
    });

    expect(resultWithHighestPriority.configPath).toBe(
      normalizePath(resolve(highestPriority)),
    );
    expect(resultWithHighestPriority.config.include).toEqual(["first/**/*.ts"]);
  });

  test("uses explicit relative config path", async () => {
    const dir = await createTempDir();

    const configPath = await writeJsonFile(
      dir,
      "custom-quality.json",
      createConfigFixture({
        include: ["packages/web/src/**/*.tsx"],
      }),
    );

    const result = await resolveQualityConfig({
      rootPath: dir,
      configPath: "custom-quality.json",
    });

    expect(result.ok).toBe(true);
    expect(result.source).toBe("file");
    expect(result.configPath).toBe(normalizePath(resolve(configPath)));
    expect(result.config.include).toEqual(["packages/web/src/**/*.tsx"]);
  });

  test("uses explicit absolute config path", async () => {
    const dir = await createTempDir();

    const configPath = await writeJsonFile(
      dir,
      "absolute-quality.json",
      createConfigFixture({
        disabledRules: ["B-001", "E-001"],
      }),
    );

    const result = await resolveQualityConfig({
      rootPath: dir,
      configPath,
    });

    expect(result.ok).toBe(true);
    expect(result.configPath).toBe(normalizePath(resolve(configPath)));
    expect(result.config.disabledRules).toEqual(["B-001", "E-001"]);
  });

  test("returns load error when explicit config path does not exist", async () => {
    const dir = await createTempDir();

    const result = await resolveQualityConfig({
      rootPath: dir,
      configPath: "missing-quality.json",
    });

    expect(result.ok).toBe(false);
    expect(result.source).toBe("default");
    expect(result.loaded?.status).toBe("not-found");
    expect(result.errors.some((issue) => issue.path === "configPath")).toBe(true);
    expect(result.errors[0]?.message).toContain("ENOENT");
  });

  test("returns parse error when discovered config is invalid", async () => {
    const dir = await createTempDir();
    const configPath = join(dir, "procli.quality.json");
    await writeFile(configPath, "{ invalid json", "utf8");

    const result = await resolveQualityConfig({
      rootPath: dir,
    });

    expect(result.ok).toBe(false);
    expect(result.loaded?.status).toBe("parse-error");
    expect(result.errors[0]?.path).toBe("configPath");
    expect(result.errors[0]?.message).toContain(
      "Failed to parse quality config JSON",
    );
    expect(result.warnings.some((issue) => issue.path === "configPath")).toBe(
      true,
    );
  });

  test("merges default config, file config, and CLI overrides", async () => {
    const dir = await createTempDir();

    await writeJsonFile(
      dir,
      "procli.quality.json",
      createConfigFixture({
        include: ["src/**/*.ts"],
        exclude: ["dist/**"],
        enabledRules: ["B-001"],
        disabledRules: ["E-001"],
        output: {
          formats: ["json"],
          writeToFile: true,
          outputDir: "reports/file",
          prettyJson: true,
        },
        baseline: {
          enabled: true,
          path: ".procli/file-baseline.json",
          update: false,
        },
      }),
    );

    const result = await resolveQualityConfig({
      rootPath: dir,
      cliOverrides: {
        exclude: ["coverage/**"],
        enabledRules: ["D-007"],
        disabledRules: ["B-001"],
        failOnSeverity: "warning",
        output: {
          formats: ["terminal", "summary"],
          writeToFile: false,
          outputDir: "reports/cli",
          prettyJson: false,
        },
        baseline: {
          enabled: true,
          path: ".procli/cli-baseline.json",
          update: true,
        },
      },
    });

    expect(result.ok).toBe(true);
    expect(result.source).toBe("file-and-cli-overrides");

    expect(result.config.include).toEqual(["src/**/*.ts"]);
    expect(result.config.exclude).toEqual(["coverage/**", "dist/**", "node_modules/**"]);
    expect(result.config.enabledRules).toEqual(["B-001", "D-007"]);
    expect(result.config.disabledRules).toEqual(["B-001", "E-001"]);
    expect(result.config.failOnSeverity).toBe("warning");
    expect(result.config.output).toEqual({
      formats: ["terminal", "summary"],
      writeToFile: false,
      outputDir: "reports/cli",
      prettyJson: false,
    });
    expect(result.config.baseline).toEqual({
      enabled: true,
      path: ".procli/cli-baseline.json",
      update: true,
    });
  });

  test("uses cli-overrides source when only CLI overrides are provided", async () => {
    const dir = await createTempDir();

    const result = await resolveQualityConfig({
      rootPath: dir,
      cliOverrides: {
        include: ["src/**/*.ts"],
        failOnSeverity: "none",
      },
    });

    expect(result.ok).toBe(true);
    expect(result.source).toBe("cli-overrides");
    expect(result.config.include).toEqual(["src/**/*.ts"]);
    expect(result.config.failOnSeverity).toBe("none");
  });

  test("validates unknown enabled rules when knownRuleIds are provided", async () => {
    const dir = await createTempDir();

    const result = await resolveQualityConfig({
      rootPath: dir,
      cliOverrides: {
        enabledRules: ["B-001", "UNKNOWN_RULE"],
      },
      knownRuleIds: ["B-001", "D-007"],
    });

    expect(result.ok).toBe(false);
    expect(result.errors.some((issue) => issue.path.includes("enabledRules"))).toBe(
      true,
    );
  });

  test("allows unknown rules when knownRuleIds are not provided", async () => {
    const dir = await createTempDir();

    const result = await resolveQualityConfig({
      rootPath: dir,
      cliOverrides: {
        enabledRules: ["CUSTOM_RULE"],
      },
    });

    expect(result.ok).toBe(true);
    expect(result.config.enabledRules).toEqual(["CUSTOM_RULE"]);
  });

  test("resolveConfigPath returns explicit normalized path", async () => {
    const dir = await createTempDir();

    const resolvedPath = resolveConfigPath({
      rootPath: dir,
      configPath: "./quality/custom.json",
    });

    expect(resolvedPath).toBe(
      normalizePath(resolve(dir, "./quality/custom.json")),
    );
  });

  test("resolveConfigPath discovers first existing default config file", async () => {
    const dir = await createTempDir();

    const discoveredPath = await writeJsonFile(dir, ".qualityrc", {
      rootPath: ".",
    });

    expect(
      resolveConfigPath({
        rootPath: dir,
      }),
    ).toBe(normalizePath(resolve(discoveredPath)));
  });

  test("resolveConfigPath returns undefined when no config exists", async () => {
    const dir = await createTempDir();

    expect(
      resolveConfigPath({
        rootPath: dir,
      }),
    ).toBeUndefined();
  });

  test("mergeTwoQualityConfigs merges arrays and nested objects safely", () => {
    const base = createQualityConfig({
      include: ["src/**/*.ts"],
      exclude: ["node_modules/**"],
      enabledRules: ["B-001"],
      disabledRules: ["E-001"],
      ruleOverrides: {
        "B-001": {
          enabled: true,
          severity: "warning",
          options: {
            maxLines: 200,
          },
        },
      },
      output: {
        formats: ["terminal"],
        writeToFile: false,
        outputDir: ".procli/quality",
        prettyJson: true,
      },
      baseline: {
        enabled: false,
        path: ".procli/quality/baseline.json",
        update: false,
      },
    });

    const merged = mergeTwoQualityConfigs(base, {
      exclude: ["dist/**", "node_modules/**"],
      enabledRules: ["D-007", "B-001"],
      disabledRules: ["A-001"],
      ruleOverrides: {
        "D-007": {
          enabled: true,
          severity: "critical",
          options: {
            boundary: "route",
          },
        },
      },
      output: {
        formats: ["json"],
        outputDir: "reports",
      },
      baseline: {
        enabled: true,
        update: true,
      },
    });

    expect(merged.include).toEqual(["src/**/*.ts"]);
    expect(merged.exclude).toEqual(["dist/**", "node_modules/**"]);
    expect(merged.enabledRules).toEqual(["B-001", "D-007"]);
    expect(merged.disabledRules).toEqual(["A-001", "E-001"]);
    expect(merged.ruleOverrides["B-001"]).toEqual({
      enabled: true,
      severity: "warning",
      options: {
        maxLines: 200,
      },
    });
    expect(merged.ruleOverrides["D-007"]).toEqual({
      enabled: true,
      severity: "critical",
      options: {
        boundary: "route",
      },
    });
    expect(merged.output).toEqual({
      formats: ["json"],
      writeToFile: false,
      outputDir: "reports",
      prettyJson: true,
    });
    expect(merged.baseline).toEqual({
      enabled: true,
      path: ".procli/quality/baseline.json",
      update: true,
    });
  });

  test("mergeTwoQualityConfigs returns base when override is undefined", () => {
    const base = createQualityConfig({
      include: ["src/**/*.ts"],
    });

    expect(mergeTwoQualityConfigs(base, undefined)).toBe(base);
  });

  test("mergeQualityConfigs forces root and config paths", () => {
    const base = createQualityConfig({
      rootPath: ".",
      configPath: undefined,
    });

    const merged = mergeQualityConfigs(
      base,
      {
        rootPath: "from-file",
      },
      {
        rootPath: "from-cli",
      },
      {
        rootPath: "/repo/procli",
        configPath: "/repo/procli/procli.quality.json",
      },
    );

    expect(merged.rootPath).toBe("/repo/procli");
    expect(merged.configPath).toBe("/repo/procli/procli.quality.json");
  });

  test("applyQualityCliOverrides applies all supported CLI options", () => {
    const config = createQualityConfig();

    const overridden = applyQualityCliOverrides({
      config,
      rootPath: "./apps/web",
      include: ["src/**/*.tsx"],
      exclude: ["dist/**"],
      includeGenerated: true,
      includeTests: false,
      maxFileSizeBytes: 123_456,
      failOnSeverity: "warning",
      enabledRules: ["B-001"],
      disabledRules: ["E-001"],
      outputFormats: ["json", "sarif"],
      writeToFile: true,
      outputDir: "reports",
      updateBaseline: true,
    });

    expect(overridden.rootPath).toBe("./apps/web");
    expect(overridden.include).toEqual(["src/**/*.tsx"]);
    expect(overridden.exclude).toEqual([
      ".astro/**",
      ".cache/**",
      ".git/**",
      ".next/**",
      ".nuxt/**",
      ".svelte-kit/**",
      ".turbo/**",
      ".vercel/**",
      "**/*.map",
      "**/*.min.css",
      "**/*.min.js",
      "**/bun.lock",
      "**/bun.lockb",
      "**/package-lock.json",
      "**/pnpm-lock.yaml",
      "**/yarn.lock",
      "build/**",
      "coverage/**",
      "dist/**",
      "node_modules/**",
      "out/**",
      "public/**",
      ".audit-calibration/**",
      ".audit-lab/**",
      ".audit-review/**",
      ".quality-calibration/**",
      ".quality-lab/**",
      "audit-calibration/**",
      "audit-lab/**",
      "audit-review/**",
      "dist-server/**",
      "quality-calibration/**",
      "quality-expert-evaluation/**",
      "quality-lab/**",
    ]);
    expect(overridden.includeGenerated).toBe(true);
    expect(overridden.includeTests).toBe(false);
    expect(overridden.maxFileSizeBytes).toBe(123_456);
    expect(overridden.failOnSeverity).toBe("warning");
    expect(overridden.enabledRules).toEqual(["B-001"]);
    expect(overridden.disabledRules).toEqual(["E-001"]);
    expect(overridden.output).toEqual({
      formats: ["json", "sarif"],
      writeToFile: true,
      outputDir: "reports",
      prettyJson: true,
    });
    expect(overridden.baseline.update).toBe(true);
  });

  test("applyQualityCliOverrides preserves output when no output option is provided", () => {
    const config = createQualityConfig({
      output: {
        formats: ["html"],
        writeToFile: true,
        outputDir: "old-reports",
        prettyJson: false,
      },
    });

    const overridden = applyQualityCliOverrides({
      config,
      include: ["src/**/*.ts"],
    });

    expect(overridden.include).toEqual(["src/**/*.ts"]);
    expect(overridden.output).toEqual({
      formats: ["html"],
      writeToFile: true,
      outputDir: "old-reports",
      prettyJson: false,
    });
  });

  test("gets config base dir from configPath", () => {
    const config = createQualityConfig({
      rootPath: "/repo/procli",
      configPath: "/repo/procli/config/procli.quality.json",
    });

    expect(getQualityConfigBaseDir(config)).toBe("/repo/procli/config");
  });

  test("gets config base dir from rootPath when configPath is missing", () => {
    const config = createQualityConfig({
      rootPath: "/repo/procli",
      configPath: undefined,
    });

    expect(getQualityConfigBaseDir(config)).toBe("/repo/procli");
  });

  test("resolves relative path from config base dir", () => {
    const config = createQualityConfig({
      rootPath: "/repo/procli",
      configPath: "/repo/procli/config/procli.quality.json",
    });

    expect(resolveQualityConfigPathFromBase(config, "../reports/out.json")).toBe(
      "/repo/procli/reports/out.json",
    );
  });

  test("resolves absolute path from config base dir helper", () => {
    const config = createQualityConfig({
      rootPath: "/repo/procli",
      configPath: "/repo/procli/config/procli.quality.json",
    });

    expect(resolveQualityConfigPathFromBase(config, "/tmp/out.json")).toBe(
      "/tmp/out.json",
    );
  });

  test("shouldUseDefaultQualityConfig returns false for invalid default result", async () => {
    const dir = await createTempDir();

    const result = await resolveQualityConfig({
      rootPath: dir,
      cliOverrides: {
        maxFileSizeBytes: -1,
      },
    });

    expect(result.ok).toBe(false);
    expect(result.source).toBe("cli-overrides");
    expect(shouldUseDefaultQualityConfig(result)).toBe(false);
  });

  test("does not create config files during resolution", async () => {
    const dir = await createTempDir();
    const expectedPath = join(dir, "procli.quality.json");

    expect(existsSync(expectedPath)).toBe(false);

    const result = await resolveQualityConfig({
      rootPath: dir,
    });

    expect(result.ok).toBe(true);
    expect(existsSync(expectedPath)).toBe(false);
  });
});
