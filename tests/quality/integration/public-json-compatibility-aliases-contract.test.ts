import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import { renderPublicJsonReport } from "@procli/quality/renderers/public-json-report";
import { runQualityScan } from "@procli/quality/run-quality-scan";

const tempDirs: string[] = [];

function makeTempProject(): string {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "procli-json-alias-"));
  tempDirs.push(root);
  return root;
}

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe("public JSON compatibility aliases", () => {
  it("exposes stable aliases for score, groupedFindings, and recommendations", async () => {
    const root = makeTempProject();

    fs.writeFileSync(
      path.join(root, "package.json"),
      JSON.stringify(
        {
          name: "json-alias-contract",
          version: "0.1.0",
          type: "module",
          scripts: {
            build: "tsc",
            test: "vitest run",
            typecheck: "tsc --noEmit",
          },
          devDependencies: {
            typescript: "^5.0.0",
            vitest: "^4.0.0",
          },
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
            noEmit: true,
          },
        },
        null,
        2,
      ),
    );

    fs.mkdirSync(path.join(root, "src"), { recursive: true });
    fs.writeFileSync(
      path.join(root, "src/index.ts"),
      "export function createCli() { return { name: 'demo' }; }\n",
    );

    const report = await runQualityScan({
      rootPath: root,
      includeRaw: true,
      includeRawFindings: true,
      options: {},
    } as never);

    expect(report.project.riskLevel).toBe(expectedProjectRisk(report));
    expect(report.project.summary).toContain(
      `Quality score ${report.summary.overallScore}/100`,
    );
    expect(report.project.summary).not.toBe("Project profile generated from parsed files.");

    const json = JSON.parse(
      renderPublicJsonReport(report, {
        includeRawFindings: true,
      }),
    );

    expect(json.summary.overallScore).toEqual(json.summary.score);
    expect(typeof json.summary.score).toBe("number");

    expect(Array.isArray(json.groups)).toBe(true);
    expect(Array.isArray(json.groupedFindings)).toBe(true);
    expect(json.groupedFindings).toEqual(json.groups);

    expect(Array.isArray(json.topRecommendations)).toBe(true);
    expect(Array.isArray(json.recommendations)).toBe(true);
    expect(json.recommendations).toEqual(json.topRecommendations);

    expect(Array.isArray(json.rawFindings)).toBe(true);

    const defaultJson = JSON.parse(renderPublicJsonReport(report));

    expect(defaultJson.summary.overallScore).toEqual(defaultJson.summary.score);
    expect(typeof defaultJson.summary.score).toBe("number");
  });
});

function expectedProjectRisk(report: Awaited<ReturnType<typeof runQualityScan>>): "low" | "medium" | "high" {
  if (
    report.summary.criticalCount > 0 ||
    report.summary.overallScore < 60 ||
    report.summary.warningCount >= 8
  ) {
    return "high";
  }

  if (
    report.summary.warningCount > 0 ||
    report.summary.overallScore < 85 ||
    report.summary.totalFindings >= 6
  ) {
    return "medium";
  }

  return "low";
}
