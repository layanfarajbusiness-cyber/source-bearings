import { spawnSync } from "node:child_process";
import { describe, expect, it } from "vitest";

function runHelp(args: string[]) {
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

describe("public CLI help guidance contract", () => {
  it("keeps root help focused on the public commands", () => {
    const result = runHelp(["--help"]);
    const output = `${result.stdout}\n${result.stderr}`;

    expect(result.error).toBeUndefined();
    expect(result.status).toBe(0);

    expect(output).toContain("Usage: procli <command> [options]");
    expect(output).toContain("quality");
    expect(output).toContain("audit");
    expect(output).toContain("Examples:");
    expect(output).toContain("Command help:");

    expect(output).not.toContain("PROCLI QUALITY REPORT");
    expect(output).not.toContain("PROCLI AUDIT REPORT");
  });

  it("explains audit behavior, scope, examples, and limitations", () => {
    const result = runHelp(["audit", "--help"]);
    const output = `${result.stdout}\n${result.stderr}`;

    expect(result.error).toBeUndefined();
    expect(result.status).toBe(0);

    expect(output).toContain("Usage: procli audit [options]");
    expect(output).toContain("Default behavior:");
    expect(output).toContain("What audit checks:");
    expect(output).toContain("Examples:");
    expect(output).toContain("Automation and exit behavior:");
    expect(output).toContain("procli audit --path ./my-app --json");
    expect(output).toContain("does not execute penetration testing");
    expect(output).toContain("does not prove");

    expect(output).not.toContain("PROCLI AUDIT REPORT");
    expect(output).not.toContain("launch-blocking finding(s).");
  }, 15000);

  it("explains quality examples and optional CI failure behavior", () => {
    const result = runHelp(["quality", "--help"]);
    const output = `${result.stdout}\n${result.stderr}`;

    expect(result.error).toBeUndefined();
    expect(result.status).toBe(0);

    expect(output).toContain("Usage: procli quality [options]");
    expect(output).toContain("Default behavior:");
    expect(output).toContain("Examples:");
    expect(output).toContain("Exit behavior:");
    expect(output).toContain(
      "By default, findings are reported without failing the command",
    );
    expect(output).toContain("--min-score");
    expect(output).toContain("--fail-on");
    expect(output).toContain("Boundary:");

    expect(output).not.toContain("PROCLI QUALITY REPORT");
    expect(output).not.toContain("Files scanned:");
  });
});
