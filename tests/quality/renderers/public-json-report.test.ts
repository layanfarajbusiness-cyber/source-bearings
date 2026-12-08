import { describe, expect, it } from "vitest";
import { renderPublicJsonReport } from "@procli/quality/renderers/public-json-report";
import type { QualityReport } from "@procli/quality/quality-result";

function report(): QualityReport {
  return {
    tool: "procli-quality",
    version: "0.1.0",
    schemaVersion: "1.0.0",
    scannedAt: "2026-01-01T00:00:00.000Z",
    project: {
      rootPath: "/repo",
      packageName: "repo",
      framework: "next",
      language: "typescript",
      packageManager: "npm",
      isMonorepo: false,
      riskLevel: "medium",
      summary: "Test project",
    },
    summary: {
      overallScore: 43,
      grade: "F",
      criticalCount: 0,
      warningCount: 2,
      infoCount: 0,
      totalFindings: 2,
      filesScanned: 10,
      filesSkipped: 0,
      linesAnalyzed: 100,
      subscores: {
        architecture: 80,
        configuration: 100,
        maintainability: 70,
        performance: 100,
        testing: 100,
        typeSafety: 50,
        uiQuality: 100,
        dataApiQuality: 100,
      },
    },
    findings: [
      {
        id: "f1",
        ruleId: "E-013",
        ruleName: "Public function missing types",
        title: "Public function is missing explicit types",
        message: "Missing explicit public type.",
        problem: "Missing explicit public type.",
        recommendation: "Add return and parameter types.",
        severity: "warning",
        confidence: "confirmed",
        category: "typescript",
        filePath: "src/a.ts",
        line: 1,
        column: 1,
        evidence: ["export function a() {}"],
        relatedFiles: [],
        impactAreas: ["type-safety"],
        tags: ["typescript"],
        maturity: "stable",
        fingerprint: "f1",
        dedupeKey: "E-013:src/a.ts",
        createdAt: "2026-01-01T00:00:00.000Z",
        whyItMatters: "Public contracts should be explicit.",
      },
      {
        id: "f2",
        ruleId: "E-013",
        ruleName: "Public function missing types",
        title: "Public function is missing explicit types",
        message: "Missing explicit public type.",
        problem: "Missing explicit public type.",
        recommendation: "Add return and parameter types.",
        severity: "warning",
        confidence: "confirmed",
        category: "typescript",
        filePath: "src/b.ts",
        line: 2,
        column: 1,
        evidence: ["export function b() {}"],
        relatedFiles: [],
        impactAreas: ["type-safety"],
        tags: ["typescript"],
        maturity: "stable",
        fingerprint: "f2",
        dedupeKey: "E-013:src/b.ts",
        createdAt: "2026-01-01T00:00:00.000Z",
        whyItMatters: "Public contracts should be explicit.",
      },
    ],
    groupedFindings: [
      {
        key: "typescript::E-013",
        title: "Public function is missing explicit types",
        severity: "warning",
        count: 2,
        relatedFindingIds: ["f1", "f2"],
      },
    ],
    recommendations: [
      {
        id: "r1",
        title: "Public function is missing explicit types",
        action: "Add return and parameter types.",
        priority: 1,
        severity: "warning",
        category: "typescript",
        relatedFindingIds: ["f1", "f2"],
        examples: [],
      } as never,
    ],
    skippedFiles: [],
    baseline: undefined,
    errors: [],
    warnings: [],
    metadata: {
      durationMs: 10,
      configPath: undefined,
      baselineUsed: false,
      baselinePath: undefined,
      parserErrors: 0,
      ruleErrors: 0,
      unsupportedFiles: 0,
    },
  };
}

describe("public JSON report", () => {
  it("returns layered grouped output by default without raw findings", () => {
    const payload = JSON.parse(renderPublicJsonReport(report()));

    expect(payload.summary.totalFindings).toBe(2);
    expect(payload.topRecommendations).toHaveLength(1);
    expect(payload.groups).toHaveLength(1);
    expect(payload.healthAreas.length).toBeGreaterThan(0);
    expect(payload.rawFindings).toBeUndefined();
    expect(payload.findings).toBeUndefined();
  });

  it("includes rawFindings only when explicitly requested", () => {
    const payload = JSON.parse(
      renderPublicJsonReport(report(), {
        includeRawFindings: true,
      }),
    );

    expect(payload.rawFindings).toHaveLength(2);
    expect(payload.findings).toBeUndefined();
  });

  it("exposes grouped finding cap metadata so JSON counts reconcile with summary", () => {
    const input = report();
    input.groupedFindings = Array.from({ length: 5 }, (_, index) => ({
      key: `typescript::E-013::${index}`,
      title: `Public function is missing explicit types ${index}`,
      severity: "warning",
      count: 1,
      relatedFindingIds: [],
    }));

    const payload = JSON.parse(
      renderPublicJsonReport(input, {
        maxGroups: 2,
      }),
    );

    expect(payload.groups).toHaveLength(2);
    expect(payload.metadata.groupedFindings).toMatchObject({
      total: 5,
      shown: 2,
      hidden: 3,
      capped: true,
      cap: 2,
      totalGroupedFindings: 5,
      shownGroupedFindings: 2,
      hiddenGroupedFindings: 3,
      outputCapped: true,
    });
  });

  it("keeps shadow findings out of default JSON and includes them only when requested", () => {
    const input = {
      ...report(),
      shadowFindings: [
        {
          id: "shadow-1",
          ruleId: "T-001",
          title: "Shadow finding",
          severity: "info",
          confidence: "possible",
          category: "testing",
          filePath: "src/shadow.ts",
        },
      ],
    } as QualityReport;

    const defaultPayload = JSON.parse(renderPublicJsonReport(input));
    const shadowPayload = JSON.parse(
      renderPublicJsonReport(input, {
        includeShadowFindings: true,
      }),
    );

    expect(defaultPayload.shadowFindings).toBeUndefined();
    expect(defaultPayload.metadata.shadowFindingsIncluded).toBe(false);
    expect(shadowPayload.shadowFindings).toHaveLength(1);
    expect(shadowPayload.metadata.shadowFindingsIncluded).toBe(true);
  });

  it("orders engineering repair groups before tied basic hygiene groups", () => {
    const input = report();
    input.groupedFindings = [
      {
        key: "structure::A-001",
        title: "Project is missing a root README",
        severity: "warning",
        count: 1,
        relatedFindingIds: [],
      },
      {
        key: "typescript::E-001",
        title: "Explicit any weakens TypeScript safety",
        severity: "warning",
        count: 1,
        relatedFindingIds: [],
      },
    ];

    const payload = JSON.parse(renderPublicJsonReport(input));

    expect(payload.groups[0].title).toBe("Explicit any weakens TypeScript safety");
  });

  it("keeps hygiene groups visible but below stronger engineering groups", () => {
    const input = report();
    input.groupedFindings = [
      {
        key: "structure::A-001",
        title: "Project is missing a root README",
        severity: "warning",
        count: 1,
        relatedFindingIds: [],
      },
      {
        key: "structure::A-002",
        title: "Project is missing a root.gitignore",
        severity: "warning",
        count: 1,
        relatedFindingIds: [],
      },
      {
        key: "api::D-007",
        title: "Input boundary has no schema validation",
        severity: "info",
        count: 1,
        relatedFindingIds: [],
      },
    ];

    const payload = JSON.parse(renderPublicJsonReport(input));

    expect(payload.groups.map((group: { title: string }) => group.title)).toEqual([
      "Input boundary has no schema validation",
      "Project is missing a root README",
      "Project is missing a root.gitignore",
    ]);
  });

  it("lets hygiene groups rank first when no stronger engineering group exists", () => {
    const input = report();
    input.groupedFindings = [
      {
        key: "structure::A-001",
        title: "Project is missing a root README",
        severity: "warning",
        count: 1,
        relatedFindingIds: [],
      },
      {
        key: "structure::A-002",
        title: "Project is missing a root.gitignore",
        severity: "warning",
        count: 1,
        relatedFindingIds: [],
      },
    ];

    const payload = JSON.parse(renderPublicJsonReport(input));

    expect(payload.groups.map((group: { title: string }) => group.title)).toEqual([
      "Project is missing a root README",
      "Project is missing a root.gitignore",
    ]);
  });

  it("prioritizes actionable groups before capped high-volume review groups", () => {
    const input = report();
    const reviewFindings = Array.from({ length: 40 }, (_, index) => ({
      ...input.findings[0],
      id: `review-${index}`,
      ruleId: "E-013",
      title: "Public function is missing explicit types",
      severity: "warning",
      confidence: "confirmed",
      filePath: `src/review-${index}.ts`,
      dedupeKey: `E-013:${index}`,
    }));
    const actionableFinding = {
      ...input.findings[0],
      id: "actionable-1",
      ruleId: "D-002",
      title: "API response is used without checking request status",
      severity: "warning",
      confidence: "likely",
      category: "api",
      filePath: "src/api.ts",
      dedupeKey: "D-002:src/api.ts",
    };

    input.findings = [actionableFinding, ...reviewFindings];
    input.summary.totalFindings = input.findings.length;
    input.summary.warningCount = input.findings.length;
    input.groupedFindings = [
      {
        key: "typescript::E-013",
        title: "Public function is missing explicit types",
        severity: "warning",
        count: reviewFindings.length,
        relatedFindingIds: reviewFindings.map((finding) => finding.id),
        findings: reviewFindings,
      },
      {
        key: "api::D-002",
        title: "API response is used without checking request status",
        severity: "warning",
        count: 1,
        relatedFindingIds: [actionableFinding.id],
        findings: [actionableFinding],
      },
    ];

    const payload = JSON.parse(
      renderPublicJsonReport(input, {
        maxGroups: 1,
      }),
    );

    expect(payload.groups).toHaveLength(1);
    expect(payload.groups[0]).toMatchObject({
      title: "API response is used without checking request status",
      findingStatus: "likely",
    });
    expect(payload.metadata.findingStatus).toMatchObject({
      actionable: 1,
      review: 40,
      reviewQueue: {
        total: 40,
      },
    });
  });

  it("preserves score explanation metadata when present", () => {
    const input = report();
    input.metadata = {
      ...input.metadata,
      scoreExplanation: {
        score: 43,
        grade: "F",
        warningCount: 2,
        infoCount: 0,
        confirmedCount: 2,
        likelyCount: 0,
        reviewCount: 0,
        scoreDrivers: [
          {
            ruleId: "E-013",
            title: "Public function is missing explicit types",
            category: "typescript",
            severity: "warning",
            confidence: "confirmed",
            count: 2,
            affectedFiles: 2,
          },
        ],
        loadPenalty: {
          points: 2,
          softCap: 96,
          weightedWarningCount: 2,
          warningDensity: 0.2,
          totalDensity: 0.2,
          appliedLimits: ["weighted-warning-load"],
        },
        categoryPenalties: [
          {
            category: "typeSafety",
            score: 50,
            penalty: 50,
          },
        ],
        nextScoreImprovements: [
          "Improve Type Safety from 50/100 by fixing its largest confirmed or likely warning groups.",
        ],
        summary:
          "Quality remains limited by 2 warning finding(s). The weakest category is Type Safety at 50/100.",
      },
    };

    const payload = JSON.parse(renderPublicJsonReport(input));

    expect(payload.metadata.scoreExplanation).toMatchObject({
      score: 43,
      grade: "F",
      warningCount: 2,
      confirmedCount: 2,
      loadPenalty: {
        softCap: 96,
      },
    });
    expect(payload.metadata.scoreExplanation.scoreDrivers[0]).toMatchObject({
      title: "Public function is missing explicit types",
      count: 2,
    });
  });
});
