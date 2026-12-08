import path from "node:path";
import { pathToFileURL } from "node:url";
import { describe, expect, test } from "vitest";

const modulePath = pathToFileURL(
  path.resolve(__dirname, "../../scripts/shared/npm-command.mjs"),
).href;

async function loadNpmCommandModule() {
  return import(/* @vite-ignore */ modulePath);
}

describe("npm command resolution for release scripts", () => {
  test("uses the Windows npm cmd shim when running on Windows", async () => {
    const { npmArgs, npmCommand } = await loadNpmCommandModule();

    expect(npmCommand("win32")).toBe("cmd.exe");
    expect(npmArgs(["pack", "--dry-run"], "win32")).toEqual([
      "/d",
      "/s",
      "/c",
      "call",
      "npm.cmd",
      "pack",
      "--dry-run",
    ]);
  });

  test("uses npm directly on non-Windows platforms", async () => {
    const { npmArgs, npmCommand } = await loadNpmCommandModule();

    expect(npmCommand("linux")).toBe("npm");
    expect(npmCommand("darwin")).toBe("npm");
    expect(npmArgs(["run", "build"], "linux")).toEqual(["run", "build"]);
    expect(npmArgs(["run", "build"], "darwin")).toEqual(["run", "build"]);
  });

  test("builds cross-platform npm run arguments for release gates", async () => {
    const { npmArgs } = await loadNpmCommandModule();

    expect(npmArgs(["run", "quality:beta-gate"], "win32")).toEqual([
      "/d",
      "/s",
      "/c",
      "call",
      "npm.cmd",
      "run",
      "quality:beta-gate",
    ]);
    expect(npmArgs(["run", "quality:beta-gate"], "linux")).toEqual([
      "run",
      "quality:beta-gate",
    ]);
  });
});
