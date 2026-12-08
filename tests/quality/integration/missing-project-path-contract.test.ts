import { describe, expect, test } from "vitest";
import { runQualityScan } from "@procli/quality/run-quality-scan";
import { renderStrictQualityTerminalReport } from "@procli/quality/renderers/terminal-renderer";

describe("missing project path contract", () => {
  test("missing project path is scan-blocked, not fake critical findings", async () => {
    const report = await runQualityScan({
      rootPath: "tests/fixtures/quality/does-not-exist",
      options: {},
    });

    expect(report.summary.filesScanned).toBe(0);
    expect(report.summary.totalFindings).toBe(0);
    expect(report.summary.criticalCount).toBe(0);
    expect(report.findings).toHaveLength(0);
    expect(report.metadata.ruleErrors).toBe(0);
    expect(report.errors?.[0]).toContain("Project path does not exist");

    const rendered = renderStrictQualityTerminalReport(report, {
      ci: true,
      useColor: false,
    });

    expect(rendered).toContain("Scan blocked");
    expect(rendered).toContain("Project path does not exist");
    expect(rendered).toContain("Status: Scan did not run.");
    expect(rendered).toContain("Score: Not calculated.");
    expect(rendered).toContain("Findings: Not calculated.");
    expect(rendered).toContain("Next step");
    expect(rendered).not.toContain("Overall Score:");
    expect(rendered).not.toContain("Subscores:");
    expect(rendered).not.toContain("Top risks");
    expect(rendered).not.toContain("3 critical");
  });
});
