import { describe, expect, it } from "vitest";
import { execFile } from "node:child_process";
import { mkdtemp, mkdir, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { promisify } from "node:util";
import path from "node:path";

const execFileAsync = promisify(execFile);

const GENERIC_PHRASES = [
  "scanner found a repeated quality risk",
  "fix the shown examples first",
  "review and fix",
  "quality issue",
  "improve maintainability",
  "reduces future debugging",
];

function textOf(value: unknown): string {
  return JSON.stringify(value ?? "").toLowerCase();
}

function hasGenericPhrase(value: unknown): boolean {
  const text = textOf(value);
  return GENERIC_PHRASES.some((phrase) => text.includes(phrase));
}

function assertCompletePublicExplanation(explanation: any): void {
  expect(explanation).toBeTruthy();
  expect(typeof explanation.problem).toBe("string");
  expect(explanation.problem.length).toBeGreaterThan(20);

  expect(Array.isArray(explanation.evidence)).toBe(true);
  expect(explanation.evidence.length).toBeGreaterThan(0);

  expect(typeof explanation.whyItMatters).toBe("string");
  expect(explanation.whyItMatters.length).toBeGreaterThan(30);

  expect(typeof explanation.recommendedFix).toBe("string");
  expect(explanation.recommendedFix.length).toBeGreaterThan(30);

  expect(Array.isArray(explanation.safeFixOrder)).toBe(true);
  expect(explanation.safeFixOrder.length).toBeGreaterThan(0);

  expect(Array.isArray(explanation.doNotDo)).toBe(true);
  expect(explanation.doNotDo.length).toBeGreaterThan(0);

  expect(["high", "medium", "low"]).toContain(explanation.confidence);

  expect(typeof explanation.falsePositiveGuidance).toBe("string");
  expect(explanation.falsePositiveGuidance.length).toBeGreaterThan(30);

  expect(typeof explanation.expectedResult).toBe("string");
  expect(explanation.expectedResult.length).toBeGreaterThan(30);

  expect(hasGenericPhrase(explanation)).toBe(false);
}

describe("public output explanation coverage contract", () => {
  it("does not expose grouped findings without complete public explanations", async () => {
    const root = await mkdtemp(path.join(tmpdir(), "procli-public-output-coverage-"));

    try {
      const srcDir = path.join(root, "src");
      await mkdir(srcDir, { recursive: true });

      const largeSource = [
        "export function largeFixture() {",
        ...Array.from({ length: 700 }, (_, index) => `  const value${index} = ${index};`),
        "  return true;",
        "}",
      ].join("\\n");

      await writeFile(path.join(srcDir, "large-file.ts"), largeSource, "utf8");

      const result = await execFileAsync(
        "node",
        ["apps/cli/dist/cli.js", "quality", "--path", root, "--json"],
        {
          maxBuffer: 20 * 1024 * 1024,
        },
      );

      const report = JSON.parse(result.stdout);
      const groups = report.groupedFindings ?? report.groups ?? [];

      expect(groups.length).toBeGreaterThan(0);

      for (const group of groups) {
        assertCompletePublicExplanation(group.publicExplanation);
      }
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it("does not expose generic recommendation text in public JSON", async () => {
    const root = await mkdtemp(path.join(tmpdir(), "procli-public-recommendation-coverage-"));

    try {
      const srcDir = path.join(root, "src");
      await mkdir(srcDir, { recursive: true });

      const largeSource = [
        "export function largeFixture() {",
        ...Array.from({ length: 700 }, (_, index) => `  const value${index} = ${index};`),
        "  return true;",
        "}",
      ].join("\\n");

      await writeFile(path.join(srcDir, "large-file.ts"), largeSource, "utf8");

      const result = await execFileAsync(
        "node",
        ["apps/cli/dist/cli.js", "quality", "--path", root, "--json"],
        {
          maxBuffer: 20 * 1024 * 1024,
        },
      );

      const report = JSON.parse(result.stdout);
      const recommendations = report.recommendations ?? [];

      for (const recommendation of recommendations) {
        expect(hasGenericPhrase(recommendation)).toBe(false);
      }
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  }, 30_000);
});
