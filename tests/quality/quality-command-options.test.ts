import { describe, expect, test } from "vitest";
import {
  DEFAULT_QUALITY_COMMAND_OPTIONS,
  createQualityCommandOptions,
  createQualityCommandRunContext,
  getQualityCommandOptionSummary,
  isQualityCommandOptionEnabled,
  mergeQualityCommandOptions,
  normalizeQualityCommandOptions,
  normalizeQualityOutputFormat,
  normalizeQualitySeverity,
  parseQualityCommandArgs,
  resolveQualityCommandOptions,
  shouldFailQualityCommand,
  validateQualityCommandOptions,
} from "@procli/quality/command/cli/quality-command-options";

describe("quality-command-options", () => {
  test("creates default quality command options", () => {
    const options = createQualityCommandOptions();

    expect(options.rootPath).toBe(".");
    expect(options.include).toEqual([]);
    expect(options.exclude).toEqual([]);
    expect(options.includeTests).toBe(true);
    expect(options.includeGenerated).toBe(false);
    expect(options.failOnSeverity).toBe("critical");
    expect(options.outputFormats).toEqual(["terminal"]);
    expect(options.writeToFile).toBe(false);
    expect(options.prettyJson).toBe(true);
    expect(options.baseline).toBe(false);
    expect(options.compareBaseline).toBe(false);
    expect(options.quiet).toBe(false);
    expect(options.verbose).toBe(false);
  });

  test("normalizes full command options", () => {
    const options = normalizeQualityCommandOptions({
      rootPath: "./repo",
      configPath: "./procli.quality.json",
      include: [" src/**/*.ts ", "", "src/**/*.tsx"],
      exclude: [" dist/** ", ""],
      includeTests: false,
      includeGenerated: true,
      maxFileSizeBytes: -10,
      failOnSeverity: "warning",
      outputFormats: ["terminal", "json", "sarif"],
      writeToFile: true,
      outputDir: "./reports",
      prettyJson: false,
      baseline: true,
      baselinePath: "./.procli/quality/baseline.json",
      compareBaseline: true,
      quiet: true,
      verbose: false,
    });

    expect(options.rootPath).toBe("repo");
    expect(options.configPath).toBe("procli.quality.json");
    expect(options.include).toEqual(["src/**/*.ts", "src/**/*.tsx"]);
    expect(options.exclude).toEqual(["dist/**"]);
    expect(options.includeTests).toBe(false);
    expect(options.includeGenerated).toBe(true);
    expect(options.maxFileSizeBytes).toBe(0);
    expect(options.failOnSeverity).toBe("warning");
    expect(options.outputFormats).toEqual(["terminal", "json", "sarif"]);
    expect(options.writeToFile).toBe(true);
    expect(options.outputDir).toBe("reports");
    expect(options.prettyJson).toBe(false);
    expect(options.baseline).toBe(true);
    expect(options.baselinePath).toBe(".procli/quality/baseline.json");
    expect(options.compareBaseline).toBe(true);
    expect(options.quiet).toBe(true);
    expect(options.verbose).toBe(false);
  });

  test("normalizes severity values safely", () => {
    expect(normalizeQualitySeverity("critical")).toBe("critical");
    expect(normalizeQualitySeverity("warning")).toBe("warning");
    expect(normalizeQualitySeverity("info")).toBe("info");
    expect(normalizeQualitySeverity("none")).toBe("none");

    expect(normalizeQualitySeverity("CRITICAL")).toBe("critical");
    expect(normalizeQualitySeverity(" WarnIng ")).toBe("warning");
    expect(normalizeQualitySeverity("bad-value")).toBe("critical");
    expect(normalizeQualitySeverity(undefined)).toBe("critical");
  });

  test("normalizes output formats safely", () => {
    expect(normalizeQualityOutputFormat("terminal")).toBe("terminal");
    expect(normalizeQualityOutputFormat("json")).toBe("json");
    expect(normalizeQualityOutputFormat("sarif")).toBe("sarif");
    expect(normalizeQualityOutputFormat("markdown")).toBe("markdown");

    expect(normalizeQualityOutputFormat("JSON")).toBe("json");
    expect(normalizeQualityOutputFormat(" bad ")).toBeUndefined();
    expect(normalizeQualityOutputFormat(undefined)).toBeUndefined();
  });

  test("dedupes output formats and falls back to terminal", () => {
    const options = normalizeQualityCommandOptions({
      outputFormats: ["terminal", "json", "json", "bad-value"],
    });

    expect(options.outputFormats).toEqual(["terminal", "json"]);

    const fallback = normalizeQualityCommandOptions({
      outputFormats: ["bad-value"],
    });

    expect(fallback.outputFormats).toEqual(["terminal"]);
  });

  test("mergeQualityCommandOptions lets overrides win", () => {
    const merged = mergeQualityCommandOptions(
      {
        rootPath: "./repo",
        include: ["src/**/*.ts"],
        exclude: ["dist/**"],
        failOnSeverity: "critical",
        outputFormats: ["terminal"],
        writeToFile: false,
      },
      {
        include: ["app/**/*.ts"],
        failOnSeverity: "warning",
        outputFormats: ["json"],
        writeToFile: true,
        outputDir: "./reports",
      },
    );

    expect(merged.rootPath).toBe("repo");
    expect(merged.include).toEqual(["app/**/*.ts"]);
    expect(merged.exclude).toEqual(["dist/**"]);
    expect(merged.failOnSeverity).toBe("warning");
    expect(merged.outputFormats).toEqual(["json"]);
    expect(merged.writeToFile).toBe(true);
    expect(merged.outputDir).toBe("reports");
  });

  test("resolveQualityCommandOptions merges defaults, config, and cli options", () => {
    const resolved = resolveQualityCommandOptions({
      defaults: {
        rootPath: ".",
        include: ["src/**/*.{ts,tsx}"],
        failOnSeverity: "critical",
        outputFormats: ["terminal"],
      },
      config: {
        include: ["app/**/*.{ts,tsx}"],
        exclude: ["app/generated/**"],
        failOnSeverity: "warning",
      },
      cli: {
        includeGenerated: true,
        outputFormats: ["json", "sarif"],
        writeToFile: true,
      },
    });

    expect(resolved.include).toEqual(["app/**/*.{ts,tsx}"]);
    expect(resolved.exclude).toEqual(["app/generated/**"]);
    expect(resolved.includeGenerated).toBe(true);
    expect(resolved.failOnSeverity).toBe("warning");
    expect(resolved.outputFormats).toEqual(["json", "sarif"]);
    expect(resolved.writeToFile).toBe(true);
  });

  test("parses basic quality command args", () => {
    const options = parseQualityCommandArgs([
      "--root",
      "./repo",
      "--include",
      "src/**/*.ts",
      "--include",
      "src/**/*.tsx",
      "--exclude",
      "src/generated/**",
      "--fail-on",
      "warning",
      "--format",
      "json",
      "--format",
      "sarif",
      "--output-dir",
      "./reports",
      "--write",
    ]);

    expect(options.rootPath).toBe("repo");
    expect(options.include).toEqual(["src/**/*.ts", "src/**/*.tsx"]);
    expect(options.exclude).toEqual(["src/generated/**"]);
    expect(options.failOnSeverity).toBe("warning");
    expect(options.outputFormats).toEqual(["json", "sarif"]);
    expect(options.outputDir).toBe("reports");
    expect(options.writeToFile).toBe(true);
  });

  test("parses boolean quality command args", () => {
    const options = parseQualityCommandArgs([
      "--no-tests",
      "--include-generated",
      "--baseline",
      "--compare-baseline",
      "--quiet",
      "--verbose",
      "--no-write",
      "--no-pretty-json",
    ]);

    expect(options.includeTests).toBe(false);
    expect(options.includeGenerated).toBe(true);
    expect(options.baseline).toBe(true);
    expect(options.compareBaseline).toBe(true);
    expect(options.quiet).toBe(true);
    expect(options.verbose).toBe(true);
    expect(options.writeToFile).toBe(false);
    expect(options.prettyJson).toBe(false);
  });

  test("parses comma-separated output formats", () => {
    const options = parseQualityCommandArgs([
      "--format",
      "terminal,json,sarif",
    ]);

    expect(options.outputFormats).toEqual(["terminal", "json", "sarif"]);
  });

  test("parses baseline paths", () => {
    const options = parseQualityCommandArgs([
      "--baseline",
      "--baseline-path",
      ".procli/quality/baseline.json",
    ]);

    expect(options.baseline).toBe(true);
    expect(options.baselinePath).toBe(".procli/quality/baseline.json");
  });

  test("ignores unknown args safely", () => {
    const options = parseQualityCommandArgs([
      "--unknown",
      "value",
      "--include",
      "src/**/*.ts",
    ]);

    expect(options.include).toEqual(["src/**/*.ts"]);
  });

  test("validates good command options", () => {
    const validation = validateQualityCommandOptions({
      rootPath: ".",
      include: ["src/**/*.ts"],
      exclude: ["dist/**"],
      failOnSeverity: "critical",
      outputFormats: ["terminal", "json"],
      writeToFile: true,
      outputDir: ".procli/quality",
    });

    expect(validation.ok).toBe(true);
    expect(validation.errors).toEqual([]);
  });

  test("validation rejects empty root path", () => {
    const validation = validateQualityCommandOptions({
      rootPath: "",
    });

    expect(validation.ok).toBe(false);
    expect(validation.errors.some((error) => /root/i.test(error))).toBe(true);
  });

  test("validation rejects invalid severity", () => {
    const validation = validateQualityCommandOptions({
      rootPath: ".",
      failOnSeverity: "bad-value" as "critical",
    });

    expect(validation.ok).toBe(false);
    expect(validation.errors.some((error) => /severity/i.test(error))).toBe(true);
  });

  test("validation rejects invalid output format", () => {
    const validation = validateQualityCommandOptions({
      rootPath: ".",
      outputFormats: ["terminal", "bad-value" as "terminal"],
    });

    expect(validation.ok).toBe(false);
    expect(validation.errors.some((error) => /format/i.test(error))).toBe(true);
  });

  test("validation requires output dir when writing files", () => {
    const validation = validateQualityCommandOptions({
      rootPath: ".",
      writeToFile: true,
      outputDir: "",
    });

    expect(validation.ok).toBe(false);
    expect(validation.errors.some((error) => /output/i.test(error))).toBe(true);
  });

  test("validation warns when quiet and verbose are both enabled", () => {
    const validation = validateQualityCommandOptions({
      rootPath: ".",
      quiet: true,
      verbose: true,
    });

    expect(validation.ok).toBe(true);
    expect(validation.warnings.some((warning) => /quiet|verbose/i.test(warning))).toBe(
      true,
    );
  });

  test("shouldFailQualityCommand respects none threshold", () => {
    expect(
      shouldFailQualityCommand({
        failOnSeverity: "none",
        findings: [
          {
            severity: "critical",
          },
        ],
      }),
    ).toBe(false);
  });

  test("shouldFailQualityCommand fails on critical threshold only for critical findings", () => {
    expect(
      shouldFailQualityCommand({
        failOnSeverity: "critical",
        findings: [
          {
            severity: "warning",
          },
        ],
      }),
    ).toBe(false);

    expect(
      shouldFailQualityCommand({
        failOnSeverity: "critical",
        findings: [
          {
            severity: "critical",
          },
        ],
      }),
    ).toBe(true);
  });

  test("shouldFailQualityCommand fails on warning threshold for warning and critical findings", () => {
    expect(
      shouldFailQualityCommand({
        failOnSeverity: "warning",
        findings: [
          {
            severity: "info",
          },
        ],
      }),
    ).toBe(false);

    expect(
      shouldFailQualityCommand({
        failOnSeverity: "warning",
        findings: [
          {
            severity: "warning",
          },
        ],
      }),
    ).toBe(true);

    expect(
      shouldFailQualityCommand({
        failOnSeverity: "warning",
        findings: [
          {
            severity: "critical",
          },
        ],
      }),
    ).toBe(true);
  });

  test("shouldFailQualityCommand fails on info threshold for any finding", () => {
    expect(
      shouldFailQualityCommand({
        failOnSeverity: "info",
        findings: [
          {
            severity: "info",
          },
        ],
      }),
    ).toBe(true);

    expect(
      shouldFailQualityCommand({
        failOnSeverity: "info",
        findings: [],
      }),
    ).toBe(false);
  });

  test("creates quality command run context", () => {
    const context = createQualityCommandRunContext({
      commandName: "procli quality",
      cwd: "./repo",
      startedAt: "2026-01-01T00:00:00.000Z",
      options: {
        rootPath: "./repo",
        include: ["src/**/*.ts"],
        failOnSeverity: "warning",
      },
    });

    expect(context.commandName).toBe("procli quality");
    expect(context.cwd).toBe("repo");
    expect(context.startedAt).toBe("2026-01-01T00:00:00.000Z");
    expect(context.options.rootPath).toBe("repo");
    expect(context.options.include).toEqual(["src/**/*.ts"]);
    expect(context.options.failOnSeverity).toBe("warning");
  });

  test("gets command option summary", () => {
    const summary = getQualityCommandOptionSummary({
      rootPath: ".",
      include: ["src/**/*.ts", "src/**/*.tsx"],
      exclude: ["dist/**"],
      includeTests: false,
      includeGenerated: true,
      failOnSeverity: "warning",
      outputFormats: ["terminal", "json"],
      writeToFile: true,
      outputDir: ".procli/quality",
      baseline: true,
      compareBaseline: false,
      quiet: false,
      verbose: true,
    });

    expect(summary.includePatternCount).toBe(2);
    expect(summary.excludePatternCount).toBe(1);
    expect(summary.outputFormatCount).toBe(2);
    expect(summary.writesFiles).toBe(true);
    expect(summary.includesTests).toBe(false);
    expect(summary.includesGenerated).toBe(true);
    expect(summary.failOnSeverity).toBe("warning");
    expect(summary.usesBaseline).toBe(true);
    expect(summary.comparesBaseline).toBe(false);
    expect(summary.isVerbose).toBe(true);
    expect(summary.isQuiet).toBe(false);
  });

  test("isQualityCommandOptionEnabled reads boolean flags safely", () => {
    const options = createQualityCommandOptions({
      includeTests: false,
      includeGenerated: true,
      writeToFile: true,
      baseline: false,
    });

    expect(isQualityCommandOptionEnabled(options, "includeTests")).toBe(false);
    expect(isQualityCommandOptionEnabled(options, "includeGenerated")).toBe(true);
    expect(isQualityCommandOptionEnabled(options, "writeToFile")).toBe(true);
    expect(isQualityCommandOptionEnabled(options, "baseline")).toBe(false);
  });

  test("default command option constant is stable", () => {
    expect(DEFAULT_QUALITY_COMMAND_OPTIONS).toEqual(
      expect.objectContaining({
        rootPath: ".",
        include: [],
        exclude: [],
        includeTests: true,
        includeGenerated: false,
        failOnSeverity: "critical",
        outputFormats: ["terminal"],
        writeToFile: false,
        prettyJson: true,
      }),
    );
  });

  test("handles Windows paths in options", () => {
    const options = normalizeQualityCommandOptions({
      rootPath: "C:\\repo\\procli",
      configPath: ".\\procli.quality.json",
      outputDir: ".\\procli\\quality",
      baselinePath: ".\\procli\\quality\\baseline.json",
      include: ["src\\**\\*.ts"],
      exclude: ["src\\generated\\**"],
    });

    expect(options.rootPath).toBe("C:/repo/procli");
    expect(options.configPath).toBe("procli.quality.json");
    expect(options.outputDir).toBe(".procli/quality");
    expect(options.baselinePath).toBe(".procli/quality/baseline.json");
    expect(options.include).toEqual(["src/**/*.ts"]);
    expect(options.exclude).toEqual(["src/generated/**"]);
  });

  test("does not mutate input option objects", () => {
    const input = {
      include: [" src/**/*.ts "],
      exclude: [" dist/** "],
      outputFormats: ["json", "json"],
    };

    const options = normalizeQualityCommandOptions(input);

    expect(options.include).toEqual(["src/**/*.ts"]);
    expect(options.exclude).toEqual(["dist/**"]);
    expect(options.outputFormats).toEqual(["json"]);

    expect(input.include).toEqual([" src/**/*.ts "]);
    expect(input.exclude).toEqual([" dist/** "]);
    expect(input.outputFormats).toEqual(["json", "json"]);
  });
});