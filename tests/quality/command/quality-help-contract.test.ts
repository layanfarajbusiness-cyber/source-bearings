import { spawnSync } from "node:child_process";
import { describe, expect, it } from "vitest";

function runCli(args: string[]) {
  return spawnSync("node", ["apps/cli/dist/cli.js", ...args], {
    cwd: process.cwd(),
    encoding: "utf8",
    maxBuffer: 10 * 1024 * 1024,
    env: {
      ...process.env,
      NO_COLOR: "1",
      FORCE_COLOR: "0",
    },
  });
}

describe("quality CLI help contract", () => {
  it("prints help without running a quality scan", () => {
    const result = runCli(["quality", "--help"]);

    expect(result.error).toBeUndefined();
    expect(result.status).toBe(0);

    const output = `${result.stdout}\n${result.stderr}`;

    expect(output).toContain("Usage: procli quality [options]");
    expect(output).toContain("Default behavior:");
    expect(output).toContain("action-first terminal report");
    expect(output).toContain("root cause");
    expect(output).toContain("--path <path>");
    expect(output).toContain("--json");
    expect(output).toContain("--include-raw");
    expect(output).toContain("--details");
    expect(output).toContain("--ci");
    expect(output).toContain("--min-score <score>");
    expect(output).toContain("--fail-on <level>");
    expect(output).toContain("Categories:");
    expect(output).toContain("typescript");
    expect(output).toContain("testing");
    expect(output).toContain("performance");
    expect(output).toContain("JSON output model:");
    expect(output).toContain("summary");
    expect(output).toContain("topRecommendations");
    expect(output).toContain("healthAreas");
    expect(output).toContain("groups");
    expect(output).toContain("rawFindings");
    expect(output).toContain("Examples:");
    expect(output).toContain(
      "procli quality --ci --min-score 80 --fail-on warning",
    );
    expect(output).toContain("Exit behavior:");
    expect(output).toContain(
      "By default, findings are reported without failing the command.",
    );
    expect(output).toContain(
      "Use --min-score or --fail-on to enforce a non-zero CI exit status.",
    );
    expect(output).toContain("Boundary:");
    expect(output).toContain("procli audit");
    expect(output).toContain("--json");
    expect(output).toContain("--include-raw");

    // Help must not perform scan work.
    expect(output).not.toContain("PROCLI QUALITY REPORT");
    expect(output).not.toContain("Quality signals:");
    expect(output).not.toContain("Files scanned:");
    expect(output).not.toContain("Project health areas");
    expect(output).not.toContain("Start here");
  });

  it("does not route help-like direct handler calls into scan execution", async () => {
    const { handleQualityCommand } =
      await import("@procli/analysis/commands/quality.command");

    await expect(handleQualityCommand("--help", {})).resolves.toBe(0);
    await expect(handleQualityCommand("-h", {})).resolves.toBe(0);
    await expect(handleQualityCommand(undefined, { help: true })).resolves.toBe(
      0,
    );
  });
});
