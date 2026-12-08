import { execFileSync } from "node:child_process";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { npmArgs, npmCommand } from "../shared/npm-command.mjs";

// The publishable package is apps/cli (see docs/ARCHITECTURE.md); the
// workspace root is private and has nothing to pack.
const cliPackageDir = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "apps", "cli");

const output = execFileSync(npmCommand(), npmArgs(["pack", "--dry-run"]), {
  encoding: "utf8",
  cwd: cliPackageDir,
});

const forbidden = [
  "tests/",
  "src/",
  "node_modules/",
  ".git/",
  "coverage/",
  ".next/",
  ".map",
  ".d.ts.map",
];

let failed = false;

for (const item of forbidden) {
  if (output.includes(item)) {
    console.error(`FAILED: package includes forbidden item: ${item}`);
    failed = true;
  }
}

const totalFilesMatch = output.match(/total files:\s+(\d+)/i);
const totalFiles = totalFilesMatch ? Number(totalFilesMatch[1]) : null;

if (totalFiles !== null && totalFiles > 700) {
  console.error(`FAILED: package has too many files: ${totalFiles}`);
  failed = true;
}

const unpackedMatch = output.match(/unpacked size:\s+([\d.]+)\s+MB/i);
const unpackedMb = unpackedMatch ? Number(unpackedMatch[1]) : null;

if (unpackedMb !== null && unpackedMb > 8) {
  console.error(`FAILED: package unpacked size too large: ${unpackedMb} MB`);
  failed = true;
}

if (failed) {
  process.exit(1);
}

console.log("Package content gate passed.");
