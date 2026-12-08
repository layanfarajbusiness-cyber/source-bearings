import path from "node:path";
import { pathToFileURL } from "node:url";
import { describe, expect, test } from "vitest";

const modulePath = pathToFileURL(
  path.resolve(__dirname, "../../scripts/quality/beta-readiness-gate-core.mjs"),
).href;

async function loadBetaGateModule() {
  return import(/* @vite-ignore */ modulePath);
}

describe("beta readiness gate timeout policy", () => {
  test("uses a realistic build timeout by default while keeping smoke checks short", async () => {
    const { resolveBetaGateTimeouts } = await loadBetaGateModule();

    const timeouts = resolveBetaGateTimeouts({});

    expect(timeouts.build).toBeGreaterThan(60_000);
    expect(timeouts.build).toBe(180_000);
    expect(timeouts.typecheck).toBe(90_000);
    expect(timeouts.smoke).toBe(15_000);
    expect(timeouts.pack).toBe(30_000);
  });

  test("allows build timeout to be configured without disabling timeout failures", async () => {
    const { resolveBetaGateTimeouts } = await loadBetaGateModule();

    const timeouts = resolveBetaGateTimeouts({
      PROCLI_BETA_GATE_BUILD_TIMEOUT_MS: "240000",
      PROCLI_BETA_GATE_TYPECHECK_TIMEOUT_MS: "120000",
      PROCLI_BETA_GATE_SMOKE_TIMEOUT_MS: "20000",
      PROCLI_BETA_GATE_PACK_TIMEOUT_MS: "45000",
    });

    expect(timeouts).toEqual({
      build: 240_000,
      typecheck: 120_000,
      smoke: 20_000,
      pack: 45_000,
    });
  });

  test("falls back to safe defaults for invalid timeout overrides", async () => {
    const { resolveBetaGateTimeouts } = await loadBetaGateModule();

    const timeouts = resolveBetaGateTimeouts({
      PROCLI_BETA_GATE_BUILD_TIMEOUT_MS: "0",
      PROCLI_BETA_GATE_TYPECHECK_TIMEOUT_MS: "-1",
      PROCLI_BETA_GATE_SMOKE_TIMEOUT_MS: "forever",
      PROCLI_BETA_GATE_PACK_TIMEOUT_MS: "",
    });

    expect(timeouts).toEqual({
      build: 180_000,
      typecheck: 90_000,
      smoke: 15_000,
      pack: 30_000,
    });
  });

  test("propagates timeout failures instead of treating them as success", async () => {
    const { BetaGateCommandError, runCommandStep } = await loadBetaGateModule();
    const timeoutError = Object.assign(new Error("timed out"), {
      killed: true,
      signal: "SIGTERM",
    });

    expect(() =>
      runCommandStep(
        "build",
        "npm",
        ["run", "build"],
        { timeoutMs: 123_000 },
        {
          execFileSync: () => {
            throw timeoutError;
          },
          log: () => undefined,
          now: createClock([1000, 124000]),
        },
      ),
    ).toThrow(BetaGateCommandError);

    try {
      runCommandStep(
        "build",
        "npm",
        ["run", "build"],
        { timeoutMs: 123_000 },
        {
          execFileSync: () => {
            throw timeoutError;
          },
          log: () => undefined,
          now: createClock([1000, 124000]),
        },
      );
    } catch (error) {
      expect(error).toBeInstanceOf(BetaGateCommandError);
      expect(error).toMatchObject({
        label: "build",
        timeoutMs: 123_000,
        durationMs: 123_000,
      });
    }
  });
});

function createClock(values: number[]): () => number {
  let index = 0;

  return () => values[Math.min(index++, values.length - 1)];
}
