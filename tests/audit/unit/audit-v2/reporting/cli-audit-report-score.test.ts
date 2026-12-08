import { describe, expect, test } from "vitest";
import {
  calculateAuditSecurityScore,
  formatAuditCliReport,
  getLaunchReadinessLabel,
  gradeAuditSecurityScore,
} from "@procli/audit/reporting/cli-audit-report";
import { expectedAuditV2PatternIds } from "@procli/audit/patterns/pattern-registry";

describe("audit CLI report score UX", () => {
  test("renders quality-style audit summary with score and launch readiness", () => {
    const report = formatAuditCliReport({
      rootDir: ".",
      fileCount: 100,
      findingCount: 10,
      launchBlockingCount: 4,
      findingGroups: [],
      auditV2Contract: {
        patternsRun: expectedAuditV2PatternIds.length,
        patternIdsRun: [],
        findingCount: 10,
      },
      findings: [],
    });

    expect(report).toContain("PROCLI AUDIT REPORT");
    expect(report).toContain("Security score:");
    expect(report).toContain("Launch readiness: Not ready");
    expect(report).toContain(
      "Findings grouped: 10 finding(s) across 0 file(s)",
    );
    expect(report).toContain("Files scanned: 100");
    expect(report).toContain("Launch-blocking findings: 4");
    expect(report).toContain(
      `Contract coverage: ${expectedAuditV2PatternIds.length} pattern(s) checked`,
    );
  });

  test("scores clean audit as 100 A+", () => {
    expect(
      calculateAuditSecurityScore({ findingCount: 0, launchBlockingCount: 0 }),
    ).toBe(100);
    expect(gradeAuditSecurityScore(100)).toBe("A+");
    expect(getLaunchReadinessLabel(0, 0)).toBe("Ready for security review");
  });

  test("does not call non-blocking security findings launch-ready A+", () => {
    const score = calculateAuditSecurityScore({
      findingCount: 1,
      launchBlockingCount: 0,
    });

    expect(score).toBeLessThan(97);
    expect(score).toBeGreaterThanOrEqual(85);
    expect(gradeAuditSecurityScore(score)).not.toBe("A+");
    expect(getLaunchReadinessLabel(0, 1)).toBe("Review required");
  });

  test("heavily penalizes launch-blocking findings", () => {
    const score = calculateAuditSecurityScore({
      findingCount: 67,
      launchBlockingCount: 59,
    });

    expect(score).toBeLessThanOrEqual(15);
    expect(gradeAuditSecurityScore(score)).toBe("F");
    expect(getLaunchReadinessLabel(59)).toBe("Not ready");
  });

  test("calibrates one low finding as low penalty", () => {
    const score = calculateAuditSecurityScore({
      fileCount: 100,
      findingCount: 1,
      launchBlockingCount: 0,
      findings: [finding({ severity: "info", confidence: "high" })],
    });

    expect(score).toBeGreaterThanOrEqual(95);
  });

  test("calibrates one medium finding without tanking score to 70", () => {
    const score = calculateAuditSecurityScore({
      fileCount: 100,
      findingCount: 1,
      launchBlockingCount: 0,
      findings: [finding({ severity: "warning", confidence: "high" })],
    });

    expect(score).toBeGreaterThan(85);
  });

  test("calibrates medium-confidence P16 configuration review as light score impact", () => {
    const score = calculateAuditSecurityScore({
      fileCount: 100,
      findingCount: 1,
      launchBlockingCount: 0,
      findings: [
        finding({
          patternId: "P16-V2",
          severity: "warning",
          confidence: "medium",
        }),
      ],
    });

    expect(score).toBeGreaterThanOrEqual(90);
    expect(gradeAuditSecurityScore(score)).toMatch(/^A/);
  });

  test("calibrates one medium-confidence P16 review lightly in tiny repos", () => {
    const score = calculateAuditSecurityScore({
      fileCount: 1,
      findingCount: 1,
      launchBlockingCount: 0,
      findings: [
        finding({
          patternId: "P16-V2",
          severity: "warning",
          confidence: "medium",
        }),
      ],
    });

    expect(score).toBeGreaterThanOrEqual(90);
    expect(gradeAuditSecurityScore(score)).toMatch(/^A/);
  });

  test("calibrates one low-confidence high finding as review-worthy but not failing", () => {
    const score = calculateAuditSecurityScore({
      fileCount: 100,
      findingCount: 1,
      launchBlockingCount: 0,
      findings: [
        finding({
          patternId: "P04-V2",
          severity: "high",
          confidence: "low",
          status: "low_confidence",
        }),
      ],
    });

    expect(score).toBeGreaterThanOrEqual(90);
    expect(gradeAuditSecurityScore(score)).toMatch(/^A/);
  });

  test("multiple confirmed high findings still reduce score significantly", () => {
    const score = calculateAuditSecurityScore({
      fileCount: 100,
      findingCount: 4,
      launchBlockingCount: 4,
      findings: [
        finding({ severity: "high", confidence: "high" }),
        finding({ severity: "high", confidence: "high" }),
        finding({ severity: "high", confidence: "high" }),
        finding({ severity: "high", confidence: "high" }),
      ],
    });

    expect(score).toBeLessThanOrEqual(65);
  });

  test("likely high findings have moderate score impact", () => {
    const confirmedScore = calculateAuditSecurityScore({
      fileCount: 100,
      findingCount: 1,
      launchBlockingCount: 1,
      findings: [finding({ severity: "high", confidence: "high" })],
    });
    const likelyScore = calculateAuditSecurityScore({
      fileCount: 100,
      findingCount: 1,
      launchBlockingCount: 0,
      findings: [finding({ severity: "high", confidence: "medium" })],
    });

    expect(likelyScore).toBeGreaterThan(confirmedScore);
    expect(likelyScore).toBeGreaterThanOrEqual(88);
    expect(likelyScore).toBeLessThan(97);
  });

  test("review-heavy reports do not look failed without confirmed issues", () => {
    const score = calculateAuditSecurityScore({
      fileCount: 10,
      findingCount: 8,
      launchBlockingCount: 0,
      findings: Array.from({ length: 8 }, () =>
        finding({
          patternId: "P04-V2",
          severity: "high",
          confidence: "low",
          status: "low_confidence",
        }),
      ),
    });

    expect(score).toBeGreaterThanOrEqual(80);
    expect(gradeAuditSecurityScore(score)).toMatch(/^[AB]$/);
  });

  test("critical findings remain impactful", () => {
    const score = calculateAuditSecurityScore({
      fileCount: 100,
      findingCount: 1,
      launchBlockingCount: 1,
      findings: [finding({ severity: "critical", confidence: "high" })],
    });

    expect(score).toBeLessThanOrEqual(72);
    expect(score).toBeGreaterThanOrEqual(55);
  });

  test("score rises as criticals are fixed (no ceiling pinning)", () => {
    const scoreFor = (criticals: number) =>
      calculateAuditSecurityScore({
        fileCount: 100,
        findingCount: criticals,
        launchBlockingCount: criticals,
        findings: Array.from({ length: criticals }, () =>
          finding({ severity: "critical", confidence: "high" }),
        ),
      });

    const three = scoreFor(3);
    const two = scoreFor(2);
    const one = scoreFor(1);
    const zero = calculateAuditSecurityScore({
      fileCount: 100,
      findingCount: 0,
      launchBlockingCount: 0,
      findings: [],
    });

    // Strictly increasing as each critical is fixed — the old hard ceilings
    // pinned the score so intermediate fixes produced no movement.
    expect(two).toBeGreaterThan(three);
    expect(one).toBeGreaterThan(two);
    expect(zero).toBeGreaterThan(one);
    expect(zero).toBe(100);
  });

  test("fixing non-blocking issues moves the score even while a critical remains", () => {
    const withCriticalAndWarnings = calculateAuditSecurityScore({
      fileCount: 40,
      findingCount: 9,
      launchBlockingCount: 1,
      findings: [
        finding({ severity: "critical", confidence: "high" }),
        ...Array.from({ length: 8 }, () =>
          finding({ severity: "warning", confidence: "high" }),
        ),
      ],
    });

    const withCriticalAndFewerWarnings = calculateAuditSecurityScore({
      fileCount: 40,
      findingCount: 3,
      launchBlockingCount: 1,
      findings: [
        finding({ severity: "critical", confidence: "high" }),
        ...Array.from({ length: 2 }, () =>
          finding({ severity: "warning", confidence: "high" }),
        ),
      ],
    });

    // Responsiveness: cleaning up warnings improves the score even though the
    // critical is still present, instead of being frozen at a ceiling.
    expect(withCriticalAndFewerWarnings).toBeGreaterThan(withCriticalAndWarnings);
  });
});

function finding(overrides: {
  patternId?: string;
  severity?: "critical" | "high" | "warning" | "info";
  confidence?: "high" | "medium" | "low";
  status?: "found" | "low_confidence";
} = {}) {
  return {
    patternId: overrides.patternId ?? "P10-V2",
    severity: overrides.severity ?? "warning",
    confidence: overrides.confidence ?? "high",
    status: overrides.status ?? "found",
  };
}
