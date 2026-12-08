import { describe, expect, test } from "vitest";
import {
  createTerminalRenderResult,
  createTerminalSection,
  formatTerminalHeader,
  formatTerminalLine,
  formatTerminalList,
  formatTerminalTable,
  normalizeTerminalRenderOptions,
  normalizeTerminalSection,
  renderStrictQualityTerminalReport,
  renderTerminal,
  renderTerminalReport,
  renderTerminalSummary,
  stripAnsiCodes,
  supportsTerminalColor,
} from "@procli/quality/renderers/terminal-renderer";
import type { Finding } from "@procli/quality/findings/finding.types";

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
      durationMs: 1200,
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

describe("terminal-renderer", () => {
  test("renders passing quality result for terminal", () => {
    const rendered = renderTerminal(
      createQualityResult({
        ok: true,
        exitCode: 0,
        summary: "Quality gate passed.",
      }),
    );

    expect(rendered).toContain("Quality gate passed");
    expect(rendered).toContain("Score");
    expect(rendered).toContain("100");
    expect(rendered).toContain("A");
    expect(rendered).toContain("/repo/procli");
  });

  test("renders failing quality result for terminal", () => {
    const rendered = renderTerminal(
      createQualityResult({
        ok: false,
        exitCode: 1,
        findings: [
          createFinding({
            severity: "critical",
            ruleId: "D-007",
            title: "Missing schema validation",
            filePath: "src/app/api/users/route.ts",
            fingerprint: "missing-validation",
          }),
        ],
        score: {
          score: 62,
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
    expect(rendered).toContain("Missing schema validation");
    expect(rendered).toContain("D-007");
    expect(rendered).toContain("62");
    expect(rendered).toContain("D");
  });

  test("renderTerminalReport returns render result metadata", () => {
    const result = renderTerminalReport({
      result: createQualityResult(),
      color: false,
      mode: "detailed",
    });

    expect(result.ok).toBe(true);
    expect(result.format).toBe("terminal");
    expect(result.contentType).toBe("text/plain");
    expect(result.extension).toBe(".txt");
    expect(result.rendered).toContain("Quality gate passed");
    expect(result.bytes).toBeGreaterThan(0);
    expect(result.durationMs).toBeGreaterThanOrEqual(0);
    expect(result.error).toBeUndefined();
  });

  test("renderTerminalSummary renders compact terminal summary", () => {
    const rendered = renderTerminalSummary(
      createQualityResult({
        ok: true,
        exitCode: 0,
      }),
      {
        color: false,
      },
    );

    expect(rendered).toContain("Quality gate passed");
    expect(rendered).toContain("Score");
    expect(rendered).toContain("100");
  });

  test("strict terminal report keeps expert UX section order", async () => {
    const { renderStrictQualityTerminalReport } = await import("@procli/quality/renderers/terminal-renderer");
    const { createEmptyQualityReport } = await import("@procli/quality/quality-result");

    const report = createEmptyQualityReport({
      version: "0.1.0",
      scannedAt: "2026-01-01T00:00:00.000Z",
      project: {
        rootPath: "/repo/procli",
        projectName: "procli",
        detectedAt: "2026-01-01T00:00:00.000Z",
        ecosystems: [],
        primaryEcosystem: "unknown",
        languages: ["typescript"],
        frameworks: ["next"],
        sourceRoots: ["src"],
        testRoots: ["tests"],
        configFiles: [],
        isMonorepo: false,
        monorepoPackages: [],
        architectureStyle: "unknown",
        confidence: "confirmed",
      },
    });

    report.summary.overallScore = 62;
    report.summary.grade = "D";
    report.summary.criticalCount = 1;
    report.summary.warningCount = 1;
    report.summary.totalFindings = 2;
    report.summary.filesScanned = 10;
    report.summary.filesSkipped = 2;
    report.summary.linesAnalyzed = 500;

    report.findings = [
      {
        id: "finding-1",
        ruleId: "D-001",
        ruleName: "API request has no error handling",
        category: "api",
        severity: "critical",
        confidence: "confirmed",
        maturity: "stable",
        filePath: "src/components/Dashboard.tsx",
        startLine: 42,
        endLine: 42,
        title: "API request has no error handling",
        problem: "fetch() has no visible error handling.",
        evidence: [
          {
            kind: "call-expression",
            message: "fetch() call found without catch handler",
            filePath: "src/components/Dashboard.tsx",
            line: 42,
            column: 3,
          },
        ],
        whyItMatters: "The UI may silently fail.",
        recommendation: "Add loading and error states.",
        impactAreas: ["runtime"],
        dedupeKey: "D-001:src/components/Dashboard.tsx",
        tags: ["api"],
      },
    ];

    report.recommendations = [
      {
        id: "rec-1",
        title: "Add error handling to API calls",
        message: "Add loading and error states.",
        reason: "Avoid silent UI failures.",
        category: "api",
        severity: "critical",
        priority: 1,
        effort: "medium",
        impact: "high",
        filePaths: ["src/components/Dashboard.tsx"],
        ruleId: "D-001",
        ruleIds: ["D-001"],
        findingFingerprints: ["finding-1"],
        relatedFindingIds: ["finding-1"],
        actions: ["Add loading and error states."],
      },
    ];

    const rendered = renderStrictQualityTerminalReport(report, {
      ci: false,
      useColor: false,
      showEvidence: true,
    });

    const sectionOrder = [
      "PROCLI QUALITY REPORT",
      "Project:",
      "Score:",
      "Recommended repair path",
      "Examples:",
      "Project health areas",
      "Full detail:",
    ];

    let previousIndex = -1;

    for (const section of sectionOrder) {
      const currentIndex = rendered.indexOf(section);
      expect(currentIndex, `missing section: ${section}`).toBeGreaterThanOrEqual(0);
      expect(currentIndex, `section out of order: ${section}`).toBeGreaterThan(previousIndex);
      previousIndex = currentIndex;
    }

    expect(rendered).not.toContain("Rule:");
    expect(rendered).not.toContain("Confidence:");
    expect(rendered).not.toContain("Maturity:");
  });

  test("strict terminal report shows top risks before affected files and review order", async () => {
    const { renderStrictQualityTerminalReport } = await import("@procli/quality/renderers/terminal-renderer");
    const { createEmptyQualityReport } = await import("@procli/quality/quality-result");

    const report = createEmptyQualityReport({
      version: "0.1.0",
      scannedAt: "2026-01-01T00:00:00.000Z",
      project: {
        rootPath: "/repo/procli",
        projectName: "procli",
        detectedAt: "2026-01-01T00:00:00.000Z",
        ecosystems: [],
        primaryEcosystem: "unknown",
        languages: ["typescript"],
        frameworks: [],
        sourceRoots: ["src"],
        testRoots: ["tests"],
        configFiles: [],
        isMonorepo: false,
        monorepoPackages: [],
        architectureStyle: "unknown",
        confidence: "confirmed",
      },
    });

    report.summary = {
      ...report.summary,
      overallScore: 62,
      grade: "D",
      criticalCount: 1,
      warningCount: 2,
      infoCount: 0,
      totalFindings: 3,
      filesScanned: 10,
      filesSkipped: 2,
      linesAnalyzed: 500,
      subscores: {
        ...report.summary.subscores,
        testing: 42,
      },
    };

    report.findings = [
      {
        id: "finding-1",
        ruleId: "J-001",
        ruleName: "No tests detected",
        category: "testing",
        severity: "critical",
        confidence: "confirmed",
        maturity: "stable",
        filePath: "src/app/page.tsx",
        title: "Critical module has no test coverage",
        problem: "The file has important behavior but no nearby test.",
        evidence: [],
        whyItMatters: "Changes can break behavior without fast feedback.",
        recommendation: "Add a focused test around the critical behavior.",
        impactAreas: ["testability"],
        dedupeKey: "J-001:src/app/page.tsx",
        tags: ["testing"],
      },
      {
        id: "finding-2",
        ruleId: "B-001",
        ruleName: "Oversized component",
        category: "ui",
        severity: "warning",
        confidence: "confirmed",
        maturity: "stable",
        filePath: "src/app/page.tsx",
        title: "Component is too large",
        problem: "The component mixes several responsibilities.",
        evidence: [],
        whyItMatters: "Large components are harder to change safely.",
        recommendation: "Split the component into smaller sections.",
        impactAreas: ["maintainability"],
        dedupeKey: "B-001:src/app/page.tsx",
        tags: ["ui"],
      },
      {
        id: "finding-3",
        ruleId: "F-014",
        ruleName: "Large file",
        category: "codeQuality",
        severity: "warning",
        confidence: "confirmed",
        maturity: "stable",
        filePath: "src/app/page.tsx",
        title: "File is too large",
        problem: "The file contains too much code.",
        evidence: [],
        whyItMatters: "Large files increase review and change risk.",
        recommendation: "Extract responsibilities into smaller modules.",
        impactAreas: ["maintainability"],
        dedupeKey: "F-014:src/app/page.tsx",
        tags: ["maintainability"],
      },
    ];

    report.recommendations = [
      {
        id: "rec-1",
        title: "Add tests around critical modules",
        message: "Add tests before refactoring.",
        reason: "Testing is the weakest area.",
        category: "testing",
        severity: "critical",
        priority: 1,
        effort: "medium",
        impact: "high",
        filePaths: ["src/app/page.tsx"],
        ruleId: "J-001",
        ruleIds: ["J-001"],
        findingFingerprints: ["finding-1"],
        relatedFindingIds: ["finding-1"],
        actions: ["Add focused tests."],
      },
    ];

    const rendered = renderStrictQualityTerminalReport(report, {
      ci: true,
      useColor: false,
      maxFindings: 5,
    });

    expect(rendered).toContain("PROCLI QUALITY REPORT");
    expect(rendered).toContain("Examples:");
    expect(rendered).toContain("Examples:");
    expect(rendered).toContain("Project health areas");
    expect(rendered).not.toContain("Recommended review order");
    expect(rendered).not.toContain("5300.");

    expect(rendered.indexOf("Examples:")).toBeLessThan(
      rendered.indexOf("\nProject health areas\n"),
    );
    const startHereIndex = rendered.indexOf("Examples:");
    const findingsSectionIndex = rendered.indexOf("\nProject health areas\n");

    expect(startHereIndex).toBeGreaterThanOrEqual(0);
    expect(findingsSectionIndex).toBeGreaterThanOrEqual(0);
    expect(startHereIndex).toBeLessThan(findingsSectionIndex);
  });


  test("renders findings section when findings exist", () => {
    const rendered = renderTerminal(
      createQualityResult({
        findings: [
          createFinding({
            ruleId: "D-007",
            severity: "critical",
            title: "Missing validation",
            filePath: "src/app/api/users/route.ts",
            line: 20,
            column: 3,
          }),
          createFinding({
            ruleId: "B-001",
            severity: "warning",
            title: "Large component",
            filePath: "src/components/Hero.tsx",
          }),
        ],
      }),
      {
        color: false,
      },
    );

    expect(rendered).toContain("Findings");
    expect(rendered).toContain("Missing validation");
    expect(rendered).toContain("Large component");
    expect(rendered).toContain("src/app/api/users/route.ts:20:3");
  });

  test("renders no findings message when findings list is empty", () => {
    const rendered = renderTerminal(
      createQualityResult({
        findings: [],
      }),
      {
        color: false,
      },
    );

    expect(rendered).toContain("No findings");
  });

  test("renders recommendations section when recommendations exist", () => {
    const rendered = renderTerminal(
      createQualityResult({
        recommendations: [
          {
            id: "rec-1",
            ruleId: "D-007",
            category: "api",
            severity: "critical",
            priority: 100,
            title: "Validate API input",
            message: "Add schema validation before using request bodies.",
            filePaths: ["src/app/api/users/route.ts"],
            findingFingerprints: ["missing-validation"],
            effort: "medium",
            impact: "high",
          },
        ],
      }),
      {
        color: false,
      },
    );

    expect(rendered).toContain("Recommendations");
    expect(rendered).toContain("Validate API input");
    expect(rendered).toContain("Add schema validation");
  });

  test("can hide recommendations", () => {
    const rendered = renderTerminal(
      createQualityResult({
        recommendations: [
          {
            id: "rec-1",
            ruleId: "D-007",
            category: "api",
            severity: "critical",
            priority: 100,
            title: "Hidden recommendation",
            message: "Hidden message.",
            filePaths: [],
            findingFingerprints: [],
            effort: "medium",
            impact: "high",
          },
        ],
      }),
      {
        includeRecommendations: false,
      },
    );

    expect(rendered).not.toContain("Hidden recommendation");
  });

  test("renders warnings and errors when present", () => {
    const rendered = renderTerminal(
      createQualityResult({
        ok: false,
        exitCode: 1,
        warnings: ["Config file missing. Using defaults."],
        errors: ["Invalid output directory."],
      }),
      {
        color: false,
      },
    );

    expect(rendered).toContain("Warnings");
    expect(rendered).toContain("Config file missing");
    expect(rendered).toContain("Errors");
    expect(rendered).toContain("Invalid output directory");
  });

  test("can hide warnings and errors", () => {
    const rendered = renderTerminal(
      createQualityResult({
        warnings: ["Hidden warning."],
        errors: ["Hidden error."],
      }),
      {
        includeWarnings: false,
        includeErrors: false,
      },
    );

    expect(rendered).not.toContain("Hidden warning.");
    expect(rendered).not.toContain("Hidden error.");
  });

  test("can render compact mode", () => {
    const rendered = renderTerminal(
      createQualityResult({
        findings: [
          createFinding({
            title: "Compact finding",
          }),
        ],
      }),
      {
        mode: "compact",
        color: false,
      },
    );

    expect(rendered).toContain("Quality gate passed");
    expect(rendered).toContain("Compact finding");
    expect(rendered.length).toBeGreaterThan(0);
  });

  test("can render detailed mode", () => {
    const rendered = renderTerminal(
      createQualityResult({
        findings: [
          createFinding({
            title: "Detailed finding",
            message: "Detailed message.",
            recommendation: "Detailed recommendation.",
          }),
        ],
      }),
      {
        mode: "detailed",
        color: false,
      },
    );

    expect(rendered).toContain("Quality gate passed");
    expect(rendered).toContain("Detailed finding");
    expect(rendered).toContain("Detailed message.");
    expect(rendered).toContain("Detailed recommendation.");
  });

  test("limits findings when maxFindings is provided", () => {
    const rendered = renderTerminal(
      createQualityResult({
        findings: [
          createFinding({
            title: "First finding",
            fingerprint: "first",
          }),
          createFinding({
            title: "Second finding",
            fingerprint: "second",
          }),
          createFinding({
            title: "Third finding",
            fingerprint: "third",
          }),
        ],
      }),
      {
        maxFindings: 2,
        color: false,
      },
    );

    expect(rendered).toContain("First finding");
    expect(rendered).toContain("Second finding");
    expect(rendered).not.toContain("Third finding");
    expect(rendered).toContain("1 more");
  });

  test("limits recommendations when maxRecommendations is provided", () => {
    const rendered = renderTerminal(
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
        color: false,
      },
    );

    expect(rendered).toContain("First recommendation");
    expect(rendered).not.toContain("Second recommendation");
    expect(rendered).toContain("1 more");
  });

  test("formatTerminalHeader creates visible header", () => {
    const header = formatTerminalHeader("Procli Quality", {
      color: false,
    });

    expect(header).toContain("Procli Quality");
    expect(header.length).toBeGreaterThan("Procli Quality".length);
  });

  test("formatTerminalHeader supports color", () => {
    const header = formatTerminalHeader("Procli Quality", {
      color: true,
    });

    expect(stripAnsiCodes(header)).toContain("Procli Quality");
    expect(header.length).toBeGreaterThanOrEqual(stripAnsiCodes(header).length);
  });

  test("formatTerminalLine formats label and value", () => {
    const line = formatTerminalLine("Score", "100 / A", {
      color: false,
    });

    expect(line).toContain("Score");
    expect(line).toContain("100 / A");
  });

  test("formatTerminalList renders bullet list", () => {
    const list = formatTerminalList(["First", "Second"], {
      color: false,
    });

    expect(list).toContain("First");
    expect(list).toContain("Second");
    expect(list).toContain("-");
  });

  test("formatTerminalList handles empty list", () => {
    const list = formatTerminalList([], {
      emptyText: "Nothing to show.",
    });

    expect(list).toContain("Nothing to show.");
  });

  test("formatTerminalTable renders table rows", () => {
    const table = formatTerminalTable({
      headers: ["Metric", "Value"],
      rows: [
        ["Files", "8"],
        ["Findings", "0"],
      ],
      color: false,
    });

    expect(table).toContain("Metric");
    expect(table).toContain("Value");
    expect(table).toContain("Files");
    expect(table).toContain("8");
    expect(table).toContain("Findings");
    expect(table).toContain("0");
  });

  test("formatTerminalTable handles empty rows", () => {
    const table = formatTerminalTable({
      headers: ["Metric", "Value"],
      rows: [],
      emptyText: "No rows.",
      color: false,
    });

    expect(table).toContain("No rows.");
  });

  test("creates terminal section", () => {
    const section = createTerminalSection({
      title: "Files",
      lines: ["10 discovered", "8 included"],
      color: false,
    });

    expect(section.title).toBe("Files");
    expect(section.lines).toEqual(["10 discovered", "8 included"]);
    expect(section.rendered).toContain("Files");
    expect(section.rendered).toContain("10 discovered");
  });

  test("normalizes terminal section", () => {
    const section = normalizeTerminalSection({
      title: " Files ",
      lines: [" 10 discovered ", "", "8 included"],
      rendered: " ",
    });

    expect(section.title).toBe("Files");
    expect(section.lines).toEqual(["10 discovered", "8 included"]);
    expect(section.rendered).toContain("Files");
    expect(section.rendered).toContain("10 discovered");
  });

  test("normalizes blank terminal section safely", () => {
    const section = normalizeTerminalSection({
      title: "",
      lines: [],
    });

    expect(section.title).toBe("Section");
    expect(section.lines).toEqual([]);
    expect(section.rendered).toContain("Section");
  });

  test("normalizes terminal render options with defaults", () => {
    const options = normalizeTerminalRenderOptions({});

    expect(options.mode).toBe("detailed");
    expect(options.color).toBe(false);
    expect(options.includeSummary).toBe(true);
    expect(options.includeFindings).toBe(true);
    expect(options.includeRecommendations).toBe(true);
    expect(options.includeWarnings).toBe(true);
    expect(options.includeErrors).toBe(true);
    expect(options.maxFindings).toBe(20);
    expect(options.maxRecommendations).toBe(5);
  });

  test("normalizes terminal render options with provided values", () => {
    const options = normalizeTerminalRenderOptions({
      mode: "compact",
      color: true,
      includeSummary: false,
      includeFindings: false,
      includeRecommendations: false,
      includeWarnings: false,
      includeErrors: false,
      maxFindings: -1,
      maxRecommendations: -2,
    });

    expect(options.mode).toBe("compact");
    expect(options.color).toBe(true);
    expect(options.includeSummary).toBe(false);
    expect(options.includeFindings).toBe(false);
    expect(options.includeRecommendations).toBe(false);
    expect(options.includeWarnings).toBe(false);
    expect(options.includeErrors).toBe(false);
    expect(options.maxFindings).toBe(0);
    expect(options.maxRecommendations).toBe(0);
  });

  test("normalizes invalid terminal render options safely", () => {
    const options = normalizeTerminalRenderOptions({
      mode: "bad-mode",
      maxFindings: Number.NaN,
      maxRecommendations: Number.NaN,
    });

    expect(options.mode).toBe("detailed");
    expect(options.maxFindings).toBe(20);
    expect(options.maxRecommendations).toBe(5);
  });

  test("creates terminal render result", () => {
    const result = createTerminalRenderResult({
      ok: true,
      rendered: "Quality gate passed.",
      bytes: -10,
      durationMs: -5,
      error: " ",
    });

    expect(result.ok).toBe(true);
    expect(result.format).toBe("terminal");
    expect(result.contentType).toBe("text/plain");
    expect(result.extension).toBe(".txt");
    expect(result.rendered).toBe("Quality gate passed.");
    expect(result.bytes).toBe(0);
    expect(result.durationMs).toBe(0);
    expect(result.error).toBeUndefined();
  });

  test("renderTerminalReport returns failed result when rendering fails", () => {
    const result = renderTerminalReport({
      result: undefined,
      mode: "detailed",
    });

    expect(result.ok).toBe(false);
    expect(result.format).toBe("terminal");
    expect(result.rendered).toBe("");
    expect(result.error).toBeDefined();
  });

  test("stripAnsiCodes removes terminal color sequences", () => {
    const colored = "\u001b[31mcritical\u001b[0m";

    expect(stripAnsiCodes(colored)).toBe("critical");
  });

  test("supportsTerminalColor returns boolean", () => {
    expect(typeof supportsTerminalColor()).toBe("boolean");
  });

  test("color output can be stripped to plain readable text", () => {
    const rendered = renderTerminal(
      createQualityResult({
        findings: [
          createFinding({
            severity: "critical",
            title: "Colored finding",
          }),
        ],
      }),
      {
        color: true,
      },
    );

    const plain = stripAnsiCodes(rendered);

    expect(plain).toContain("Colored finding");
    expect(plain).toContain("Quality gate passed");
  });

  test("terminal renderer can disable all optional sections", () => {
    const rendered = renderTerminal(
      createQualityResult({
        findings: [
          createFinding({
            title: "Hidden finding",
          }),
        ],
        recommendations: [
          {
            id: "rec-1",
            ruleId: "B-001",
            category: "ui",
            severity: "warning",
            priority: 50,
            title: "Hidden recommendation",
            message: "Hidden.",
            filePaths: [],
            findingFingerprints: [],
            effort: "medium",
            impact: "medium",
          },
        ],
        warnings: ["Hidden warning."],
        errors: ["Hidden error."],
      }),
      {
        includeSummary: false,
        includeFindings: false,
        includeRecommendations: false,
        includeWarnings: false,
        includeErrors: false,
      },
    );

    expect(rendered).not.toContain("Hidden finding");
    expect(rendered).not.toContain("Hidden recommendation");
    expect(rendered).not.toContain("Hidden warning.");
    expect(rendered).not.toContain("Hidden error.");
  });

  test("terminal renderer handles missing stats safely", () => {
    const rendered = renderTerminal(
      createQualityResult({
        stats: undefined,
      }),
      {
        color: false,
      },
    );

    expect(rendered).toContain("Quality");
    expect(rendered).not.toContain("undefined");
    expect(rendered).not.toContain("null");
  });

  test("terminal renderer handles missing score safely", () => {
    const rendered = renderTerminal(
      createQualityResult({
        score: undefined,
      }),
      {
        color: false,
      },
    );

    expect(rendered).toContain("Quality");
    expect(rendered).not.toContain("undefined");
    expect(rendered).not.toContain("null");
  });

  test("terminal renderer handles empty result safely", () => {
    const rendered = renderTerminal(
      {},
      {
        color: false,
      },
    );

    expect(rendered).toContain("Quality");
    expect(rendered).not.toContain("undefined");
    expect(rendered).not.toContain("null");
  });

  test("terminal renderer preserves unicode content", () => {
    const rendered = renderTerminal(
      createQualityResult({
        warnings: ["تحذير تجريبي äöü"],
      }),
      {
        color: false,
      },
    );

    expect(rendered).toContain("تحذير تجريبي äöü");
  });

  test("terminal renderer normalizes Windows paths in root display", () => {
    const rendered = renderTerminal(
      createQualityResult({
        rootPath: "C:\\repo\\procli",
      }),
      {
        color: false,
      },
    );

    expect(rendered).toContain("C:/repo/procli");
  });

  test("terminal renderer normalizes Windows paths in finding display", () => {
    const rendered = renderTerminal(
      createQualityResult({
        findings: [
          createFinding({
            filePath: "src\\components\\Hero.tsx",
            line: 12,
            column: 5,
          }),
        ],
      }),
      {
        color: false,
      },
    );

    expect(rendered).toContain("src/components/Hero.tsx:12:5");
  });

  test("terminal renderer does not mutate input result", () => {
    const result = createQualityResult({
      rootPath: "C:\\repo\\procli",
      warnings: [" warning "],
      findings: [
        createFinding({
          filePath: "src\\components\\Hero.tsx",
        }),
      ],
    });

    const rendered = renderTerminal(result, {
      color: false,
    });

    expect(rendered).toContain("C:/repo/procli");
    expect(result.rootPath).toBe("C:\\repo\\procli");
    expect(result.warnings).toEqual([" warning "]);

    const findings = result.findings as Finding[];

    expect(findings[0]?.filePath).toBe("src\\components\\Hero.tsx");
  });

  test("terminal output is deterministic for same input", () => {
    const result = createQualityResult({
      findings: [
        createFinding({
          fingerprint: "same",
        }),
      ],
    });

    const first = renderTerminal(result, {
      color: false,
    });

    const second = renderTerminal(result, {
      color: false,
    });

    expect(second).toBe(first);
  });

  test("terminal output without color contains no ANSI escape codes", () => {
    const rendered = renderTerminal(
      createQualityResult({
        findings: [
          createFinding({
            severity: "critical",
            title: "No color finding",
          }),
        ],
      }),
      {
        color: false,
      },
    );

    expect(rendered).toBe(stripAnsiCodes(rendered));
  });

  test("terminal output with color remains readable after stripping ANSI", () => {
    const rendered = renderTerminal(
      createQualityResult({
        findings: [
          createFinding({
            severity: "critical",
            title: "Critical finding",
          }),
        ],
      }),
      {
        color: true,
      },
    );

    const plain = stripAnsiCodes(rendered);

    expect(plain).toContain("Critical finding");
    expect(plain).toContain("Quality");
  });

  test("strict terminal details mode renders all raw findings without truncation", () => {
    const findings = Array.from({ length: 12 }, (_, index) => ({
      id: `raw-finding-${index + 1}`,
      ruleId: "T-DETAILS",
      ruleName: "Detailed finding",
      title: `Detailed finding ${index + 1}`,
      category: "maintainability",
      severity: "warning",
      confidence: "confirmed",
      maturity: "stable",
      filePath: `src/file-${index + 1}.ts`,
      startLine: index + 1,
      startColumn: 1,
      problem: "Problem text.",
      whyItMatters: "Why text.",
      recommendation: "Fix text.",
      impactAreas: ["maintainability"],
      dedupeKey: `raw-finding-${index + 1}`,
      tags: ["details"],
      evidence: [],
    }));

    const report = {
      tool: "procli-quality",
      version: "0.1.0",
      schemaVersion: "1.0.0",
      scannedAt: "2026-01-01T00:00:00.000Z",
      project: {
        rootPath: "/repo/procli",
        projectName: "procli",
        detectedAt: "2026-01-01T00:00:00.000Z",
        ecosystems: [],
        primaryEcosystem: "unknown",
        languages: ["typescript"],
        frameworks: [],
        sourceRoots: ["src"],
        testRoots: ["tests"],
        configFiles: [],
        isMonorepo: false,
        monorepoPackages: [],
        architectureStyle: "unknown",
        confidence: "confirmed",
      },
      summary: {
        overallScore: 50,
        grade: "F",
        criticalCount: 0,
        warningCount: 12,
        infoCount: 0,
        totalFindings: 12,
        filesScanned: 12,
        filesSkipped: 0,
        linesAnalyzed: 120,
        subscores: {
          architecture: 50,
          typeSafety: 50,
          maintainability: 50,
          testing: 50,
          uiQuality: 50,
          dataApiQuality: 50,
          performance: 50,
          configuration: 50,
        },
      },
      findings,
      groupedFindings: [],
      skippedFiles: [],
      recommendations: [],
      metadata: {
        durationMs: 1,
        baselineUsed: false,
      },
    };

    const rendered = renderStrictQualityTerminalReport(report as never, {
      ci: true,
      showEvidence: true,
    });

    expect(rendered).toContain("Detailed findings");
    expect(rendered).toContain("Detailed finding 1");
    expect(rendered).toContain("Detailed finding 12");
    expect(rendered).not.toContain("more raw finding");
  });

});