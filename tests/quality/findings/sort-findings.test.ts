import { describe, expect, test } from "vitest";
import {
  compareFindings,
  compareFindingsByCategory,
  compareFindingsByConfidence,
  compareFindingsByFile,
  compareFindingsByLocation,
  compareFindingsByRule,
  compareFindingsBySeverity,
  getTopFindings,
  sortFindings,
  sortFindingsByCategory,
  sortFindingsByConfidence,
  sortFindingsByFile,
  sortFindingsByLocation,
  sortFindingsByRule,
  sortFindingsBySeverity,
} from "@procli/quality/findings/sort-findings";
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

describe("sort-findings", () => {
  test("sorts findings by severity first by default", () => {
    const findings = [
      createFinding({
        severity: "info",
        ruleId: "A-001",
        fingerprint: "info-1",
      }),
      createFinding({
        severity: "warning",
        ruleId: "B-001",
        fingerprint: "warning-1",
      }),
      createFinding({
        severity: "critical",
        ruleId: "E-006",
        fingerprint: "critical-1",
      }),
    ];

    const sorted = sortFindings(findings);

    expect(sorted.map((finding) => finding.severity)).toEqual([
      "critical",
      "warning",
      "info",
    ]);
  });

  test("sorts by confidence after severity", () => {
    const findings = [
      createFinding({
        severity: "warning",
        confidence: "possible",
        fingerprint: "possible",
      }),
      createFinding({
        severity: "warning",
        confidence: "confirmed",
        fingerprint: "confirmed",
      }),
      createFinding({
        severity: "warning",
        confidence: "likely",
        fingerprint: "likely",
      }),
    ];

    const sorted = sortFindings(findings);

    expect(sorted.map((finding) => finding.confidence)).toEqual([
      "confirmed",
      "likely",
      "possible",
    ]);
  });

  test("sorts by file path after severity and confidence", () => {
    const findings = [
      createFinding({
        filePath: "src/z.ts",
        fingerprint: "z",
      }),
      createFinding({
        filePath: "src/a.ts",
        fingerprint: "a",
      }),
      createFinding({
        filePath: "src/m.ts",
        fingerprint: "m",
      }),
    ];

    const sorted = sortFindings(findings);

    expect(sorted.map((finding) => finding.filePath)).toEqual([
      "src/a.ts",
      "src/m.ts",
      "src/z.ts",
    ]);
  });

  test("sorts by location after file path", () => {
    const findings = [
      createFinding({
        filePath: "src/app/page.tsx",
        line: 20,
        column: 1,
        fingerprint: "line-20",
      }),
      createFinding({
        filePath: "src/app/page.tsx",
        line: 10,
        column: 5,
        fingerprint: "line-10-column-5",
      }),
      createFinding({
        filePath: "src/app/page.tsx",
        line: 10,
        column: 1,
        fingerprint: "line-10-column-1",
      }),
    ];

    const sorted = sortFindings(findings);

    expect(
      sorted.map((finding) => `${finding.line}:${finding.column}`),
    ).toEqual(["10:1", "10:5", "20:1"]);
  });

  test("sorts by rule id after location", () => {
    const findings = [
      createFinding({
        ruleId: "D-007",
        filePath: "src/app/page.tsx",
        line: 10,
        column: 1,
        fingerprint: "d007",
      }),
      createFinding({
        ruleId: "A-001",
        filePath: "src/app/page.tsx",
        line: 10,
        column: 1,
        fingerprint: "a001",
      }),
      createFinding({
        ruleId: "B-001",
        filePath: "src/app/page.tsx",
        line: 10,
        column: 1,
        fingerprint: "b001",
      }),
    ];

    const sorted = sortFindings(findings);

    expect(sorted.map((finding) => finding.ruleId)).toEqual([
      "A-001",
      "B-001",
      "D-007",
    ]);
  });

  test("sortFindings does not mutate original array", () => {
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

    const sorted = sortFindings(findings);

    expect(sorted).not.toBe(findings);
    expect(findings.map((finding) => finding.severity)).toEqual([
      "info",
      "critical",
    ]);
    expect(sorted.map((finding) => finding.severity)).toEqual([
      "critical",
      "info",
    ]);
  });

  test("sorts by severity helper", () => {
    const findings = [
      createFinding({
        severity: "info",
        fingerprint: "info",
      }),
      createFinding({
        severity: "critical",
        fingerprint: "critical",
      }),
      createFinding({
        severity: "warning",
        fingerprint: "warning",
      }),
    ];

    const sorted = sortFindingsBySeverity(findings);

    expect(sorted.map((finding) => finding.severity)).toEqual([
      "critical",
      "warning",
      "info",
    ]);
  });

  test("sorts by confidence helper", () => {
    const findings = [
      createFinding({
        confidence: "possible",
        fingerprint: "possible",
      }),
      createFinding({
        confidence: "confirmed",
        fingerprint: "confirmed",
      }),
      createFinding({
        confidence: "likely",
        fingerprint: "likely",
      }),
    ];

    const sorted = sortFindingsByConfidence(findings);

    expect(sorted.map((finding) => finding.confidence)).toEqual([
      "confirmed",
      "likely",
      "possible",
    ]);
  });

  test("sorts by category helper alphabetically", () => {
    const findings = [
      createFinding({
        category: "ui",
        fingerprint: "ui",
      }),
      createFinding({
        category: "api",
        fingerprint: "api",
      }),
      createFinding({
        category: "typescript",
        fingerprint: "typescript",
      }),
    ];

    const sorted = sortFindingsByCategory(findings);

    expect(sorted.map((finding) => finding.category)).toEqual([
      "api",
      "typescript",
      "ui",
    ]);
  });

  test("sorts by rule helper", () => {
    const findings = [
      createFinding({
        ruleId: "D-007",
        fingerprint: "d007",
      }),
      createFinding({
        ruleId: "A-001",
        fingerprint: "a001",
      }),
      createFinding({
        ruleId: "B-001",
        fingerprint: "b001",
      }),
    ];

    const sorted = sortFindingsByRule(findings);

    expect(sorted.map((finding) => finding.ruleId)).toEqual([
      "A-001",
      "B-001",
      "D-007",
    ]);
  });

  test("sorts by file helper", () => {
    const findings = [
      createFinding({
        filePath: "src/z.ts",
        fingerprint: "z",
      }),
      createFinding({
        filePath: "./src/a.ts",
        fingerprint: "a",
      }),
      createFinding({
        filePath: "src/m.ts",
        fingerprint: "m",
      }),
    ];

    const sorted = sortFindingsByFile(findings);

    expect(sorted.map((finding) => finding.filePath)).toEqual([
      "./src/a.ts",
      "src/m.ts",
      "src/z.ts",
    ]);
  });

  test("sorts by location helper", () => {
    const findings = [
      createFinding({
        filePath: "src/b.ts",
        line: 1,
        column: 1,
        fingerprint: "b",
      }),
      createFinding({
        filePath: "src/a.ts",
        line: 20,
        column: 1,
        fingerprint: "a-20",
      }),
      createFinding({
        filePath: "src/a.ts",
        line: 10,
        column: 2,
        fingerprint: "a-10-2",
      }),
      createFinding({
        filePath: "src/a.ts",
        line: 10,
        column: 1,
        fingerprint: "a-10-1",
      }),
    ];

    const sorted = sortFindingsByLocation(findings);

    expect(
      sorted.map(
        (finding) => `${finding.filePath}:${finding.line}:${finding.column}`,
      ),
    ).toEqual([
      "src/a.ts:10:1",
      "src/a.ts:10:2",
      "src/a.ts:20:1",
      "src/b.ts:1:1",
    ]);
  });

  test("compareFindingsBySeverity orders critical before warning before info", () => {
    const critical = createFinding({
      severity: "critical",
    });

    const warning = createFinding({
      severity: "warning",
    });

    const info = createFinding({
      severity: "info",
    });

    expect(compareFindingsBySeverity(critical, warning)).toBeLessThan(0);
    expect(compareFindingsBySeverity(warning, info)).toBeLessThan(0);
    expect(compareFindingsBySeverity(info, critical)).toBeGreaterThan(0);
  });

  test("compareFindingsByConfidence orders confirmed before likely before possible", () => {
    const confirmed = createFinding({
      confidence: "confirmed",
    });

    const likely = createFinding({
      confidence: "likely",
    });

    const possible = createFinding({
      confidence: "possible",
    });

    expect(compareFindingsByConfidence(confirmed, likely)).toBeLessThan(0);
    expect(compareFindingsByConfidence(likely, possible)).toBeLessThan(0);
    expect(compareFindingsByConfidence(possible, confirmed)).toBeGreaterThan(0);
  });

  test("compareFindingsByCategory orders alphabetically", () => {
    const api = createFinding({
      category: "api",
    });

    const ui = createFinding({
      category: "ui",
    });

    expect(compareFindingsByCategory(api, ui)).toBeLessThan(0);
    expect(compareFindingsByCategory(ui, api)).toBeGreaterThan(0);
  });

  test("compareFindingsByRule orders by rule id", () => {
    const a001 = createFinding({
      ruleId: "A-001",
    });

    const b001 = createFinding({
      ruleId: "B-001",
    });

    expect(compareFindingsByRule(a001, b001)).toBeLessThan(0);
    expect(compareFindingsByRule(b001, a001)).toBeGreaterThan(0);
  });

  test("compareFindingsByFile normalizes paths before comparing", () => {
    const first = createFinding({
      filePath: "./src\\a.ts",
    });

    const second = createFinding({
      filePath: "src/b.ts",
    });

    expect(compareFindingsByFile(first, second)).toBeLessThan(0);
  });

  test("compareFindingsByLocation orders by normalized file, line, and column", () => {
    const first = createFinding({
      filePath: "./src\\a.ts",
      line: 1,
      column: 1,
    });

    const second = createFinding({
      filePath: "src/a.ts",
      line: 1,
      column: 2,
    });

    const third = createFinding({
      filePath: "src/a.ts",
      line: 2,
      column: 1,
    });

    expect(compareFindingsByLocation(first, second)).toBeLessThan(0);
    expect(compareFindingsByLocation(second, third)).toBeLessThan(0);
  });

  test("compareFindings combines severity, confidence, file, location, and rule", () => {
    const critical = createFinding({
      severity: "critical",
      confidence: "possible",
      filePath: "src/z.ts",
      ruleId: "Z-999",
    });

    const warning = createFinding({
      severity: "warning",
      confidence: "confirmed",
      filePath: "src/a.ts",
      ruleId: "A-001",
    });

    expect(compareFindings(critical, warning)).toBeLessThan(0);
    expect(compareFindings(warning, critical)).toBeGreaterThan(0);
  });

  test("getTopFindings returns highest priority findings", () => {
    const findings = [
      createFinding({
        severity: "info",
        fingerprint: "info",
      }),
      createFinding({
        severity: "warning",
        fingerprint: "warning",
      }),
      createFinding({
        severity: "critical",
        fingerprint: "critical",
      }),
    ];

    const top = getTopFindings(findings, 2);

    expect(top).toHaveLength(2);
    expect(top.map((finding) => finding.severity)).toEqual([
      "critical",
      "warning",
    ]);
  });

  test("getTopFindings returns empty array for non-positive limit", () => {
    const findings = [
      createFinding({
        severity: "critical",
        fingerprint: "critical",
      }),
    ];

    expect(getTopFindings(findings, 0)).toEqual([]);
    expect(getTopFindings(findings, -1)).toEqual([]);
  });

  test("getTopFindings returns all findings when limit is larger than list", () => {
    const findings = [
      createFinding({
        severity: "warning",
        fingerprint: "warning",
      }),
      createFinding({
        severity: "critical",
        fingerprint: "critical",
      }),
    ];

    const top = getTopFindings(findings, 10);

    expect(top).toHaveLength(2);
    expect(top.map((finding) => finding.severity)).toEqual([
      "critical",
      "warning",
    ]);
  });

  test("handles empty findings list", () => {
    expect(sortFindings([])).toEqual([]);
    expect(sortFindingsBySeverity([])).toEqual([]);
    expect(sortFindingsByConfidence([])).toEqual([]);
    expect(sortFindingsByCategory([])).toEqual([]);
    expect(sortFindingsByRule([])).toEqual([]);
    expect(sortFindingsByFile([])).toEqual([]);
    expect(sortFindingsByLocation([])).toEqual([]);
    expect(getTopFindings([], 5)).toEqual([]);
  });

  test("handles unknown severity and confidence safely", () => {
    const unknown = createFinding({
      severity: "high" as Finding["severity"],
      confidence: "certain" as Finding["confidence"],
      fingerprint: "unknown",
    });

    const normal = createFinding({
      severity: "warning",
      confidence: "confirmed",
      fingerprint: "normal",
    });

    const sorted = sortFindings([unknown, normal]);

    expect(sorted[0]).toBe(normal);
    expect(sorted[1]).toBe(unknown);
  });

  test("uses message and fingerprint as stable final tie breakers", () => {
    const first = createFinding({
      message: "A message.",
      fingerprint: "b-fingerprint",
    });

    const second = createFinding({
      message: "B message.",
      fingerprint: "a-fingerprint",
    });

    const sorted = sortFindings([second, first]);

    expect(sorted.map((finding) => finding.message)).toEqual([
      "A message.",
      "B message.",
    ]);
  });

  test("does not mutate original findings in specialized sort helpers", () => {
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

    const bySeverity = sortFindingsBySeverity(findings);
    const byConfidence = sortFindingsByConfidence(findings);
    const byCategory = sortFindingsByCategory(findings);
    const byRule = sortFindingsByRule(findings);
    const byFile = sortFindingsByFile(findings);
    const byLocation = sortFindingsByLocation(findings);

    expect(findings.map((finding) => finding.severity)).toEqual([
      "info",
      "critical",
    ]);

    expect(bySeverity).not.toBe(findings);
    expect(byConfidence).not.toBe(findings);
    expect(byCategory).not.toBe(findings);
    expect(byRule).not.toBe(findings);
    expect(byFile).not.toBe(findings);
    expect(byLocation).not.toBe(findings);
  });
});