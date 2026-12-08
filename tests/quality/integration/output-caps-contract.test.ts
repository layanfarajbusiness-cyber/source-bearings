import { describe, expect, it } from "vitest";
import { runQualityScan } from "@procli/quality/run-quality-scan";
import {
  DEFAULT_QUALITY_OUTPUT_CAPS,
  DETAILS_QUALITY_OUTPUT_CAPS,
} from "@procli/quality/renderers/output-caps";

describe("quality output caps contract", () => {
  it("caps default public grouped output while preserving total finding count", async () => {
    const report = await runQualityScan({
      rootPath: "tests/fixtures/messy-next-app",
      options: {},
    } as never);

    expect(report.summary.totalFindings).toBeGreaterThan(10);
    expect(report.findings).toEqual([]);
    expect(report.groupedFindings.length).toBeLessThanOrEqual(
      DEFAULT_QUALITY_OUTPUT_CAPS.groupedFindings,
    );
    expect(report.recommendations.length).toBeLessThanOrEqual(20);
  }, 60_000);

  it("allows details mode to show more groups but still keeps output controlled", async () => {
    const report = await runQualityScan({
      rootPath: "tests/fixtures/messy-next-app",
      options: {
        details: true,
      },
    } as never);

    expect(report.summary.totalFindings).toBeGreaterThan(10);
    expect(report.findings).toEqual([]);
    expect(report.groupedFindings.length).toBeLessThanOrEqual(
      DETAILS_QUALITY_OUTPUT_CAPS.groupedFindings,
    );
  }, 60_000);

  it("keeps raw findings available only when explicitly requested", async () => {
    const report = await runQualityScan({
      rootPath: "tests/fixtures/messy-next-app",
      includeRaw: true,
      includeRawFindings: true,
      options: {
        includeRaw: true,
        includeRawFindings: true,
      },
    } as never);

    expect(report.summary.totalFindings).toBeGreaterThan(10);
    expect(report.findings.length).toBe(report.summary.totalFindings);
  }, 60_000);
});
