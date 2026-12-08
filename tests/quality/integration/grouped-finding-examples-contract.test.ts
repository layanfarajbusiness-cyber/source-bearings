import { describe, expect, it } from "vitest";
import { runQualityScan } from "@procli/quality/run-quality-scan";

describe("grouped finding examples contract", () => {
  it("exposes example files on grouped findings so recommendations can guide where to start", async () => {
    const report = await runQualityScan({
      rootPath: "tests/fixtures/messy-next-app",
      options: {},
    } as never);

    expect(report.summary.totalFindings).toBeGreaterThan(0);
    expect(report.groupedFindings.length).toBeGreaterThan(0);

    const groupsWithExamples = report.groupedFindings.filter(
      (group) => Array.isArray(group.exampleFiles) && group.exampleFiles.length > 0,
    );

    expect(groupsWithExamples.length).toBeGreaterThan(0);

    for (const group of groupsWithExamples.slice(0, 5)) {
      expect(group.exampleFiles?.every((filePath) => typeof filePath === "string" && filePath.length > 0)).toBe(true);
    }
  });
});
