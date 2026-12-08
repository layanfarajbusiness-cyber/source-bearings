import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { beforeAll, describe, expect, test } from "vitest";

function runPublicHelp(): string {
  return execFileSync("node", ["apps/cli/dist/public-cli.js", "--help"], {
    encoding: "utf8",
    stdio: "pipe",
  });
}

describe("public CLI help", () => {
  beforeAll(() => {
    if (existsSync("apps/cli/dist/public-cli.js")) return;

    execFileSync(process.execPath, ["node_modules/typescript/bin/tsc"], {
      encoding: "utf8",
      stdio: "pipe",
    });
  }, 120_000);

  test("describes the commands and makes the data destination explicit", () => {
    const output = runPublicHelp();

    expect(output).toContain("Source Bearings CLI");
    expect(output).toContain("PROCLI_API_URL");
    expect(output).toContain("PROCLI_API_KEY");
    expect(output).toContain("Review maintainability, types, and tests.");
    expect(output).toContain("Flag security-sensitive code for review.");
    expect(output).toContain("Source and configuration files go to the API you configure.");
    expect(output).toContain("Secret files such as .env are excluded by default.");
  });

  test("does not advertise local execution in public help", () => {
    const output = runPublicHelp();

    expect(output).not.toContain("--local");
    expect(output).not.toContain("Run locally");
    expect(output).not.toContain("local mode");
  });
});
