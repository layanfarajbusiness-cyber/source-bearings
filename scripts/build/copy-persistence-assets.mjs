/**
 * Copies the non-TypeScript files the built persistence package reads at
 * runtime: `tsc` emits JavaScript and nothing else, so `dist/database` would
 * otherwise have `run-migrations.js` and `provision-app-role.js` with no
 * `migrations/` or `roles/` beside them — both read those directories. A
 * deployment image builds from source and then installs without
 * devDependencies, so `ts-node` is gone too: without this step there is no
 * way to migrate or provision the application role from inside a running
 * deployment, which is exactly where an operator needs them.
 *
 * Superseded `scripts/build/copy-server-assets.mjs` when the database code
 * moved from `server/src/database` into `packages/persistence/src/database`.
 */
import { cpSync, existsSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const packageRoot = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "packages", "persistence");

const ASSETS = [
  ["src/database/migrations", "dist/database/migrations"],
  ["src/database/roles", "dist/database/roles"],
];

let copied = 0;

for (const [from, to] of ASSETS) {
  const source = join(packageRoot, from);

  if (!existsSync(source)) {
    console.error(`Expected ${from} to exist. The build layout changed; update this script.`);
    process.exit(1);
  }

  const destination = join(packageRoot, to);
  mkdirSync(dirname(destination), { recursive: true });
  cpSync(source, destination, { recursive: true });
  copied += 1;
}

console.log(`Copied ${copied} persistence asset director${copied === 1 ? "y" : "ies"} into dist.`);
