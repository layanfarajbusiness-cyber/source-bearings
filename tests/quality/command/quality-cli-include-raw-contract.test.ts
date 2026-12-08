import { spawnSync } from "node:child_process";
import { describe, expect, it } from "vitest";

function runQualityJson(label: string, args: string[]) {
  const result = spawnSync("node", ["apps/cli/dist/cli.js", "quality", ...args], {
    cwd: process.cwd(),
    encoding: "utf8",
    maxBuffer: 50 * 1024 * 1024,
    env: {
      ...process.env,
      NO_COLOR: "1",
      FORCE_COLOR: "0",
    },
  });

  if (result.error) {
    throw result.error;
  }

  if (result.status !== 0) {
    throw new Error(
      [
        `Command failed with exit code ${result.status}`,
        "STDOUT:",
        result.stdout,
        "STDERR:",
        result.stderr,
      ].join("\n"),
    );
  }

  try {
    return JSON.parse(result.stdout);
  } catch (error) {
    const debugPath = `quality-evaluation/cli-json-parse-failure-output-${label}.json`;
    require("node:fs").mkdirSync("quality-evaluation", { recursive: true });
    require("node:fs").writeFileSync(debugPath, result.stdout);
    throw new Error(
      `CLI JSON output was not parseable. Debug output written to ${debugPath}. ${
        error instanceof Error ? error.message : String(error)
      }`,
    );
  }
}


describe("quality CLI include raw contract", () => {
  it("keeps JSON grouped-first by default and exposes raw findings only with --include-raw", () => {
    const defaultReport = runQualityJson("default", [
      "--path",
      "tests/fixtures/messy-next-app",
      "--json",
    ]);

    const rawReport = runQualityJson("include-raw", [
      "--path",
      "tests/fixtures/messy-next-app",
      "--json",
      "--include-raw",
    ]);

    expect(defaultReport.summary.totalFindings).toBeGreaterThan(0);
    expect(defaultReport.topRecommendations.length).toBeGreaterThan(0);
    expect(defaultReport.healthAreas.length).toBeGreaterThan(0);
    expect(defaultReport.groups.length).toBeGreaterThan(0);
    expect(defaultReport.rawFindings).toBeUndefined();
    expect(defaultReport.findings).toBeUndefined();

    expect(Array.isArray(defaultReport.topRecommendations)).toBe(true);
    expect(Array.isArray(defaultReport.healthAreas)).toBe(true);
    expect(Array.isArray(defaultReport.groups)).toBe(true);

    expect(defaultReport.topRecommendations.length).toBeGreaterThan(0);
    expect(defaultReport.healthAreas.length).toBeGreaterThan(0);
    expect(defaultReport.groups.length).toBeGreaterThan(0);

    expect(rawReport.summary.totalFindings).toBeGreaterThan(0);
    expect({
      rawFindingsLength: rawReport.rawFindings?.length ?? 0,
      totalFindings: rawReport.summary.totalFindings,
      groupsLength: rawReport.groups?.length ?? 0,
      topRecommendationsLength: rawReport.topRecommendations?.length ?? 0,
    }).toEqual({
      rawFindingsLength: rawReport.summary.totalFindings,
      totalFindings: rawReport.summary.totalFindings,
      groupsLength: rawReport.groups.length,
      topRecommendationsLength: rawReport.topRecommendations.length,
    });
    expect(rawReport.groups.length).toBeGreaterThan(0);
    expect(rawReport.topRecommendations.length).toBeGreaterThan(0);
  }, 60_000);
});
