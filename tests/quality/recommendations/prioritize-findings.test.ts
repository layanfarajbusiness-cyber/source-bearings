import { describe, expect, test } from "vitest";
import {
  calculateFindingPriority,
  createFindingPriority,
  getFindingPriorityBand,
  getFindingPrioritySummary,
  isHighPriorityFinding,
  normalizeFindingPriority,
  prioritizeFindings,
  prioritizeFindingsByImpact,
  sortPrioritizedFindings,
} from "@procli/quality/findings/prioritize-findings";
import type { Finding } from "@procli/quality/findings/finding.types";

function createFinding(overrides: Partial<Finding> = {}): Finding {
  return {
    id: overrides.id ?? "B-001:src/components/Hero.tsx:12:5:abc123",
    ruleId: overrides.ruleId ?? "B-001",
    ruleName: overrides.ruleName ?? "Oversized Component",
    category: overrides.category ?? "ui",
    severity: overrides.severity ?? "warning",
    confidence: overrides.confidence ?? "confirmed",
    filePath: overrides.filePath ?? "src/components/Hero.tsx",
    line: overrides.line ?? 12,
    column: overrides.column ?? 5,
    title: overrides.title ?? "Oversized component",
    message: overrides.message ?? "Component is too large.",
    evidence: overrides.evidence ?? [],
    recommendation:
      overrides.recommendation ?? "Split the component into smaller parts.",
    fingerprint: overrides.fingerprint ?? "fingerprint-1",
    createdAt: overrides.createdAt ?? "2026-01-01T00:00:00.000Z",
    ...overrides,
  } as Finding;
}

describe("prioritize-findings", () => {
  test("prioritizes critical confirmed findings highest", () => {
    const finding = createFinding({
      severity: "critical",
      confidence: "confirmed",
      category: "api",
      ruleId: "D-007",
    });

    const priority = calculateFindingPriority(finding);

    expect(priority.score).toBeGreaterThanOrEqual(90);
    expect(priority.band).toBe("highest");
    expect(priority.severityWeight).toBeGreaterThan(0);
    expect(priority.confidenceWeight).toBeGreaterThan(0);
  });

  test("warning confirmed finding is below critical finding", () => {
    const critical = calculateFindingPriority(
      createFinding({
        severity: "critical",
        confidence: "confirmed",
        fingerprint: "critical",
      }),
    );

    const warning = calculateFindingPriority(
      createFinding({
        severity: "warning",
        confidence: "confirmed",
        fingerprint: "warning",
      }),
    );

    expect(critical.score).toBeGreaterThan(warning.score);
  });

  test("confirmed finding is above likely and possible when severity is same", () => {
    const confirmed = calculateFindingPriority(
      createFinding({
        severity: "warning",
        confidence: "confirmed",
      }),
    );

    const likely = calculateFindingPriority(
      createFinding({
        severity: "warning",
        confidence: "likely",
      }),
    );

    const possible = calculateFindingPriority(
      createFinding({
        severity: "warning",
        confidence: "possible",
      }),
    );

    expect(confirmed.score).toBeGreaterThan(likely.score);
    expect(likely.score).toBeGreaterThan(possible.score);
  });

  test("API and boundary categories receive impact boost", () => {
    const api = calculateFindingPriority(
      createFinding({
        category: "api",
        severity: "warning",
        confidence: "confirmed",
      }),
    );

    const ui = calculateFindingPriority(
      createFinding({
        category: "ui",
        severity: "warning",
        confidence: "confirmed",
      }),
    );

    expect(api.score).toBeGreaterThanOrEqual(ui.score);
    expect(api.impactWeight).toBeGreaterThanOrEqual(ui.impactWeight);
  });

  test("entrypoint and route files receive location boost", () => {
    const route = calculateFindingPriority(
      createFinding({
        filePath: "src/app/api/users/route.ts",
        severity: "warning",
        confidence: "confirmed",
      }),
    );

    const utility = calculateFindingPriority(
      createFinding({
        filePath: "src/lib/format.ts",
        severity: "warning",
        confidence: "confirmed",
      }),
    );

    expect(route.score).toBeGreaterThanOrEqual(utility.score);
    expect(route.locationWeight).toBeGreaterThanOrEqual(utility.locationWeight);
  });

  test("created priority includes normalized finding identity", () => {
    const finding = createFinding({
      ruleId: "D-007",
      filePath: "./src\\app\\api\\users\\route.ts",
      line: 20,
      column: 3,
      fingerprint: "missing-validation",
    });

    const priority = createFindingPriority({
      finding,
      score: 95,
      band: "highest",
      severityWeight: 40,
      confidenceWeight: 25,
      impactWeight: 20,
      locationWeight: 10,
      reason: "Critical confirmed API issue.",
    });

    expect(priority.finding).toBe(finding);
    expect(priority.ruleId).toBe("D-007");
    expect(priority.filePath).toBe("src/app/api/users/route.ts");
    expect(priority.line).toBe(20);
    expect(priority.column).toBe(3);
    expect(priority.fingerprint).toBe("missing-validation");
    expect(priority.score).toBe(95);
    expect(priority.band).toBe("highest");
    expect(priority.reason).toBe("Critical confirmed API issue.");
  });

  test("normalizes weak priority values safely", () => {
    const priority = normalizeFindingPriority({
      finding: createFinding({
        ruleId: "A-001",
        filePath: "./README.md",
      }),
      score: -10,
      band: "urgent",
      severityWeight: -1,
      confidenceWeight: -2,
      impactWeight: -3,
      locationWeight: -4,
      reason: " ",
    });

    expect(priority.score).toBe(0);
    expect(priority.band).toBe("low");
    expect(priority.severityWeight).toBe(0);
    expect(priority.confidenceWeight).toBe(0);
    expect(priority.impactWeight).toBe(0);
    expect(priority.locationWeight).toBe(0);
    expect(priority.reason).toBe("Priority calculated from severity, confidence, impact, and location.");
  });

  test("caps priority score at 100", () => {
    const priority = normalizeFindingPriority({
      finding: createFinding({
        severity: "critical",
        confidence: "confirmed",
      }),
      score: 999,
      band: "highest",
      severityWeight: 999,
      confidenceWeight: 999,
      impactWeight: 999,
      locationWeight: 999,
      reason: "High risk.",
    });

    expect(priority.score).toBe(100);
  });

  test("gets finding priority band from score", () => {
    expect(getFindingPriorityBand(95)).toBe("highest");
    expect(getFindingPriorityBand(75)).toBe("high");
    expect(getFindingPriorityBand(45)).toBe("medium");
    expect(getFindingPriorityBand(20)).toBe("low");
    expect(getFindingPriorityBand(-10)).toBe("low");
    expect(getFindingPriorityBand(999)).toBe("highest");
  });

  test("prioritizes a list of findings", () => {
    const findings = [
      createFinding({
        severity: "info",
        confidence: "possible",
        ruleId: "A-001",
        fingerprint: "info",
      }),
      createFinding({
        severity: "critical",
        confidence: "confirmed",
        ruleId: "D-007",
        category: "api",
        filePath: "src/app/api/users/route.ts",
        fingerprint: "critical",
      }),
      createFinding({
        severity: "warning",
        confidence: "likely",
        ruleId: "B-001",
        fingerprint: "warning",
      }),
    ];

    const prioritized = prioritizeFindings(findings);

    expect(prioritized).toHaveLength(3);
    expect(prioritized[0]?.finding.fingerprint).toBe("critical");
    expect(prioritized[0]?.score).toBeGreaterThanOrEqual(
      prioritized[1]?.score ?? 0,
    );
    expect(prioritized[1]?.score).toBeGreaterThanOrEqual(
      prioritized[2]?.score ?? 0,
    );
  });

  test("prioritizeFindings does not mutate original findings", () => {
    const findings = [
      createFinding({
        severity: "info",
        fingerprint: "info",
      }),
      createFinding({
        severity: "critical",
        fingerprint: "critical",
      }),
    ];

    const prioritized = prioritizeFindings(findings);

    expect(prioritized).toHaveLength(2);
    expect(findings.map((finding) => finding.severity)).toEqual([
      "info",
      "critical",
    ]);
  });

  test("sorts prioritized findings by score, severity, confidence, and location", () => {
    const prioritized = [
      createFindingPriority({
        finding: createFinding({
          severity: "warning",
          confidence: "possible",
          filePath: "src/z.ts",
          fingerprint: "low",
        }),
        score: 40,
        band: "medium",
        severityWeight: 20,
        confidenceWeight: 5,
        impactWeight: 10,
        locationWeight: 5,
      }),
      createFindingPriority({
        finding: createFinding({
          severity: "critical",
          confidence: "confirmed",
          filePath: "src/a.ts",
          fingerprint: "high",
        }),
        score: 95,
        band: "highest",
        severityWeight: 40,
        confidenceWeight: 25,
        impactWeight: 20,
        locationWeight: 10,
      }),
    ];

    const sorted = sortPrioritizedFindings(prioritized);

    expect(sorted.map((item) => item.fingerprint)).toEqual(["high", "low"]);
    expect(sorted).not.toBe(prioritized);
  });

  test("prioritizeFindingsByImpact groups high impact findings first", () => {
    const findings = [
      createFinding({
        category: "structure",
        severity: "info",
        confidence: "possible",
        filePath: "README.md",
        fingerprint: "readme",
      }),
      createFinding({
        category: "api",
        severity: "critical",
        confidence: "confirmed",
        filePath: "src/app/api/users/route.ts",
        fingerprint: "api",
      }),
    ];

    const prioritized = prioritizeFindingsByImpact(findings);

    expect(prioritized[0]?.finding.fingerprint).toBe("api");
    expect(prioritized[0]?.impactWeight).toBeGreaterThanOrEqual(
      prioritized[1]?.impactWeight ?? 0,
    );
  });

  test("detects high priority findings", () => {
    const high = createFindingPriority({
      finding: createFinding({
        severity: "critical",
        confidence: "confirmed",
      }),
      score: 90,
      band: "highest",
      severityWeight: 40,
      confidenceWeight: 25,
      impactWeight: 15,
      locationWeight: 10,
    });

    const low = createFindingPriority({
      finding: createFinding({
        severity: "info",
        confidence: "possible",
      }),
      score: 20,
      band: "low",
      severityWeight: 5,
      confidenceWeight: 5,
      impactWeight: 5,
      locationWeight: 5,
    });

    expect(isHighPriorityFinding(high)).toBe(true);
    expect(isHighPriorityFinding(low)).toBe(false);
  });

  test("creates priority summary", () => {
    const prioritized = prioritizeFindings([
      createFinding({
        severity: "critical",
        confidence: "confirmed",
        category: "api",
        fingerprint: "critical",
      }),
      createFinding({
        severity: "warning",
        confidence: "likely",
        category: "ui",
        fingerprint: "warning",
      }),
      createFinding({
        severity: "info",
        confidence: "possible",
        category: "structure",
        fingerprint: "info",
      }),
    ]);

    const summary = getFindingPrioritySummary(prioritized);

    expect(summary.totalFindings).toBe(3);
    expect(summary.highestPriorityFindings).toBeGreaterThanOrEqual(1);
    expect(summary.highPriorityFindings).toBeGreaterThanOrEqual(0);
    expect(summary.mediumPriorityFindings).toBeGreaterThanOrEqual(0);
    expect(summary.lowPriorityFindings).toBeGreaterThanOrEqual(0);
    expect(summary.topScore).toBeGreaterThanOrEqual(summary.averageScore);
    expect(summary.hasHighPriorityFindings).toBe(true);
  });

  test("summary handles empty priorities", () => {
    const summary = getFindingPrioritySummary([]);

    expect(summary.totalFindings).toBe(0);
    expect(summary.highestPriorityFindings).toBe(0);
    expect(summary.highPriorityFindings).toBe(0);
    expect(summary.mediumPriorityFindings).toBe(0);
    expect(summary.lowPriorityFindings).toBe(0);
    expect(summary.topScore).toBe(0);
    expect(summary.averageScore).toBe(0);
    expect(summary.hasHighPriorityFindings).toBe(false);
  });

  test("handles unknown severity and confidence safely", () => {
    const priority = calculateFindingPriority(
      createFinding({
        severity: "high" as Finding["severity"],
        confidence: "certain" as Finding["confidence"],
      }),
    );

    expect(priority.score).toBeGreaterThanOrEqual(0);
    expect(priority.score).toBeLessThanOrEqual(100);
    expect(priority.band).toMatch(/highest|high|medium|low/);
  });

  test("handles blank category and path safely", () => {
    const priority = calculateFindingPriority(
      createFinding({
        category: "",
        filePath: "",
        ruleId: "",
        fingerprint: "",
      }),
    );

    expect(priority.ruleId).toBe("unknown");
    expect(priority.filePath).toBe("unknown");
    expect(priority.fingerprint).toBeDefined();
    expect(priority.score).toBeGreaterThanOrEqual(0);
  });

  test("same finding produces stable priority", () => {
    const first = calculateFindingPriority(
      createFinding({
        ruleId: "D-007",
        category: "api",
        severity: "critical",
        confidence: "confirmed",
        filePath: "./src/app/api/users/route.ts",
        fingerprint: "same",
      }),
    );

    const second = calculateFindingPriority(
      createFinding({
        ruleId: "D-007",
        category: "api",
        severity: "critical",
        confidence: "confirmed",
        filePath: "src\\app\\api\\users\\route.ts",
        fingerprint: "same",
      }),
    );

    expect(second.score).toBe(first.score);
    expect(second.band).toBe(first.band);
    expect(second.filePath).toBe("src/app/api/users/route.ts");
  });

  test("respects maxFindings option", () => {
    const prioritized = prioritizeFindings(
      [
        createFinding({
          severity: "critical",
          fingerprint: "one",
        }),
        createFinding({
          severity: "warning",
          fingerprint: "two",
        }),
        createFinding({
          severity: "info",
          fingerprint: "three",
        }),
      ],
      {
        maxFindings: 2,
      },
    );

    expect(prioritized).toHaveLength(2);
  });

  test("handles empty findings list", () => {
    expect(prioritizeFindings([])).toEqual([]);
    expect(prioritizeFindingsByImpact([])).toEqual([]);

    const sorted = sortPrioritizedFindings([]);

    expect(sorted).toEqual([]);
  });

  test("normalizes Windows paths in prioritized findings", () => {
    const prioritized = prioritizeFindings([
      createFinding({
        filePath: "src\\components\\Hero.tsx",
        fingerprint: "hero",
      }),
    ]);

    expect(prioritized[0]?.filePath).toBe("src/components/Hero.tsx");
  });
});