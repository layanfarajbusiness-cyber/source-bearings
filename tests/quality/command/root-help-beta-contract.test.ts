import { spawnSync } from "node:child_process";
import { describe, expect, it } from "vitest";

describe("root CLI beta help contract", () => {
  it("shows only the beta-facing commands in root help", () => {
    const result = spawnSync("node", ["apps/cli/dist/cli.js", "--help"], {
      cwd: process.cwd(),
      encoding: "utf8",
    });

    expect(result.error).toBeUndefined();
    expect(result.status).toBe(0);

    const output = `${result.stdout}\n${result.stderr}`;

    expect(output).toContain("Source Bearings helps you build healthy projects.");
    expect(output).toContain("quality");
    expect(output).toContain("audit");

    expect(output).not.toMatch(/^\s+init\s+/m);
    expect(output).not.toMatch(/^\s+plan\s+/m);

    expect(output).toContain("code health");
    expect(output).toContain("project organization");
    expect(output).toContain("fix the right things first");

    expect(output).not.toContain("vibe coders");
    expect(output).not.toContain("Plan first. Create structure second.");
    expect(output).not.toContain("risky code before it reaches production");
  });
});
