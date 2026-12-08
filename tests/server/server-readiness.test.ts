import { afterEach, describe, expect, test } from "vitest";

import {
  assertServerReady,
  checkServerReadiness,
} from "../../apps/api/src/bootstrap/env/readiness";

const ENV_KEYS = [
  "PROCLI_KEY_PEPPER",
  "PROCLI_DAILY_LIMIT",
  "PROCLI_MONTHLY_LIMIT",
  "PROCLI_MAX_PAYLOAD_MB",
  "PROCLI_SERVER_PORT",
  "GITHUB_APP_SLUG",
  "GITHUB_APP_ID",
  "GITHUB_APP_PRIVATE_KEY",
  "GITHUB_APP_PRIVATE_KEY_BASE64",
] as const;

function clearReadinessEnv(): void {
  for (const key of ENV_KEYS) {
    delete process.env[key];
  }
}

function setValidReadinessEnv(): void {
  process.env.PROCLI_KEY_PEPPER = "x".repeat(32);
  process.env.PROCLI_DAILY_LIMIT = "10";
  process.env.PROCLI_MONTHLY_LIMIT = "200";
  process.env.PROCLI_MAX_PAYLOAD_MB = "1";
}

describe("server environment readiness", () => {
  afterEach(() => {
    clearReadinessEnv();
  });

  test("fails when required deployment variables are missing", () => {
    clearReadinessEnv();

    const result = checkServerReadiness();

    expect(result.ok).toBe(false);
    expect(result.issues.map((issue) => issue.variable)).toEqual(
      expect.arrayContaining([
        "PROCLI_KEY_PEPPER",
        "PROCLI_DAILY_LIMIT",
        "PROCLI_MONTHLY_LIMIT",
        "PROCLI_MAX_PAYLOAD_MB",
      ]),
    );
  });

  test("passes when required variables are valid", () => {
    clearReadinessEnv();
    setValidReadinessEnv();

    expect(checkServerReadiness()).toEqual({
      ok: true,
      issues: [],
    });
  });

  test("rejects weak or invalid values", () => {
    clearReadinessEnv();

    process.env.PROCLI_KEY_PEPPER = "short";
    process.env.PROCLI_DAILY_LIMIT = "0";
    process.env.PROCLI_MONTHLY_LIMIT = "abc";
    process.env.PROCLI_MAX_PAYLOAD_MB = "-1";
    process.env.PROCLI_SERVER_PORT = "nope";

    const result = checkServerReadiness();

    expect(result.ok).toBe(false);
    expect(result.issues.map((issue) => issue.variable)).toEqual([
      "PROCLI_KEY_PEPPER",
      "PROCLI_DAILY_LIMIT",
      "PROCLI_MONTHLY_LIMIT",
      "PROCLI_MAX_PAYLOAD_MB",
      "PROCLI_SERVER_PORT",
    ]);
  });

  test("assertServerReady throws a readable deployment error", () => {
    clearReadinessEnv();

    expect(() => assertServerReady()).toThrow(
      "Server is not ready for deployment",
    );
  });
});

describe("github app readiness", () => {
  afterEach(() => {
    clearReadinessEnv();
  });

  test("no GitHub App at all is a supported deployment", () => {
    clearReadinessEnv();
    setValidReadinessEnv();

    expect(checkServerReadiness().ok).toBe(true);
  });

  test("a partly configured app is refused, because it fails after the user reaches GitHub", () => {
    clearReadinessEnv();
    setValidReadinessEnv();
    process.env.GITHUB_APP_SLUG = "procli";

    const result = checkServerReadiness();

    expect(result.ok).toBe(false);
    expect(result.issues.map((issue) => issue.variable)).toEqual(
      expect.arrayContaining(["GITHUB_APP_ID", "GITHUB_APP_PRIVATE_KEY"]),
    );
  });

  test("a base64 private key satisfies the key requirement", () => {
    clearReadinessEnv();
    setValidReadinessEnv();
    process.env.GITHUB_APP_SLUG = "procli";
    process.env.GITHUB_APP_ID = "12345";
    process.env.GITHUB_APP_PRIVATE_KEY_BASE64 = "cHJpdmF0ZQ==";

    expect(checkServerReadiness().ok).toBe(true);
  });

  test("a non-numeric app id is rejected", () => {
    clearReadinessEnv();
    setValidReadinessEnv();
    process.env.GITHUB_APP_SLUG = "procli";
    process.env.GITHUB_APP_ID = "Iv1.abc";
    process.env.GITHUB_APP_PRIVATE_KEY = "private";

    expect(checkServerReadiness().issues.map((issue) => issue.variable)).toContain(
      "GITHUB_APP_ID",
    );
  });
});
