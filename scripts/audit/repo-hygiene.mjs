import { existsSync, readFileSync } from "node:fs";
import { execSync } from "node:child_process";

const failures = [];

function fail(message) {
  failures.push(message);
}

function readJson(path) {
  return JSON.parse(readFileSync(path, "utf8"));
}

// 1) node_modules must never be tracked
const trackedNodeModules = execSync("git ls-files node_modules", {
  encoding: "utf8",
}).trim();

if (trackedNodeModules.length > 0) {
  fail("node_modules is tracked by git. Remove it from git and keep it ignored.");
}

// 2) .gitignore must ignore node_modules
const gitignore = existsSync(".gitignore")
  ? readFileSync(".gitignore", "utf8").replace(/\r\n?/g, "\n")
  : "";

if (!/(^|\n)node_modules\/?(\n|$)/u.test(gitignore)) {
  fail(".gitignore must contain node_modules.");
}

// 3) tsconfig must not reference stale Jest types
const tsconfig = readJson("tsconfig.json");
const types = tsconfig.compilerOptions?.types ?? [];

if (types.includes("jest")) {
  fail("tsconfig.json still references jest types. This project uses vitest.");
}

// 4) If test script uses vitest, package.json must include vitest
const packageJson = readJson("package.json");
const testScript = packageJson.scripts?.test ?? "";
const allDeps = {
  ...(packageJson.dependencies ?? {}),
  ...(packageJson.devDependencies ?? {}),
};

if (testScript.includes("vitest") && !("vitest" in allDeps)) {
  fail("package.json test script uses vitest, but vitest is not installed.");
}

if (failures.length > 0) {
  console.error("Repository hygiene audit failed:\n");
  for (const failure of failures) {
    console.error(`- ${failure}`);
  }
  process.exit(1);
}

console.log("Repository hygiene audit passed.");
