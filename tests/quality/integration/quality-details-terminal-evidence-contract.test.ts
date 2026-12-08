import path from "node:path";

import { describe, expect, it } from "vitest";

import { renderQualityReportContent } from "@procli/quality/renderers/render-quality-report";
import { runQualityScan } from "@procli/quality/run-quality-scan";

describe("quality --details terminal evidence contract", () => {
  it("includes controlled finding evidence in terminal details mode", async () => {
    const rootPath = path.resolve(process.cwd(), "tests/fixtures/clean-next-app");

    const report = await runQualityScan({
      includeRaw: true,
      includeRawFindings: true,
      rootPath,
      options: {
        details: true,
      },
    });

    expect(report.summary.totalFindings).toBeGreaterThan(0);
    expect(report.findings.length).toBeGreaterThan(0);

    const rendered = renderQualityReportContent(report, {
      format: "terminal",
      showEvidence: true,
      color: false,
    });

    expect(rendered).toContain("Detailed findings");
    expect(rendered).toMatch(/Project is missing a root README|Production source file is missing test coverage/);
    expect(rendered).toMatch(/No README file was found|Production source file .* does not have a matching test file/);
    expect(rendered).not.toMatch(/Evidence:\s*Evidence(?:\s*- Evidence)+/);
    expect(rendered).not.toMatch(/Detailed findings\s+Full detail:/);
  });
});
