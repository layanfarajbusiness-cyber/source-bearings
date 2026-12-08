import { describe, expect, it } from "vitest";
import { applyPublicReportScoreCeiling } from "@procli/quality/reporting/public-report-score-ceiling";

describe("public report score ceiling", () => {
  it("keeps hygiene-only projects from collapsing", () => {
    const score = applyPublicReportScoreCeiling({
      score: 96,
      criticalCount: 0,
      warningCount: 3,
      infoCount: 0,
      totalFindings: 3,
      filesScanned: 6,
      findings: [
        { ruleId: "A-001", severity: "warning", title: "Project is missing a root README" },
        { ruleId: "A-002", severity: "warning", title: "Project is missing a root .gitignore" },
        { ruleId: "A-005", severity: "warning", title: "package.json is missing important project scripts" },
      ],
    });

    expect(score).toBe(96);
  });

  it("caps near-perfect scores when hygiene findings combine with engineering signals", () => {
    const score = applyPublicReportScoreCeiling({
      score: 96,
      criticalCount: 0,
      warningCount: 5,
      infoCount: 1,
      totalFindings: 6,
      filesScanned: 6,
      findings: [
        { ruleId: "A-001", severity: "warning", title: "Project is missing a root README" },
        { ruleId: "A-002", severity: "warning", title: "Project is missing a root .gitignore" },
        { ruleId: "A-005", severity: "warning", title: "package.json is missing important project scripts" },
        { ruleId: "E-001", severity: "warning", title: "Explicit any weakens TypeScript safety" },
        { ruleId: "G-002", severity: "warning", title: "TypeScript allowJs is enabled" },
        { ruleId: "T-001", severity: "info", title: "Production source file is missing test coverage" },
      ],
    });

    expect(score).toBeLessThanOrEqual(90);
  });
});
