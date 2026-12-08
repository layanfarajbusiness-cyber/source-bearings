import { describe, expect, test } from "vitest";
import {
  renderJson,
  renderJsonReport,
  safeJsonStringify,
} from "@procli/quality/renderers/json-renderer";

const baseReport = {
  summary: {
    overallScore: 72,
    grade: "C",
    criticalCount: 0,
    warningCount: 1,
    infoCount: 0,
    totalFindings: 1,
    filesScanned: 2,
    filesSkipped: 0,
    linesAnalyzed: 120,
    subscores: {
      architecture: 80,
      configuration: 70,
      maintainability: 60,
      performance: 75,
      testing: 50,
      typeSafety: 65,
      uiQuality: 70,
      dataApiQuality: 55,
    },
  },
  findings: [
    {
      ruleId: "D-001",
      ruleName: "Fetch without error handling",
      category: "api",
      severity: "warning",
      confidence: "likely",
      filePath: "src\\app\\api\\route.ts",
      startLine: 10,
      startColumn: 5,
      title: "API request has no visible error handling",
      problem: "The request can fail without a controlled error path.",
      recommendation: "Add error handling to API requests.",
      evidence: "fetch('/api/data')",
      internalScore: 123,
      _privateDebug: "must not leak",
    },
  ],
  groupedFindings: [],
  recommendations: [],
  metadata: {
    durationMs: 15,
    baselineUsed: false,
    generatedAt: new Date("2026-01-01T00:00:00.000Z"),
    internalTrace: "must not leak",
    _debug: "must not leak",
  },
};

describe("json public contract hardening", () => {
  test("safeJsonStringify handles BigInt, Date, Map, Set, Error, undefined, and circular values", () => {
    const circular: Record<string, unknown> = {
      bigintValue: BigInt(123),
      dateValue: new Date("2026-01-01T00:00:00.000Z"),
      mapValue: new Map([
        ["alpha", 1],
        ["beta", 2],
      ]),
      setValue: new Set(["x", "y"]),
      errorValue: new Error("boom"),
      undefinedValue: undefined,
    };

    circular.self = circular;

    const rendered = safeJsonStringify(circular, { pretty: true });
    const parsed = JSON.parse(rendered);

    expect(parsed.bigintValue).toBe("123");
    expect(parsed.dateValue).toBe("2026-01-01T00:00:00.000Z");
    expect(parsed.mapValue).toEqual({ alpha: 1, beta: 2 });
    expect(parsed.setValue).toEqual(["x", "y"]);
    expect(parsed.errorValue.message).toBe("boom");
    expect(parsed).not.toHaveProperty("undefinedValue");
    expect(parsed.self).toBe("[Circular]");
  });

  test("renderJsonReport returns parseable deterministic JSON without terminal output", () => {
    const first = renderJsonReport(baseReport as any).rendered;
    const second = renderJsonReport(baseReport as any).rendered;

    expect(first).toBe(second);
    expect(() => JSON.parse(first)).not.toThrow();

    expect(first).not.toContain("\u001b[");
    expect(first).not.toContain("PROCLI QUALITY REPORT");
    expect(first).not.toContain("Quality Summary");
  });

  test("renderJsonReport strips private and internal fields by default", () => {
    const rendered = renderJsonReport(baseReport as any).rendered;
    const parsed = JSON.parse(rendered);

    expect(JSON.stringify(parsed)).not.toContain("_privateDebug");
    expect(JSON.stringify(parsed)).not.toContain("_debug");
    expect(JSON.stringify(parsed)).not.toContain("internalTrace");
    expect(JSON.stringify(parsed)).not.toContain("internalScore");
  });

  test("public JSON keeps required top-level report keys stable", () => {
    const rendered = renderJsonReport(baseReport as any).rendered;
    const parsed = JSON.parse(rendered);

    expect(Object.keys(parsed).sort()).toEqual(
      [
        "findings",
        "format",
        "groupedFindings",
        "metadata",
        "recommendations",
        "schemaVersion",
        "summary",
      ].sort(),
    );
  });

  test("public finding JSON keeps stable finding identity fields", () => {
    const rendered = renderJsonReport(baseReport as any).rendered;
    const parsed = JSON.parse(rendered);
    const finding = parsed.findings[0];

    expect(finding).toMatchObject({
      ruleId: "D-001",
      ruleName: "Fetch without error handling",
      category: "api",
      severity: "warning",
      confidence: "likely",
      filePath: "src\\app\\api\\route.ts",
      title: "API request has no visible error handling",
      recommendation: "Add error handling to API requests.",
    });
  });

  test("renderJson can include internal fields only when explicitly requested", () => {
    const result = renderJson({
      payload: baseReport,
      options: {
        includeInternalFields: true,
        pretty: true,
      },
    });

    const rendered =
      typeof result === "string" ? result : result.rendered;

    expect(rendered).toContain("internalTrace");
    expect(rendered).toContain("_debug");
  });
});
