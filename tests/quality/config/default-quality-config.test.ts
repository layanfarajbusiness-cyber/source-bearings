import { describe, expect, test, vi } from "vitest";
import {
  CI_OUTPUT_FORMATS,
  DEFAULT_RULE_SEVERITY_OVERRIDES,
  QUICK_DISABLED_RULES,
  STRICT_QUALITY_RULES,
  applyDefaultQualityConfigOptions,
  createBalancedQualityConfig,
  createCiQualityConfig,
  createDefaultQualityConfig,
  createDefaultQualityConfigFileContent,
  createDefaultQualityConfigForCi,
  createDefaultQualityConfigForLocal,
  createDefaultQualityConfigForQuickScan,
  createDefaultRuleOverrides,
  createMinimalQualityConfig,
  createQuickQualityConfig,
  createStrictQualityConfig,
  getDefaultQualityConfigFileName,
  getDefaultQualityConfigPresetForEnvironment,
  getDefaultQualityIgnorePatterns,
  getPresetQualityConfig,
  mergeWithDefaultQualityConfig,
} from "@procli/quality/config/default-quality-config";
import {
  DEFAULT_QUALITY_EXCLUDE_PATTERNS,
  DEFAULT_QUALITY_INCLUDE_PATTERNS,
  type QualityConfig,
} from "@procli/quality/config/quality-config.types";

describe("default-quality-config", () => {
  test("creates balanced config by default", () => {
    const config = createDefaultQualityConfig();

    expect(config.rootPath).toBe(".");
    expect(config.include).toEqual(DEFAULT_QUALITY_INCLUDE_PATTERNS);
    expect(config.exclude).toEqual(DEFAULT_QUALITY_EXCLUDE_PATTERNS);
    expect(config.includeGenerated).toBe(false);
    expect(config.includeTests).toBe(true);
    expect(config.maxFileSizeBytes).toBe(1024 * 1024);
    expect(config.failOnSeverity).toBe("critical");
    expect(config.enabledRules).toEqual([]);
    expect(config.disabledRules).toEqual([]);
    expect(config.output).toEqual({
      formats: ["terminal"],
      writeToFile: false,
      outputDir: ".procli/quality",
      prettyJson: true,
    });
    expect(config.baseline).toEqual({
      enabled: false,
      path: ".procli/quality/baseline.json",
      update: false,
    });
    expect(config.ruleOverrides["B-001"]?.severity).toBe("warning");
    expect(config.ruleOverrides["E-006"]?.severity).toBe("critical");
  });

  test("default excludes include server build output", () => {
    expect(DEFAULT_QUALITY_EXCLUDE_PATTERNS).toContain("dist-server/**");
    expect(createDefaultQualityConfig().exclude).toContain("dist-server/**");
  });

  test("creates balanced preset config", () => {
    const config = createBalancedQualityConfig();

    expect(config.include).toEqual(DEFAULT_QUALITY_INCLUDE_PATTERNS);
    expect(config.exclude).toEqual(DEFAULT_QUALITY_EXCLUDE_PATTERNS);
    expect(config.failOnSeverity).toBe("critical");
    expect(config.output?.formats).toEqual(["terminal"]);
    expect(config.baseline?.enabled).toBe(false);
    expect(config.ruleOverrides).toEqual(createDefaultRuleOverrides());
  });

  test("creates strict preset config", () => {
    const config = createStrictQualityConfig();

    expect(config.failOnSeverity).toBe("warning");
    expect(config.enabledRules).toEqual(STRICT_QUALITY_RULES);
    expect(config.disabledRules).toEqual([]);
    expect(config.includeTests).toBe(true);
    expect(config.includeGenerated).toBe(false);
    expect(config.maxFileSizeBytes).toBe(2 * 1024 * 1024);
    expect(config.output?.formats).toEqual(["terminal", "json"]);
  });

  test("creates CI preset config", () => {
    const config = createCiQualityConfig();

    expect(config.failOnSeverity).toBe("critical");
    expect(config.includeTests).toBe(true);
    expect(config.includeGenerated).toBe(false);
    expect(config.output).toEqual({
      formats: CI_OUTPUT_FORMATS,
      writeToFile: true,
      outputDir: ".procli/quality",
      prettyJson: true,
    });
    expect(config.baseline).toEqual({
      enabled: true,
      path: ".procli/quality/baseline.json",
      update: false,
    });
  });

  test("creates quick preset config", () => {
    const config = createQuickQualityConfig();

    expect(config.failOnSeverity).toBe("critical");
    expect(config.includeTests).toBe(false);
    expect(config.includeGenerated).toBe(false);
    expect(config.maxFileSizeBytes).toBe(512 * 1024);
    expect(config.disabledRules).toEqual(QUICK_DISABLED_RULES);
    expect(config.output).toEqual({
      formats: ["terminal", "summary"],
      writeToFile: false,
      outputDir: ".procli/quality",
      prettyJson: false,
    });
    expect(config.baseline?.enabled).toBe(false);
  });

  test("gets preset configs by name", () => {
    expect(getPresetQualityConfig("balanced").failOnSeverity).toBe("critical");
    expect(getPresetQualityConfig("strict").failOnSeverity).toBe("warning");
    expect(getPresetQualityConfig("ci").baseline?.enabled).toBe(true);
    expect(getPresetQualityConfig("quick").includeTests).toBe(false);
  });

  test("creates config with preset option", () => {
    const strict = createDefaultQualityConfig({
      preset: "strict",
    });

    const ci = createDefaultQualityConfig({
      preset: "ci",
    });

    const quick = createDefaultQualityConfig({
      preset: "quick",
    });

    expect(strict.failOnSeverity).toBe("warning");
    expect(ci.output.writeToFile).toBe(true);
    expect(quick.includeTests).toBe(false);
  });

  test("applies default options on top of selected preset", () => {
    const config = createDefaultQualityConfig({
      preset: "ci",
      rootPath: "./apps/web",
      outputFormats: ["json", "sarif"],
      failOnSeverity: "warning",
      includeTests: false,
      includeGenerated: true,
    });

    expect(config.rootPath).toBe("apps/web");
    expect(config.output.formats).toEqual(["json", "sarif"]);
    expect(config.failOnSeverity).toBe("warning");
    expect(config.includeTests).toBe(false);
    expect(config.includeGenerated).toBe(true);
    expect(config.output.writeToFile).toBe(true);
  });

  test("creates default rule overrides from severity map", () => {
    const overrides = createDefaultRuleOverrides();

    for (const [ruleId, severity] of Object.entries(
      DEFAULT_RULE_SEVERITY_OVERRIDES,
    )) {
      expect(overrides[ruleId]).toEqual({
        severity,
        enabled: true,
        options: {},
      });
    }
  });

  test("creates minimal quality config", () => {
    const config = createMinimalQualityConfig("./repo");

    expect(config.rootPath).toBe("repo");
    expect(config.include).toEqual(DEFAULT_QUALITY_INCLUDE_PATTERNS);
    expect(config.exclude).toEqual(DEFAULT_QUALITY_EXCLUDE_PATTERNS);
    expect(config.includeGenerated).toBe(false);
    expect(config.includeTests).toBe(false);
    expect(config.maxFileSizeBytes).toBe(512 * 1024);
    expect(config.failOnSeverity).toBe("critical");
    expect(config.enabledRules).toEqual([]);
    expect(config.disabledRules).toEqual([]);
    expect(config.ruleOverrides).toEqual({});
    expect(config.output).toEqual({
      formats: ["terminal"],
      writeToFile: false,
      outputDir: ".procli/quality",
      prettyJson: false,
    });
  });

  test("creates default CI config helper", () => {
    const config = createDefaultQualityConfigForCi("./repo");

    expect(config.rootPath).toBe("repo");
    expect(config.output.writeToFile).toBe(true);
    expect(config.output.formats).toEqual(["terminal", "json", "sarif"]);
    expect(config.baseline.enabled).toBe(true);
  });

  test("creates default local config helper", () => {
    const config = createDefaultQualityConfigForLocal("./repo");

    expect(config.rootPath).toBe("repo");
    expect(config.output.formats).toEqual(["terminal"]);
    expect(config.output.writeToFile).toBe(false);
    expect(config.baseline.enabled).toBe(false);
  });

  test("creates default quick scan config helper", () => {
    const config = createDefaultQualityConfigForQuickScan("./repo");

    expect(config.rootPath).toBe("repo");
    expect(config.includeTests).toBe(false);
    expect(config.output.formats).toEqual(["terminal", "summary"]);
    expect(config.output.prettyJson).toBe(false);
  });

  test("merges partial config with default quality config", () => {
    const config = mergeWithDefaultQualityConfig({
      rootPath: "./repo",
      include: ["src/**/*.ts"],
      exclude: ["custom/**"],
      enabledRules: ["B-001"],
      disabledRules: ["E-001"],
      ruleOverrides: {
        "B-001": {
          enabled: true,
          severity: "critical",
          options: {
            maxLines: 200,
          },
        },
      },
      output: {
        formats: ["json"],
        outputDir: ".quality-output",
      },
      baseline: {
        enabled: true,
        update: true,
      },
    });

    expect(config.rootPath).toBe("./repo");
    expect(config.include).toEqual(["src/**/*.ts"]);
    expect(config.exclude).toEqual(["custom/**"]);
    expect(config.enabledRules).toEqual(["B-001"]);
    expect(config.disabledRules).toEqual(["E-001"]);
    expect(config.ruleOverrides["B-001"]).toEqual({
      enabled: true,
      severity: "critical",
      options: {
        maxLines: 200,
      },
    });
    expect(config.ruleOverrides["E-006"]?.severity).toBe("critical");
    expect(config.output).toEqual({
      formats: ["json"],
      writeToFile: false,
      outputDir: ".quality-output",
      prettyJson: true,
    });
    expect(config.baseline).toEqual({
      enabled: true,
      path: ".procli/quality/baseline.json",
      update: true,
    });
  });

  test("mergeWithDefaultQualityConfig respects preset options", () => {
    const config = mergeWithDefaultQualityConfig(
      {
        output: {
          outputDir: "reports",
        },
      },
      {
        preset: "ci",
      },
    );

    expect(config.output.writeToFile).toBe(true);
    expect(config.output.formats).toEqual(["terminal", "json", "sarif"]);
    expect(config.output.outputDir).toBe("reports");
    expect(config.baseline.enabled).toBe(true);
  });

  test("applies options to an existing config", () => {
    const base = createDefaultQualityConfig({
      preset: "balanced",
    });

    const config = applyDefaultQualityConfigOptions(base, {
      rootPath: "./apps/web",
      outputFormats: ["html"],
      failOnSeverity: "none",
      includeTests: false,
      includeGenerated: true,
    });

    expect(config.rootPath).toBe("apps/web");
    expect(config.output.formats).toEqual(["html"]);
    expect(config.failOnSeverity).toBe("none");
    expect(config.includeTests).toBe(false);
    expect(config.includeGenerated).toBe(true);
  });

  test("keeps existing values when no options override them", () => {
    const base = createDefaultQualityConfig({
      preset: "strict",
    });

    const config = applyDefaultQualityConfigOptions(base, {});

    expect(config.rootPath).toBe(base.rootPath);
    expect(config.output.formats).toEqual(base.output.formats);
    expect(config.failOnSeverity).toBe(base.failOnSeverity);
    expect(config.includeTests).toBe(base.includeTests);
    expect(config.includeGenerated).toBe(base.includeGenerated);
  });

  test("detects preset for explicit flags", () => {
    expect(
      getDefaultQualityConfigPresetForEnvironment({
        quick: true,
        strict: true,
        isCi: true,
      }),
    ).toBe("quick");

    expect(
      getDefaultQualityConfigPresetForEnvironment({
        strict: true,
        isCi: true,
      }),
    ).toBe("strict");

    expect(
      getDefaultQualityConfigPresetForEnvironment({
        isCi: true,
      }),
    ).toBe("ci");

    expect(getDefaultQualityConfigPresetForEnvironment({})).toBe("balanced");
  });

  test("uses only an explicitly provided empty environment", () => {
    const originalCi = process.env.CI;
    const originalGithubActions = process.env.GITHUB_ACTIONS;

    try {
      process.env.CI = "true";
      expect(getDefaultQualityConfigPresetForEnvironment({})).toBe("balanced");

      delete process.env.CI;
      process.env.GITHUB_ACTIONS = "true";
      expect(getDefaultQualityConfigPresetForEnvironment({})).toBe("balanced");
    } finally {
      if (originalCi === undefined) delete process.env.CI;
      else process.env.CI = originalCi;

      if (originalGithubActions === undefined) delete process.env.GITHUB_ACTIONS;
      else process.env.GITHUB_ACTIONS = originalGithubActions;
    }
  });

  test("detects CI preset from explicit environment", () => {
    expect(getDefaultQualityConfigPresetForEnvironment({ CI: "true" })).toBe("ci");
    expect(getDefaultQualityConfigPresetForEnvironment({ GITHUB_ACTIONS: "true" })).toBe("ci");
  });

  test("detects CI preset from process.env only when no environment is passed", () => {
    const originalCi = process.env.CI;

    try {
      process.env.CI = "true";
      expect(getDefaultQualityConfigPresetForEnvironment()).toBe("ci");
    } finally {
      if (originalCi === undefined) delete process.env.CI;
      else process.env.CI = originalCi;
    }
  });

  test("explicit isCi false overrides process.env.CI", () => {
    const originalCi = process.env.CI;

    try {
      process.env.CI = "true";

      expect(
        getDefaultQualityConfigPresetForEnvironment({
          isCi: false,
        }),
      ).toBe("balanced");
    } finally {
      if (originalCi === undefined) delete process.env.CI;
      else process.env.CI = originalCi;
    }
  });

  test("returns default config file name", () => {
    expect(getDefaultQualityConfigFileName()).toBe("procli.quality.json");
  });

  test("creates default quality config file content", () => {
    const content = createDefaultQualityConfigFileContent({
      preset: "quick",
      rootPath: "./repo",
    });

    expect(content.endsWith("\n")).toBe(true);

    const parsed = JSON.parse(content) as QualityConfig;

    expect(parsed.rootPath).toBe("repo");
    expect(parsed.includeTests).toBe(false);
    expect(parsed.output.formats).toEqual(["terminal", "summary"]);
  });

  test("returns default quality ignore patterns", () => {
    const patterns = getDefaultQualityIgnorePatterns();

    expect(patterns).toEqual(DEFAULT_QUALITY_EXCLUDE_PATTERNS);
    expect(patterns).not.toBe(DEFAULT_QUALITY_EXCLUDE_PATTERNS);
  });

  test("strict rule list includes all core rule families", () => {
    expect(STRICT_QUALITY_RULES).toContain("A-001");
    expect(STRICT_QUALITY_RULES).toContain("B-001");
    expect(STRICT_QUALITY_RULES).toContain("C-001");
    expect(STRICT_QUALITY_RULES).toContain("D-001");
    expect(STRICT_QUALITY_RULES).toContain("E-001");
    expect(STRICT_QUALITY_RULES).toContain("E-018");
  });

  test("quick disabled rules are stable", () => {
    expect(QUICK_DISABLED_RULES).toEqual(["B-014", "B-018", "D-013", "E-005"]);
  });

  test("rejects unsupported presets through the exhaustive guard", () => {
    const unsupportedPreset = "paranoid" as never;

    expect(() => getPresetQualityConfig(unsupportedPreset)).toThrow(
      "Unsupported quality config preset: paranoid",
    );
  });

  test("CI output formats are stable", () => {
    expect(CI_OUTPUT_FORMATS).toEqual(["terminal", "json", "sarif"]);
  });
});
