import { describe, expect, it } from "vitest";
import { runQualityScan } from "@procli/quality/run-quality-scan";
import { renderPublicJsonReport } from "@procli/quality/renderers/public-json-report";

describe("root-cause grouping contract", () => {
  it("groups default public output by root cause, not severity buckets", async () => {
    const report = await runQualityScan({
      rootPath: "tests/fixtures/messy-next-app",
      options: {},
    } as never);

    expect(report.summary.totalFindings).toBeGreaterThan(10);
    const publicJson = JSON.parse(renderPublicJsonReport(report));

    expect(publicJson.rawFindings).toBeUndefined();
    expect(publicJson.findings).toBeUndefined();
    expect(Array.isArray(publicJson.groups)).toBe(true);
    expect(Array.isArray(report.groups)).toBe(true);
    expect(report.groups.length).toBeGreaterThan(0);

    // If this is 2, grouping is still severity-only.
    expect(report.groups.length).toBeGreaterThan(2);
    expect(report.groups.length).toBeLessThan(report.summary.totalFindings);

    const groupTitles = report.groups.map((group) =>
      String(group.title ?? group.key ?? ""),
    );

    expect(groupTitles.some((title) => /warning|info|critical/i.test(title))).toBe(false);
  });
});
