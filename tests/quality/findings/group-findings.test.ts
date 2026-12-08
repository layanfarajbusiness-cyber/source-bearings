import { describe, expect, test } from "vitest";
import {
  createFindingGroup,
  flattenFindingGroups,
  getFindingGroupByKey,
  getFindingGroupSummary,
  groupFindings,
  groupFindingsByCategory,
  groupFindingsByConfidence,
  groupFindingsByFile,
  groupFindingsByRule,
  groupFindingsBySeverity,
  sortFindingGroups,
} from "@procli/quality/findings/group-findings";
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

describe("group-findings", () => {
  test("groups findings by severity", () => {
    const findings = [
      createFinding({
        severity: "critical",
        ruleId: "E-006",
        fingerprint: "critical-1",
      }),
      createFinding({
        severity: "warning",
        ruleId: "B-001",
        fingerprint: "warning-1",
      }),
      createFinding({
        severity: "info",
        ruleId: "A-001",
        fingerprint: "info-1",
      }),
      createFinding({
        severity: "critical",
        ruleId: "D-007",
        fingerprint: "critical-2",
      }),
    ];

    const groups = groupFindingsBySeverity(findings);

    expect(groups).toHaveLength(3);
    expect(getFindingGroupByKey(groups, "critical")?.count).toBe(2);
    expect(getFindingGroupByKey(groups, "warning")?.count).toBe(1);
    expect(getFindingGroupByKey(groups, "info")?.count).toBe(1);

    expect(groups[0]?.key).toBe("critical");
    expect(groups[1]?.key).toBe("warning");
    expect(groups[2]?.key).toBe("info");
  });

  test("groups findings by confidence", () => {
    const findings = [
      createFinding({
        confidence: "confirmed",
        fingerprint: "confirmed-1",
      }),
      createFinding({
        confidence: "likely",
        fingerprint: "likely-1",
      }),
      createFinding({
        confidence: "possible",
        fingerprint: "possible-1",
      }),
      createFinding({
        confidence: "confirmed",
        fingerprint: "confirmed-2",
      }),
    ];

    const groups = groupFindingsByConfidence(findings);

    expect(groups).toHaveLength(3);
    expect(getFindingGroupByKey(groups, "confirmed")?.count).toBe(2);
    expect(getFindingGroupByKey(groups, "likely")?.count).toBe(1);
    expect(getFindingGroupByKey(groups, "possible")?.count).toBe(1);

    expect(groups[0]?.key).toBe("confirmed");
    expect(groups[1]?.key).toBe("likely");
    expect(groups[2]?.key).toBe("possible");
  });

  test("groups findings by category", () => {
    const findings = [
      createFinding({
        category: "ui",
        fingerprint: "ui-1",
      }),
      createFinding({
        category: "api",
        ruleId: "D-007",
        fingerprint: "api-1",
      }),
      createFinding({
        category: "typescript",
        ruleId: "E-006",
        fingerprint: "ts-1",
      }),
      createFinding({
        category: "ui",
        ruleId: "B-003",
        fingerprint: "ui-2",
      }),
    ];

    const groups = groupFindingsByCategory(findings);

    expect(groups).toHaveLength(3);
    expect(getFindingGroupByKey(groups, "ui")?.count).toBe(2);
    expect(getFindingGroupByKey(groups, "api")?.count).toBe(1);
    expect(getFindingGroupByKey(groups, "typescript")?.count).toBe(1);
  });

  test("groups findings by rule", () => {
    const findings = [
      createFinding({
        ruleId: "B-001",
        ruleName: "Oversized Component",
        fingerprint: "b001-1",
      }),
      createFinding({
        ruleId: "B-001",
        ruleName: "Oversized Component",
        fingerprint: "b001-2",
        filePath: "src/components/Footer.tsx",
      }),
      createFinding({
        ruleId: "D-007",
        ruleName: "Missing Schema Validation",
        category: "api",
        fingerprint: "d007-1",
      }),
    ];

    const groups = groupFindingsByRule(findings);

    expect(groups).toHaveLength(2);
    expect(getFindingGroupByKey(groups, "B-001")?.count).toBe(2);
    expect(getFindingGroupByKey(groups, "D-007")?.count).toBe(1);
    expect(getFindingGroupByKey(groups, "B-001")?.label).toBe(
      "B-001 — Oversized Component",
    );
  });

  test("groups findings by file path", () => {
    const findings = [
      createFinding({
        filePath: "./src/components/Hero.tsx",
        fingerprint: "hero-1",
      }),
      createFinding({
        filePath: "src/components/Hero.tsx",
        ruleId: "B-003",
        fingerprint: "hero-2",
      }),
      createFinding({
        filePath: "src/app/api/users/route.ts",
        ruleId: "D-007",
        category: "api",
        fingerprint: "route-1",
      }),
    ];

    const groups = groupFindingsByFile(findings);

    expect(groups).toHaveLength(2);
    expect(getFindingGroupByKey(groups, "src/components/Hero.tsx")?.count).toBe(2);
    expect(getFindingGroupByKey(groups, "src/app/api/users/route.ts")?.count).toBe(
      1,
    );
  });

  test("groupFindings supports severity mode", () => {
    const findings = [
      createFinding({
        severity: "critical",
        fingerprint: "critical-1",
      }),
      createFinding({
        severity: "warning",
        fingerprint: "warning-1",
      }),
    ];

    const groups = groupFindings(findings, {
      by: "severity",
    });

    expect(groups).toHaveLength(2);
    expect(groups[0]?.key).toBe("critical");
  });

  test("groupFindings supports confidence mode", () => {
    const findings = [
      createFinding({
        confidence: "confirmed",
        fingerprint: "confirmed-1",
      }),
      createFinding({
        confidence: "possible",
        fingerprint: "possible-1",
      }),
    ];

    const groups = groupFindings(findings, {
      by: "confidence",
    });

    expect(groups).toHaveLength(2);
    expect(groups[0]?.key).toBe("confirmed");
  });

  test("groupFindings supports category mode", () => {
    const findings = [
      createFinding({
        category: "ui",
        fingerprint: "ui-1",
      }),
      createFinding({
        category: "api",
        fingerprint: "api-1",
      }),
    ];

    const groups = groupFindings(findings, {
      by: "category",
    });

    expect(groups.map((group) => group.key)).toEqual(["api", "ui"]);
  });

  test("groupFindings supports rule mode", () => {
    const findings = [
      createFinding({
        ruleId: "B-001",
        fingerprint: "b001-1",
      }),
      createFinding({
        ruleId: "D-007",
        fingerprint: "d007-1",
      }),
    ];

    const groups = groupFindings(findings, {
      by: "rule",
    });

    expect(groups.map((group) => group.key)).toEqual(["B-001", "D-007"]);
  });

  test("groupFindings supports file mode", () => {
    const findings = [
      createFinding({
        filePath: "src/b.ts",
        fingerprint: "b-1",
      }),
      createFinding({
        filePath: "src/a.ts",
        fingerprint: "a-1",
      }),
    ];

    const groups = groupFindings(findings, {
      by: "file",
    });

    expect(groups.map((group) => group.key)).toEqual(["src/a.ts", "src/b.ts"]);
  });

  test("creates a finding group with summary counts", () => {
    const group = createFindingGroup({
      key: "ui",
      label: "UI",
      findings: [
        createFinding({
          severity: "critical",
          confidence: "confirmed",
          fingerprint: "critical-1",
        }),
        createFinding({
          severity: "warning",
          confidence: "likely",
          fingerprint: "warning-1",
        }),
        createFinding({
          severity: "info",
          confidence: "possible",
          fingerprint: "info-1",
        }),
      ],
    });

    expect(group.key).toBe("ui");
    expect(group.label).toBe("UI");
    expect(group.count).toBe(3);
    expect(group.criticalCount).toBe(1);
    expect(group.warningCount).toBe(1);
    expect(group.infoCount).toBe(1);
    expect(group.confirmedCount).toBe(1);
    expect(group.likelyCount).toBe(1);
    expect(group.possibleCount).toBe(1);
    expect(group.topSeverity).toBe("critical");
  });

  test("sorts groups by highest severity and count by default", () => {
    const groups = [
      createFindingGroup({
        key: "warning-small",
        label: "Warning Small",
        findings: [
          createFinding({
            severity: "warning",
            fingerprint: "warning-1",
          }),
        ],
      }),
      createFindingGroup({
        key: "critical-small",
        label: "Critical Small",
        findings: [
          createFinding({
            severity: "critical",
            fingerprint: "critical-1",
          }),
        ],
      }),
      createFindingGroup({
        key: "warning-large",
        label: "Warning Large",
        findings: [
          createFinding({
            severity: "warning",
            fingerprint: "warning-2",
          }),
          createFinding({
            severity: "warning",
            fingerprint: "warning-3",
          }),
        ],
      }),
    ];

    const sorted = sortFindingGroups(groups);

    expect(sorted.map((group) => group.key)).toEqual([
      "critical-small",
      "warning-large",
      "warning-small",
    ]);
  });

  test("sorts groups by key when requested", () => {
    const groups = [
      createFindingGroup({
        key: "z",
        label: "Z",
        findings: [createFinding({ fingerprint: "z" })],
      }),
      createFindingGroup({
        key: "a",
        label: "A",
        findings: [createFinding({ fingerprint: "a" })],
      }),
    ];

    const sorted = sortFindingGroups(groups, {
      sortBy: "key",
    });

    expect(sorted.map((group) => group.key)).toEqual(["a", "z"]);
  });

  test("sorts groups by count when requested", () => {
    const groups = [
      createFindingGroup({
        key: "small",
        label: "Small",
        findings: [createFinding({ fingerprint: "small" })],
      }),
      createFindingGroup({
        key: "large",
        label: "Large",
        findings: [
          createFinding({ fingerprint: "large-1" }),
          createFinding({ fingerprint: "large-2" }),
        ],
      }),
    ];

    const sorted = sortFindingGroups(groups, {
      sortBy: "count",
    });

    expect(sorted.map((group) => group.key)).toEqual(["large", "small"]);
  });

  test("sorts groups by severity when requested", () => {
    const groups = [
      createFindingGroup({
        key: "info",
        label: "Info",
        findings: [
          createFinding({
            severity: "info",
            fingerprint: "info",
          }),
        ],
      }),
      createFindingGroup({
        key: "critical",
        label: "Critical",
        findings: [
          createFinding({
            severity: "critical",
            fingerprint: "critical",
          }),
        ],
      }),
    ];

    const sorted = sortFindingGroups(groups, {
      sortBy: "severity",
    });

    expect(sorted.map((group) => group.key)).toEqual(["critical", "info"]);
  });

  test("can sort groups ascending", () => {
    const groups = [
      createFindingGroup({
        key: "large",
        label: "Large",
        findings: [
          createFinding({ fingerprint: "large-1" }),
          createFinding({ fingerprint: "large-2" }),
        ],
      }),
      createFindingGroup({
        key: "small",
        label: "Small",
        findings: [createFinding({ fingerprint: "small" })],
      }),
    ];

    const sorted = sortFindingGroups(groups, {
      sortBy: "count",
      direction: "asc",
    });

    expect(sorted.map((group) => group.key)).toEqual(["small", "large"]);
  });

  test("flattens finding groups back into findings", () => {
    const first = createFinding({
      fingerprint: "first",
    });

    const second = createFinding({
      fingerprint: "second",
    });

    const groups = [
      createFindingGroup({
        key: "one",
        label: "One",
        findings: [first],
      }),
      createFindingGroup({
        key: "two",
        label: "Two",
        findings: [second],
      }),
    ];

    const flattened = flattenFindingGroups(groups);

    expect(flattened).toEqual([first, second]);
  });

  test("gets group by key", () => {
    const groups = [
      createFindingGroup({
        key: "ui",
        label: "UI",
        findings: [createFinding({ fingerprint: "ui" })],
      }),
    ];

    expect(getFindingGroupByKey(groups, "ui")?.label).toBe("UI");
    expect(getFindingGroupByKey(groups, "missing")).toBeUndefined();
  });

  test("gets finding group summary", () => {
    const groups = [
      createFindingGroup({
        key: "ui",
        label: "UI",
        findings: [
          createFinding({
            severity: "critical",
            fingerprint: "critical-1",
          }),
          createFinding({
            severity: "warning",
            fingerprint: "warning-1",
          }),
        ],
      }),
      createFindingGroup({
        key: "api",
        label: "API",
        findings: [
          createFinding({
            category: "api",
            severity: "info",
            fingerprint: "info-1",
          }),
        ],
      }),
    ];

    const summary = getFindingGroupSummary(groups);

    expect(summary.totalGroups).toBe(2);
    expect(summary.totalFindings).toBe(3);
    expect(summary.criticalFindings).toBe(1);
    expect(summary.warningFindings).toBe(1);
    expect(summary.infoFindings).toBe(1);
    expect(summary.largestGroupKey).toBe("ui");
    expect(summary.largestGroupCount).toBe(2);
  });

  test("handles empty findings list", () => {
    expect(groupFindingsBySeverity([])).toEqual([]);
    expect(groupFindingsByConfidence([])).toEqual([]);
    expect(groupFindingsByCategory([])).toEqual([]);
    expect(groupFindingsByRule([])).toEqual([]);
    expect(groupFindingsByFile([])).toEqual([]);
    expect(groupFindings([], { by: "severity" })).toEqual([]);

    const summary = getFindingGroupSummary([]);

    expect(summary.totalGroups).toBe(0);
    expect(summary.totalFindings).toBe(0);
    expect(summary.criticalFindings).toBe(0);
    expect(summary.warningFindings).toBe(0);
    expect(summary.infoFindings).toBe(0);
    expect(summary.largestGroupKey).toBeUndefined();
    expect(summary.largestGroupCount).toBe(0);
  });

  test("does not mutate original findings or groups", () => {
    const findings = [
      createFinding({
        filePath: "./src/components/Hero.tsx",
        fingerprint: "hero",
      }),
      createFinding({
        filePath: "src/app/page.tsx",
        fingerprint: "page",
      }),
    ];

    const groups = groupFindingsByFile(findings);

    expect(findings[0]?.filePath).toBe("./src/components/Hero.tsx");
    expect(groups[0]?.findings).not.toBe(findings);
  });
});