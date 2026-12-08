import path from "node:path";

import { describe, expect, it } from "vitest";

import { runQualityScan } from "@procli/quality/run-quality-scan";

describe("clean Next.js false-positive regression", () => {
  it("does not flag framework-generated files or default app route component types as top quality risks", async () => {
    const rootPath = path.resolve("/workspaces/quality-real-repos/clean-next-real");

    const report = await runQualityScan({
      rootPath,
      options: {
        includeRaw: true,
        includeRawFindings: true,
      },
    });

    const rawFindings = report.findings;

    expect(rawFindings.some((finding) => finding.ruleId === "X-004" && finding.filePath === "next-env.d.ts")).toBe(false);
    expect(rawFindings.some((finding) => finding.ruleId === "E-013" && finding.filePath === "src/app/page.tsx")).toBe(false);
    expect(rawFindings.some((finding) => finding.ruleId === "G-002")).toBe(false);
  }, 90_000);
});
