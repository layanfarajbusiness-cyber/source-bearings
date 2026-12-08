import { spawnSync } from "node:child_process";
const BYTES_PER_KIB = 1024;

export function resolveCodexCandidates(input = {}) {
  const platform = input.platform ?? process.platform;
  const env = input.env ?? process.env;
  if (env.CODEX_BIN && String(env.CODEX_BIN).trim()) {
    return [String(env.CODEX_BIN).trim()];
  }
  return platform === "win32" ? ["codex.cmd", "codex.exe", "codex"] : ["codex"];
}

export function classifyCodexFailure(result) {
  const code = result.error?.code ?? "";
  const text = `${result.error?.message ?? ""}\n${result.stderr ?? ""}\n${result.stdout ?? ""}`.toLowerCase();
  if (code === "ENOENT" || code === "EINVAL" || text.includes("not recognized") || text.includes("not found")) return "ENOENT";
  if (code === "EPERM" || text.includes("access is denied") || text.includes("permission")) return "EPERM";
  if (text.includes("auth") || text.includes("login") || text.includes("api key") || text.includes("unauthorized")) return "auth";
  return "runtime";
}

export function preflightCodex(input = {}) {
  const cwd = input.cwd ?? process.cwd();
  const platform = input.platform ?? process.platform;
  const spawn = input.spawn ?? spawnSync;
  const attempts = [];
  for (const command of resolveCodexCandidates(input)) {
    const direct = spawn(command, ["--version"], {
      cwd,
      encoding: "utf8",
      maxBuffer: BYTES_PER_KIB * BYTES_PER_KIB,
      shell: false,
    });
    const directDiagnostics = preflightDiagnostics({
      command,
      platform,
      cwd,
      result: direct,
      viaCmd: false,
    });
    attempts.push(directDiagnostics);
    if ((direct.status ?? 1) === 0) {
      return { ok: true, command, diagnostics: directDiagnostics, attempts };
    }
    const kind = classifyCodexFailure(direct);
    if (platform === "win32" && (kind === "EPERM" || kind === "ENOENT")) {
      const fallback = spawnWindowsCmd(command, ["--version"], { cwd, spawn });
      const fallbackDiagnostics = preflightDiagnostics({
        command,
        platform,
        cwd,
        result: fallback,
        viaCmd: true,
      });
      attempts.push(fallbackDiagnostics);
      if ((fallback.status ?? 1) === 0) {
        return { ok: true, command, diagnostics: fallbackDiagnostics, attempts };
      }
    }
  }
  return {
    ok: false,
    command: attempts[attempts.length - 1]?.attemptedCommand ?? resolveCodexCandidates(input)[0],
    diagnostics: attempts[attempts.length - 1] ?? {
      attemptedCommand: resolveCodexCandidates(input)[0],
      platform,
      cwd,
      exitCode: 1,
      failureKind: "runtime",
      stdoutSummary: "",
      stderrSummary: "Codex preflight did not run.",
      viaCmd: false,
    },
    attempts,
  };
}

function preflightDiagnostics({ command, platform, cwd, result, viaCmd }) {
  return {
    attemptedCommand: command,
    platform,
    cwd,
    exitCode: result.status ?? null,
    failureKind: (result.status ?? 1) === 0 ? undefined : classifyCodexFailure(result),
    stdoutSummary: summarize(result.stdout),
    stderrSummary: summarize(result.stderr || result.error?.message),
    viaCmd,
  };
}

function summarize(value) {
  return String(value ?? "").replace(/\s+/g, " ").trim().slice(0, 500);
}

export function spawnCodex(command, args, options) {
  const direct = options.spawn(command, args, {
    cwd: options.cwd,
    input: options.input,
    encoding: "utf8",
    maxBuffer: 20 * BYTES_PER_KIB * BYTES_PER_KIB,
    shell: false,
  });
  const kind = classifyCodexFailure(direct);
  if (options.platform === "win32" && (direct.status ?? 1) !== 0 && (kind === "EPERM" || kind === "ENOENT")) {
    return spawnWindowsCmd(command, args, {
      cwd: options.cwd,
      input: options.input,
      spawn: options.spawn,
      maxBuffer: 20 * BYTES_PER_KIB * BYTES_PER_KIB,
    });
  }
  return direct;
}

export function buildWindowsCmdArgs(command, args) {
  return ["/d", "/s", "/c", "call", command, ...args];
}

function spawnWindowsCmd(command, args, options) {
  return options.spawn("cmd.exe", buildWindowsCmdArgs(command, args), {
    cwd: options.cwd,
    input: options.input,
    encoding: "utf8",
    maxBuffer: options.maxBuffer ?? BYTES_PER_KIB * BYTES_PER_KIB,
    shell: false,
  });
}
