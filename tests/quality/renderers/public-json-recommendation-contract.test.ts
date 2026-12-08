import { describe, expect, it } from "vitest";
import { renderPublicJsonReport } from "@procli/quality/renderers/public-json-report";

describe("public JSON recommendation contract", () => {
  it("exposes actionable, counted, deduped top recommendations with example files", () => {
    const report = {
      tool: "procli-quality",
      version: "0.1.0",
      schemaVersion: "1.0.0",
      scannedAt: "2026-01-01T00:00:00.000Z",
      project: { rootPath: "/repo" },
      summary: {
        overallScore: 43,
        grade: "F",
        totalFindings: 2,
        criticalCount: 0,
        warningCount: 2,
        infoCount: 0,
        filesScanned: 2,
        filesSkipped: 0,
        linesAnalyzed: 10,
        subscores: {},
      },
      findings: [],
      groupedFindings: [
        {
          key: "client imports server-only code through barrel",
          title: "Client imports server-only code through barrel",
          count: 2,
          severity: "warning",
          relatedFindingIds: ["a", "b"],
          exampleFiles: ["src/a.ts", "src/b.ts"],
          recommendation: "Split server-only exports from client-safe barrels.",
        },
      ],
      recommendations: [
        {
          title: "Client imports server-only code through barrel",
          severity: "warning",
          priority: 9000,
          relatedFindingIds: ["a"],
        },
        {
          title: "Client imports server-only code through barrel",
          severity: "warning",
          priority: 8000,
          relatedFindingIds: ["b"],
        },
      ],
      skippedFiles: [],
      errors: [],
      warnings: [],
      metadata: {},
    } as any;

    const json = JSON.parse(
      renderPublicJsonReport(report, { includeRawFindings: false }),
    );

    expect(json.topRecommendations).toHaveLength(1);

    const recommendation = json.topRecommendations[0];

    expect(recommendation.title).toBe("Client imports server-only code through barrel");
    expect(recommendation.findingCount).toBe(2);
    expect(recommendation.action).toContain("Split server-only exports");
    expect(recommendation.exampleFiles).toEqual(["src/a.ts", "src/b.ts"]);
    expect(recommendation).not.toHaveProperty("relatedFindingIds");
  });

  it("uses rule-specific fallback actions when source recommendations are generic", () => {
    const report = {
      tool: "procli-quality",
      version: "0.1.0",
      schemaVersion: "1.0.0",
      scannedAt: "2026-01-01T00:00:00.000Z",
      project: { rootPath: "/repo" },
      summary: {
        overallScore: 43,
        grade: "F",
        totalFindings: 1,
        criticalCount: 0,
        warningCount: 1,
        infoCount: 0,
        filesScanned: 1,
        filesSkipped: 0,
        linesAnalyzed: 10,
        subscores: {},
      },
      findings: [],
      groupedFindings: [],
      recommendations: [
        {
          title: "Explicit any weakens TypeScript safety",
          severity: "warning",
          priority: 5000,
        },
      ],
      skippedFiles: [],
      errors: [],
      warnings: [],
      metadata: {},
    } as any;

    const json = JSON.parse(
      renderPublicJsonReport(report, { includeRawFindings: false }),
    );

    expect(json.topRecommendations[0].action).toContain("Replace any");
    expect(json.topRecommendations[0].findingCount).toBe(1);
  });

  it("does not use bare impact labels as recommendation whyItMatters text", () => {
    const report = {
      tool: "procli-quality",
      version: "0.1.0",
      schemaVersion: "1.0.0",
      scannedAt: "2026-01-01T00:00:00.000Z",
      project: { rootPath: "/repo" },
      summary: {
        overallScore: 43,
        grade: "F",
        totalFindings: 1,
        criticalCount: 0,
        warningCount: 1,
        infoCount: 0,
        filesScanned: 1,
        filesSkipped: 0,
        linesAnalyzed: 10,
        subscores: {},
      },
      findings: [],
      groupedFindings: [],
      recommendations: [
        {
          title: "Source file is too large",
          severity: "warning",
          impact: "high",
          priority: 5000,
          action: "Split the file around its mixed responsibilities.",
        },
      ],
      skippedFiles: [],
      errors: [],
      warnings: [],
      metadata: {},
    } as any;

    const json = JSON.parse(
      renderPublicJsonReport(report, { includeRawFindings: false }),
    );

    expect(json.topRecommendations[0].impact).toBe("high");
    expect(json.topRecommendations[0].whyItMatters).not.toMatch(/^(high|medium|low)$/i);
    expect(json.topRecommendations[0].whyItMatters).toContain("maintenance cost");
  });

  it("uses real explanatory recommendation text when whyItMatters is a bare label", () => {
    const report = {
      tool: "procli-quality",
      version: "0.1.0",
      schemaVersion: "1.0.0",
      scannedAt: "2026-01-01T00:00:00.000Z",
      project: { rootPath: "/repo" },
      summary: {
        overallScore: 43,
        grade: "F",
        totalFindings: 1,
        criticalCount: 0,
        warningCount: 1,
        infoCount: 0,
        filesScanned: 1,
        filesSkipped: 0,
        linesAnalyzed: 10,
        subscores: {},
      },
      findings: [],
      groupedFindings: [],
      recommendations: [
        {
          title: "Throwing production code is missing error path test",
          severity: "warning",
          impact: "high",
          whyItMatters: "high",
          reason:
            "Error branches need direct tests so failures are intentional and observable.",
          priority: 5000,
          action: "Add an error-path test.",
        },
      ],
      skippedFiles: [],
      errors: [],
      warnings: [],
      metadata: {},
    } as any;

    const json = JSON.parse(
      renderPublicJsonReport(report, { includeRawFindings: false }),
    );

    expect(json.topRecommendations[0].whyItMatters).toBe(
      "Error branches need direct tests so failures are intentional and observable.",
    );
    expect(json.topRecommendations[0].whyItMatters).not.toMatch(/^(high|medium|low)$/i);
  });

  it("inherits example files from grouped findings through related finding IDs", () => {
    const report = {
      tool: "procli-quality",
      version: "0.1.0",
      schemaVersion: "1.0.0",
      scannedAt: "2026-01-01T00:00:00.000Z",
      project: { rootPath: "/repo" },
      summary: {
        overallScore: 43,
        grade: "F",
        totalFindings: 1,
        criticalCount: 0,
        warningCount: 1,
        infoCount: 0,
        filesScanned: 1,
        filesSkipped: 0,
        linesAnalyzed: 10,
        subscores: {},
      },
      findings: [],
      groupedFindings: [
        {
          key: "typescript-any",
          title: "Explicit any weakens TypeScript safety",
          count: 1,
          severity: "warning",
          relatedFindingIds: ["finding-1"],
          exampleFiles: ["src/types/unsafe.ts"],
        },
      ],
      recommendations: [
        {
          title: "Improve TypeScript safety",
          severity: "warning",
          priority: 5000,
          relatedFindingIds: ["finding-1"],
        },
      ],
      skippedFiles: [],
      errors: [],
      warnings: [],
      metadata: {},
    } as any;

    const json = JSON.parse(
      renderPublicJsonReport(report, { includeRawFindings: false }),
    );

    expect(json.topRecommendations[0].exampleFiles).toEqual(["src/types/unsafe.ts"]);
    expect(json.topRecommendations[0].findingCount).toBe(1);
  });

  it("inherits example files from grouped finding nested findings", () => {
    const report = {
      tool: "procli-quality",
      version: "0.1.0",
      schemaVersion: "1.0.0",
      scannedAt: "2026-01-01T00:00:00.000Z",
      project: { rootPath: "/repo" },
      summary: {
        overallScore: 43,
        grade: "F",
        totalFindings: 2,
        criticalCount: 0,
        warningCount: 2,
        infoCount: 0,
        filesScanned: 2,
        filesSkipped: 0,
        linesAnalyzed: 10,
        subscores: {},
      },
      findings: [],
      groupedFindings: [
        {
          key: "server-only-barrel",
          title: "Client imports server-only code through barrel",
          count: 2,
          severity: "warning",
          relatedFindingIds: ["a", "b"],
          findings: [
            { id: "a", filePath: "src/features/index.ts" },
            { id: "b", filePath: "src/app/page.tsx" },
          ],
        },
      ],
      recommendations: [
        {
          title: "Client imports server-only code through barrel",
          severity: "warning",
          priority: 9000,
          relatedFindingIds: ["a", "b"],
        },
      ],
      skippedFiles: [],
      errors: [],
      warnings: [],
      metadata: {},
    } as any;

    const json = JSON.parse(
      renderPublicJsonReport(report, { includeRawFindings: false }),
    );

    expect(json.topRecommendations[0].exampleFiles).toEqual([
      "src/features/index.ts",
      "src/app/page.tsx",
    ]);
  });


  it("does not attach actions from unrelated findings in the same category", () => {
    const report = {
      tool: "procli-quality",
      version: "0.1.0",
      schemaVersion: "1.0.0",
      scannedAt: "2026-01-01T00:00:00.000Z",
      project: { rootPath: "/repo" },
      summary: {
        overallScore: 43,
        grade: "F",
        totalFindings: 3,
        criticalCount: 0,
        warningCount: 3,
        infoCount: 0,
        filesScanned: 3,
        filesSkipped: 0,
        linesAnalyzed: 10,
        subscores: {},
      },
      findings: [
        {
          id: "gitignore-finding",
          ruleId: "A-002",
          ruleName: "Missing gitignore",
          category: "structure",
          severity: "warning",
          confidence: "confirmed",
          maturity: "stable",
          filePath: "project-root",
          startLine: 1,
          startColumn: 1,
          title: "Project is missing a root .gitignore",
          problem: "The project does not have a root .gitignore.",
          message: "The project does not have a root .gitignore.",
          recommendation: "Add a root .gitignore that excludes dependencies, build output, caches, logs, and local env files.",
          evidence: [],
          whyItMatters: "A missing .gitignore can lead to committed local files.",
          impactAreas: ["maintainability"],
          relatedFiles: [],
          tags: ["structure"],
        },
        {
          id: "readme-finding",
          ruleId: "A-001",
          ruleName: "Missing README",
          category: "structure",
          severity: "warning",
          confidence: "confirmed",
          maturity: "stable",
          filePath: "README.md",
          startLine: 1,
          startColumn: 1,
          title: "Project is missing a root README",
          problem: "The project does not have a root README.",
          message: "The project does not have a root README.",
          recommendation: "Add a root README that explains the project purpose, setup, commands, and contribution workflow.",
          evidence: [],
          whyItMatters: "A missing README makes the project harder to understand and onboard.",
          impactAreas: ["maintainability"],
          relatedFiles: [],
          tags: ["structure"],
        },
        {
          id: "tsconfig-finding",
          ruleId: "G-004",
          ruleName: "Missing tsconfig",
          category: "configuration",
          severity: "warning",
          confidence: "confirmed",
          maturity: "stable",
          filePath: "tsconfig.json",
          startLine: 1,
          startColumn: 1,
          title: "TypeScript project is missing tsconfig.json",
          problem: "The TypeScript project does not have a tsconfig.json.",
          message: "The TypeScript project does not have a tsconfig.json.",
          recommendation: "Add a tsconfig.json with strict TypeScript settings appropriate for the project.",
          evidence: [],
          whyItMatters: "A missing tsconfig weakens TypeScript consistency.",
          impactAreas: ["type-safety"],
          relatedFiles: [],
          tags: ["typescript"],
        },
      ],
      groupedFindings: [],
      recommendations: [
        {
          title: "Project is missing a root README",
          category: "structure",
          severity: "warning",
          priority: 9000,
        },
        {
          title: "TypeScript project is missing tsconfig.json",
          category: "configuration",
          severity: "warning",
          priority: 8000,
        },
      ],
      skippedFiles: [],
      errors: [],
      warnings: [],
      metadata: {},
    } as any;

    const json = JSON.parse(
      renderPublicJsonReport(report, { includeRawFindings: false }),
    );

    const readme = json.topRecommendations.find(
      (item: any) => item.title === "Project is missing a root README",
    );

    const tsconfig = json.topRecommendations.find(
      (item: any) => item.title === "TypeScript project is missing tsconfig.json",
    );

    expect(readme?.action).toContain("README");
    expect(readme?.action).not.toContain(".gitignore");

    expect(tsconfig?.action).toContain("tsconfig");
    expect(tsconfig?.action).not.toContain("Replace any");
  });

});
