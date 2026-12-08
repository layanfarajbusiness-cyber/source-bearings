import { execFileSync } from "node:child_process";
import { mkdirSync, rmSync, writeFileSync, readFileSync } from "node:fs";
import { join } from "node:path";
const pkg = JSON.parse(readFileSync("package.json", "utf8"));
const binValue = typeof pkg.bin === "string" ? pkg.bin : pkg.bin?.procli;

if (!binValue) {
  console.error("FAILED: package.json has no procli bin entry.");
  process.exit(1);
}

const root = ".tmp-quality-smoke";
rmSync(root, { recursive: true, force: true });

const PERFORMANCE_BUDGET = {
  maxTotalDurationMs: 12000,
  maxCriticalRules: 12,
  maxSlowRules: 20,
  maxSingleRuleDurationMs: 2500,
};

function assertPerformanceBudget(label, report) {
  const perf = report?.metadata?.rulePerformance;

  if (!perf) {
    console.error(`FAILED: ${label} did not expose metadata.rulePerformance.`);
    process.exit(1);
  }

  const totalDurationMs = Number(perf.totalDurationMs ?? 0);
  const criticalRules = Number(perf.criticalRules ?? 0);
  const slowRules = Number(perf.slowRules ?? 0);
  const slowestRules = Array.isArray(perf.slowestRules) ? perf.slowestRules : [];
  const worstRule = slowestRules[0];
  const worstRuleDurationMs = Number(worstRule?.durationMs ?? 0);

  console.log(`Rule performance: ${totalDurationMs}ms total, ${slowRules} slow, ${criticalRules} critical`);

  if (worstRule) {
    console.log(
      `Slowest rule: ${worstRule.ruleId} ${worstRule.durationMs}ms (${worstRule.rating})`,
    );
  }

  if (totalDurationMs > PERFORMANCE_BUDGET.maxTotalDurationMs) {
    console.error(
      `FAILED: ${label} exceeded total rule runtime budget. Actual ${totalDurationMs}ms, limit ${PERFORMANCE_BUDGET.maxTotalDurationMs}ms.`,
    );
    process.exit(1);
  }

  if (criticalRules > PERFORMANCE_BUDGET.maxCriticalRules) {
    console.error(
      `FAILED: ${label} exceeded critical rule budget. Actual ${criticalRules}, limit ${PERFORMANCE_BUDGET.maxCriticalRules}.`,
    );
    process.exit(1);
  }

  if (slowRules > PERFORMANCE_BUDGET.maxSlowRules) {
    console.error(
      `FAILED: ${label} exceeded slow rule budget. Actual ${slowRules}, limit ${PERFORMANCE_BUDGET.maxSlowRules}.`,
    );
    process.exit(1);
  }

  if (worstRuleDurationMs > PERFORMANCE_BUDGET.maxSingleRuleDurationMs) {
    console.error(
      `FAILED: ${label} exceeded single-rule runtime budget. Slowest ${worstRule?.ruleId} took ${worstRuleDurationMs}ms, limit ${PERFORMANCE_BUDGET.maxSingleRuleDurationMs}ms.`,
    );
    process.exit(1);
  }
}


function write(path, content) {
  const full = join(root, path);
  mkdirSync(full.split("/").slice(0, -1).join("/"), { recursive: true });
  writeFileSync(full, content);
}

write("clean/package.json", JSON.stringify({
  name: "clean-smoke-app",
  scripts: {
    build: "next build",
    test: "vitest",
    lint: "eslint ."
  },
  dependencies: {
    next: "15.0.0",
    react: "19.0.0",
    "react-dom": "19.0.0"
  },
  devDependencies: {
    typescript: "5.0.0",
    vitest: "latest"
  }
}, null, 2));

write("clean/README.md", "# Clean Smoke App\n");
write("clean/.gitignore", "node_modules\ndist\n.next\n.env\n");
write("clean/.env.example", "NEXT_PUBLIC_SITE_URL=http://localhost:3000\n");
write("clean/tsconfig.json", JSON.stringify({
  compilerOptions: {
    strict: true,
    noImplicitAny: true,
    strictNullChecks: true,
    jsx: "preserve"
  }
}, null, 2));

write("clean/src/app/page.tsx", `
export default function Page() {
  return <main><h1>Hello</h1></main>;
}
`);

write("clean/src/lib/math.ts", `
export function add(a: number, b: number): number {
  return a + b;
}
`);

write("clean/src/lib/math.test.ts", `
import { describe, expect, it } from "vitest";
import { add } from "./math";

describe("add", () => {
  it("adds numbers", () => {
    expect(add(1, 2)).toBe(3);
  });
});
`);

write("messy/package.json", JSON.stringify({
  name: "messy-smoke-app",
  scripts: {
    build: "next build"
  },
  dependencies: {
    next: "15.0.0",
    react: "19.0.0"
  }
}, null, 2));

write("messy/src/app/dashboard/page.tsx", `
"use client";

import { useEffect, useState } from "react";

export default function Dashboard() {
  const [data, setData] = useState<any>(null);

  useEffect(() => {
    fetch("/api/users").then(r => r.json()).then(setData);
  }, []);

  console.log(data);

  return (
    <div style={{ color: "#ff0000" }}>
      <button onClick={() => alert("x")}>Click</button>
      <div>{data?.user?.profile?.name}</div>
    </div>
  );
}
`);

write("messy/src/app/api/users/route.ts", `
export async function GET() {
  const users: any = await Promise.resolve([{ id: 1 }]);
  return Response.json(users);
}
`);

function runJson(label, projectPath, timeoutMs) {
  try {
    console.log(`\n=== ${label} ===`);

    const output = execFileSync("node", [binValue, "quality", "--path", projectPath, "--json"], {
      encoding: "utf8",
      timeout: timeoutMs,
      maxBuffer: 50 * 1024 * 1024,
    });
    const report = JSON.parse(output);
    const filesScanned = report?.summary?.filesScanned ?? 0;
    const totalFindings = report?.summary?.totalFindings ?? 0;
    const score = report?.summary?.overallScore ?? report?.summary?.score ?? null;

    console.log(`Project: ${projectPath}`);
    console.log(`Files scanned: ${filesScanned}`);
    console.log(`Findings: ${totalFindings}`);
    console.log(`Score: ${score}`);

    if (filesScanned <= 0) {
      console.error(`FAILED: ${projectPath} scanned 0 files.`);
      process.exit(1);
    }

    if (score === 0 && totalFindings === 0) {
      console.error(`FAILED: ${projectPath} produced 0 score with 0 findings. This is not useful output.`);
      process.exit(1);
    }

    assertPerformanceBudget(label, report);

    return report;
  } catch (error) {
    console.error(`\nFAILED: ${label}`);
    console.error("Exit status:", error?.status);
    console.error("Signal:", error?.signal);
    console.error("Killed:", error?.killed === true);

    if (error.stdout) {
      console.error("\n--- stdout ---");
      console.error(String(error.stdout));
    }

    if (error.stderr) {
      console.error("\n--- stderr ---");
      console.error(String(error.stderr));
    }

    if (error.signal === "SIGTERM" || error.killed) {
      console.error(`Reason: command exceeded ${timeoutMs}ms timeout.`);
    }

    process.exit(1);
  }
}

runJson("clean smoke project", `${root}/clean`, 15000);
runJson("messy smoke project", `${root}/messy`, 15000);

console.log("\nPerformance smoke gate passed.");
