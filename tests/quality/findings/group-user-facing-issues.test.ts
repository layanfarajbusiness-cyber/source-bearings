import { describe, expect, it } from "vitest";
import {
  countUserFacingIssues,
  createIssueGroupKey,
  groupUserFacingIssues,
  normalizeUserFacingIssueTitle,
} from "@procli/quality/findings/group-user-facing-issues";
import type { Finding } from "@procli/quality/findings/finding.types";

function finding(overrides: Partial<Finding> = {}): Finding {
  return {
    id: "finding-1",
    ruleId: "D-002",
    ruleName: "API request has no visible error handling",
    category: "api",
    severity: "warning",
    confidence: "likely",
    maturity: "stable",
    filePath: "src/app/api/users/route.ts",
    startLine: 10,
    startColumn: 1,
    line: 10,
    column: 1,
    fingerprint: "D-002:src/app/api/users/route.ts:10",
    title: "API request has no visible error handling",
    message: "API request has no visible error handling",
    problem: "API request has no visible error handling",
    evidence: [],
    whyItMatters: "It matters.",
    recommendation: "Add error handling.",
    relatedFiles: [],
    impactAreas: ["runtime"],
    tags: ["api"],
    ...overrides,
  };
}

describe("groupUserFacingIssues", () => {
  it("groups repeated raw findings into one user-facing issue", () => {
    const groups = groupUserFacingIssues([
      finding({ id: "a", line: 10, fingerprint: "a" }),
      finding({ id: "b", line: 20, fingerprint: "b" }),
      finding({ id: "c", line: 30, fingerprint: "c" }),
    ]);

    expect(groups).toHaveLength(1);
    expect(groups[0]?.title).toBe("Add visible error handling to API requests");
    expect(groups[0]?.relatedFindingCount).toBe(3);
    expect(groups[0]?.sampleLocations).toEqual([
      "src/app/api/users/route.ts:10",
      "src/app/api/users/route.ts:20",
      "src/app/api/users/route.ts:30",
    ]);
  });

  it("keeps raw finding ids and rule ids for technical reports", () => {
    const groups = groupUserFacingIssues([
      finding({ id: "finding-a", ruleId: "D-002", fingerprint: "a" }),
      finding({ id: "finding-b", ruleId: "D-010", fingerprint: "b" }),
    ]);

    expect(groups[0]?.rawFindingIds).toEqual(["finding-a", "finding-b"]);
    expect(groups[0]?.ruleIds).toEqual(["D-002", "D-010"]);
  });

  it("sorts higher priority issue groups first", () => {
    const groups = groupUserFacingIssues([
      finding({
        id: "info",
        severity: "info",
        category: "structure",
        title: "Missing README",
        ruleId: "A-001",
      }),
      finding({
        id: "critical",
        severity: "critical",
        category: "api",
        title: "API request has no visible error handling",
        ruleId: "D-002",
      }),
    ]);

    expect(groups[0]?.title).toBe("Add visible error handling to API requests");
    expect(groups[0]?.priority).toBe("highest");
  });

  it("can exclude info findings from user-facing issue groups", () => {
    const groups = groupUserFacingIssues(
      [
        finding({
          id: "info",
          severity: "info",
          category: "structure",
          title: "Missing README",
          ruleId: "A-001",
        }),
      ],
      {
        includeInfo: false,
      },
    );

    expect(groups).toEqual([]);
  });

  it("limits the number of groups and sample locations", () => {
    const groups = groupUserFacingIssues(
      [
        finding({ id: "a", line: 1, fingerprint: "a" }),
        finding({ id: "b", line: 2, fingerprint: "b" }),
        finding({ id: "c", line: 3, fingerprint: "c" }),
      ],
      {
        maxGroups: 1,
        maxSampleLocations: 2,
      },
    );

    expect(groups).toHaveLength(1);
    expect(groups[0]?.sampleLocations).toHaveLength(2);
  });

  it("normalizes common technical titles into user action titles", () => {
    expect(
      normalizeUserFacingIssueTitle(
        finding({ title: "Explicit any weakens TypeScript safety" }),
      ),
    ).toBe("Reduce unsafe TypeScript usage");

    expect(
      normalizeUserFacingIssueTitle(
        finding({ title: "Source file is too large" }),
      ),
    ).toBe("Split oversized source files");
  });

  it("creates stable group keys", () => {
    const key = createIssueGroupKey(finding());

    expect(key).toBe("api:add-visible-error-handling-to-api-requests:warning");
  });

  it("handles empty input safely", () => {
    expect(groupUserFacingIssues([])).toEqual([]);
  });
});

describe("countUserFacingIssues", () => {
  function distinctFindings(count: number): Finding[] {
    return Array.from({ length: count }, (_unused, index) =>
      finding({
        id: `finding-${index}`,
        ruleId: `RULE-${index}`,
        title: `Distinct quality issue number ${index}`,
        problem: `Distinct quality issue number ${index}`,
        message: `Distinct quality issue number ${index}`,
        fingerprint: `RULE-${index}:src/file-${index}.ts:1`,
        filePath: `src/file-${index}.ts`,
      }),
    );
  }

  it("reports the true group count without saturating at the display cap", () => {
    const findings = distinctFindings(63);

    // The display helper is capped, but the counter must reflect reality.
    expect(groupUserFacingIssues(findings)).toHaveLength(50);
    expect(countUserFacingIssues(findings)).toBe(63);
  });

  it("counts distinct grouped issues, not raw findings", () => {
    const findings = [
      finding({ id: "a", fingerprint: "a" }),
      finding({ id: "b", fingerprint: "b" }),
      finding({ id: "c", fingerprint: "c" }),
    ];

    expect(countUserFacingIssues(findings)).toBe(1);
  });

  it("handles empty input safely", () => {
    expect(countUserFacingIssues([])).toBe(0);
  });
});
