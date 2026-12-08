import { describe, expect, test } from "vitest";
import { existsSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";

const REQUIRED_PHASE_6_TESTS = [
  "clean-next-app.test.ts",
  "messy-next-app.test.ts",
  "typescript-unsafe-app.test.ts",
  "no-tests-app.test.ts",
  "generated-files-repo.test.ts",
  "broken-syntax-repo.test.ts",
  "mixed-language-repo.test.ts",
  "monorepo-basic.test.ts",
];

function listFilesRecursive(root: string): string[] {
  if (!existsSync(root)) return [];

  const output: string[] = [];

  for (const entry of readdirSync(root)) {
    const fullPath = join(root, entry);
    const stat = statSync(fullPath);

    if (stat.isDirectory()) {
      output.push(...listFilesRecursive(fullPath));
    } else {
      output.push(fullPath);
    }
  }

  return output;
}

describe("phase 6 fixture integration contract", () => {
  test("has all required real-project integration test files", () => {
    const integrationRoot = join(process.cwd(), "tests/quality/integration");

    for (const fileName of REQUIRED_PHASE_6_TESTS) {
      expect(existsSync(join(integrationRoot, fileName)), fileName).toBe(true);
    }
  });

  test("integration suite includes the required real project shapes", () => {
    const integrationRoot = join(process.cwd(), "tests/quality/integration");
    const testFiles = readdirSync(integrationRoot).filter((file) => file.endsWith(".test.ts"));

    const joined = testFiles.join("\n");

    expect(joined).toContain("clean-next-app");
    expect(joined).toContain("messy-next-app");
    expect(joined).toContain("typescript-unsafe-app");
    expect(joined).toContain("no-tests-app");
    expect(joined).toContain("generated-files-repo");
    expect(joined).toContain("broken-syntax-repo");
    expect(joined).toContain("mixed-language-repo");
    expect(joined).toContain("monorepo-basic");
  });

  test("phase 6 integration tests are not empty placeholder files", () => {
    const integrationRoot = join(process.cwd(), "tests/quality/integration");

    for (const fileName of REQUIRED_PHASE_6_TESTS) {
      const fullPath = join(integrationRoot, fileName);
      const stat = statSync(fullPath);

      expect(stat.size, `${fileName} should not be a placeholder`).toBeGreaterThan(500);
    }
  });

  test("fixture area contains realistic project files", () => {
    const fixtureRoot = join(process.cwd(), "tests/fixtures");
    const files = listFilesRecursive(fixtureRoot);
    const normalized = files.map((file) => file.replaceAll("\\", "/"));

    expect(normalized.some((file) => file.endsWith("package.json"))).toBe(true);
    expect(normalized.some((file) => file.endsWith(".ts") || file.endsWith(".tsx"))).toBe(true);
  });
});
