import { describe, expect, it } from "vitest";
import {
  buildGroupSummaries,
  gradeFromHealthPercent,
  normalizeFindingGroup,
  statusFromHealthPercent,
  summarizeFindingGroups,
} from "@procli/quality/findings/summarize-finding-groups";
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

describe("summarizeFindingGroups", () => {
  it("builds grouped finding counts", () => {
    const result = buildGroupSummaries([
      finding({ id: "a", category: "maintainability", severity: "warning" }),
      finding({ id: "b", category: "maintainability", severity: "info" }),
      finding({ id: "c", category: "typescript", severity: "critical" }),
    ]);

    expect(result).toHaveLength(2);

    const maintainability = result.find((group) => group.group === "maintainability");
    const typeSafety = result.find((group) => group.group === "typeSafety");

    expect(maintainability?.count).toBe(2);
    expect(maintainability?.warningCount).toBe(1);
    expect(maintainability?.infoCount).toBe(1);

    expect(typeSafety?.count).toBe(1);
    expect(typeSafety?.criticalCount).toBe(1);
    expect(typeSafety?.label).toBe("Type Safety");
  });

  it("returns weakest groups and top findings", () => {
    const result = summarizeFindingGroups(
      [
        finding({
          id: "critical-api",
          category: "api",
          severity: "critical",
          confidence: "confirmed",
          filePath: "src/app/api/users/route.ts",
        }),
        finding({
          id: "warning-maintainability",
          category: "maintainability",
          severity: "warning",
        }),
        finding({
          id: "info-ui",
          category: "ui",
          severity: "info",
        }),
      ],
      {
        healthPercent: 72,
        topGroups: 2,
        topFindings: 1,
      },
    );

    expect(result.healthPercent).toBe(72);
    expect(result.grade).toBe("C");
    expect(result.status).toBe("Needs cleanup");
    expect(result.totalFindings).toBe(3);
    expect(result.weakestGroups).toHaveLength(2);
    expect(result.weakestGroups[0]?.group).toBe("api");
    expect(result.topFindings).toHaveLength(1);
    expect(result.topFindings[0]?.id).toBe("critical-api");
  });

  it("normalizes related categories into user-friendly groups", () => {
    expect(normalizeFindingGroup("typescript")).toBe("typeSafety");
    expect(normalizeFindingGroup("type-safety")).toBe("typeSafety");
    expect(normalizeFindingGroup("accessibility")).toBe("ui");
    expect(normalizeFindingGroup("data")).toBe("api");
  });

  it("maps health percent to stable grades", () => {
    expect(gradeFromHealthPercent(95)).toBe("A");
    expect(gradeFromHealthPercent(85)).toBe("B");
    expect(gradeFromHealthPercent(75)).toBe("C");
    expect(gradeFromHealthPercent(65)).toBe("D");
    expect(gradeFromHealthPercent(40)).toBe("F");
  });

  it("maps health percent to clear status text", () => {
    expect(statusFromHealthPercent(95)).toBe("Excellent");
    expect(statusFromHealthPercent(85)).toBe("Good");
    expect(statusFromHealthPercent(75)).toBe("Needs cleanup");
    expect(statusFromHealthPercent(65)).toBe("Risky");
    expect(statusFromHealthPercent(40)).toBe("High risk");
  });

  it("handles empty findings safely", () => {
    const result = summarizeFindingGroups([], {
      healthPercent: 100,
    });

    expect(result.totalFindings).toBe(0);
    expect(result.groups).toEqual([]);
    expect(result.weakestGroups).toEqual([]);
    expect(result.topFindings).toEqual([]);
  });
});
