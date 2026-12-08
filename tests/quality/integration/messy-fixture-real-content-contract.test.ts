import { describe, expect, test } from "vitest";
import { runQualityScan } from "@procli/quality/run-quality-scan";

describe("messy fixture real content contract", () => {
  test("messy fixture is scanned with real source content, not empty double-root paths", async () => {
    const report = await runQualityScan({
      rootPath: "tests/fixtures/messy-next-app",
      options: {
        include: ["**/*.{ts,tsx,js,jsx,json}"],
        exclude: [],
        includeTests: true,
        includeGenerated: false,
        failOnSeverity: "none",
      } as any,
    });

    expect(report.summary.filesScanned).toBeGreaterThan(0);
    expect(report.summary.linesAnalyzed).toBeGreaterThan(20);
    expect(report.parsedFiles?.some((file) => file.source.trim().length > 0)).toBe(true);
    expect(
      report.manifest?.entries.some((entry) =>
        String(entry.absolutePath).includes("messy-next-app/tests/fixtures/messy-next-app"),
      ),
    ).toBe(false);
    expect(report.metadata.ruleErrors).toBe(0);
  });
});
