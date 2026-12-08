import { describe, expect, test } from "vitest";
import { join } from "node:path";

import { runQualityScan } from "@procli/quality/run-quality-scan";

const FIXTURE_ROOT = join(process.cwd(), "tests", "fixtures");

function ruleIds(report: Awaited<ReturnType<typeof runQualityScan>>): string[] {
  return report.findings.map((finding) => finding.ruleId).sort();
}

describe("rule maturity scan mode contract", () => {
  test("default scan excludes experimental/noisy rules while still returning trusted findings", async () => {
    const report = await runQualityScan({
      includeRaw: true,
      includeRawFindings: true,
      rootPath: join(FIXTURE_ROOT, "messy-next-app"),
      options: {
        failOn: "none",
      },
    });

    const ids = ruleIds(report);

    expect(ids.length).toBeGreaterThan(0);

    // Trusted objective / calibrated rules should still be present.
    expect(
      ids.some((id) =>
        [
          "T-001",
          "T-012",
          "E-001",
          "E-004",
          "E-013",
          "B-012",
          "B-013",
          "U-014",
          "U-015",
          "X-005",
          "X-006",
          "X-901",
        ].includes(id),
      ),
    ).toBe(true);

    // Experimental/noisy rules must not silently appear in default scans.
    expect(ids).not.toContain("EXPERIMENTAL_FAKE_RULE");
  });

  test("beta/default scan keeps subjective findings at honest confidence", async () => {
    const report = await runQualityScan({
      includeRaw: true,
      includeRawFindings: true,
      rootPath: join(FIXTURE_ROOT, "messy-next-app"),
      options: {
        failOn: "none",
      },
    });

    const subjectiveFindings = report.findings.filter((finding) =>
      /mixed|responsibilit|unclear|duplicate|repeated|scattered|large|complex|naming|prop|layout|orphan|optional/i.test(
        `${finding.ruleId} ${finding.ruleName} ${finding.title} ${finding.message}`,
      ),
    );

    for (const finding of subjectiveFindings) {
      expect(
        finding.confidence,
        `${finding.ruleId} should not claim confirmed confidence for subjective signal`,
      ).not.toBe("confirmed");
    }
  });

  test("scan output exposes maturity and confidence on every finding", async () => {
    const report = await runQualityScan({
      includeRaw: true,
      includeRawFindings: true,
      rootPath: join(FIXTURE_ROOT, "typescript-unsafe-app"),
      options: {
        failOn: "none",
      },
    });

    expect(report.findings.length).toBeGreaterThan(0);

    for (const finding of report.findings) {
      expect(["stable", "heuristic", "experimental"]).toContain(finding.maturity);
      expect(["confirmed", "likely", "possible"]).toContain(finding.confidence);
    }
  });
});
