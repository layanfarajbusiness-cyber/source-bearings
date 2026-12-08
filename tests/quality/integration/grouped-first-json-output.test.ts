import { describe, expect, it } from "vitest";
import { runQualityScan } from "@procli/quality/run-quality-scan";

const groupedJsonFixture = "tests/fixtures/typescript-unsafe-app";

describe("grouped-first JSON output", () => {
  it("does not expose raw findings by default", async () => {
    const report = await runQualityScan({
      rootPath: groupedJsonFixture,
      options: {},
    });

    expect(report.summary.totalFindings).toBeGreaterThan(0);
    expect(Array.isArray(report.groupedFindings)).toBe(true);
    expect(report.groupedFindings.length).toBeGreaterThan(0);
    expect(Array.isArray(report.recommendations)).toBe(true);

    // Raw findings are internal evidence and should not dominate default JSON.
    expect(report.findings).toEqual([]);
    expect((report as { rawFindings?: unknown }).rawFindings).toBeUndefined();
  });

  it("includes raw findings only when explicitly requested", async () => {
    const report = await runQualityScan({
      rootPath: groupedJsonFixture,
      options: {
        includeRaw: true,
      },
    });

    expect(report.summary.totalFindings).toBeGreaterThan(0);
    expect(Array.isArray(report.groupedFindings)).toBe(true);
    expect(report.groupedFindings.length).toBeGreaterThan(0);
    expect(report.findings.length).toBe(report.summary.totalFindings);
  });
});
