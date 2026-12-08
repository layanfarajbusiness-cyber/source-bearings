import { createServer } from "node:http";
import type { Server } from "node:http";

import { afterEach, describe, expect, it, vi } from "vitest";

import { expectedAuditV2PatternIds } from "@procli/audit/patterns/pattern-registry";
import type { ProcliAnalysisResponse } from "@procli/shared/types/analysis";
import { handleCloudApiRequest } from "../../apps/api/src/http/controllers/cloud-api";
import { createInMemoryServerStore } from "@procli/persistence/store/in-memory-store";

const mocks = vi.hoisted(() => ({
  assertDashboardUserWithinDailyLimit: vi.fn(),
  checkoutCleanup: vi.fn(),
  checkoutRepository: vi.fn(),
  incrementDashboardUserUsage: vi.fn(),
  runCloudAnalysisOnServer: vi.fn(),
}));

vi.mock("@procli/analysis/cloud/checkout-repository", () => ({
  checkoutRepository: mocks.checkoutRepository,
}));

vi.mock("@procli/analysis/cloud/run-cloud-analysis", () => ({
  runCloudAnalysisOnServer: mocks.runCloudAnalysisOnServer,
}));

vi.mock("@procli/application/limits/dashboard-usage-limits", () => ({
  assertDashboardUserWithinDailyLimit: mocks.assertDashboardUserWithinDailyLimit,
  incrementDashboardUserUsage: mocks.incrementDashboardUserUsage,
}));

type TestServer = {
  url: string;
  close: () => Promise<void>;
};

const ORIGINAL_DASHBOARD_SECRET = process.env.PROCLI_DASHBOARD_SECRET;

async function startDashboardServer(): Promise<TestServer> {
  const store = createInMemoryServerStore();
  const server = createServer((request, response) => {
    void handleCloudApiRequest({
      request,
      response,
      store,
    });
  });

  await new Promise<void>((resolve) => {
    server.listen(0, "127.0.0.1", resolve);
  });

  const address = server.address();

  if (!address || typeof address === "string") {
    throw new Error("Could not start dashboard audit test server.");
  }

  return {
    url: `http://127.0.0.1:${address.port}`,
    close: () => closeServer(server),
  };
}

function closeServer(server: Server): Promise<void> {
  return new Promise((resolve, reject) => {
    server.close((error) => {
      if (error) {
        reject(error);
        return;
      }

      resolve();
    });
  });
}

function parseJsonObject(text: string): Record<string, unknown> {
  return JSON.parse(text) as Record<string, unknown>;
}

function getObject(value: unknown): Record<string, unknown> {
  return typeof value === "object" && value !== null
    ? (value as Record<string, unknown>)
    : {};
}

function expectCleanPublicJson(text: string): void {
  expect(text).not.toMatch(/[A-Za-z]:[\\/]/);
  expect(text).not.toContain(process.cwd());
  expect(text).not.toMatch(/\n\s*at\s+\S+/);
  expect(text).not.toContain("Error:");
}

function auditResponse(): ProcliAnalysisResponse {
  return {
    summary: {
      risk: "high",
      findingsCount: 1,
      criticalCount: 0,
      highCount: 1,
      mediumCount: 0,
      lowCount: 0,
    },
    findings: [
      {
        id: "SEC-001",
        engine: "audit",
        severity: "high",
        title: "Write no validation",
        message:
          "The route writes request data before runtime validation is visible.",
        file: "src/app/api/projects/route.ts",
        line: 7,
        recommendation:
          "Validate request input with a schema before any database write.",
        confidence: "high",
        fingerprint: "audit-stable-dashboard-fingerprint",
        certainty: "confirmed",
        findingStatus: "CONFIRMED",
        launchBlocking: true,
        evidence: "await prisma.project.create({ data: parsed.data });",
        impact: "Invalid or unexpected data can be written to storage.",
      },
    ],
    scan: {
      type: "audit",
      complete: true,
      filesAnalyzed: 12,
      detectorErrorCount: 0,
    },
    contractCoverage: {
      patternsRun: expectedAuditV2PatternIds.length,
      patternIdsRun: expectedAuditV2PatternIds,
      findingCount: 1,
      detectorErrorCount: 0,
    },
    metrics: {
      scannerVersion: "audit-v2-contract-runner",
      ruleVersion: `audit-v2:${expectedAuditV2PatternIds.length}`,
      rulesRun: expectedAuditV2PatternIds,
      totalFindings: 1,
      detectorErrorCount: 0,
      parserScanLimitationCount: 0,
    },
    terminalReport: [
      "Procli Audit V2",
      `Contract coverage: ${expectedAuditV2PatternIds.length} pattern(s) checked.`,
    ].join("\n"),
  };
}

afterEach(() => {
  process.env.PROCLI_DASHBOARD_SECRET = ORIGINAL_DASHBOARD_SECRET;
  vi.clearAllMocks();
});

describe("dashboard Run Audit request path", () => {
  it("returns clean Audit V2 JSON with dashboard terminal output", async () => {
    process.env.PROCLI_DASHBOARD_SECRET = "dashboard-test-secret";
    mocks.checkoutRepository.mockResolvedValue({
      rootPath: "C:\\Users\\Example\\private\\checked-out-repo",
      cleanup: mocks.checkoutCleanup,
    });
    mocks.runCloudAnalysisOnServer.mockResolvedValue(auditResponse());

    const testServer = await startDashboardServer();

    try {
      const response = await fetch(`${testServer.url}/v1/dashboard/audit`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-procli-dashboard-secret": "dashboard-test-secret",
        },
        body: JSON.stringify({
          userId: "user-123",
          email: "builder@example.com",
          repoUrl: "https://github.com/acme/app",
          branch: "main",
        }),
      });

      const text = await response.text();
      expect(response.status).toBe(200);
      expect(() => parseJsonObject(text)).not.toThrow();
      expectCleanPublicJson(text);

      const json = parseJsonObject(text);
      expect(getObject(json.contractCoverage).patternsRun).toBe(
        expectedAuditV2PatternIds.length,
      );
      expect(getObject(json.metrics).ruleVersion).toBe(
        `audit-v2:${expectedAuditV2PatternIds.length}`,
      );
      expect(getObject(json.scan)).toMatchObject({
        type: "audit",
        complete: true,
        detectorErrorCount: 0,
      });
      expect(json.terminalReport).toContain("Contract coverage: 20 pattern(s) checked.");
      expect(json.serverBuild).toBeUndefined();

      expect(mocks.runCloudAnalysisOnServer).toHaveBeenCalledWith({
        command: "audit",
        request: expect.objectContaining({
          command: "audit",
          project: expect.objectContaining({
            rootPath: "C:\\Users\\Example\\private\\checked-out-repo",
          }),
        }),
      });
      expect(mocks.checkoutCleanup).toHaveBeenCalledTimes(1);
    } finally {
      await testServer.close();
    }
  });
});
