import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { describe, expect, test } from "vitest";

const repoRoot = path.resolve(__dirname, "../..");

describe("agent JSON handoff deterministic gates", () => {
  test("real CLI-generated reports pass deterministic handoff readiness gates", () => {
    const result = spawnSync(
      "node",
      ["scripts/eval/agent-json-handoff.mjs", "--deterministic-only"],
      {
        cwd: repoRoot,
        encoding: "utf8",
        maxBuffer: 20 * 1024 * 1024,
      },
    );

    expect(result.status, result.stderr || result.stdout).toBe(0);
    const summary = JSON.parse(
      fs.readFileSync(path.join(repoRoot, ".agent-json-handoff-result.json"), "utf8"),
    );

    expect(summary.passed).toBe(true);
    expect(summary.scenarios).toHaveLength(3);
    expect(summary.scenarios.every((scenario: { deterministicOnly?: boolean }) => scenario.deterministicOnly === true)).toBe(true);
    for (const scenario of summary.scenarios) {
      expect(scenario.estimatedReportTokens).toBeGreaterThan(0);
    }
  }, 120_000);
});
