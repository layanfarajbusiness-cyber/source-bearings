import { describe, expect, it } from "vitest";
import { runQualityScan } from "@procli/quality/run-quality-scan";
import { dedupeFindings } from "@procli/quality/findings/dedupe-findings";
import type { Finding } from "@procli/quality/findings/finding.types";

function makeFinding(index: number): Finding {
  return {
    id: `finding-${index}`,
    ruleId: "TEST",
    ruleName: "Test rule",
    category: "maintainability",
    severity: "warning",
    confidence: "likely",
    maturity: "stable",
    filePath: `src/file-${index % 100}.ts`,
    startLine: index,
    startColumn: 1,
    line: index,
    column: 1,
    fingerprint: `TEST:src/file-${index % 100}.ts:${index}`,
    title: "Synthetic finding",
    message: "Synthetic finding",
    problem: "Synthetic finding",
    evidence: ["Synthetic evidence"],
    whyItMatters: "Synthetic test finding.",
    recommendation: "No action.",
    impactAreas: ["maintainability"],
    relatedFiles: [],
    tags: ["test"],
    dedupeKey: `TEST:src/file-${index % 100}.ts:${index}`,
    createdAt: "2026-01-01T00:00:00.000Z",
  } as Finding;
}

describe("quality beta performance regression", () => {
  it("dedupes 10000 findings without quadratic slowdown", () => {
    const findings = Array.from({ length: 10_000 }, (_, index) => makeFinding(index));

    const startedAt = Date.now();
    const deduped = dedupeFindings(findings);
    const durationMs = Date.now() - startedAt;

    expect(deduped.length).toBe(10_000);
    expect(durationMs).toBeLessThan(1000);
  });

  it("scans the quality config folder without hanging", async () => {
    const startedAt = Date.now();

    const report = await runQualityScan({
      rootPath: "packages/quality/src/config",
      options: {},
    });

    const durationMs = Date.now() - startedAt;

    expect(report.summary.filesScanned).toBeGreaterThan(0);
    expect(durationMs).toBeLessThan(10_000);
  });
});
