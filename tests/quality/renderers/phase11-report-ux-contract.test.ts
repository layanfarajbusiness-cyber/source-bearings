import { describe, expect, test } from "vitest";
import { renderFinding } from "@procli/quality/renderers/render-finding";
import {
  createEmptyQualityReport,
  isQualityReport,
} from "@procli/quality/quality-result";
import type { Finding } from "@procli/quality/findings/finding.types";

function createContractFinding(): Finding {
  return {
    id: "finding-1",
    ruleId: "D-001",
    ruleName: "API request has no error handling",
    category: "api",
    severity: "warning",
    confidence: "confirmed",
    maturity: "stable",
    filePath: "src/components/Dashboard.tsx",
    startLine: 42,
    endLine: 42,
    title: "API request has no error handling",
    problem:
      "This component calls fetch() without a visible error handling path.",
    evidence: [
      {
        kind: "call-expression",
        message: "fetch() call found without catch handler",
        filePath: "src/components/Dashboard.tsx",
        line: 42,
        column: 3,
        snippet: "fetch('/api/dashboard')",
      },
    ] as Finding["evidence"],
    whyItMatters:
      "If the request fails, the UI may silently break or show stale data.",
    recommendation:
      "Move the request into a hook or data service and return loading and error states.",
    impactAreas: ["maintainability", "runtime"],
    dedupeKey: "D-001:src/components/Dashboard.tsx",
    relatedFiles: [],
    tags: ["api", "error-handling"],
  };
}

describe("Phase 11 report UX contract", () => {
  test("detailed finding output explains problem, evidence, impact, and recommendation", () => {
    const rendered = renderFinding(createContractFinding(), {
      mode: "detailed",
      showEvidence: true,
      showRecommendation: true,
    });

    expect(rendered).toContain("API request has no error handling");
    expect(rendered).toContain("Rule: D-001");
    expect(rendered).toContain("Severity: warning");
    expect(rendered).toContain("Confidence: confirmed");
    expect(rendered).toContain("File: src/components/Dashboard.tsx");

    expect(rendered).toContain("Problem:");
    expect(rendered).toContain(
      "This component calls fetch() without a visible error handling path.",
    );

    expect(rendered).toContain("Evidence:");
    expect(rendered).toContain("fetch() call found without catch handler");

    expect(rendered).toContain("Why this matters:");
    expect(rendered).toContain(
      "If the request fails, the UI may silently break or show stale data.",
    );

    expect(rendered).toContain("Recommendation:");
    expect(rendered).toContain(
      "Move the request into a hook or data service and return loading and error states.",
    );
  });

  test("empty quality report exposes stable schema version", () => {
    const report = createEmptyQualityReport({
      version: "0.1.0",
      scannedAt: "2026-01-01T00:00:00.000Z",
      project: {
        rootPath: ".",
        projectName: "procli",
        detectedAt: "2026-01-01T00:00:00.000Z",
        ecosystems: [],
        primaryEcosystem: "unknown",
        languages: [],
        frameworks: [],
        sourceRoots: [],
        testRoots: [],
        configFiles: [],
        isMonorepo: false,
        monorepoPackages: [],
        architectureStyle: "unknown",
        confidence: "possible",
      },
    });

    expect(report.schemaVersion).toBe("1.0.0");
    expect(isQualityReport(report)).toBe(true);
  });

  test("report without schemaVersion is not accepted as stable public report", () => {
    const report = createEmptyQualityReport({
      version: "0.1.0",
      scannedAt: "2026-01-01T00:00:00.000Z",
      project: {
        rootPath: ".",
        projectName: "procli",
        detectedAt: "2026-01-01T00:00:00.000Z",
        ecosystems: [],
        primaryEcosystem: "unknown",
        languages: [],
        frameworks: [],
        sourceRoots: [],
        testRoots: [],
        configFiles: [],
        isMonorepo: false,
        monorepoPackages: [],
        architectureStyle: "unknown",
        confidence: "possible",
      },
    });

    const unstable = { ...report };
    delete (unstable as Partial<typeof report>).schemaVersion;

    expect(isQualityReport(unstable)).toBe(false);
  });
});
