import { describe, expect, it } from "vitest";
import { mkdtempSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runQualityScan } from "@procli/quality/run-quality-scan";

function createSinglePackageRepo(): string {
  const root = mkdtempSync(join(tmpdir(), "procli-g001-single-package-"));

  mkdirSync(join(root, "src"), { recursive: true });

  writeFileSync(
    join(root, "package.json"),
    JSON.stringify(
      {
        name: "g001-single-package-contract",
        type: "module",
        scripts: {
          build: "tsc -p tsconfig.json",
          test: "vitest run",
          typecheck: "tsc --noEmit",
        },
        devDependencies: {
          typescript: "^5.6.3",
          vitest: "^2.1.1",
        },
      },
      null,
      2,
    ),
  );

  writeFileSync(
    join(root, "tsconfig.json"),
    JSON.stringify(
      {
        compilerOptions: {
          target: "ES2022",
          module: "NodeNext",
          moduleResolution: "NodeNext",
          strict: false,
        },
        include: ["src/**/*.ts"],
      },
      null,
      2,
    ),
  );

  writeFileSync(
    join(root, "src/index.ts"),
    `
export function parseValue(input: any) {
  return input.value;
}
`,
  );

  return root;
}

describe("G-001 monorepo context contract", () => {
  it("does not report workspace tsconfig inheritance in a single-package repo", async () => {
    const root = createSinglePackageRepo();

    const result = await runQualityScan({
      rootPath: root,
      includeRawFindings: true,
    });

    const g001Findings = result.findings.filter((finding) => finding.ruleId === "G-001");

    expect(g001Findings).toEqual([]);

    const strictnessFindings = result.findings
      .filter((finding) => ["E-006", "E-007", "E-008"].includes(finding.ruleId))
      .map((finding) => finding.ruleId);

    expect(strictnessFindings).toContain("E-006");
  });
});
