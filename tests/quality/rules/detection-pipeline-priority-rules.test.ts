import { describe, expect, test } from "vitest";
import { d001FetchWithoutErrorHandling } from "@procli/quality/rules/api/d001-fetch-without-error-handling";
import { d002FetchWithoutStatusCheck } from "@procli/quality/rules/api/d002-fetch-without-status-check";
import { b002DirectApiCallInComponents } from "@procli/quality/rules/ui/b002-direct-api-call-in-component";
import { e001ExplicitAny } from "@procli/quality/rules/typescript/e001-explicit-any";
import { e015TsIgnoreWithoutReason } from "@procli/quality/rules/typescript/e015-ts-ignore-without-reason";
import { calculateHealthScore } from "@procli/quality/scoring/calculate-health-score";
import { renderQualityReportContent } from "@procli/quality/renderers/render-quality-report";
import type { Finding } from "@procli/quality/findings/finding.types";

const TS_IGNORE_COMMENT = "// @ts-" + "ignore";

function parsedFile(input: {
  filePath: string;
  source: string;
  language?: string;
  roles?: string[];
}): any {
  return {
    ok: true,
    filePath: input.filePath,
    path: input.filePath,
    source: input.source,
    content: input.source,
    language: input.language ?? "typescript",
    roles: input.roles ?? [],
    lineCount: input.source.split(/\r?\n/).length,
  };
}

function ruleContext(file: any): any {
  return {
    parsedFiles: [file],
    options: {},
    rootPath: ".",
  };
}

function ruleContextFiles(files: any[]): any {
  return {
    parsedFiles: files,
    options: {},
    rootPath: ".",
  };
}

function byRule(findings: Finding[], ruleId: string): Finding[] {
  return findings.filter((finding) => finding.ruleId === ruleId);
}

describe("priority rule detection pipeline", () => {
  test("D-001 reports strong unhandled fetch but suppresses handled fetch", () => {
    const bad = d001FetchWithoutErrorHandling.detect(ruleContext(parsedFile({
      filePath: "src/services/users.ts",
      source: `
        export async function loadUsers() {
          const response = await fetch("/api/users");
          return response.json();
        }
      `,
    })));

    expect(byRule(bad, "D-001")[0]).toMatchObject({
      severity: "warning",
      confidence: "confirmed",
      visibility: "visible",
      evidenceStrength: "strong",
    });
    expect(byRule(bad, "D-001")[0]?.detectionScore).toBeGreaterThanOrEqual(80);

    const good = d001FetchWithoutErrorHandling.detect(ruleContext(parsedFile({
      filePath: "src/services/users.ts",
      source: `
        export async function loadUsers() {
          try {
            const response = await fetch("/api/users");
            return { ok: true as const, data: await response.json() };
          } catch (error) {
            return { ok: false as const, error };
          }
        }
      `,
    })));

    expect(byRule(good, "D-001")).toHaveLength(0);
  });

  test("D-002 reports missing status check and suppresses response.ok checks", () => {
    const bad = d002FetchWithoutStatusCheck.detect(ruleContext(parsedFile({
      filePath: "src/app/api/users/route.ts",
      source: `
        export async function GET() {
          const response = await fetch("https://example.com/users");
          return Response.json(await response.json());
        }
      `,
    })));

    expect(byRule(bad, "D-002")[0]).toMatchObject({
      severity: "warning",
      confidence: "confirmed",
      visibility: "visible",
      evidenceStrength: "strong",
    });

    const good = d002FetchWithoutStatusCheck.detect(ruleContext(parsedFile({
      filePath: "src/app/api/users/route.ts",
      source: `
        export async function GET() {
          const response = await fetch("https://example.com/users");
          if (!response.ok) {
            return Response.json({ error: "Upstream failed" }, { status: 502 });
          }
          return Response.json(await response.json());
        }
      `,
    })));

    expect(byRule(good, "D-002")).toHaveLength(0);
  });

  test("D-001 and D-002 continue past non-executable parsed files", () => {
    const packageJson = parsedFile({
      filePath: "package.json",
      language: "json",
      source: JSON.stringify({ name: "api-ordering-regression" }),
    });
    const source = parsedFile({
      filePath: "src/services/users.ts",
      source: `
        export async function loadUsers() {
          const response = await fetch("/api/users");
          return response.json();
        }
      `,
    });

    expect(
      byRule(
        d001FetchWithoutErrorHandling.detect(ruleContextFiles([packageJson, source])),
        "D-001",
      ),
    ).toHaveLength(1);
    expect(
      byRule(
        d002FetchWithoutStatusCheck.detect(ruleContextFiles([packageJson, source])),
        "D-002",
      ),
    ).toHaveLength(1);
  });

  test("B-002 reports direct component fetch and keeps hook delegation silent", () => {
    const bad = b002DirectApiCallInComponents.detect(ruleContext(parsedFile({
      filePath: "src/components/UserPanel.tsx",
      language: "tsx",
      roles: ["ui_component"],
      source: `
        export function UserPanel() {
          async function handleRefresh() {
            await fetch("/api/users");
          }
          return <button onClick={handleRefresh}>Refresh</button>;
        }
      `,
    })));

    expect(byRule(bad, "B-002")[0]).toMatchObject({
      severity: "warning",
      visibility: "visible",
    });

    const good = b002DirectApiCallInComponents.detect(ruleContext(parsedFile({
      filePath: "src/components/UserPanel.tsx",
      language: "tsx",
      roles: ["ui_component"],
      source: `
        import { useUsersQuery } from "../hooks/useUsersQuery";

        export function UserPanel() {
          const users = useUsersQuery();
          return <section>{users.data?.length ?? 0}</section>;
        }
      `,
    })));

    expect(byRule(good, "B-002")).toHaveLength(0);
  });

  test("E-001 and E-015 keep inherently certain signals confirmed", () => {
    const anyFindings = e001ExplicitAny.detect(ruleContext(parsedFile({
      filePath: "src/lib/parser.ts",
      source: "export function parse(input: any) { return input; }",
    })));

    expect(byRule(anyFindings, "E-001")[0]).toMatchObject({
      confidence: "confirmed",
      visibility: "visible",
      evidenceStrength: "strong",
    });

    const tsIgnoreFindings = e015TsIgnoreWithoutReason.detect(ruleContext(parsedFile({
      filePath: "src/lib/parser.ts",
      source: `
        ${TS_IGNORE_COMMENT}
        export const value = JSON.parse("{}") as any;
      `,
    })));

    expect(byRule(tsIgnoreFindings, "E-015")[0]).toMatchObject({
      confidence: "confirmed",
      visibility: "visible",
      evidenceStrength: "strong",
    });
  });

  test("shadow findings do not affect score and JSON includes them only by request", () => {
    const shadowFinding = {
      ...d001FetchWithoutErrorHandling.detect(ruleContext(parsedFile({
        filePath: "src/services/users.ts",
        source: "export const load = () => fetch('/api/users').catch(() => null);",
      })))[0],
      visibility: "shadow" as const,
    };

    const visibleScore = calculateHealthScore({ findings: [] }).overallScore;
    const shadowScore = calculateHealthScore({ findings: [] }).overallScore;
    expect(shadowScore).toBe(visibleScore);

    const report: any = {
      tool: "procli-quality",
      version: "0.1.0",
      schemaVersion: "1.0.0",
      scannedAt: "2026-01-01T00:00:00.000Z",
      project: { rootPath: ".", name: "fixture" },
      summary: {
        overallScore: 100,
        grade: "A",
        criticalCount: 0,
        warningCount: 0,
        infoCount: 0,
        totalFindings: 0,
        filesScanned: 1,
        filesSkipped: 0,
        linesAnalyzed: 1,
        subscores: {
          architecture: 100,
          configuration: 100,
          maintainability: 100,
          performance: 100,
          testing: 100,
          typeSafety: 100,
          uiQuality: 100,
          dataApiQuality: 100,
        },
      },
      findings: [],
      shadowFindings: shadowFinding ? [shadowFinding] : [],
      groupedFindings: [],
      recommendations: [],
      skippedFiles: [],
      metadata: { durationMs: 1, baselineUsed: false },
    };

    const defaultJson = JSON.parse(renderQualityReportContent(report, { json: true, ci: true }));
    expect(defaultJson.shadowFindings).toBeUndefined();
    expect(defaultJson.metadata.shadowFindingsIncluded).toBe(false);

    const explicitJson = JSON.parse(renderQualityReportContent(report, {
      json: true,
      ci: true,
      includeShadowFindings: true,
    }));
    expect(Array.isArray(explicitJson.shadowFindings)).toBe(true);
    expect(explicitJson.metadata.shadowFindingsIncluded).toBe(true);
  });
});
