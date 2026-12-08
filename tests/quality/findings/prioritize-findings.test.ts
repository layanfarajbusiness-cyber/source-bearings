import { describe, expect, it } from "vitest";
import {
  getPriorityBand,
  prioritizeFindings,
  rankFinding,
} from "@procli/quality/findings/prioritize-findings";
import type { Finding } from "@procli/quality/findings/finding.types";

function finding(overrides: Partial<Finding> = {}): Finding {
  return {
    id: "finding-1",
    ruleId: "TEST",
    ruleName: "Test rule",
    category: "maintainability",
    severity: "warning",
    confidence: "likely",
    maturity: "stable",
    filePath: "src/app/page.tsx",
    startLine: 1,
    startColumn: 1,
    line: 1,
    column: 1,
    fingerprint: "TEST:src/app/page.tsx:1",
    title: "Test finding",
    message: "Test finding",
    problem: "Test finding",
    evidence: ["test evidence"],
    whyItMatters: "It matters.",
    recommendation: "Fix it.",
    impactAreas: ["maintainability"],
    relatedFiles: [],
    tags: ["maintainability"],
    dedupeKey: "TEST:src/app/page.tsx:1",
    createdAt: "2026-01-01T00:00:00.000Z",
    ...overrides,
  } as Finding;
}

describe("prioritizeFindings", () => {
  it("ranks critical confirmed findings above warning findings", () => {
    const low = finding({
      id: "low",
      severity: "warning",
      confidence: "likely",
      ruleId: "LOW",
      title: "Low priority",
    });

    const high = finding({
      id: "high",
      severity: "critical",
      confidence: "confirmed",
      ruleId: "HIGH",
      title: "High priority",
    });

    const result = prioritizeFindings([low, high]);

    expect(result[0]?.id).toBe("high");
    expect(result[0]?.priorityScore).toBeGreaterThan(result[1]!.priorityScore);
  });

  it("adds useful priority metadata without mutating the original finding", () => {
    const original = finding();
    const ranked = rankFinding(original);

    expect(ranked.priorityScore).toBeGreaterThan(0);
    expect(ranked.priorityBand).toBeDefined();
    expect(ranked.priorityReasons.length).toBeGreaterThan(0);
    expect((original as { priorityScore?: number }).priorityScore).toBeUndefined();
  });

  it("limits the number of returned findings", () => {
    const findings = Array.from({ length: 20 }, (_, index) =>
      finding({
        id: `finding-${index}`,
        ruleId: `R${index}`,
        title: `Finding ${index}`,
        severity: index === 19 ? "critical" : "warning",
      }),
    );

    const result = prioritizeFindings(findings, { maxFindings: 5 });

    expect(result).toHaveLength(5);
    expect(result[0]?.id).toBe("finding-19");
  });

  it("filters findings below the minimum confidence", () => {
    const confirmed = finding({
      id: "confirmed",
      confidence: "confirmed",
      ruleId: "CONFIRMED",
    });

    const heuristic = finding({
      id: "heuristic",
      confidence: "heuristic",
      ruleId: "HEURISTIC",
    });

    const result = prioritizeFindings([confirmed, heuristic], {
      minConfidence: "likely",
    });

    expect(result.map((item) => item.id)).toEqual(["confirmed"]);
  });

  it("can exclude info findings", () => {
    const warning = finding({
      id: "warning",
      severity: "warning",
      ruleId: "WARNING",
    });

    const info = finding({
      id: "info",
      severity: "info",
      ruleId: "INFO",
    });

    const result = prioritizeFindings([warning, info], {
      includeInfo: false,
    });

    expect(result.map((item) => item.id)).toEqual(["warning"]);
  });

  it("assigns stable priority bands", () => {
    expect(getPriorityBand(150)).toBe("critical");
    expect(getPriorityBand(120)).toBe("high");
    expect(getPriorityBand(80)).toBe("medium");
    expect(getPriorityBand(20)).toBe("low");
  });

  it("prioritizes important project paths over generated files when otherwise similar", () => {
    const apiFinding = finding({
      id: "api",
      filePath: "src/app/api/users/route.ts",
      ruleId: "API",
    });

    const generatedFinding = finding({
      id: "generated",
      filePath: "src/generated/types.generated.ts",
      ruleId: "GENERATED",
    });

    const result = prioritizeFindings([generatedFinding, apiFinding]);

    expect(result[0]?.id).toBe("api");
  });
});
