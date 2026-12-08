import { describe, expect, test } from "vitest";
import {
  getReportContentType,
  getReportExtension,
  renderQualityReport,
  renderQualityReportContent,
  shouldRenderToStdout,
} from "@procli/quality/renderers/render-quality-report";
import { renderHtmlReport } from "@procli/quality/renderers/html-renderer";
import { renderSarifReport } from "@procli/quality/renderers/sarif-renderer";

const report: any = {
  version: "0.1.0",
  scannedAt: "2026-01-01T00:00:00.000Z",
  project: {
    projectName: "procli <script>alert('x')</script>",
    rootPath: "C:\\repo\\procli",
    summary: "Next.js project",
  },
  summary: {
    overallScore: 62,
    grade: "D",
    criticalCount: 1,
    warningCount: 1,
    infoCount: 0,
    totalFindings: 2,
    filesScanned: 4,
    filesSkipped: 0,
    linesAnalyzed: 200,
    subscores: {
      architecture: 70,
      configuration: 60,
      maintainability: 55,
      performance: 65,
      testing: 40,
      typeSafety: 50,
      uiQuality: 60,
      dataApiQuality: 45,
    },
  },
  findings: [
    {
      id: "finding-1",
      ruleId: "D-001",
      ruleName: "Fetch without error handling",
      category: "api",
      severity: "critical",
      confidence: "confirmed",
      maturity: "stable",
      filePath: "src\\app\\api\\route.ts",
      startLine: 10,
      startColumn: 5,
      title: "API request has <b>no</b> visible error handling",
      problem: "fetch() can fail silently <script>alert('x')</script>",
      evidence: ["fetch('/api/data')", "<img src=x onerror=alert(1)>"],
      whyItMatters: "Users can receive broken or silent failures.",
      recommendation: "Add error handling to API requests.",
      fingerprint: "fp-1",
      _debug: "must not leak",
      internalTrace: "must not leak",
      internalScore: 999,
    },
    {
      id: "finding-2",
      ruleId: "E-001",
      ruleName: "Explicit any",
      category: "typescript",
      severity: "warning",
      confidence: "likely",
      maturity: "stable",
      filePath: "src\\app\\page.tsx",
      startLine: 20,
      startColumn: 8,
      title: "Explicit any weakens TypeScript safety",
      problem: "any hides real data shape.",
      evidence: ["const value: any = input;"],
      whyItMatters: "Runtime mistakes become easier.",
      recommendation: "Replace any with a safer type.",
      fingerprint: "fp-2",
    },
  ],
  groupedFindings: [],
  recommendations: [],
  skippedFiles: [],
  metadata: {
    durationMs: 15,
    baselineUsed: false,
    parserErrors: 0,
    ruleErrors: 0,
    unsupportedFiles: 0,
    generatedAt: "2026-01-01T00:00:00.000Z",
    _debug: "must not leak",
    internalTrace: "must not leak",
  },
};

describe("SARIF and HTML public contract hardening", () => {
  test("SARIF output is parseable and keeps stable top-level keys", () => {
    const rendered = renderSarifReport(report, { pretty: true });
    const parsed = JSON.parse(rendered);

    expect(Object.keys(parsed).sort()).toEqual([
      "$schema",
      "runs",
      "version",
    ]);

    expect(parsed.version).toBe("2.1.0");
    expect(parsed.$schema).toContain("sarif");
    expect(Array.isArray(parsed.runs)).toBe(true);
    expect(parsed.runs).toHaveLength(1);
  });

  test("SARIF maps findings to results with normalized paths and levels", () => {
    const parsed = JSON.parse(renderSarifReport(report, { pretty: true }));
    const run = parsed.runs[0];

    expect(Array.isArray(run.results)).toBe(true);
    expect(run.results).toHaveLength(2);

    expect(run.results[0].ruleId).toBe("D-001");
    expect(run.results[0].level).toBe("error");
    expect(run.results[0].locations[0].physicalLocation.artifactLocation.uri).toBe(
      "src/app/api/route.ts",
    );

    expect(run.results[1].ruleId).toBe("E-001");
    expect(run.results[1].level).toBe("warning");
    expect(run.results[1].locations[0].physicalLocation.artifactLocation.uri).toBe(
      "src/app/page.tsx",
    );
  });

  test("SARIF output does not leak private or internal fields", () => {
    const rendered = renderSarifReport(report, { pretty: true });

    expect(rendered).not.toContain("_debug");
    expect(rendered).not.toContain("internalTrace");
    expect(rendered).not.toContain("internalScore");
  });

  test("HTML output is a complete escaped document", () => {
    const html = renderHtmlReport(report, {
      includeGroupedFindings: true,
      includeRecommendations: true,
      includeSkippedFiles: true,
      includeMetadata: true,
    });

    expect(html).toContain("<!doctype html>");
    expect(html).toContain('<html lang="en">');
    expect(html).toContain("</html>");
    expect(html).toContain("PROCLI QUALITY REPORT");
    expect(html).toContain("<style>");
    expect(html).toContain(".score-card");
    expect(html).toContain("@media (max-width: 820px)");

    expect(html).toContain("&lt;script&gt;alert(&#039;x&#039;)&lt;/script&gt;");
    expect(html).toContain("&lt;b&gt;no&lt;/b&gt;");
    expect(html).toContain("&lt;img src=x onerror=alert(1)&gt;");

    expect(html).not.toContain("<script>alert('x')</script>");
    expect(html).not.toContain("<img src=x onerror=alert(1)>");
  });

  test("HTML output does not leak private or internal fields", () => {
    const html = renderHtmlReport(report);

    expect(html).not.toContain("_debug");
    expect(html).not.toContain("internalTrace");
    expect(html).not.toContain("internalScore");
  });

  test("renderQualityReport returns correct public metadata for all formats", () => {
    const cases = [
      ["terminal", "text/plain", ".txt", true],
      ["summary", "text/plain", ".txt", true],
      ["json", "application/json", ".json", true],
      ["html", "text/html", ".html", false],
      ["sarif", "application/sarif+json", ".sarif.json", false],
    ] as const;

    for (const [format, contentType, extension, stdout] of cases) {
      const result = renderQualityReport(report, {
        format,
        ci: true,
        color: false,
      });

      expect(result.format).toBe(format);
      expect(result.contentType).toBe(contentType);
      expect(result.extension).toBe(extension);
      expect(result.content.length).toBeGreaterThan(0);

      expect(getReportContentType(format)).toBe(contentType);
      expect(getReportExtension(format)).toBe(extension);
      expect(shouldRenderToStdout(format)).toBe(stdout);
    }
  });

  test("renderQualityReportContent routes SARIF and HTML correctly", () => {
    const sarif = renderQualityReportContent(report, {
      format: "sarif",
      ci: true,
    });

    expect(() => JSON.parse(sarif)).not.toThrow();
    expect(JSON.parse(sarif).version).toBe("2.1.0");

    const html = renderQualityReportContent(report, {
      format: "html",
      ci: true,
    });

    expect(html).toContain("<!doctype html>");
    expect(html).toContain("</html>");
  });
});
