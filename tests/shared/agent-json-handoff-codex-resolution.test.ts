import path from "node:path";
import { pathToFileURL } from "node:url";
import { describe, expect, test } from "vitest";

const runnerPath = pathToFileURL(
  path.resolve(__dirname, "../../scripts/eval/agent-json-handoff-runtime.mjs"),
).href;

async function loadRunner() {
  try {
    return await import(/* @vite-ignore */ runnerPath);
  } catch (error) {
    const detail = error instanceof Error ? error.stack || error.message : String(error);
    throw new Error(`Failed to import ${runnerPath}: ${detail}`);
  }
}

type SpawnCall = {
  command: string;
  args: string[];
};

function spawnSequence(results: Array<Record<string, unknown>>, calls: SpawnCall[]) {
  return (command: string, args: string[]) => {
    calls.push({ command, args });
    const result = results.shift() ?? { status: 1, stderr: "missing" };
    return {
      status: result.status as number | null | undefined,
      stdout: String(result.stdout ?? ""),
      stderr: String(result.stderr ?? ""),
      error: result.error as Error | undefined,
    };
  };
}

describe("agent handoff Codex command resolution", () => {
  test("missing Codex binary returns a hard ENOENT preflight failure", async () => {
    const { preflightCodex } = await loadRunner();
    const calls: SpawnCall[] = [];
    const enoent = Object.assign(new Error("not found"), { code: "ENOENT" });
    const result = preflightCodex({
      platform: "linux",
      env: {},
      cwd: "/repo",
      spawn: spawnSequence([{ status: null, error: enoent }], calls),
    });

    expect(result.ok).toBe(false);
    expect(result.diagnostics.failureKind).toBe("ENOENT");
    expect(result.diagnostics.attemptedCommand).toBe("codex");
  });

  test("Windows default resolution tries codex.cmd, codex.exe, then codex", async () => {
    const { preflightCodex } = await loadRunner();
    const calls: SpawnCall[] = [];
    const enoent = Object.assign(new Error("not found"), { code: "ENOENT" });
    const result = preflightCodex({
      platform: "win32",
      env: {},
      cwd: "C:\\repo",
      spawn: spawnSequence(Array.from({ length: 6 }, () => ({ status: null, error: enoent })), calls),
    });

    expect(result.ok).toBe(false);
    expect(calls.map((call) => call.command)).toEqual([
      "codex.cmd",
      "cmd.exe",
      "codex.exe",
      "cmd.exe",
      "codex",
      "cmd.exe",
    ]);
  });

  test("EPERM is classified as execution permission failure", async () => {
    const { classifyCodexFailure } = await loadRunner();
    const error = Object.assign(new Error("Access is denied"), { code: "EPERM" });

    expect(classifyCodexFailure({ status: null, error })).toBe("EPERM");
  });

  test("EINVAL is treated as a shim execution failure for fallback", async () => {
    const { classifyCodexFailure } = await loadRunner();
    const error = Object.assign(new Error("invalid argument"), { code: "EINVAL" });

    expect(classifyCodexFailure({ status: null, error })).toBe("ENOENT");
  });

  test("CODEX_BIN override is respected", async () => {
    const { resolveCodexCandidates } = await loadRunner();

    expect(
      resolveCodexCandidates({
        platform: "win32",
        env: { CODEX_BIN: "C:\\Tools\\codex.cmd" },
      }),
    ).toEqual(["C:\\Tools\\codex.cmd"]);
  });

  test("Windows fallback passes cmd file path as a plain argument", async () => {
    const { buildWindowsCmdArgs } = await loadRunner();
    const codexBin = "C:\\Users\\Example\\AppData\\Roaming\\npm\\codex.cmd";
    const args = buildWindowsCmdArgs(codexBin, ["--version"]);

    expect(args).toEqual(["/d", "/s", "/c", "call", codexBin, "--version"]);
    expect(args[4]).toBe(codexBin);
    expect(args[4]).not.toContain('\\"');
    expect(args[4]).not.toContain('^"');
  });

  test("Windows fallback preserves spaces in cmd file path as one argument", async () => {
    const { buildWindowsCmdArgs } = await loadRunner();
    const codexBin = "C:\\Program Files\\OpenAI Codex\\codex.cmd";

    expect(buildWindowsCmdArgs(codexBin, ["--version"])).toEqual([
      "/d",
      "/s",
      "/c",
      "call",
      codexBin,
      "--version",
    ]);
  });

  test("Windows EPERM preflight tries safe cmd.exe fallback", async () => {
    const { preflightCodex } = await loadRunner();
    const calls: SpawnCall[] = [];
    const eperm = Object.assign(new Error("Access is denied"), { code: "EPERM" });
    const codexBin = "C:\\Users\\Example\\AppData\\Roaming\\npm\\codex.cmd";
    const result = preflightCodex({
      platform: "win32",
      env: { CODEX_BIN: codexBin },
      cwd: "C:\\repo",
      spawn: spawnSequence([
        { status: null, error: eperm },
        { status: 0, stdout: "codex 1.0.0" },
      ], calls),
    });

    expect(result.ok).toBe(true);
    expect(calls[0]).toEqual({ command: codexBin, args: ["--version"] });
    expect(calls[1].command).toBe("cmd.exe");
    expect(calls[1].args).toEqual(["/d", "/s", "/c", "call", codexBin, "--version"]);
    expect(calls[1].args[4]).not.toContain('\\"');
    expect(result.diagnostics.viaCmd).toBe(true);
  });

  test("Windows EINVAL preflight tries safe cmd.exe fallback", async () => {
    const { preflightCodex } = await loadRunner();
    const calls: SpawnCall[] = [];
    const einval = Object.assign(new Error("invalid argument"), { code: "EINVAL" });
    const result = preflightCodex({
      platform: "win32",
      env: { CODEX_BIN: "C:\\Program Files\\OpenAI Codex\\codex.cmd" },
      cwd: "C:\\repo",
      spawn: spawnSequence([
        { status: null, error: einval },
        { status: 0, stdout: "codex-cli 0.142.0" },
      ], calls),
    });

    expect(result.ok).toBe(true);
    expect(calls[1]).toEqual({
      command: "cmd.exe",
      args: [
        "/d",
        "/s",
        "/c",
        "call",
        "C:\\Program Files\\OpenAI Codex\\codex.cmd",
        "--version",
      ],
    });
  });

  test("preflight success allows scenario execution", async () => {
    const { preflightCodex } = await loadRunner();
    const result = preflightCodex({
      platform: "linux",
      env: {},
      cwd: "/repo",
      spawn: spawnSequence([{ status: 0, stdout: "codex 1.0.0" }], []),
    });

    expect(result.ok).toBe(true);
    expect(result.command).toBe("codex");
  });

  test("successful Windows fallback command can be reused for scenario execution", async () => {
    const { preflightCodex, spawnCodex } = await loadRunner();
    const codexBin = "C:\\Users\\Example\\AppData\\Roaming\\npm\\codex.cmd";
    const preflightCalls: SpawnCall[] = [];
    const execCalls: SpawnCall[] = [];
    const eperm = Object.assign(new Error("Access is denied"), { code: "EPERM" });
    const preflight = preflightCodex({
      platform: "win32",
      env: { CODEX_BIN: codexBin },
      cwd: "C:\\repo",
      spawn: spawnSequence([
        { status: null, error: eperm },
        { status: 0, stdout: "codex-cli 0.142.0" },
      ], preflightCalls),
    });

    const result = spawnCodex(preflight.command, ["exec", "-C", "C:\\repo", "-"], {
      cwd: "C:\\repo",
      input: "wrapper",
      platform: "win32",
      spawn: spawnSequence([
        { status: null, error: eperm },
        { status: 0, stdout: "{\"status\":\"fixed\"}" },
      ], execCalls),
    });

    expect(preflight.ok).toBe(true);
    expect(result.status).toBe(0);
    expect(execCalls[0]).toEqual({ command: codexBin, args: ["exec", "-C", "C:\\repo", "-"] });
    expect(execCalls[1]).toEqual({
      command: "cmd.exe",
      args: ["/d", "/s", "/c", "call", codexBin, "exec", "-C", "C:\\repo", "-"],
    });
  });
});
