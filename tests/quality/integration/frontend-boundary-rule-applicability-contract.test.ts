import { mkdtempSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { runQualityScan } from "@procli/quality/run-quality-scan";
import { renderPublicJsonReport } from "@procli/quality/renderers/public-json-report";

describe("frontend boundary rule applicability", () => {
  it("does not prioritize client/server boundary rules in a CLI-only TypeScript package", async () => {
    const root = mkdtempSync(join(tmpdir(), "procli-cli-only-"));
    mkdirSync(join(root, "src", "audit"), { recursive: true });
    mkdirSync(join(root, "src", "quality"), { recursive: true });

    writeFileSync(
      join(root, "package.json"),
      JSON.stringify(
        {
          name: "cli-only-package",
          version: "1.0.0",
          bin: {
            "cli-only-package": "dist/cli.js"
          },
          scripts: {
            build: "tsc",
            test: "vitest run"
          },
          dependencies: {
            typescript: "^5.0.0"
          },
          devDependencies: {
            vitest: "^4.0.0"
          }
        },
        null,
        2
      )
    );

    writeFileSync(
      join(root, "tsconfig.json"),
      JSON.stringify(
        {
          compilerOptions: {
            strict: true,
            module: "NodeNext",
            moduleResolution: "NodeNext",
            target: "ES2022"
          }
        },
        null,
        2
      )
    );

    writeFileSync(
      join(root, "src", "audit", "server-only-detector.ts"),
      `
export function detectServerOnlyPattern(input: string): string {
  return input
}
`
    );

    writeFileSync(
      join(root, "src", "quality", "index.ts"),
      `
export { detectServerOnlyPattern } from "../audit/server-only-detector"
`
    );

    writeFileSync(
      join(root, "src", "cli.ts"),
      `
import { detectServerOnlyPattern } from "./quality"

export function main(argv: string[]): void {
  console.log(detectServerOnlyPattern(argv.join(" ")))
}
`
    );

    const report = await runQualityScan({
      rootPath: root,
      options: {},
    } as never);

    const publicReport = JSON.parse(
      renderPublicJsonReport(report, {
        maxGroups: 10,
        maxExamplesPerGroup: 3,
      }),
    );

    const titles = [
      ...(publicReport.groups ?? []).map((group: { title?: string }) => group.title ?? ""),
      ...(publicReport.topRecommendations ?? []).map((item: { title?: string }) => item.title ?? ""),
    ].join("\\n");

    expect(titles).not.toMatch(/client imports server-only code/i);
    expect(titles).not.toMatch(/client.*server-only/i);
    expect(titles).not.toMatch(/component imports api route directly/i);
    expect(titles).not.toMatch(/component.*api route/i);
  });
});
