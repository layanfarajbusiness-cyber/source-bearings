import { describe, expect, test } from "vitest";
import { ProcliError } from "@procli/shared/errors";
import {
  QualityError,
  createQualityError,
  formatQualityErrorForTerminal,
  isQualityError,
  normalizeQualityError,
  qualityBaselineInvalid,
  qualityConfigInvalid,
  qualityOutputFailed,
  qualityRuleFailed,
  qualityUnsupportedProject,
} from "@procli/quality/command/quality-errors";

describe("quality-errors", () => {
  test("wraps quality-specific errors with shared error metadata", () => {
    const error = qualityConfigInvalid({
      errors: ["rules must be an object"],
      configPath: ".procli-quality.json",
    });

    expect(error).toBeInstanceOf(QualityError);
    expect(error).toBeInstanceOf(ProcliError);
    expect(error.code).toBe("INVALID_CONFIG");
    expect(error.qualityCode).toBe("QUALITY_CONFIG_INVALID");
    expect(error.details).toEqual({
      configPath: ".procli-quality.json",
      errors: ["rules must be an object"],
      qualityCode: "QUALITY_CONFIG_INVALID",
    });
  });

  test("includes cause messages for rule, baseline, and output failures", () => {
    const cause = new Error("boom");

    expect(qualityRuleFailed({ ruleId: "T-010", cause }).message).toContain(
      "Quality rule failed: T-010. boom",
    );
    expect(qualityBaselineInvalid({ path: "quality-baseline.json", cause }).message)
      .toContain("quality-baseline.json. boom");
    expect(qualityOutputFailed({ outputPath: "report.json", cause }).message)
      .toContain("Could not write quality output. boom");
  });

  test("normalizes shared and unknown errors without losing details", () => {
    const shared = new ProcliError({
      code: "FILE_READ_ERROR",
      message: "Cannot read config.",
      details: { path: ".procli-quality.json" },
    });

    const normalizedShared = normalizeQualityError(shared);
    const normalizedUnknown = normalizeQualityError("plain failure");

    expect(normalizedShared.qualityCode).toBe("FILE_READ_ERROR");
    expect(normalizedShared.details).toEqual({
      path: ".procli-quality.json",
      qualityCode: "FILE_READ_ERROR",
    });
    expect(normalizedUnknown.qualityCode).toBe("QUALITY_SCAN_FAILED");
    expect(normalizedUnknown.message).toBe("plain failure");
  });

  test("formats terminal output with quality code and details", () => {
    const formatted = formatQualityErrorForTerminal(
      qualityUnsupportedProject({
        rootPath: "/repo",
        reason: "No supported source files found.",
      }),
    );

    expect(formatted).toContain("QUALITY_UNSUPPORTED_PROJECT");
    expect(formatted).toContain("No supported source files found.");
    expect(formatted).toContain('"rootPath": "/repo"');
  });

  test("rejects unsupported quality codes at construction time", () => {
    const unsupportedCode = "QUALITY_NOT_REAL" as never;

    expect(() =>
      createQualityError({
        code: unsupportedCode,
        message: "Unsupported.",
      }),
    ).toThrow("Unsupported quality error code: QUALITY_NOT_REAL");
  });

  test("detects only QualityError instances", () => {
    expect(isQualityError(qualityOutputFailed({ format: "json" }))).toBe(true);
    expect(isQualityError(new Error("ordinary"))).toBe(false);
  });
});

