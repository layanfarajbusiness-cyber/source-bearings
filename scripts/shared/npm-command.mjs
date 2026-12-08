export function npmCommand(platform = process.platform) {
  return platform === "win32" ? "cmd.exe" : "npm";
}

export function npmArgs(args = [], platform = process.platform) {
  return platform === "win32"
    ? ["/d", "/s", "/c", "call", "npm.cmd", ...args]
    : args;
}
