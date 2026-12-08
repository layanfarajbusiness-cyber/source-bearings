import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import { runQualityScan } from "@procli/quality/run-quality-scan";

const tempDirs: string[] = [];

function makeTempProject(): string {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "procli-grouped-"));
  tempDirs.push(root);
  return root;
}

describe("quality grouped findings fallback contract", () => {
  afterEach(() => {
    for (const dir of tempDirs.splice(0)) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it("does not return zero grouped findings when findings exist", async () => {
    const root = makeTempProject();

    fs.writeFileSync(
      path.join(root, "package.json"),
      JSON.stringify(
        {
          name: "grouped-fallback-fixture",
          version: "0.1.0",
          type: "module",
          scripts: {
            build: "tsc",
            test: "vitest run"
          },
          devDependencies: {
            typescript: "^5.0.0",
            vitest: "^4.0.0"
          }
        },
        null,
        2,
      ),
    );

    fs.writeFileSync(
      path.join(root, "tsconfig.json"),
      JSON.stringify(
        {
          compilerOptions: {
            strict: true,
            noEmit: true
          }
        },
        null,
        2,
      ),
    );

    fs.mkdirSync(path.join(root, "src"), { recursive: true });
    fs.writeFileSync(
      path.join(root, "src", "index.ts"),
      `
export function createCli() {
  return { name: "fixture" };
}
`,
    );

    const report = await runQualityScan({
      rootPath: root,
      includeRaw: true,
      includeRawFindings: true,
      options: {
        details: true,
      },
    } as never);

    expect(report.summary.totalFindings).toBeGreaterThan(0);
    expect(report.findings.length).toBeGreaterThan(0);
    expect(report.groupedFindings.length).toBeGreaterThan(0);
    expect(report.recommendations.length).toBeGreaterThan(0);
  });
});
