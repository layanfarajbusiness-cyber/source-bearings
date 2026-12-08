import { describe, expect, test } from "vitest";
import {
  assertValidQualityConfig,
  createQualityConfigValidationIssue,
  getQualityConfigValidationSummary,
  hasQualityConfigErrors,
  hasQualityConfigWarnings,
  isValidQualityConfig,
  validateQualityBaselineConfig,
  validateQualityConfig,
  validateQualityConfigKey,
  validateQualityOutputConfig,
  validateQualityRuleOverride,
  validateQualityRuleOverrides,
} from "@procli/quality/config/validate-quality-config";
import {
  createQualityConfig,
  type PartialQualityConfig,
  type QualityConfig,
} from "@procli/quality/config/quality-config.types";

function createValidConfig(
  overrides: PartialQualityConfig = {},
): QualityConfig {
  return createQualityConfig({
    rootPath: ".",
    configPath: undefined,
    ignorePath: undefined,
    include: ["src/**/*.{ts,tsx}"],
    exclude: ["node_modules/**", "dist/**"],
    includeGenerated: false,
    includeTests: true,
    maxFileSizeBytes: 1_000_000,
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
  });
}

describe("validate-quality-config", () => {
  test("validates a complete valid quality config", () => {
    const config = createValidConfig();

    const result = validateQualityConfig(config);

    expect(result.ok).toBe(true);
    expect(result.errors).toEqual([]);
    expect(result.warnings).toEqual([]);
  });

  test("isValidQualityConfig returns true for valid config", () => {
    expect(isValidQualityConfig(createValidConfig())).toBe(true);
  });

  test("isValidQualityConfig returns false for invalid config", () => {
    expect(
      isValidQualityConfig({
        rootPath: ".",
        include: "src/**/*.ts",
      }),
    ).toBe(false);
  });

  test("rejects non-object config", () => {
    const result = validateQualityConfig(null);

    expect(result.ok).toBe(false);
    expect(result.errors[0]?.path).toBe("$");
    expect(result.errors[0]?.message).toContain("object");
  });

  test("rejects array config", () => {
    const result = validateQualityConfig([]);

    expect(result.ok).toBe(false);
    expect(result.errors[0]?.path).toBe("$");
  });

  test("rejects invalid rootPath", () => {
    const result = validateQualityConfig({
      ...createValidConfig(),
      rootPath: 123,
    });

    expect(result.ok).toBe(false);
    expect(result.errors.some((issue) => issue.path === "rootPath")).toBe(true);
  });

  test("rejects invalid configPath", () => {
    const result = validateQualityConfig({
      ...createValidConfig(),
      configPath: 123,
    });

    expect(result.ok).toBe(false);
    expect(result.errors.some((issue) => issue.path === "configPath")).toBe(true);
  });

  test("allows undefined optional paths", () => {
    const result = validateQualityConfig({
      ...createValidConfig(),
      configPath: undefined,
      ignorePath: undefined,
    });

    expect(result.ok).toBe(true);
  });

  test("rejects include when it is not an array", () => {
    const result = validateQualityConfig({
      ...createValidConfig(),
      include: "src/**/*.ts",
    });

    expect(result.ok).toBe(false);
    expect(result.errors.some((issue) => issue.path === "include")).toBe(true);
  });

  test("rejects include entries that are not strings", () => {
    const result = validateQualityConfig({
      ...createValidConfig(),
      include: ["src/**/*.ts", 123],
    } as unknown as QualityConfig);

    expect(result.ok).toBe(false);
    expect(result.errors.some((issue) => issue.path === "include.1")).toBe(true);
  });

  test("rejects empty include patterns", () => {
    const result = validateQualityConfig({
      ...createValidConfig(),
      include: ["src/**/*.ts", ""],
    });

    expect(result.ok).toBe(false);
    expect(result.errors.some((issue) => issue.path === "include.1")).toBe(true);
  });

  test("rejects exclude when it is not an array", () => {
    const result = validateQualityConfig({
      ...createValidConfig(),
      exclude: "node_modules/**",
    } as unknown as QualityConfig);

    expect(result.ok).toBe(false);
    expect(result.errors.some((issue) => issue.path === "exclude")).toBe(true);
  });

  test("rejects exclude entries that are not strings", () => {
    const result = validateQualityConfig({
      ...createValidConfig(),
      exclude: ["node_modules/**", false],
    } as unknown as QualityConfig);

    expect(result.ok).toBe(false);
    expect(result.errors.some((issue) => issue.path === "exclude.1")).toBe(true);
  });

  test("warns when include is empty", () => {
    const result = validateQualityConfig({
      ...createValidConfig(),
      include: [],
    });

    expect(result.ok).toBe(true);
    expect(result.warnings.some((issue) => issue.path === "include")).toBe(true);
  });

  test("warns when exclude is empty", () => {
    const result = validateQualityConfig({
      ...createValidConfig(),
      exclude: [],
    });

    expect(result.ok).toBe(true);
    expect(result.warnings.some((issue) => issue.path === "exclude")).toBe(true);
  });

  test("rejects invalid includeGenerated type", () => {
    const result = validateQualityConfig({
      ...createValidConfig(),
      includeGenerated: "false",
    } as unknown as QualityConfig);

    expect(result.ok).toBe(false);
    expect(result.errors.some((issue) => issue.path === "includeGenerated")).toBe(
      true,
    );
  });

  test("rejects invalid includeTests type", () => {
    const result = validateQualityConfig({
      ...createValidConfig(),
      includeTests: "true",
    } as unknown as QualityConfig);

    expect(result.ok).toBe(false);
    expect(result.errors.some((issue) => issue.path === "includeTests")).toBe(
      true,
    );
  });

  test("rejects invalid maxFileSizeBytes type", () => {
    const result = validateQualityConfig({
      ...createValidConfig(),
      maxFileSizeBytes: "1000",
    } as unknown as QualityConfig);

    expect(result.ok).toBe(false);
    expect(result.errors.some((issue) => issue.path === "maxFileSizeBytes")).toBe(
      true,
    );
  });

  test("rejects negative maxFileSizeBytes", () => {
    const result = validateQualityConfig({
      ...createValidConfig(),
      maxFileSizeBytes: -1,
    });

    expect(result.ok).toBe(false);
    expect(result.errors.some((issue) => issue.path === "maxFileSizeBytes")).toBe(
      true,
    );
  });

  test("warns when maxFileSizeBytes is very small", () => {
    const result = validateQualityConfig({
      ...createValidConfig(),
      maxFileSizeBytes: 10,
    });

    expect(result.ok).toBe(true);
    expect(result.warnings.some((issue) => issue.path === "maxFileSizeBytes")).toBe(
      true,
    );
  });

  test("warns when maxFileSizeBytes is very large", () => {
    const result = validateQualityConfig({
      ...createValidConfig(),
      maxFileSizeBytes: 100 * 1024 * 1024,
    });

    expect(result.ok).toBe(true);
    expect(result.warnings.some((issue) => issue.path === "maxFileSizeBytes")).toBe(
      true,
    );
  });

  test("rejects invalid failOnSeverity", () => {
    const result = validateQualityConfig({
      ...createValidConfig(),
      failOnSeverity: "high",
    } as unknown as QualityConfig);

    expect(result.ok).toBe(false);
    expect(result.errors.some((issue) => issue.path === "failOnSeverity")).toBe(
      true,
    );
  });

  test("accepts all supported failOnSeverity values", () => {
    for (const failOnSeverity of ["critical", "warning", "info", "none"] as const) {
      const result = validateQualityConfig({
        ...createValidConfig(),
        failOnSeverity,
      });

      expect(result.ok).toBe(true);
    }
  });

  test("rejects enabledRules when it is not an array", () => {
    const result = validateQualityConfig({
      ...createValidConfig(),
      enabledRules: "B-001",
    } as unknown as QualityConfig);

    expect(result.ok).toBe(false);
    expect(result.errors.some((issue) => issue.path === "enabledRules")).toBe(
      true,
    );
  });

  test("rejects enabledRules entries that are not strings", () => {
    const result = validateQualityConfig({
      ...createValidConfig(),
      enabledRules: ["B-001", 123],
    } as unknown as QualityConfig);

    expect(result.ok).toBe(false);
    expect(result.errors.some((issue) => issue.path === "enabledRules.1")).toBe(
      true,
    );
  });

  test("rejects disabledRules entries that are not strings", () => {
    const result = validateQualityConfig({
      ...createValidConfig(),
      disabledRules: ["E-001", null],
    } as unknown as QualityConfig);

    expect(result.ok).toBe(false);
    expect(result.errors.some((issue) => issue.path === "disabledRules.1")).toBe(
      true,
    );
  });

  test("warns when the same rule is enabled and disabled", () => {
    const result = validateQualityConfig({
      ...createValidConfig(),
      enabledRules: ["B-001", "D-007"],
      disabledRules: ["B-001"],
    });

    expect(result.ok).toBe(true);
    expect(
      result.warnings.some(
        (issue) =>
          issue.path === "disabledRules" && issue.message.includes("B-001"),
      ),
    ).toBe(true);
  });

  test("validates rule override", () => {
    const result = validateQualityRuleOverride("B-001", {
      enabled: true,
      severity: "warning",
      options: {
        maxLines: 200,
      },
    });

    expect(result.ok).toBe(true);
    expect(result.errors).toEqual([]);
  });

  test("rejects non-object rule override", () => {
    const result = validateQualityRuleOverride("B-001", "bad");

    expect(result.ok).toBe(false);
    expect(result.errors.some((issue) => issue.path === "ruleOverrides.B-001")).toBe(
      true,
    );
  });

  test("rejects invalid rule override enabled type", () => {
    const result = validateQualityRuleOverride("B-001", {
      enabled: "yes",
    });

    expect(result.ok).toBe(false);
    expect(
      result.errors.some((issue) => issue.path === "ruleOverrides.B-001.enabled"),
    ).toBe(true);
  });

  test("rejects invalid rule override severity", () => {
    const result = validateQualityRuleOverride("B-001", {
      severity: "high",
    });

    expect(result.ok).toBe(false);
    expect(
      result.errors.some((issue) => issue.path === "ruleOverrides.B-001.severity"),
    ).toBe(true);
  });

  test("rejects invalid rule override options type", () => {
    const result = validateQualityRuleOverride("B-001", {
      options: "bad",
    });

    expect(result.ok).toBe(false);
    expect(
      result.errors.some((issue) => issue.path === "ruleOverrides.B-001.options"),
    ).toBe(true);
  });

  test("validates rule overrides object", () => {
    const result = validateQualityRuleOverrides({
      "B-001": {
        enabled: true,
        severity: "warning",
        options: {
          maxLines: 200,
        },
      },
      "D-007": {
        enabled: false,
        severity: "critical",
      },
    });

    expect(result.ok).toBe(true);
    expect(result.errors).toEqual([]);
  });

  test("rejects non-object ruleOverrides", () => {
    const result = validateQualityRuleOverrides("bad");

    expect(result.ok).toBe(false);
    expect(result.errors.some((issue) => issue.path === "ruleOverrides")).toBe(
      true,
    );
  });

  test("validates output config", () => {
    const result = validateQualityOutputConfig({
      formats: ["terminal", "json", "summary", "html", "sarif"],
      writeToFile: true,
      outputDir: ".procli/quality",
      prettyJson: true,
    });

    expect(result.ok).toBe(true);
    expect(result.errors).toEqual([]);
  });

  test("rejects non-object output config", () => {
    const result = validateQualityOutputConfig("bad");

    expect(result.ok).toBe(false);
    expect(result.errors.some((issue) => issue.path === "output")).toBe(true);
  });

  test("rejects invalid output formats type", () => {
    const result = validateQualityOutputConfig({
      formats: "terminal",
      writeToFile: true,
      outputDir: ".procli/quality",
      prettyJson: true,
    });

    expect(result.ok).toBe(false);
    expect(result.errors.some((issue) => issue.path === "output.formats")).toBe(
      true,
    );
  });

  test("rejects unsupported output format", () => {
    const result = validateQualityOutputConfig({
      formats: ["terminal", "xml"],
      writeToFile: true,
      outputDir: ".procli/quality",
      prettyJson: true,
    });

    expect(result.ok).toBe(false);
    expect(result.errors.some((issue) => issue.path === "output.formats.1")).toBe(
      true,
    );
  });

  test("warns when output formats is empty", () => {
    const result = validateQualityOutputConfig({
      formats: [],
      writeToFile: true,
      outputDir: ".procli/quality",
      prettyJson: true,
    });

    expect(result.ok).toBe(true);
    expect(result.warnings.some((issue) => issue.path === "output.formats")).toBe(
      true,
    );
  });

  test("rejects invalid writeToFile type", () => {
    const result = validateQualityOutputConfig({
      formats: ["terminal"],
      writeToFile: "true",
      outputDir: ".procli/quality",
      prettyJson: true,
    });

    expect(result.ok).toBe(false);
    expect(result.errors.some((issue) => issue.path === "output.writeToFile")).toBe(
      true,
    );
  });

  test("rejects invalid outputDir type", () => {
    const result = validateQualityOutputConfig({
      formats: ["terminal"],
      writeToFile: true,
      outputDir: 123,
      prettyJson: true,
    });

    expect(result.ok).toBe(false);
    expect(result.errors.some((issue) => issue.path === "output.outputDir")).toBe(
      true,
    );
  });

  test("rejects empty outputDir when writeToFile is true", () => {
    const result = validateQualityOutputConfig({
      formats: ["terminal"],
      writeToFile: true,
      outputDir: "",
      prettyJson: true,
    });

    expect(result.ok).toBe(false);
    expect(result.errors.some((issue) => issue.path === "output.outputDir")).toBe(
      true,
    );
  });

  test("allows empty outputDir when writeToFile is false", () => {
    const result = validateQualityOutputConfig({
      formats: ["terminal"],
      writeToFile: false,
      outputDir: "",
      prettyJson: true,
    });

    expect(result.ok).toBe(true);
  });

  test("rejects invalid prettyJson type", () => {
    const result = validateQualityOutputConfig({
      formats: ["terminal"],
      writeToFile: true,
      outputDir: ".procli/quality",
      prettyJson: "true",
    });

    expect(result.ok).toBe(false);
    expect(result.errors.some((issue) => issue.path === "output.prettyJson")).toBe(
      true,
    );
  });

  test("validates baseline config", () => {
    const result = validateQualityBaselineConfig({
      enabled: true,
      path: ".procli/quality/baseline.json",
      update: false,
    });

    expect(result.ok).toBe(true);
    expect(result.errors).toEqual([]);
  });

  test("rejects non-object baseline config", () => {
    const result = validateQualityBaselineConfig("bad");

    expect(result.ok).toBe(false);
    expect(result.errors.some((issue) => issue.path === "baseline")).toBe(true);
  });

  test("rejects invalid baseline enabled type", () => {
    const result = validateQualityBaselineConfig({
      enabled: "true",
      path: ".procli/quality/baseline.json",
      update: false,
    });

    expect(result.ok).toBe(false);
    expect(result.errors.some((issue) => issue.path === "baseline.enabled")).toBe(
      true,
    );
  });

  test("rejects invalid baseline path type", () => {
    const result = validateQualityBaselineConfig({
      enabled: true,
      path: 123,
      update: false,
    });

    expect(result.ok).toBe(false);
    expect(result.errors.some((issue) => issue.path === "baseline.path")).toBe(
      true,
    );
  });

  test("rejects empty baseline path when baseline is enabled", () => {
    const result = validateQualityBaselineConfig({
      enabled: true,
      path: "",
      update: false,
    });

    expect(result.ok).toBe(false);
    expect(result.errors.some((issue) => issue.path === "baseline.path")).toBe(
      true,
    );
  });

  test("allows empty baseline path when baseline is disabled", () => {
    const result = validateQualityBaselineConfig({
      enabled: false,
      path: "",
      update: false,
    });

    expect(result.ok).toBe(true);
  });

  test("rejects invalid baseline update type", () => {
    const result = validateQualityBaselineConfig({
      enabled: true,
      path: ".procli/quality/baseline.json",
      update: "false",
    });

    expect(result.ok).toBe(false);
    expect(result.errors.some((issue) => issue.path === "baseline.update")).toBe(
      true,
    );
  });

  test("warns when baseline update is true but baseline is disabled", () => {
    const result = validateQualityBaselineConfig({
      enabled: false,
      path: ".procli/quality/baseline.json",
      update: true,
    });

    expect(result.ok).toBe(true);
    expect(result.warnings.some((issue) => issue.path === "baseline.update")).toBe(
      true,
    );
  });

  test("validates individual config key", () => {
    expect(validateQualityConfigKey("rootPath", ".").ok).toBe(true);
    expect(validateQualityConfigKey("include", ["src/**/*.ts"]).ok).toBe(true);
    expect(validateQualityConfigKey("includeGenerated", false).ok).toBe(true);
    expect(validateQualityConfigKey("failOnSeverity", "critical").ok).toBe(true);
  });

  test("rejects unknown individual config key", () => {
    const result = validateQualityConfigKey("unknownKey", true);

    expect(result.ok).toBe(false);
    expect(result.errors[0]?.path).toBe("unknownKey");
  });

  test("rejects invalid individual config key value", () => {
    const result = validateQualityConfigKey("include", "src/**/*.ts");

    expect(result.ok).toBe(false);
    expect(result.errors[0]?.path).toBe("include");
  });

  test("detects errors and warnings helpers", () => {
    const result = validateQualityConfig({
      ...createValidConfig(),
      include: [],
      failOnSeverity: "bad",
    } as unknown as QualityConfig);

    expect(hasQualityConfigErrors(result)).toBe(true);
    expect(hasQualityConfigWarnings(result)).toBe(true);
  });

  test("returns validation summary", () => {
    const result = validateQualityConfig({
      ...createValidConfig(),
      include: [],
      failOnSeverity: "bad",
    } as unknown as QualityConfig);

    const summary = getQualityConfigValidationSummary(result);

    expect(summary.ok).toBe(false);
    expect(summary.errorCount).toBeGreaterThan(0);
    expect(summary.warningCount).toBeGreaterThan(0);
    expect(summary.message).toContain("quality config");
  });

  test("creates validation issue", () => {
    const issue = createQualityConfigValidationIssue({
      path: "include",
      message: "Include must be an array.",
      severity: "error",
      received: "src/**/*.ts",
    });

    expect(issue).toEqual({
      path: "include",
      message: "Include must be an array.",
      severity: "error",
      received: "src/**/*.ts",
    });
  });

  test("assertValidQualityConfig does not throw for valid config", () => {
    expect(() => assertValidQualityConfig(createValidConfig())).not.toThrow();
  });

  test("assertValidQualityConfig throws for invalid config", () => {
    expect(() =>
      assertValidQualityConfig({
        ...createValidConfig(),
        failOnSeverity: "bad",
      }),
    ).toThrow("Invalid quality config");
  });

  test("collects multiple validation errors at once", () => {
    const result = validateQualityConfig({
      ...createValidConfig(),
      rootPath: 123,
      include: "src/**/*.ts",
      includeGenerated: "false",
      maxFileSizeBytes: -1,
      failOnSeverity: "bad",
      output: {
        formats: ["xml"],
        writeToFile: "yes",
        outputDir: "",
        prettyJson: "true",
      },
      baseline: {
        enabled: "yes",
        path: 123,
        update: "no",
      },
    } as unknown as QualityConfig);

    expect(result.ok).toBe(false);
    expect(result.errors.length).toBeGreaterThanOrEqual(10);
    expect(result.errors.map((issue) => issue.path)).toEqual(
      expect.arrayContaining([
        "rootPath",
        "include",
        "includeGenerated",
        "maxFileSizeBytes",
        "failOnSeverity",
        "output.formats.0",
        "output.writeToFile",
        "output.outputDir",
        "output.prettyJson",
        "baseline.enabled",
        "baseline.path",
        "baseline.update",
      ]),
    );
  });
});