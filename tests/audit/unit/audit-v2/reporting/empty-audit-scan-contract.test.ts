import { describe, expect, it } from "vitest";
import { formatAuditCliReport } from "@procli/audit/reporting/cli-audit-report";
import { expectedAuditV2PatternIds } from "@procli/audit/patterns/pattern-registry";

describe("empty audit scan contract", () => {
  it("does not present an empty scan as a clean A+ security result", () => {
    const report = formatAuditCliReport({
      rootDir: "/path/to/real/repo",
      fileCount: 0,
      findingCount: 0,
      launchBlockingCount: 0,
      findingGroups: [],
      findings: [],
      auditV2Contract: {
        patternsRun: expectedAuditV2PatternIds.length,
        patternIdsRun: [],
        findingCount: 0,
      },
    });

    expect(report).toContain("Files scanned: 0");
    expect(report).not.toContain("Security score: 100/100 — A+");
    expect(report).not.toContain("Launch readiness: Ready for security review");
    expect(report).not.toContain("No findings detected.");
    expect(report).toMatch(
      /no supported files|nothing was scanned|empty scan/i,
    );
  });
});
