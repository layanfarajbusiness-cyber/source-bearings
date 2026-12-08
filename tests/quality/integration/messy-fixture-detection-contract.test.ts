import { describe, expect, test } from "vitest";
import { runQualityScan } from "@procli/quality/run-quality-scan";

describe("messy fixture detection contract", () => {
  test("messy fixture produces real quality findings visible to the user", async () => {
    const report = await runQualityScan({
      includeRaw: true,
      includeRawFindings: true,
      rootPath: "tests/fixtures/messy-next-app",
      options: {
        include: ["**/*.{ts,tsx,js,jsx,json}"],
        exclude: [],
        includeTests: true,
        includeGenerated: false,
        failOnSeverity: "none",
      } as any,
    });

    const text = JSON.stringify(report.findings, null, 2).toLowerCase();

    expect(report.summary.filesScanned).toBeGreaterThan(0);
    expect(report.summary.linesAnalyzed).toBeGreaterThan(100);
    expect(report.metadata.ruleErrors ?? 0).toBe(0);

    expect(report.findings.length).toBeGreaterThanOrEqual(8);
    expect(report.summary.totalFindings).toBe(report.findings.length);

    const ruleIds = new Set(report.findings.map((finding) => finding.ruleId.toLowerCase()));
    const categories = new Set(report.findings.map((finding) => finding.category.toLowerCase()));

    expect(categories.has("typescript")).toBe(true);
    expect(categories.has("api")).toBe(true);
    expect(categories.has("ui")).toBe(true);
    expect(categories.has("state")).toBe(true);
    expect(categories.has("structure")).toBe(true);

    expect(ruleIds.has("e-001")).toBe(true); // explicit any
    expect(ruleIds.has("e-006")).toBe(true); // strict mode disabled
    expect(ruleIds.has("e-007")).toBe(true); // noImplicitAny not guaranteed
    expect(ruleIds.has("e-008")).toBe(true); // strictNullChecks not guaranteed
    expect(ruleIds.has("d-015")).toBe(true); // unclear API result
    expect(ruleIds.has("e-004")).toBe(true); // API response without explicit type boundary
    expect(ruleIds.has("r-023")).toBe(true); // too many useState calls
    expect(ruleIds.has("u-004")).toBe(true); // clickable div accessibility risk
    expect(ruleIds.has("b-003")).toBe(true); // complex JSX logic

    expect(text).toMatch(/validation|request\.json|body|response type|api/);
    expect(text).toMatch(/\bany\b|type-safety|strict/);
    expect(text).toMatch(/usestate|state/);
    expect(text).toMatch(/accessibility|jsx|api/);
  });
});
