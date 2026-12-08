import { describe, expect, it } from "vitest";
import { compareBaseline } from "@procli/quality/baseline/compare-baseline";
import { createBaselineFromFindings } from "@procli/quality/baseline/create-baseline";
import type { Finding } from "@procli/quality/findings/finding.types";

function finding(input: Partial<Finding>): Finding {
  return {
    ruleId: input.ruleId ?? "C-001",
    ruleName: input.ruleName ?? "Test rule",
    category: input.category ?? "code-quality",
    severity: input.severity ?? "warning",
    confidence: input.confidence ?? "high",
    filePath: input.filePath ?? "src/app/page.tsx",
    line: input.line ?? 10,
    column: input.column ?? 1,
    title: input.title ?? "Console logging in source file",
    message: input.message ?? "Console logging in source file",
    evidence: input.evidence ?? [
      {
        snippet: "console.log(user)",
      },
    ],
    recommendation: input.recommendation ?? "Remove debug logging before release.",
  } as Finding;
}

describe("baseline adoption hardening", () => {
  it("does not turn line shifts into fake new and resolved findings", () => {
    const previous = createBaselineFromFindings([
      finding({
        line: 10,
        column: 3,
      }),
    ]);

    const current = createBaselineFromFindings([
      finding({
        line: 40,
        column: 9,
      }),
    ]);

    const comparison = compareBaseline(previous, current);

    expect(comparison.summary.newFindings).toBe(0);
    expect(comparison.summary.resolvedFindings).toBe(0);
    expect(comparison.summary.unchangedFindings + comparison.summary.changedFindings).toBe(1);
  });

  it("normalizes Windows and POSIX path separators for baseline matching", () => {
    const previous = createBaselineFromFindings([
      finding({
        filePath: "src\\app\\page.tsx",
      }),
    ]);

    const current = createBaselineFromFindings([
      finding({
        filePath: "src/app/page.tsx",
      }),
    ]);

    const comparison = compareBaseline(previous, current);

    expect(comparison.summary.newFindings).toBe(0);
    expect(comparison.summary.resolvedFindings).toBe(0);
    expect(comparison.summary.unchangedFindings + comparison.summary.changedFindings).toBe(1);
  });

  it("keeps JSON-like evidence ordering stable for matching", () => {
    const previous = createBaselineFromFindings([
      finding({
        evidence: [
          {
            kind: "call",
            symbol: "console.log",
            snippet: "console.log(user)",
          },
          {
            kind: "file",
            symbol: "page",
            snippet: "src/app/page.tsx",
          },
        ],
      }),
    ]);

    const current = createBaselineFromFindings([
      finding({
        evidence: [
          {
            snippet: "src/app/page.tsx",
            symbol: "page",
            kind: "file",
          },
          {
            snippet: "console.log(user)",
            symbol: "console.log",
            kind: "call",
          },
        ],
      }),
    ]);

    const comparison = compareBaseline(previous, current);

    expect(comparison.summary.newFindings).toBe(0);
    expect(comparison.summary.resolvedFindings).toBe(0);
    expect(comparison.summary.unchangedFindings + comparison.summary.changedFindings).toBe(1);
  });

  it("reports a resolved finding when the underlying problem disappears", () => {
    const previous = createBaselineFromFindings([
      finding({
        ruleId: "C-001",
        message: "TODO comment left in production source",
      }),
    ]);

    const current = createBaselineFromFindings([]);

    const comparison = compareBaseline(previous, current);

    expect(comparison.summary.newFindings).toBe(0);
    expect(comparison.summary.resolvedFindings).toBe(1);
  });

  it("reports a genuinely new finding without hiding it behind loose matching", () => {
    const previous = createBaselineFromFindings([
      finding({
        ruleId: "C-001",
        message: "TODO comment left in production source",
        evidence: [{ snippet: "TODO: clean this later" }],
      }),
    ]);

    const current = createBaselineFromFindings([
      finding({
        ruleId: "C-001",
        message: "TODO comment left in production source",
        evidence: [{ snippet: "TODO: clean this later" }],
      }),
      finding({
        ruleId: "C-003",
        message: "Console logging in source file",
        evidence: [{ snippet: "console.log(secret)" }],
      }),
    ]);

    const comparison = compareBaseline(previous, current);

    expect(comparison.summary.newFindings).toBe(1);
    expect(comparison.newFindings[0]?.ruleId).toBe("C-003");
    expect(comparison.summary.resolvedFindings).toBe(0);
  });

  it("treats a renamed file with the same rule, message, and evidence as the same existing issue", () => {
    const previous = createBaselineFromFindings([
      finding({
        filePath: "src/app/old-page.tsx",
        message: "Console logging in source file",
        evidence: [{ snippet: "console.log(user)" }],
      }),
    ]);

    const current = createBaselineFromFindings([
      finding({
        filePath: "src/app/new-page.tsx",
        message: "Console logging in source file",
        evidence: [{ snippet: "console.log(user)" }],
      }),
    ]);

    const comparison = compareBaseline(previous, current);

    expect(comparison.summary.newFindings).toBe(0);
    expect(comparison.summary.resolvedFindings).toBe(0);
    expect(comparison.summary.unchangedFindings + comparison.summary.changedFindings).toBe(1);
  });
});
