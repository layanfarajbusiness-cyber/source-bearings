import { execSync } from "node:child_process";

function run(command) {
  return execSync(command, {
    stdio: "inherit",
    env: process.env,
  });
}

console.log("=== Audit V2 Benchmark Gate ===");

run("npm run test -- tests/audit/benchmarks/audit-v2 --run");

console.log("Audit V2 benchmark gate passed.");
