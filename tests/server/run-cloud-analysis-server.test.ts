import { afterEach, describe, expect, test, vi } from "vitest";

import { runCloudAnalysisOnServer } from "@procli/analysis/cloud/run-cloud-analysis";

const ORIGINAL_ENGINE_MODE = process.env.PROCLI_SERVER_ENGINE_MODE;
const mocks = vi.hoisted(() => ({
  runQualityScan: vi.fn(),
  renderQualityReportContent: vi.fn(() => "QUALITY REPORT"),
  runLocalAuditScan: vi.fn(),
  formatAuditCliReport: vi.fn(() => "AUDIT REPORT"),
}));

vi.mock("@procli/quality/run-quality-scan", () => ({
  runQualityScan: mocks.runQualityScan,
}));

vi.mock("@procli/quality/renderers/render-quality-report", () => ({
  renderQualityReportContent: mocks.renderQualityReportContent,
}));

vi.mock("@procli/analysis/commands/audit.command", () => ({
  runLocalAuditScan: mocks.runLocalAuditScan,
}));

vi.mock("@procli/audit/reporting/cli-audit-report", () => ({
  formatAuditCliReport: mocks.formatAuditCliReport,
}));

afterEach(() => {
  process.env.PROCLI_SERVER_ENGINE_MODE = ORIGINAL_ENGINE_MODE;
  vi.clearAllMocks();
});

describe("runCloudAnalysisOnServer", () => {
  test("rejects uploaded files that escape the materialized scan root", async () => {
    delete process.env.PROCLI_SERVER_ENGINE_MODE;

    await expect(
      runCloudAnalysisOnServer({
        command: "quality",
        request: {
          command: "quality",
          cliVersion: "0.1.0",
          payloadVersion: "1",
          project: {},
          files: [
            {
              path: "../secret.ts",
              content: "export const leaked = true;",
              sizeBytes: 27,
            },
          ],
          options: {},
        },
      }),
    ).rejects.toThrow("Unsafe uploaded file path rejected: ../secret.ts");
  });

  test("calculates quality summary before maxFindings truncation", async () => {
    delete process.env.PROCLI_SERVER_ENGINE_MODE;
    mocks.runQualityScan.mockResolvedValueOnce({
      rawFindings: [
        {
          id: "low-first",
          severity: "low",
          title: "Low issue",
          message: "Returned page item.",
        },
        {
          id: "critical-second",
          severity: "critical",
          title: "Critical issue",
          message: "Outside returned page.",
        },
      ],
      summary: {
        filesScanned: 1,
        filesSkipped: 0,
      },
      stats: {
        files: {
          discoveredFiles: 1,
          totalBytes: 10,
        },
      },
      warnings: [],
    });

    const result = await runCloudAnalysisOnServer({
      command: "quality",
      request: {
        command: "quality",
        cliVersion: "0.1.0",
        payloadVersion: "1",
        project: {},
        files: [],
        options: {
          maxFindings: 1,
        },
      },
    });

    expect(result.findings).toHaveLength(1);
    expect(result.findings[0]?.id).toBe("low-first");
    expect(result.summary).toMatchObject({
      risk: "critical",
      findingsCount: 2,
      criticalCount: 1,
      lowCount: 1,
    });
    expect(result.pagination).toEqual({
      total: 2,
      returned: 1,
      truncated: true,
    });
  });

  test("calculates audit summary before maxFindings truncation", async () => {
    delete process.env.PROCLI_SERVER_ENGINE_MODE;
    mocks.runLocalAuditScan.mockResolvedValueOnce({
      findings: [
        {
          id: "audit-low",
          severity: "low",
          title: "Low audit issue",
          message: "Returned page item.",
        },
        {
          id: "audit-critical",
          severity: "critical",
          title: "Critical audit issue",
          message: "Outside returned page.",
        },
      ],
      fileCount: 1,
      bytesScanned: 10,
    });

    const result = await runCloudAnalysisOnServer({
      command: "audit",
      request: {
        command: "audit",
        cliVersion: "0.1.0",
        payloadVersion: "1",
        project: {},
        files: [],
        options: {
          maxFindings: 1,
        },
      },
    });

    expect(result.findings).toHaveLength(1);
    expect(result.findings[0]?.id).toBe("audit-low");
    expect(result.summary).toMatchObject({
      risk: "critical",
      findingsCount: 2,
      criticalCount: 1,
      lowCount: 1,
    });
    expect(result.pagination).toEqual({
      total: 2,
      returned: 1,
      truncated: true,
    });
  });
});
