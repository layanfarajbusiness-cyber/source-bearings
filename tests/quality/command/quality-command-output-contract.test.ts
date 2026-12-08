import path from "node:path";
import { afterEach, describe, expect, test, vi } from "vitest";
import { qualityCommand } from "@procli/analysis/commands/quality.command";

const logs: string[] = [];

vi.mock("@procli/quality/run-quality-scan", () => {
  return {
    runQualityScan: async (
      input: { options?: { mode?: "quick" | "standard" | "deep" } } = {},
    ) => {
      const mode = input.options?.mode ?? "standard";
      const profiledRules =
        mode === "quick" ? 85 : mode === "deep" ? 159 : 154;

      return {
        tool: "procli-quality",
        version: "0.1.0",
        schemaVersion: "1.0.0",
        scannedAt: "2026-01-01T00:00:00.000Z",
        project: {
          rootPath: path.resolve("packages/quality/src"),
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
          overallScore: 62,
          grade: "D",
          criticalCount: 1,
          warningCount: 1,
          infoCount: 0,
          totalFindings: 2,
          filesScanned: 10,
          filesSkipped: 2,
          linesAnalyzed: 500,
          subscores: {
            architecture: 70,
            typeSafety: 80,
            maintainability: 60,
            testing: 42,
            uiQuality: 76,
            dataApiQuality: 71,
            performance: 80,
            configuration: 86,
          },
        },
        findings: [
          {
            id: "finding-1",
            ruleId: "D-001",
            ruleName: "API request has no error handling",
            category: "api",
            severity: "critical",
            confidence: "confirmed",
            maturity: "stable",
            filePath: "src/components/Dashboard.tsx",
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
        ],
        groupedFindings: [],
        skippedFiles: [],
        recommendations: [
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
        ],
        metadata: {
          durationMs: 10,
          baselineUsed: false,
          scanMode: mode,
          rulePerformance: {
            totalDurationMs: profiledRules,
            profiledRules,
            slowRules: 0,
            criticalRules: 0,
            slowestRules: [
              {
                ruleId: "B-005",
                ruleName: "Mocked quality rule",
                category: "testing",
                durationMs: 1,
                findingCount: 0,
                rating: "fast",
              },
            ],
          },
        },
      };
    },
  };
});

describe("quality command output contract", () => {
  afterEach(() => {
    logs.length = 0;
    vi.restoreAllMocks();
  });

  function captureConsole(): void {
    vi.spyOn(console, "log").mockImplementation((value: unknown) => {
      logs.push(String(value));
    });

    const writeMock = vi.spyOn(process.stdout, "write");

    writeMock.mockImplementation((chunk: string) => {
      logs.push(chunk);
      return true;
    });
  }

  test("--json prints parseable JSON only", async () => {
    captureConsole();

    const exitCode = await qualityCommand(path.resolve("packages/quality/src"), {
      json: true,
      ci: true,
    });

    expect(exitCode).toBe(0);
    expect(logs).toHaveLength(1);

    const parsed = JSON.parse(logs[0]!);

    expect(parsed.schemaVersion).toBe("1.0.0");
    expect(parsed.format).toBeUndefined();

    expect(Array.isArray(parsed.topRecommendations)).toBe(true);
    expect(Array.isArray(parsed.healthAreas)).toBe(true);
    expect(Array.isArray(parsed.groups)).toBe(true);

    expect(parsed.findings).toBeUndefined();
    expect(parsed.groupedFindings).toBeUndefined();
    expect(parsed.rawFindings).toBeUndefined();
    expect(parsed.recommendations).toBeUndefined();
    expect(parsed.metadata).toBeDefined();
    expect(parsed.metadata.rawFindingsIncluded).toBe(false);

    expect(parsed.topRecommendations[0]).toEqual(
      expect.objectContaining({
        action: expect.any(String),
        findingCount: expect.any(Number),
      }),
    );
    expect(logs[0]).not.toContain("PROCLI QUALITY REPORT");
    expect(logs[0]).not.toContain("Quality Summary");
  });

  test("quality command does not require PROCLI_API_KEY", async () => {
    captureConsole();
    const previousApiKey = process.env.PROCLI_API_KEY;
    delete process.env.PROCLI_API_KEY;

    try {
      const exitCode = await qualityCommand(path.resolve("packages/quality/src"), {
        summary: true,
        failOn: "none",
      });

      expect(exitCode).toBe(0);
      expect(logs.join("\n")).toContain("Quality Summary");
      expect(logs.join("\n")).not.toContain("PROCLI_API_KEY");
    } finally {
      if (previousApiKey === undefined) {
        delete process.env.PROCLI_API_KEY;
      } else {
        process.env.PROCLI_API_KEY = previousApiKey;
      }
    }
  });

  test("--summary prints human summary without detailed evidence", async () => {
    captureConsole();

    const exitCode = await qualityCommand(path.resolve("packages/quality/src"), {
      summary: true,
      ci: true,
    });

    expect(exitCode).toBe(0);
    expect(logs).toHaveLength(1);
    expect(logs[0]).toContain("Quality Summary");
    expect(logs[0]).toContain("Project Health: 62/100 (D)");
    expect(logs[0]).toContain("Issues:");
    expect(logs[0]).toContain("grouped issue(s)");
    expect(logs[0]).toContain("raw detection(s)");
    expect(logs[0]).toContain("Weakest Areas");
    expect(logs[0]).toContain("Recommended First Actions");
    expect(logs[0]).not.toContain("Findings: 1 critical, 1 warning, 0 info");
    expect(logs[0]).not.toContain("related findings");
    expect(logs[0]).toContain("Add error handling to API requests");
    expect(logs[0]).not.toContain("D-001");
    expect(logs[0]).not.toContain("src/components/Dashboard.tsx");
    expect(logs[0]).not.toContain("Evidence:");
    expect(logs[0]).not.toContain("fetch() call found without catch handler");
    expect(() => JSON.parse(logs[0]!)).toThrow();
  });

  test("default output prints strict terminal report", async () => {
    captureConsole();

    const exitCode = await qualityCommand(path.resolve("packages/quality/src"), {
      ci: true,
    });

    expect(exitCode).toBe(0);
    expect(logs).toHaveLength(1);
    expect(logs[0]).toContain("PROCLI QUALITY REPORT");
    expect(logs[0]).toContain("Score:");
    expect(logs[0]).toContain("Project health areas");
    expect(logs[0]).toContain("Examples:");
    expect(logs[0]).toContain("Project health areas");
  });
  test("--details prints terminal raw finding evidence when explicitly requested", async () => {
    captureConsole();

    const exitCode = await qualityCommand(path.resolve("packages/quality/src"), {
      details: true,
      ci: true,
    } as never);

    expect(exitCode).toBe(0);
    expect(logs).toHaveLength(1);

    expect(logs[0]).toContain("PROCLI QUALITY REPORT");
    expect(logs[0]).toContain("Detailed findings");
    expect(logs[0]).toContain("Evidence:");
    expect(logs[0]).toContain("fetch() call found without catch handler");
    expect(logs[0]).toContain("src/components/Dashboard.tsx");
  });

  test("--mode changes public JSON scan mode and rule depth", async () => {
    const runJsonMode = async (mode: "quick" | "standard" | "deep") => {
      const output: string[] = [];
      const originalLog = console.log;
      const stdoutWriteSpy = vi.spyOn(process.stdout, "write");

      try {
        console.log = (message?: unknown) => {
          output.push(String(message ?? ""));
        };

        stdoutWriteSpy.mockImplementation((chunk: string) => {
          output.push(chunk);
          return true;
        });

        await qualityCommand(process.cwd(), {
          path: "src/quality",
          json: true,
          format: "json",
          mode,
          failOn: "none",
        } as never);
      } finally {
        console.log = originalLog;
        stdoutWriteSpy.mockRestore();
      }

      return JSON.parse(output.join("\n"));
    };

    const quickReport = await runJsonMode("quick");
    const standardReport = await runJsonMode("standard");
    const deepReport = await runJsonMode("deep");

    expect(quickReport.metadata.scanMode).toBe("quick");
    expect(standardReport.metadata.scanMode).toBe("standard");
    expect(deepReport.metadata.scanMode).toBe("deep");

    expect(quickReport.metadata.rulePerformance.profiledRules).toBeLessThan(
      standardReport.metadata.rulePerformance.profiledRules,
    );

    expect(deepReport.metadata.rulePerformance.profiledRules).toBeGreaterThanOrEqual(
      standardReport.metadata.rulePerformance.profiledRules,
    );
  });

});
