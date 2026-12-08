import { describe, expect, test } from "vitest";
import { runQualityScan } from "@procli/quality/run-quality-scan";
import { getDefaultQualityRules } from "@procli/quality/rules/registry/default-quality-rules";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";

function createTempProject(): string {
  return join(tmpdir(), `procli-u-rules-${Date.now()}-${Math.random().toString(16).slice(2)}`);
}

function writeProjectFile(rootPath: string, filePath: string, content: string): void {
  const fullPath = join(rootPath, filePath);
  mkdirSync(join(fullPath, ".."), { recursive: true });
  writeFileSync(fullPath, content);
}

describe("U-rules real scan wiring contract", () => {
  test("default catalog contains all U-001-U-016 rules", () => {
    const rules = getDefaultQualityRules();
    const ids = rules.map((rule) => rule.id);

    const expectedUIds = Array.from({ length: 16 }, (_, index) =>
      `U-${String(index + 1).padStart(3, "0")}`,
    );

    expect(rules.length).toBeGreaterThanOrEqual(160);
    expect(expectedUIds.every((id) => ids.includes(id))).toBe(true);
  });

  test("real quality scan executes U-rules and produces UI findings", async () => {
    const rootPath = createTempProject();

    writeProjectFile(
      rootPath,
      "package.json",
      JSON.stringify({
        name: "u-rules-real-scan-fixture",
        private: true,
        scripts: {
          dev: "next dev",
        },
        dependencies: {
          next: "15.0.0",
          react: "19.0.0",
          "react-dom": "19.0.0",
        },
        devDependencies: {
          typescript: "5.0.0",
        },
      }),
    );

    writeProjectFile(
      rootPath,
      "tsconfig.json",
      JSON.stringify({
        compilerOptions: {
          strict: true,
          jsx: "preserve",
        },
      }),
    );

    writeProjectFile(
      rootPath,
      "src/components/BadUi.tsx",
      `
        export function BadUi() {
          const items = ["a", "b"];

          return (
            <div style={{ color: "red", width: "400px" }}>
              <button></button>
              <img src="/hero.png" />
              <a>Broken link</a>
              <div onClick={() => alert("bad")}>Click me</div>
              <input />
              <form>
                <button>Submit</button>
              </form>
              <h1>Main</h1>
              <h3>Skipped heading</h3>
              {items.map((item) => <div>{item}</div>)}
            </div>
          );
        }
      `,
    );

    const report = await runQualityScan({
      includeRaw: true,
      includeRawFindings: true,
      rootPath,
      options: {
        include: ["src/**/*.{ts,tsx}"],
        exclude: [],
        includeTests: true,
        includeGenerated: false,
        failOnSeverity: "none",
      },
    });

    const uFindings = report.findings.filter((finding) => finding.ruleId.startsWith("U"));
    const uRuleIds = new Set(uFindings.map((finding) => finding.ruleId));

    expect(report.metadata.ruleErrors ?? 0).toBe(0);
    expect(uFindings.length).toBeGreaterThanOrEqual(6);

    expect(uRuleIds.has("U-001")).toBe(true);
    expect(uRuleIds.has("U-002")).toBe(true);
    expect(uRuleIds.has("U-003")).toBe(true);
    expect(uRuleIds.has("U-004")).toBe(true);
    expect(uRuleIds.has("U-005")).toBe(true);
    expect(uRuleIds.has("U-006")).toBe(true);
    expect(uRuleIds.has("U-008")).toBe(true);
    expect(uRuleIds.has("U-016")).toBe(true);
  });
});
