import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { describe, expect, test, vi } from "vitest";

import { runCloudAnalysis } from "@procli/api-client/cloud/client";
import type { ProcliAnalysisRequest } from "@procli/shared/types/analysis";

function request(command: "audit" | "quality"): ProcliAnalysisRequest {
  return {
    command,
    cliVersion: "0.1.0",
    payloadVersion: "1",
    project: {
      files: [],
    },
    options: {},
  };
}

describe("cloud user-facing messages", () => {
  test("explains how to connect Source Bearings API when API key is missing", async () => {
    delete process.env.PROCLI_API_KEY;
    process.env.PROCLI_CONFIG_PATH = join(mkdtempSync(join(tmpdir(), "procli-test-")), "config.json");

    await expect(runCloudAnalysis(request("quality"))).rejects.toThrow(
      "Source Bearings API is not connected yet.",
    );

    await expect(runCloudAnalysis(request("quality"))).rejects.toThrow(
      "10 cloud scans per day",
    );
  });

  test("requires an explicitly configured origin before sending source", async () => {
    const fetchImpl = vi.fn<typeof fetch>();
    vi.stubEnv("PROCLI_API_KEY", "synthetic-test-key");
    try {
      vi.stubEnv("PROCLI_API_URL", "");
      await expect(runCloudAnalysis(request("quality"), { fetchImpl })).rejects.toThrow("Set PROCLI_API_URL");
      for (const origin of ["http://api.example.test", "https://api.example.test/path"]) {
        vi.stubEnv("PROCLI_API_URL", origin);
        await expect(runCloudAnalysis(request("quality"), { fetchImpl })).rejects.toThrow("HTTPS origin");
      }
      expect(fetchImpl).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllEnvs();
    }
  });

  test("uses a saved key only at the API origin it was saved for", async () => {
    const directory = mkdtempSync(join(tmpdir(), "procli-test-"));
    const configPath = join(directory, "config.json");
    const apiKey = "synthetic-saved-key";
    const apiUrl = "https://api.example.test";
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(
      Response.json({ summary: { risk: "low", findingsCount: 0 } }),
    );

    vi.stubEnv("PROCLI_CONFIG_PATH", configPath);
    vi.stubEnv("PROCLI_API_KEY", undefined);
    vi.stubEnv("PROCLI_API_URL", apiUrl);
    try {
      writeFileSync(configPath, JSON.stringify({ apiKey }));
      await expect(runCloudAnalysis(request("quality"), { fetchImpl })).rejects.toThrow("not connected");

      writeFileSync(configPath, JSON.stringify({ apiKey, apiUrl }));
      vi.stubEnv("PROCLI_API_URL", "https://other.example.test");
      await expect(runCloudAnalysis(request("quality"), { fetchImpl })).rejects.toThrow("not connected");
      expect(fetchImpl).not.toHaveBeenCalled();

      vi.stubEnv("PROCLI_API_URL", "https://API.example.test:443/");
      await runCloudAnalysis(request("quality"), { fetchImpl });

      expect(fetchImpl).toHaveBeenCalledOnce();
      expect(fetchImpl).toHaveBeenCalledWith(
        apiUrl + "/v1/quality",
        expect.objectContaining({ headers: expect.objectContaining({ authorization: `Bearer ${apiKey}` }) }),
      );
    } finally {
      vi.unstubAllEnvs();
      rmSync(directory, { recursive: true, force: true });
    }
  });

  test("formats daily limit errors in human language", async () => {
    process.env.PROCLI_API_KEY = "procli_beta_sk_test";
    process.env.PROCLI_API_URL = "http://127.0.0.1:1";

    const originalFetch = globalThis.fetch;

    globalThis.fetch = (async () =>
      new Response(
        JSON.stringify({
          error: {
            message: "daily quality limit reached. Limit: 10.",
            statusCode: 429,
          },
        }),
        {
          status: 429,
          headers: {
            "content-type": "application/json",
          },
        },
      )) as typeof fetch;

    try {
      await expect(runCloudAnalysis(request("quality"))).rejects.toThrow(
        "You reached today’s Source Bearings API beta limit for quality scans.",
      );

      await expect(runCloudAnalysis(request("quality"))).rejects.toThrow(
        "10 cloud scans per day",
      );
    } finally {
      globalThis.fetch = originalFetch;
      delete process.env.PROCLI_API_KEY;
    process.env.PROCLI_CONFIG_PATH = join(mkdtempSync(join(tmpdir(), "procli-test-")), "config.json");
      delete process.env.PROCLI_API_URL;
    }
  });

  test("does not mislabel a transient 429 as the daily beta quota", async () => {
    process.env.PROCLI_API_KEY = "procli_beta_sk_test";
    process.env.PROCLI_API_URL = "http://127.0.0.1:1";

    const rateLimited = async () =>
      new Response(
        JSON.stringify({
          error: { message: "Too Many Requests", statusCode: 429 },
        }),
        { status: 429, headers: { "content-type": "application/json" } },
      );

    try {
      await expect(
        runCloudAnalysis(request("quality"), {
          maxAttempts: 1,
          fetchImpl: rateLimited as typeof fetch,
        }),
      ).rejects.toThrow("temporarily rate limiting");

      await expect(
        runCloudAnalysis(request("quality"), {
          maxAttempts: 1,
          fetchImpl: rateLimited as typeof fetch,
        }),
      ).rejects.toThrow("not your daily or monthly beta quota");
    } finally {
      delete process.env.PROCLI_API_KEY;
      process.env.PROCLI_CONFIG_PATH = join(
        mkdtempSync(join(tmpdir(), "procli-test-")),
        "config.json",
      );
      delete process.env.PROCLI_API_URL;
    }
  });

  test("retries transient server errors before succeeding", async () => {
    process.env.PROCLI_API_KEY = "procli_beta_sk_test";
    process.env.PROCLI_API_URL = "http://127.0.0.1:1";

    let calls = 0;
    const flaky = async () => {
      calls += 1;
      if (calls < 3) {
        return new Response(JSON.stringify({ error: { message: "boom" } }), {
          status: 503,
          headers: { "content-type": "application/json" },
        });
      }
      return new Response(
        JSON.stringify({ summary: { risk: "low", findingsCount: 0 } }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    };

    const sleeps: number[] = [];

    try {
      const result = await runCloudAnalysis(request("quality"), {
        maxAttempts: 3,
        baseBackoffMs: 1,
        sleep: async (ms) => {
          sleeps.push(ms);
        },
        fetchImpl: flaky as typeof fetch,
      });

      expect(calls).toBe(3);
      expect(sleeps).toHaveLength(2);
      expect(result.summary.risk).toBe("low");
    } finally {
      delete process.env.PROCLI_API_KEY;
      process.env.PROCLI_CONFIG_PATH = join(
        mkdtempSync(join(tmpdir(), "procli-test-")),
        "config.json",
      );
      delete process.env.PROCLI_API_URL;
    }
  });

  test("does not retry an exhausted daily quota", async () => {
    process.env.PROCLI_API_KEY = "procli_beta_sk_test";
    process.env.PROCLI_API_URL = "http://127.0.0.1:1";

    let calls = 0;
    const quota = async () => {
      calls += 1;
      return new Response(
        JSON.stringify({
          error: {
            message: "daily quality limit reached. Limit: 10.",
            statusCode: 429,
          },
        }),
        { status: 429, headers: { "content-type": "application/json" } },
      );
    };

    try {
      await expect(
        runCloudAnalysis(request("quality"), {
          maxAttempts: 3,
          baseBackoffMs: 1,
          sleep: async () => undefined,
          fetchImpl: quota as typeof fetch,
        }),
      ).rejects.toThrow("You reached today’s Source Bearings API beta limit");

      expect(calls).toBe(1);
    } finally {
      delete process.env.PROCLI_API_KEY;
      process.env.PROCLI_CONFIG_PATH = join(
        mkdtempSync(join(tmpdir(), "procli-test-")),
        "config.json",
      );
      delete process.env.PROCLI_API_URL;
    }
  });

  test("formats monthly limit errors in human language", async () => {
    process.env.PROCLI_API_KEY = "procli_beta_sk_test";
    process.env.PROCLI_API_URL = "http://127.0.0.1:1";

    const originalFetch = globalThis.fetch;

    globalThis.fetch = (async () =>
      new Response(
        JSON.stringify({
          error: {
            message: "monthly audit limit reached. Limit: 200.",
            statusCode: 429,
          },
        }),
        {
          status: 429,
          headers: {
            "content-type": "application/json",
          },
        },
      )) as typeof fetch;

    try {
      await expect(runCloudAnalysis(request("audit"))).rejects.toThrow(
        "You reached this month’s Source Bearings API beta limit for audit scans.",
      );

      await expect(runCloudAnalysis(request("audit"))).rejects.toThrow(
        "200 cloud scans per month",
      );
    } finally {
      globalThis.fetch = originalFetch;
      delete process.env.PROCLI_API_KEY;
    process.env.PROCLI_CONFIG_PATH = join(mkdtempSync(join(tmpdir(), "procli-test-")), "config.json");
      delete process.env.PROCLI_API_URL;
    }
  });
});
