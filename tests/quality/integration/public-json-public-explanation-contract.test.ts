import { describe, expect, it } from "vitest";
import { execFile } from "node:child_process";
import { mkdtemp, mkdir, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { promisify } from "node:util";
import path from "node:path";

const execFileAsync = promisify(execFile);

describe("public JSON public explanation contract", () => {
  it("serializes publicExplanation on grouped findings in CLI JSON output", async () => {
    const root = await mkdtemp(path.join(tmpdir(), "procli-public-explanation-"));

    try {
      const srcDir = path.join(root, "src");
      await mkdir(srcDir, { recursive: true });

      const largeSource = [
        "export function largeFixture() {",
        ...Array.from({ length: 700 }, (_, index) => `  const value${index} = ${index};`),
        "  return true;",
        "}",
      ].join("\n");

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

      const explainedGroups = groups.filter(
        (group: { publicExplanation?: unknown }) => group.publicExplanation,
      );

      expect(explainedGroups.length).toBeGreaterThan(0);

      const explanation = explainedGroups[0].publicExplanation as {
        problem?: unknown;
        evidence?: unknown;
        whyItMatters?: unknown;
        recommendedFix?: unknown;
        safeFixOrder?: unknown;
        doNotDo?: unknown;
        confidence?: unknown;
        falsePositiveGuidance?: unknown;
        expectedResult?: unknown;
      };

      expect(typeof explanation.problem).toBe("string");
      expect(Array.isArray(explanation.evidence)).toBe(true);
      expect(explanation.evidence.length).toBeGreaterThan(0);
      expect(typeof explanation.whyItMatters).toBe("string");
      expect(typeof explanation.recommendedFix).toBe("string");
      expect(Array.isArray(explanation.safeFixOrder)).toBe(true);
      expect(explanation.safeFixOrder.length).toBeGreaterThan(0);
      expect(Array.isArray(explanation.doNotDo)).toBe(true);
      expect(explanation.doNotDo.length).toBeGreaterThan(0);
      expect(typeof explanation.confidence).toBe("string");
      expect(typeof explanation.falsePositiveGuidance).toBe("string");
      expect(typeof explanation.expectedResult).toBe("string");
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});
