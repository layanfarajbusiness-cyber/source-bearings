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

describe("multi-rule public explanation coverage contract", () => {
  it("requires complete public explanations for every public grouped finding", async () => {
    const root = await mkdtemp(path.join(tmpdir(), "procli-multi-rule-explanation-"));

    try {
      const srcDir = path.join(root, "src");
      await mkdir(srcDir, { recursive: true });

      const largeSource = [
        'import type { MissingType } from "./types";',
        "",
        "export function largeFixture() {",
        ...Array.from({ length: 720 }, (_, index) => `  const value${index} = ${index};`),
        "  return true;",
        "}",
      ].join("\\n");

      const complexSource = [
        "export function complexFixture(input: number) {",
        "  if (input > 0) {",
        "    if (input > 1) {",
        "      if (input > 2) {",
        "        if (input > 3) {",
        "          return input;",
        "        }",
        "      }",
        "    }",
        "  }",
        "  return 0;",
        "}",
      ].join("\\n");

      await writeFile(path.join(srcDir, "large-file.ts"), largeSource, "utf8");
      await writeFile(path.join(srcDir, "complex-file.ts"), complexSource, "utf8");
      await writeFile(path.join(srcDir, "types.ts"), "export type UsedType = string;\\n", "utf8");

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

      const groupIdentities = new Set(
        groups.map((group: { ruleId?: unknown; title?: unknown; category?: unknown; key?: unknown }) =>
          [
            String(group.ruleId ?? ""),
            String(group.title ?? ""),
            String(group.category ?? ""),
            String(group.key ?? ""),
          ].join("|"),
        ),
      );

      expect(groupIdentities.size).toBeGreaterThanOrEqual(2);

      for (const group of groups) {
        assertCompletePublicExplanation(group.publicExplanation);
      }
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  }, 30_000);
});
