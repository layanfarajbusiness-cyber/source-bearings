import { afterEach, describe, expect, test } from "vitest";
import {
  areQualityRulesDisabledByEnvironment,
  getQualityNodeEnvironment,
  hasForceColorEnvironment,
  hasNoColorEnvironment,
  isCiEnvironment,
  isTestEnvironment,
} from "@procli/quality/config/quality-environment";

const ENV_KEYS = [
  "CI",
  "GITHUB_ACTIONS",
  "NODE_ENV",
  "NO_COLOR",
  "FORCE_COLOR",
  "PROCLI_QUALITY_DISABLE_RULES",
] as const;

const originalEnv = new Map<string, string | undefined>(
  ENV_KEYS.map((key) => [key, process.env[key]]),
);

function setEnv(key: (typeof ENV_KEYS)[number], value: string | undefined): void {
  if (value === undefined) {
    delete process.env[key];
    return;
  }

  process.env[key] = value;
}

afterEach(() => {
  for (const key of ENV_KEYS) {
    setEnv(key, originalEnv.get(key));
  }
});

describe("quality-environment", () => {
  test("detects CI from common environment variables", () => {
    setEnv("CI", undefined);
    setEnv("GITHUB_ACTIONS", undefined);
    expect(isCiEnvironment()).toBe(false);

    setEnv("CI", "1");
    expect(isCiEnvironment()).toBe(true);

    setEnv("CI", undefined);
    setEnv("GITHUB_ACTIONS", "true");
    expect(isCiEnvironment()).toBe(true);
  });

  test("detects test and color environment flags", () => {
    setEnv("NODE_ENV", "test");
    setEnv("NO_COLOR", "1");
    setEnv("FORCE_COLOR", "1");

    expect(getQualityNodeEnvironment()).toBe("test");
    expect(isTestEnvironment()).toBe(true);
    expect(hasNoColorEnvironment()).toBe(true);
    expect(hasForceColorEnvironment()).toBe(true);
  });

  test("only disables rules for the explicit disable flag", () => {
    setEnv("PROCLI_QUALITY_DISABLE_RULES", "true");
    expect(areQualityRulesDisabledByEnvironment()).toBe(false);

    setEnv("PROCLI_QUALITY_DISABLE_RULES", "1");
    expect(areQualityRulesDisabledByEnvironment()).toBe(true);
  });
});

