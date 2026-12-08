import { describe, expect, test } from "vitest";
import { createRuleFinding, dedupeRuleFindings } from "@procli/quality/rules/shared/finding-utils";

describe("shared finding utilities", () => {
  test("creates a normalized finding with legacy location compatibility", () => {
    const finding = createRuleFinding({
      ruleId: "TST-001",
      ruleName: "Test rule",
      category: "maintainability",
      severity: "warning",
      confidence: "likely",
      filePath: "src\\app\\page.tsx",
      source: "const value = 1;\nconsole.log(value);",
      token: "console",
      title: "Console log found",
      message: "Console logging should not stay in production code.",
      recommendation: "Remove the console log or use a controlled logger.",
      whyItMatters: "Debug output can reduce code quality.",
      tags: ["test"],
    });

    expect(finding.filePath).toBe("src/app/page.tsx");
    expect(finding.startLine).toBe(2);
    expect(finding.startColumn).toBe(1);
    expect((finding as { line?: number }).line).toBe(2);
    expect((finding as { column?: number }).column).toBe(1);
    expect(finding.evidence.length).toBeGreaterThan(0);
  });

  test("dedupes findings by dedupeKey", () => {
    const first = createRuleFinding({
      ruleId: "TST-001",
      ruleName: "Test rule",
      category: "maintainability",
      filePath: "src/a.ts",
      source: "abc",
      token: "a",
      title: "Same",
      message: "Same",
      recommendation: "Fix.",
    });

    const second = { ...first };

    expect(dedupeRuleFindings([first, second])).toHaveLength(1);
  });
});
