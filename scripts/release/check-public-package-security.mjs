import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, readFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { npmArgs, npmCommand } from "../shared/npm-command.mjs";

function fail(message) {
  console.error(`\n❌ ${message}\n`);
  process.exit(1);
}

function pass(message) {
  console.log(`✅ ${message}`);
}

// The publishable package moved from the repo root into apps/cli when the
// repository became a pnpm monorepo (see docs/ARCHITECTURE.md). Everything
// below runs against that package, not the workspace root.
const cliPackageDir = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "apps", "cli");

function run(command, args, options = {}) {
  return execFileSync(command, args, {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
    cwd: cliPackageDir,
    ...options,
  });
}

console.log("=== PROCLI PUBLIC PACKAGE SECURITY CHECK ===");

const packageJson = JSON.parse(readFileSync(join(cliPackageDir, "package.json"), "utf8"));

const publicBin =
  typeof packageJson.bin === "string"
    ? packageJson.bin
    : packageJson.bin?.procli;

if (publicBin !== "dist/public-cli.js") {
  fail(`Public npm bin must point to dist/public-cli.js, got: ${publicBin}`);
}

pass("public npm bin points to dist/public-cli.js.");

// The audit and quality engines now live in their own private workspace
// packages (@procli/audit, @procli/quality) that apps/cli depends on but does
// not bundle — `npm pack` here only ever sees apps/cli's own files. These
// patterns stay as defense in depth in case that ever changes.
const dangerousPackageFiles = [
  /^package\/src\/audit\//,
  /^package\/src\/quality\//,
  /^package\/src\/init\//,
  /^package\/src\/plan\//,
  /^package\/server\//,
  /^package\/tests\//,
  /^package\/quality-evaluation\//,
  /^package\/dist\/audit\//,
  /^package\/dist\/quality\//,
  /^package\/dist\/init\//,
  /^package\/dist\/plan\//,
  /^package\/dist\/server\//,
  /^package\/dist\/cli\.js$/,
  /^package\/.*\.env$/,
  /^package\/.*\.pem$/,
  /^package\/.*\.key$/,
  /^package\/.*\.crt$/,
  /^package\/.*\.p12$/,
  /^package\/.*\.pfx$/,
  /^package\/.*\.sqlite$/,
  /^package\/.*\.sqlite3$/,
  /^package\/.*\.db$/,
];

const dangerousPublicStrings = [
  "@procli/audit",
  "@procli/quality",
  "src/audit",
  "src/quality",
  "dist/audit",
  "dist/quality",
  "runAuditCommand(",
  "runQualityCommand(",
  "--local",
];

console.log("Building package before security check...");
run(npmCommand(), npmArgs(["run", "build"]), { stdio: "inherit" });

console.log("Inspecting npm pack contents...");
const dryRunJson = run(npmCommand(), npmArgs(["pack", "--dry-run", "--json"]));
const packInfo = JSON.parse(dryRunJson)[0];

if (!packInfo || !Array.isArray(packInfo.files)) {
  fail("Could not read npm pack file list.");
}

const packedFiles = packInfo.files.map((file) => file.path);
const packagePaths = packedFiles.map((file) => `package/${file}`);

for (const file of packagePaths) {
  for (const pattern of dangerousPackageFiles) {
    if (pattern.test(file)) {
      fail(`Private implementation file would be published: ${file}`);
    }
  }
}

pass("npm package does not include private audit/quality/server paths.");

const tempDir = mkdtempSync(join(tmpdir(), "procli-pack-security-"));

try {
  const packOutput = run(npmCommand(), npmArgs(["pack", "--json"]));
  const packedName = JSON.parse(packOutput)[0]?.filename;

  // `npm pack` runs with cwd set to the CLI package, so the tarball lands
  // there — not in the working directory this script was invoked from. Every
  // path that touches it has to be resolved against the same directory, or the
  // check reports a missing tarball for a pack that actually succeeded.
  const tarball = packedName ? join(cliPackageDir, packedName) : undefined;

  if (!tarball || !existsSync(tarball)) {
    fail("npm pack did not produce a tarball.");
  }

  run("tar", ["-xzf", tarball, "-C", tempDir]);

  const publicEntrypoints = ["package/dist/public-cli.js"]
    .map((file) => join(tempDir, file))
    .filter((file) => existsSync(file));

  if (publicEntrypoints.length === 0) {
    fail("No public dist entrypoints found in packed package.");
  }

  for (const entrypoint of publicEntrypoints) {
    const content = readFileSync(entrypoint, "utf8");

    for (const dangerous of dangerousPublicStrings) {
      if (content.includes(dangerous)) {
        fail(`Public entrypoint leaks or references private/local logic: ${dangerous} in ${entrypoint}`);
      }
    }
  }

  pass("public entrypoints do not reference private/local engine logic.");

  const binValue = packageJson.bin;
  const binPaths =
    typeof binValue === "string"
      ? [binValue]
      : binValue && typeof binValue === "object"
        ? Object.values(binValue)
        : [];

  if (binPaths.length === 0) {
    fail("package.json has no bin entry for the public CLI.");
  }

  for (const binPath of binPaths) {
    const packedBinPath = join(tempDir, "package", binPath);

    if (!existsSync(packedBinPath)) {
      fail(`package.json bin points to missing file in package: ${binPath}`);
    }
  }

  pass("package.json bin entry exists in packed package.");

  rmSync(tarball, { force: true });
} finally {
  rmSync(tempDir, { recursive: true, force: true });
}

console.log("\n✅ Public package security check passed.\n");
