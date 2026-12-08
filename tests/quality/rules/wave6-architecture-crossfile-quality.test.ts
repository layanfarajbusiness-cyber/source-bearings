import { describe, expect, it } from "vitest";
import { createFileContext } from "@procli/quality/context/file-context";
import { runCrossFileRules } from "@procli/quality/rules/cross-file";
import { runMaintainabilityRules } from "@procli/quality/rules/maintainability";

type FixtureFile = {
  filePath: string;
  source: string;
};

function contexts(files: FixtureFile[]) {
  return files.map((file) =>
    createFileContext({
      filePath: file.filePath,
      source: file.source,
    }),
  );
}

describe("Wave 6 quality gate integration", () => {
  it("adds visibility, score, and evidence strength to maintainability architecture findings", () => {
    const findings = runMaintainabilityRules({
      enabledRuleIds: ["M-003"],
      files: [
        createFileContext({
          filePath: "src/orchestrator.ts",
          source: Array.from({ length: 25 }, (_, index) => `import { dep${index} } from './dep${index}';`).join("\n"),
          metrics: { importCount: 25 },
        }),
      ],
    });

    expect(findings.length).toBeGreaterThan(0);
    expect(findings[0]?.visibility).toBeDefined();
    expect(findings[0]?.detectionScore).toBeGreaterThanOrEqual(40);
    expect(findings[0]?.evidenceStrength).toBeDefined();
  });

  it("gates cross-file findings and keeps conservative architecture signals low-noise", () => {
    const findings = runCrossFileRules({
      enabledRuleIds: ["X-002"],
      files: contexts([
        { filePath: "src/a.ts", source: "export function formatDate(value: Date) { return value.toISOString(); }" },
        { filePath: "src/b.ts", source: "export function formatDate(value: Date) { return value.toISOString(); }" },
      ]),
    });

    expect(findings.length).toBeGreaterThan(0);
    expect(findings.every((finding) => finding.visibility !== undefined)).toBe(true);
    expect(findings.every((finding) => finding.severity === "info" || finding.visibility === "shadow")).toBe(true);
    expect(findings.every((finding) => typeof finding.detectionScore === "number")).toBe(true);
  });
});
