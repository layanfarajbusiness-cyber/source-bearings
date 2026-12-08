import { describe, expect, test } from "vitest";
import {
  createFindingDedupeKey,
  dedupeFindings,
  dedupeFindingsByFingerprint,
  dedupeFindingsByLocation,
  findDuplicateFindings,
  getDedupeFindingsSummary,
  hasDuplicateFindings,
  isSameFindingIdentity,
} from "@procli/quality/findings/dedupe-findings";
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

describe("dedupe-findings", () => {
  test("removes exact duplicate findings", () => {
    const finding = createFinding();

    const result = dedupeFindings([finding, finding]);

    expect(result).toHaveLength(1);
    expect(result[0]?.fingerprint).toBe("fingerprint-1");
  });

  test("dedupes findings with same fingerprint", () => {
    const first = createFinding({
      message: "First message.",
      fingerprint: "same-fingerprint",
    });

    const duplicate = createFinding({
      message: "Second message.",
      fingerprint: "same-fingerprint",
    });

    const result = dedupeFindings([first, duplicate]);

    expect(result).toHaveLength(1);
    expect(result[0]?.fingerprint).toBe("same-fingerprint");
  });

  test("dedupes findings with same rule and location when fingerprint differs", () => {
    const first = createFinding({
      ruleId: "D-007",
      filePath: "./src/app/api/users/route.ts",
      line: 20,
      column: 3,
      message: "Missing validation.",
      fingerprint: "first",
    });

    const duplicate = createFinding({
      ruleId: "D-007",
      filePath: "src/app/api/users/route.ts",
      line: 20,
      column: 3,
      message: "Route has no schema validation.",
      fingerprint: "second",
    });

    const result = dedupeFindings([first, duplicate]);

    expect(result).toHaveLength(1);
    expect(result[0]?.ruleId).toBe("D-007");
    expect(result[0]?.filePath).toBe("src/app/api/users/route.ts");
  });

  test("keeps findings with different rules at same location", () => {
    const first = createFinding({
      ruleId: "B-001",
      filePath: "src/components/Hero.tsx",
      line: 12,
      column: 5,
      fingerprint: "first",
    });

    const second = createFinding({
      ruleId: "B-003",
      filePath: "src/components/Hero.tsx",
      line: 12,
      column: 5,
      fingerprint: "second",
    });

    const result = dedupeFindings([first, second]);

    expect(result).toHaveLength(2);
  });

  test("keeps findings with same rule but different locations", () => {
    const first = createFinding({
      ruleId: "B-001",
      line: 12,
      column: 5,
      fingerprint: "first",
    });

    const second = createFinding({
      ruleId: "B-001",
      line: 30,
      column: 2,
      fingerprint: "second",
    });

    const result = dedupeFindings([first, second]);

    expect(result).toHaveLength(2);
  });

  test("normalizes paths before deduping", () => {
    const first = createFinding({
      filePath: "./src\\components\\Hero.tsx",
      fingerprint: "first",
    });

    const second = createFinding({
      filePath: "src/components/Hero.tsx",
      fingerprint: "second",
    });

    const result = dedupeFindings([first, second]);

    expect(result).toHaveLength(1);
    expect(result[0]?.filePath).toBe("src/components/Hero.tsx");
  });

  test("keeps stronger severity when duplicates are found", () => {
    const warning = createFinding({
      severity: "warning",
      confidence: "likely",
      fingerprint: "same",
    });

    const critical = createFinding({
      severity: "critical",
      confidence: "confirmed",
      fingerprint: "same",
    });

    const result = dedupeFindings([warning, critical]);

    expect(result).toHaveLength(1);
    expect(result[0]?.severity).toBe("critical");
    expect(result[0]?.confidence).toBe("confirmed");
  });

  test("keeps stronger confidence when severity is equal", () => {
    const possible = createFinding({
      severity: "warning",
      confidence: "possible",
      fingerprint: "same",
    });

    const confirmed = createFinding({
      severity: "warning",
      confidence: "confirmed",
      fingerprint: "same",
    });

    const result = dedupeFindings([possible, confirmed]);

    expect(result).toHaveLength(1);
    expect(result[0]?.confidence).toBe("confirmed");
  });

  test("dedupeFindingsByFingerprint removes duplicate fingerprints only", () => {
    const first = createFinding({
      ruleId: "B-001",
      fingerprint: "same",
    });

    const duplicate = createFinding({
      ruleId: "D-007",
      filePath: "src/app/api/users/route.ts",
      line: 20,
      column: 3,
      fingerprint: "same",
    });

    const different = createFinding({
      ruleId: "D-007",
      filePath: "src/app/api/users/route.ts",
      line: 20,
      column: 3,
      fingerprint: "different",
    });

    const result = dedupeFindingsByFingerprint([first, duplicate, different]);

    expect(result).toHaveLength(2);
    expect(result.map((finding) => finding.fingerprint)).toEqual([
      "same",
      "different",
    ]);
  });

  test("dedupeFindingsByLocation removes duplicate rule-location findings", () => {
    const first = createFinding({
      ruleId: "B-001",
      filePath: "src/components/Hero.tsx",
      line: 12,
      column: 5,
      fingerprint: "first",
    });

    const duplicate = createFinding({
      ruleId: "B-001",
      filePath: "./src/components/Hero.tsx",
      line: 12,
      column: 5,
      fingerprint: "second",
    });

    const different = createFinding({
      ruleId: "B-001",
      filePath: "src/components/Hero.tsx",
      line: 13,
      column: 5,
      fingerprint: "third",
    });

    const result = dedupeFindingsByLocation([first, duplicate, different]);

    expect(result).toHaveLength(2);
  });

  test("findDuplicateFindings returns duplicate groups", () => {
    const first = createFinding({
      fingerprint: "same",
    });

    const duplicate = createFinding({
      fingerprint: "same",
      message: "Duplicate message.",
    });

    const unique = createFinding({
      ruleId: "E-006",
      filePath: "tsconfig.json",
      fingerprint: "unique",
    });

    const duplicates = findDuplicateFindings([first, duplicate, unique]);

    expect(duplicates).toHaveLength(1);
    expect(duplicates[0]?.key).toContain("same");
    expect(duplicates[0]?.findings).toHaveLength(2);
  });

  test("hasDuplicateFindings returns true when duplicates exist", () => {
    expect(
      hasDuplicateFindings([
        createFinding({
          fingerprint: "same",
        }),
        createFinding({
          fingerprint: "same",
        }),
      ]),
    ).toBe(true);
  });

  test("hasDuplicateFindings returns false when no duplicates exist", () => {
    expect(
      hasDuplicateFindings([
        createFinding({
          fingerprint: "first",
        }),
        createFinding({
          fingerprint: "second",
          line: 20,
        }),
      ]),
    ).toBe(false);
  });

  test("creates stable dedupe key", () => {
    const key = createFindingDedupeKey(
      createFinding({
        ruleId: "B-001",
        filePath: "./src\\components\\Hero.tsx",
        line: 12,
        column: 5,
        fingerprint: "fingerprint-1",
      }),
    );

    expect(key).toBe("fingerprint:fingerprint-1");
  });

  test("creates location key when fingerprint is missing", () => {
    const key = createFindingDedupeKey(
      createFinding({
        ruleId: "B-001",
        filePath: "./src\\components\\Hero.tsx",
        line: 12,
        column: 5,
        fingerprint: "",
      }),
    );

    expect(key).toBe("location:B-001:src/components/Hero.tsx:12:5");
  });

  test("detects same finding identity by fingerprint", () => {
    const first = createFinding({
      fingerprint: "same",
      line: 1,
    });

    const second = createFinding({
      fingerprint: "same",
      line: 99,
    });

    expect(isSameFindingIdentity(first, second)).toBe(true);
  });

  test("detects same finding identity by rule and location", () => {
    const first = createFinding({
      ruleId: "D-007",
      filePath: "./src/app/api/users/route.ts",
      line: 20,
      column: 3,
      fingerprint: "",
    });

    const second = createFinding({
      ruleId: "D-007",
      filePath: "src/app/api/users/route.ts",
      line: 20,
      column: 3,
      fingerprint: "",
    });

    expect(isSameFindingIdentity(first, second)).toBe(true);
  });

  test("does not treat different findings as same identity", () => {
    const first = createFinding({
      ruleId: "D-007",
      filePath: "src/app/api/users/route.ts",
      line: 20,
      column: 3,
      fingerprint: "first",
    });

    const second = createFinding({
      ruleId: "D-008",
      filePath: "src/app/api/users/route.ts",
      line: 20,
      column: 3,
      fingerprint: "second",
    });

    expect(isSameFindingIdentity(first, second)).toBe(false);
  });

  test("summarizes dedupe operation", () => {
    const findings = [
      createFinding({
        fingerprint: "same",
      }),
      createFinding({
        fingerprint: "same",
      }),
      createFinding({
        ruleId: "E-006",
        filePath: "tsconfig.json",
        fingerprint: "unique",
      }),
    ];

    const summary = getDedupeFindingsSummary(findings);

    expect(summary.originalCount).toBe(3);
    expect(summary.dedupedCount).toBe(2);
    expect(summary.duplicateCount).toBe(1);
    expect(summary.duplicateGroups).toBe(1);
    expect(summary.hasDuplicates).toBe(true);
  });

  test("handles empty findings list", () => {
    expect(dedupeFindings([])).toEqual([]);
    expect(findDuplicateFindings([])).toEqual([]);
    expect(hasDuplicateFindings([])).toBe(false);

    const summary = getDedupeFindingsSummary([]);

    expect(summary.originalCount).toBe(0);
    expect(summary.dedupedCount).toBe(0);
    expect(summary.duplicateCount).toBe(0);
    expect(summary.duplicateGroups).toBe(0);
    expect(summary.hasDuplicates).toBe(false);
  });

  test("does not mutate the original findings", () => {
    const first = createFinding({
      filePath: "./src/components/Hero.tsx",
      fingerprint: "same",
    });

    const duplicate = createFinding({
      filePath: "src/components/Hero.tsx",
      fingerprint: "same",
    });

    const input = [first, duplicate];

    const result = dedupeFindings(input);

    expect(input).toHaveLength(2);
    expect(result).toHaveLength(1);
    expect(first.filePath).toBe("./src/components/Hero.tsx");
  });
});