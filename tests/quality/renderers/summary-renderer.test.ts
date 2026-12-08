import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, test } from "vitest";
import {
  createSummaryRenderResult,
  createSummarySection,
  formatSummaryDuration,
  formatSummaryExitCode,
  formatSummaryFindingCounts,
  formatSummaryQualityGate,
  formatSummaryScore,
  normalizeSummaryRenderOptions,
  normalizeSummarySection,
  renderSummary,
  renderSummaryCompact,
  renderSummaryDetailed,
  renderSummaryReport,
} from "@procli/quality/renderers/summary-renderer";
import type { Finding } from "@procli/quality/findings/finding.types";
import { createEmptyProjectProfile } from "@procli/quality/profiler/project-profile.types";
import type { QualityReport } from "@procli/quality/quality-result";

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
      overrides.recommendation ?? "Split the component into smaller focused components.",
    fingerprint: overrides.fingerprint ?? "fingerprint-1",
    createdAt: overrides.createdAt ?? "2026-01-01T00:00:00.000Z",
    ...overrides,
  } as Finding;
}

function createQualityResult(overrides: Record<string, unknown> = {}) {
  return {
    ok: true,
    exitCode: 0,
    rootPath: "/repo/procli",
    parsedFiles: [],
    findings: [],
    score: {
      score: 100,
      grade: "A",
      subscores: [],
      summary: "No blocking quality issues found.",
    },
    recommendations: [],
    stats: {
      status: "completed",
      rootPath: "/repo/procli",
      startedAt: "2026-01-01T00:00:00.000Z",
      durationMs: 1250,
      phases: [],
      files: {
        discoveredFiles: 10,
        includedFiles: 8,
        skippedFiles: 2,
        parsedFiles: 8,
        erroredFiles: 0,
        generatedFiles: 1,
        binaryFiles: 0,
        tooLargeFiles: 0,
        totalBytes: 12000,
        totalLines: 420,
        totalNonEmptyLines: 300,
      },
      rules: {
        registeredRules: 12,
        enabledRules: 12,
        disabledRules: 0,
        executedRules: 12,
        skippedRules: 0,
        erroredRules: 0,
        findingsProduced: 0,
      },
      findings: {
        totalFindings: 0,
        criticalFindings: 0,
        warningFindings: 0,
        infoFindings: 0,
        confirmedFindings: 0,
        likelyFindings: 0,
        possibleFindings: 0,
        dedupedFindings: 0,
        removedDuplicateFindings: 0,
      },
      output: {
        renderedFormats: ["terminal"],
        writtenFiles: [],
        failedWrites: 0,
      },
      warnings: [],
      errors: [],
      summary: "Quality scan completed.",
    },
    warnings: [],
    errors: [],
    summary: "Quality gate passed.",
    ...overrides,
  };
}

function createSummaryQualityReport(rootPath: string): QualityReport {
  return {
    tool: "procli-quality",
    version: "0.1.0",
    schemaVersion: "1.0.0",
    scannedAt: "2026-01-01T00:00:00.000Z",
    project: createEmptyProjectProfile(rootPath),
    summary: {
      overallScore: 82,
      grade: "B",
      criticalCount: 0,
      warningCount: 1,
      infoCount: 0,
      totalFindings: 1,
      filesScanned: 3,
      filesSkipped: 0,
      linesAnalyzed: 42,
      subscores: {
        architecture: 82,
        configuration: 82,
        maintainability: 82,
        performance: 82,
        testing: 82,
        typeSafety: 82,
        uiQuality: 82,
        dataApiQuality: 82,
      },
    },
    findings: [
      createFinding({
        category: "maintainability",
        severity: "warning",
        title: "Source file is approaching risky size",
        filePath: "src/index.ts",
      }),
    ],
    groupedFindings: [],
    skippedFiles: [],
    recommendations: [],
    metadata: {
      durationMs: 10,
      baselineUsed: false,
    },
  };
}

describe("summary-renderer", () => {
  test("renders passing summary", () => {
    const rendered = renderSummary(
      createQualityResult({
        ok: true,
        exitCode: 0,
        summary: "Quality gate passed.",
      }),
    );

    expect(rendered).toContain("Quality gate passed");
    expect(rendered).toContain("exit code 0");
    expect(rendered).toContain("Score");
    expect(rendered).toContain("100");
    expect(rendered).toContain("A");
  });

  test("renders failing summary", () => {
    const rendered = renderSummary(
      createQualityResult({
        ok: false,
        exitCode: 1,
        findings: [
          createFinding({
            severity: "critical",
            ruleId: "D-007",
            fingerprint: "critical-1",
          }),
        ],
        score: {
          score: 65,
          grade: "D",
          subscores: [],
          summary: "Critical quality issues found.",
        },
        stats: {
          ...createQualityResult().stats,
          findings: {
            totalFindings: 1,
            criticalFindings: 1,
            warningFindings: 0,
            infoFindings: 0,
            confirmedFindings: 1,
            likelyFindings: 0,
            possibleFindings: 0,
            dedupedFindings: 1,
            removedDuplicateFindings: 0,
          },
        },
        summary: "Quality gate failed.",
      }),
    );

    expect(rendered).toContain("Quality gate failed");
    expect(rendered).toContain("exit code 1");
    expect(rendered).toContain("critical");
    expect(rendered).toContain("65");
    expect(rendered).toContain("D");
  });

  test("renders compact summary", () => {
    const rendered = renderSummaryCompact(
      createQualityResult({
        ok: true,
        exitCode: 0,
      }),
    );

    expect(rendered).toContain("Quality gate passed");
    expect(rendered).toContain("100");
    expect(rendered.length).toBeGreaterThan(0);
  });

  test("renders detailed summary", () => {
    const rendered = renderSummaryDetailed(
      createQualityResult({
        findings: [
          createFinding({
            severity: "warning",
            fingerprint: "warning-1",
          }),
        ],
        recommendations: [
          {
            id: "rec-1",
            ruleId: "B-001",
            category: "ui",
            severity: "warning",
            priority: 50,
            title: "Split component",
            message: "Split large component.",
            filePaths: ["src/components/Hero.tsx"],
            findingFingerprints: ["warning-1"],
            effort: "medium",
            impact: "medium",
          },
        ],
      }),
    );

    expect(rendered).toContain("Files");
    expect(rendered).toContain("Rules");
    expect(rendered).toContain("Findings");
    expect(rendered).toContain("Recommendations");
    expect(rendered).toContain("Split component");
  });

  test("renderSummaryReport returns render result metadata", () => {
    const result = renderSummaryReport({
      result: createQualityResult(),
      mode: "detailed",
    });

    expect(result.ok).toBe(true);
    expect(result.format).toBe("summary");
    expect(result.contentType).toBe("text/plain");
    expect(result.extension).toBe(".txt");
    expect(result.rendered).toContain("Quality gate passed");
    expect(result.bytes).toBeGreaterThan(0);
    expect(result.error).toBeUndefined();
  });

  test("formats quality gate status", () => {
    expect(
      formatSummaryQualityGate({
        ok: true,
        exitCode: 0,
      }),
    ).toContain("Quality gate passed");

    expect(
      formatSummaryQualityGate({
        ok: false,
        exitCode: 1,
      }),
    ).toContain("Quality gate failed");
  });

  test("formats exit codes", () => {
    expect(formatSummaryExitCode(0)).toContain("exit code 0");
    expect(formatSummaryExitCode(1)).toContain("exit code 1");
    expect(formatSummaryExitCode(-1)).toContain("exit code 1");
  });

  test("formats score", () => {
    expect(
      formatSummaryScore({
        score: 97,
        grade: "A",
        summary: "Excellent.",
      }),
    ).toContain("97");

    expect(
      formatSummaryScore({
        score: 97,
        grade: "A",
        summary: "Excellent.",
      }),
    ).toContain("A");

    expect(
      formatSummaryScore({
        score: -1,
        grade: "",
        summary: "",
      }),
    ).toContain("0");
  });

  test("formats duration in milliseconds", () => {
    expect(formatSummaryDuration(0)).toBe("0ms");
    expect(formatSummaryDuration(250)).toBe("250ms");
    expect(formatSummaryDuration(1250)).toBe("1.25s");
    expect(formatSummaryDuration(65000)).toBe("1m 5s");
    expect(formatSummaryDuration(-10)).toBe("0ms");
  });

  test("formats finding counts", () => {
    const rendered = formatSummaryFindingCounts({
      totalFindings: 6,
      criticalFindings: 1,
      warningFindings: 3,
      infoFindings: 2,
    });

    expect(rendered).toContain("6");
    expect(rendered).toContain("1 critical");
    expect(rendered).toContain("3 warning");
    expect(rendered).toContain("2 info");
  });

  test("formats empty finding counts", () => {
    const rendered = formatSummaryFindingCounts({
      totalFindings: 0,
      criticalFindings: 0,
      warningFindings: 0,
      infoFindings: 0,
    });

    expect(rendered).toContain("0 findings");
  });

  test("creates summary section", () => {
    const section = createSummarySection({
      title: "Files",
      lines: ["10 discovered", "8 included"],
    });

    expect(section.title).toBe("Files");
    expect(section.lines).toEqual(["10 discovered", "8 included"]);
    expect(section.rendered).toContain("Files");
    expect(section.rendered).toContain("10 discovered");
  });

  test("normalizes summary section", () => {
    const section = normalizeSummarySection({
      title: " Files ",
      lines: [" 10 discovered ", "", "8 included"],
      rendered: " ",
    });

    expect(section.title).toBe("Files");
    expect(section.lines).toEqual(["10 discovered", "8 included"]);
    expect(section.rendered).toContain("Files");
    expect(section.rendered).toContain("10 discovered");
  });

  test("normalizes blank summary section safely", () => {
    const section = normalizeSummarySection({
      title: "",
      lines: [],
    });

    expect(section.title).toBe("Summary");
    expect(section.lines).toEqual([]);
    expect(section.rendered).toContain("Summary");
  });

  test("normalizes summary render options", () => {
    const options = normalizeSummaryRenderOptions({
      mode: "compact",
      includeStats: false,
      includeRecommendations: false,
      includeWarnings: false,
      includeErrors: false,
      maxRecommendations: -1,
    });

    expect(options.mode).toBe("compact");
    expect(options.includeStats).toBe(false);
    expect(options.includeRecommendations).toBe(false);
    expect(options.includeWarnings).toBe(false);
    expect(options.includeErrors).toBe(false);
    expect(options.maxRecommendations).toBe(0);
  });

  test("normalizes invalid summary render options", () => {
    const options = normalizeSummaryRenderOptions({
      mode: "bad-mode",
      maxRecommendations: -10,
    });

    expect(options.mode).toBe("detailed");
    expect(options.includeStats).toBe(true);
    expect(options.includeRecommendations).toBe(true);
    expect(options.includeWarnings).toBe(true);
    expect(options.includeErrors).toBe(true);
    expect(options.maxRecommendations).toBe(5);
  });

  test("creates summary render result", () => {
    const result = createSummaryRenderResult({
      ok: true,
      rendered: "Quality gate passed.",
      bytes: -1,
      durationMs: -1,
      error: " ",
    });

    expect(result.ok).toBe(true);
    expect(result.format).toBe("summary");
    expect(result.contentType).toBe("text/plain");
    expect(result.extension).toBe(".txt");
    expect(result.rendered).toBe("Quality gate passed.");
    expect(result.bytes).toBe(0);
    expect(result.durationMs).toBe(0);
    expect(result.error).toBeUndefined();
  });

  test("summary report handles render errors safely", () => {
    const result = renderSummaryReport({
      result: undefined,
      mode: "detailed",
    });

    expect(result.ok).toBe(false);
    expect(result.format).toBe("summary");
    expect(result.rendered).toBe("");
    expect(result.error).toBeDefined();
  });

  test("summary can hide stats", () => {
    const rendered = renderSummary(
      createQualityResult(),
      {
        includeStats: false,
      },
    );

    expect(rendered).toContain("Quality gate passed");
    expect(rendered).not.toContain("Files");
    expect(rendered).not.toContain("Rules");
  });

  test("summary can hide recommendations", () => {
    const rendered = renderSummary(
      createQualityResult({
        recommendations: [
          {
            id: "rec-1",
            ruleId: "D-007",
            category: "api",
            severity: "critical",
            priority: 100,
            title: "Validate API input",
            message: "Add schema validation.",
            filePaths: ["src/app/api/users/route.ts"],
            findingFingerprints: ["missing-validation"],
            effort: "medium",
            impact: "high",
          },
        ],
      }),
      {
        includeRecommendations: false,
      },
    );

    expect(rendered).not.toContain("Validate API input");
  });

  test("summary limits recommendations", () => {
    const rendered = renderSummary(
      createQualityResult({
        recommendations: [
          {
            id: "rec-1",
            ruleId: "D-001",
            category: "api",
            severity: "critical",
            priority: 100,
            title: "First recommendation",
            message: "Fix first.",
            filePaths: [],
            findingFingerprints: [],
            effort: "medium",
            impact: "high",
          },
          {
            id: "rec-2",
            ruleId: "D-002",
            category: "ui",
            severity: "warning",
            priority: 80,
            title: "Second recommendation",
            message: "Fix second.",
            filePaths: [],
            findingFingerprints: [],
            effort: "medium",
            impact: "medium",
          },
        ],
      }),
      {
        maxRecommendations: 1,
      },
    );

    expect(rendered).toContain("First recommendation");
    expect(rendered).not.toContain("Second recommendation");
    expect(rendered).toContain("1 more");
  });

  test("summary renders warnings when enabled", () => {
    const rendered = renderSummary(
      createQualityResult({
        warnings: ["Config file was not found. Using defaults."],
      }),
      {
        includeWarnings: true,
      },
    );

    expect(rendered).toContain("Warnings");
    expect(rendered).toContain("Config file was not found");
  });

  test("summary hides warnings when disabled", () => {
    const rendered = renderSummary(
      createQualityResult({
        warnings: ["Hidden warning."],
      }),
      {
        includeWarnings: false,
      },
    );

    expect(rendered).not.toContain("Hidden warning.");
  });

  test("summary renders errors when enabled", () => {
    const rendered = renderSummary(
      createQualityResult({
        ok: false,
        exitCode: 1,
        errors: ["Invalid quality config."],
      }),
      {
        includeErrors: true,
      },
    );

    expect(rendered).toContain("Errors");
    expect(rendered).toContain("Invalid quality config");
  });

  test("summary hides errors when disabled", () => {
    const rendered = renderSummary(
      createQualityResult({
        ok: false,
        exitCode: 1,
        errors: ["Hidden error."],
      }),
      {
        includeErrors: false,
      },
    );

    expect(rendered).not.toContain("Hidden error.");
  });

  test("summary includes file stats", () => {
    const rendered = renderSummaryDetailed(createQualityResult());

    expect(rendered).toContain("Files");
    expect(rendered).toContain("10 discovered");
    expect(rendered).toContain("8 included");
    expect(rendered).toContain("2 skipped");
  });

  test("summary includes rule stats", () => {
    const rendered = renderSummaryDetailed(createQualityResult());

    expect(rendered).toContain("Rules");
    expect(rendered).toContain("12 enabled");
    expect(rendered).toContain("12 executed");
  });

  test("summary includes finding stats", () => {
    const rendered = renderSummaryDetailed(
      createQualityResult({
        stats: {
          ...createQualityResult().stats,
          findings: {
            totalFindings: 4,
            criticalFindings: 1,
            warningFindings: 2,
            infoFindings: 1,
            confirmedFindings: 2,
            likelyFindings: 1,
            possibleFindings: 1,
            dedupedFindings: 4,
            removedDuplicateFindings: 0,
          },
        },
      }),
    );

    expect(rendered).toContain("Findings");
    expect(rendered).toContain("4");
    expect(rendered).toContain("1 critical");
    expect(rendered).toContain("2 warning");
    expect(rendered).toContain("1 info");
  });

  test("summary handles missing stats safely", () => {
    const rendered = renderSummary(
      createQualityResult({
        stats: undefined,
      }),
    );

    expect(rendered).toContain("Quality gate passed");
    expect(rendered).not.toContain("undefined");
    expect(rendered).not.toContain("null");
  });

  test("summary handles missing score safely", () => {
    const rendered = renderSummary(
      createQualityResult({
        score: undefined,
      }),
    );

    expect(rendered).toContain("Quality gate passed");
    expect(rendered).not.toContain("undefined");
    expect(rendered).not.toContain("null");
  });

  test("summary handles empty result safely", () => {
    const rendered = renderSummary({});

    expect(rendered).toContain("Quality");
    expect(rendered).not.toContain("undefined");
    expect(rendered).not.toContain("null");
  });

  test("summary preserves unicode content", () => {
    const rendered = renderSummary(
      createQualityResult({
        warnings: ["تحذير تجريبي äöü"],
      }),
    );

    expect(rendered).toContain("تحذير تجريبي äöü");
  });

  test("summary normalizes Windows paths in root display", () => {
    const rendered = renderSummary(
      createQualityResult({
        rootPath: "C:\\repo\\procli",
      }),
    );

    expect(rendered).toContain("C:/repo/procli");
  });

  test("summary renderer does not mutate input result", () => {
    const result = createQualityResult({
      rootPath: "C:\\repo\\procli",
      warnings: [" warning "],
    });

    const rendered = renderSummary(result);

    expect(rendered).toContain("C:/repo/procli");
    expect(result.rootPath).toBe("C:\\repo\\procli");
    expect(result.warnings).toEqual([" warning "]);
  });

  test("compact and detailed modes produce different output lengths", () => {
    const result = createQualityResult();

    const compact = renderSummaryCompact(result);
    const detailed = renderSummaryDetailed(result);

    expect(detailed.length).toBeGreaterThanOrEqual(compact.length);
  });

  test("summary output is deterministic for same input", () => {
    const result = createQualityResult();

    const first = renderSummary(result);
    const second = renderSummary(result);

    expect(second).toBe(first);
  });

  test("quality report summary shows limited coverage when no supported source files exist", () => {
    const rootDir = mkdtempSync(join(tmpdir(), "procli-summary-empty-"));

    try {
      mkdirSync(join(rootDir, "node_modules"), { recursive: true });
      writeFileSync(join(rootDir, "node_modules", "fixture.ts"), "export {};\n");

      const rendered = renderSummary(createSummaryQualityReport(rootDir));

      expect(rendered).toContain("Coverage Notice");
      expect(rendered).toContain("No supported JavaScript or TypeScript source files were found.");
      expect(rendered).toContain("Project Health: not evaluated");
      expect(rendered).toContain("limited coverage");
    } finally {
      rmSync(rootDir, { recursive: true, force: true });
    }
  });

  test("quality report summary uses health score when supported source files exist", () => {
    const rootDir = mkdtempSync(join(tmpdir(), "procli-summary-source-"));

    try {
      mkdirSync(join(rootDir, "src"), { recursive: true });
      writeFileSync(join(rootDir, "src", "index.ts"), "export const value = 1;\n");

      const rendered = renderSummary(createSummaryQualityReport(rootDir));

      expect(rendered).not.toContain("Coverage Notice");
      expect(rendered).toContain("Project Health: 82/100");
      expect(rendered).not.toContain("Project Health: not evaluated");
    } finally {
      rmSync(rootDir, { recursive: true, force: true });
    }
  });
});
