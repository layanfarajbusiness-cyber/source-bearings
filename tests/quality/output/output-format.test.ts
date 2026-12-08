import { describe, expect, test } from "vitest";
import type { Finding } from "@procli/quality/findings/finding.types";
import {
  formatFindingsAsJson,
  formatFindingsAsMarkdown,
  formatFindingsCompact,
  formatFindingsForTerminal,
  formatFindingsSummary,
  formatQualityOutput,
} from "@procli/quality/output/output-format";

function finding(overrides: Partial<Finding> = {}): Finding {
  return {
    id: overrides.id ?? "C-001:src/example.ts:3",
    ruleId: overrides.ruleId ?? "C-001",
    ruleName: overrides.ruleName ?? "Example rule",
    category: overrides.category ?? "code-quality",
    severity: overrides.severity ?? "warning",
    confidence: overrides.confidence ?? "confirmed",
    maturity: overrides.maturity ?? "stable",
    filePath: overrides.filePath ?? "src/example.ts",
    startLine: overrides.startLine ?? 3,
    startColumn: overrides.startColumn ?? 5,
    title: overrides.title ?? "Example finding",
    problem: overrides.problem ?? "The example has a quality issue.",
    evidence: overrides.evidence ?? ["evidence one", "evidence two"],
    whyItMatters: overrides.whyItMatters ?? "It could regress.",
    recommendation: overrides.recommendation ?? "Fix the example.",
    impactAreas: overrides.impactAreas ?? ["maintainability"],
    relatedFiles: overrides.relatedFiles ?? ["src/related.ts"],
    tags: overrides.tags ?? ["example"],
    dedupeKey: overrides.dedupeKey ?? "example",
    ...overrides,
  };
}

describe("output-format", () => {
  test("formats terminal output with grouped findings and optional details", () => {
    const text = formatFindingsForTerminal([finding()], {
      title: "Quality Check",
      includeWhyItMatters: true,
      includeRelatedFiles: true,
      includeTags: true,
    });

    expect(text).toContain("Quality Check");
    expect(text).toContain("Total findings: 1");
    expect(text).toContain("C-001 Example finding");
    expect(text).toContain("Why it matters: It could regress.");
    expect(text).toContain("Related files: src/related.ts");
    expect(text).toContain("Tags: example");
  });

  test("formats markdown output with escaped finding details", () => {
    const text = formatFindingsAsMarkdown([finding()], {
      title: "Quality *Check*",
      includeRelatedFiles: true,
      includeTags: true,
    });

    expect(text).toContain("# Quality \\*Check\\*");
    expect(text).toContain("## Warning");
    expect(text).toContain("**Severity:** warning");
    expect(text).toContain("**File:** `src/example.ts:3:5`");
    expect(text).toContain("- evidence one");
    expect(text).toContain("`src/related.ts`");
    expect(text).toContain("`example`");
  });

  test("formats json, compact, summary, and debug output", () => {
    const findings = [
      finding({ id: "warning", severity: "warning" }),
      finding({
        id: "info",
        severity: "info",
        confidence: "possible",
        filePath: "src/other.ts",
        dedupeKey: "other",
      }),
    ];

    const json = JSON.parse(formatFindingsAsJson(findings));
    const compact = formatFindingsCompact(findings);
    const summary = formatFindingsSummary(findings, { title: "Summary" });
    const debug = formatQualityOutput(findings, { format: "debug" });

    expect(json.summary.total).toBe(2);
    expect(json.findings).toHaveLength(2);
    expect(compact).toContain("WARNING | C-001 | src/example.ts:3:5");
    expect(summary).toContain("Summary");
    expect(summary).toContain("Warnings: 1");
    expect(summary).toContain("Info: 1");
    expect(debug.format).toBe("debug");
    expect(JSON.parse(debug.text).findingCount).toBe(2);
  });

  test("returns no-finding messages in human formats", () => {
    expect(formatFindingsForTerminal([])).toContain("No quality findings detected.");
    expect(formatFindingsAsMarkdown([])).toContain("No quality findings detected.");
    expect(formatFindingsCompact([])).toBe("No quality findings detected.");
  });
});
