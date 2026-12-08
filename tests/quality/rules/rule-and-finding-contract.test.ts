import { describe, expect, test } from "vitest";
import type { Finding } from "@procli/quality/findings/finding.types";
import type { QualityRule } from "@procli/quality/rules/core/rule.types";
import { getDefaultQualityRules } from "@procli/quality/rules/registry/default-quality-rules";

function isNonEmptyString(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

function isValidSeverity(value: unknown): boolean {
  return value === "critical" || value === "warning" || value === "info";
}

function isValidConfidence(value: unknown): boolean {
  return value === "confirmed" || value === "likely" || value === "possible";
}

function isValidMaturity(value: unknown): boolean {
  return value === "stable" || value === "heuristic" || value === "experimental";
}

function assertFindingContract(finding: Finding): void {
  expect(isNonEmptyString(finding.id), "finding.id is required").toBe(true);
  expect(isNonEmptyString(finding.ruleId), "finding.ruleId is required").toBe(true);
  expect(isNonEmptyString(finding.ruleName), "finding.ruleName is required").toBe(true);
  expect(isNonEmptyString(finding.category), "finding.category is required").toBe(true);
  expect(isValidSeverity(finding.severity), "finding.severity is invalid").toBe(true);
  expect(isValidConfidence(finding.confidence), "finding.confidence is invalid").toBe(true);
  expect(isValidMaturity(finding.maturity), "finding.maturity is invalid").toBe(true);
  expect(isNonEmptyString(finding.filePath), "finding.filePath is required").toBe(true);
  expect(isNonEmptyString(finding.title), "finding.title is required").toBe(true);
  expect(isNonEmptyString(finding.problem), "finding.problem is required").toBe(true);
  expect(Array.isArray(finding.evidence), "finding.evidence must be an array").toBe(true);
  expect(finding.evidence.length, "finding.evidence must not be empty").toBeGreaterThan(0);
  expect(finding.evidence.every(isNonEmptyString), "finding.evidence must contain only non-empty strings").toBe(true);
  expect(isNonEmptyString(finding.whyItMatters), "finding.whyItMatters is required").toBe(true);
  expect(isNonEmptyString(finding.recommendation), "finding.recommendation is required").toBe(true);
  expect(Array.isArray(finding.impactAreas), "finding.impactAreas must be an array").toBe(true);
  expect(finding.impactAreas.length, "finding.impactAreas must not be empty").toBeGreaterThan(0);
  expect(isNonEmptyString(finding.dedupeKey), "finding.dedupeKey is required").toBe(true);
  expect(Array.isArray(finding.tags), "finding.tags must be an array").toBe(true);
}

describe("quality rule and finding contracts", () => {
  test("default production rule source is not empty", () => {
    const rules = getDefaultQualityRules();

    expect(rules.length).toBeGreaterThan(0);
  });

  test("every default production rule has a strict public contract", () => {
    const rules = getDefaultQualityRules();

    const invalidRules = rules
      .map((rule) => {
        const issues: string[] = [];

        if (!isNonEmptyString(rule.id)) issues.push("missing id");
        if (!isNonEmptyString(rule.name)) issues.push("missing name");
        if (!isNonEmptyString(rule.category)) issues.push("missing category");
        if (!isValidSeverity(rule.defaultSeverity)) issues.push("invalid defaultSeverity");
        if (!isValidConfidence(rule.defaultConfidence)) issues.push("invalid defaultConfidence");
        if (!isValidMaturity(rule.maturity)) issues.push("invalid maturity");
        if (typeof rule.requiresAst !== "boolean") issues.push("requiresAst must be boolean");
        if (typeof rule.supportsSingleFile !== "boolean") issues.push("supportsSingleFile must be boolean");
        if (typeof rule.supportsCrossFile !== "boolean") issues.push("supportsCrossFile must be boolean");
        if (typeof rule.detect !== "function") issues.push("detect must be function");
        if (!rule.docs || !isNonEmptyString(rule.docs.whyItMatters)) issues.push("missing docs.whyItMatters");
        if (!rule.docs || !isNonEmptyString(rule.docs.goodPattern)) issues.push("missing docs.goodPattern");

        return {
          id: String(rule.id),
          issues,
        };
      })
      .filter((entry) => entry.issues.length > 0);

    expect(invalidRules).toEqual([]);
  });

  test("default production rule IDs are unique", () => {
    const rules = getDefaultQualityRules();
    const seen = new Map<string, number>();

    for (const rule of rules) {
      seen.set(rule.id, (seen.get(rule.id) ?? 0) + 1);
    }

    const duplicates = [...seen.entries()]
      .filter(([, count]) => count > 1)
      .map(([ruleId, count]) => ({ ruleId, count }));

    expect(duplicates).toEqual([]);
  });

  test("finding contract guard rejects incomplete finding examples", () => {
    const incompleteFinding = {
      id: "x",
      ruleId: "E-001",
      ruleName: "Explicit any",
      category: "typescript",
      severity: "warning",
      confidence: "confirmed",
      maturity: "stable",
      filePath: "src/example.ts",
      title: "Explicit any used",
      problem: "The code uses any.",
      evidence: [],
      whyItMatters: "It bypasses type checking.",
      recommendation: "Use unknown and narrow it.",
      impactAreas: ["type-safety"],
      dedupeKey: "E-001:src/example.ts",
      tags: [],
    } as Finding;

    expect(() => assertFindingContract(incompleteFinding)).toThrow();
  });
});
