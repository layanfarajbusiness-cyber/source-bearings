import { createServer } from "node:http";
import type { Server } from "node:http";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { expectedAuditV2PatternIds } from "@procli/audit/patterns/pattern-registry";
import { handleCloudApiRequest } from "../../apps/api/src/http/controllers/cloud-api";
import { createInMemoryServerStore } from "@procli/persistence/store/in-memory-store";
import { createBetaUserWithApiKey } from "@procli/application/identity/create-beta-user";

type TestServer = {
  url: string;
  apiKey: string;
  close: () => Promise<void>;
};

type JsonObject = Record<string, unknown>;

const ORIGINAL_ENV = {
  keyPepper: process.env.PROCLI_KEY_PEPPER,
  dailyLimit: process.env.PROCLI_DAILY_LIMIT,
  monthlyLimit: process.env.PROCLI_MONTHLY_LIMIT,
  serverEngineMode: process.env.PROCLI_SERVER_ENGINE_MODE,
};

async function startAuditServer(): Promise<TestServer> {
  process.env.PROCLI_KEY_PEPPER = "audit-request-test-pepper";
  process.env.PROCLI_DAILY_LIMIT = "20";
  process.env.PROCLI_MONTHLY_LIMIT = "200";
  delete process.env.PROCLI_SERVER_ENGINE_MODE;

  const store = createInMemoryServerStore();
  const created = await createBetaUserWithApiKey({
    email: "audit-request@example.com",
    name: "Audit Request User",
    googleId: "audit-request-google",
    store,
  });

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
    throw new Error("Could not start audit request test server.");
  }

  return {
    url: `http://127.0.0.1:${address.port}`,
    apiKey: created.plainTextApiKey ?? "",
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

function restoreEnv(): void {
  setOrDeleteEnv("PROCLI_KEY_PEPPER", ORIGINAL_ENV.keyPepper);
  setOrDeleteEnv("PROCLI_DAILY_LIMIT", ORIGINAL_ENV.dailyLimit);
  setOrDeleteEnv("PROCLI_MONTHLY_LIMIT", ORIGINAL_ENV.monthlyLimit);
  setOrDeleteEnv("PROCLI_SERVER_ENGINE_MODE", ORIGINAL_ENV.serverEngineMode);
}

function setOrDeleteEnv(key: string, value: string | undefined): void {
  if (value === undefined) {
    delete process.env[key];
    return;
  }

  process.env[key] = value;
}

async function postAudit(
  testServer: TestServer,
  body: JsonObject | string,
): Promise<Response> {
  return fetch(`${testServer.url}/v1/audit`, {
    method: "POST",
    headers: {
      authorization: `Bearer ${testServer.apiKey}`,
      "content-type": "application/json",
    },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
}

function parseJsonObject(text: string): JsonObject {
  return JSON.parse(text) as JsonObject;
}

function getObject(value: unknown): JsonObject {
  return typeof value === "object" && value !== null
    ? (value as JsonObject)
    : {};
}

function getArray(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

function expectCleanPublicJson(text: string): void {
  expect(text).not.toMatch(/[A-Za-z]:[\\/]/);
  expect(text).not.toContain(process.cwd());
  expect(text).not.toMatch(/\n\s*at\s+\S+/);
  expect(text).not.toContain("Error:");
}

describe("cloud API audit request path", () => {
  let testServer: TestServer;

  beforeAll(async () => {
    testServer = await startAuditServer();
  });

  afterAll(async () => {
    await testServer.close();
    restoreEnv();
  });

  it("returns clean Audit V2 JSON for a valid Run Audit request", async () => {
    const rawSecret = "sk_live_test_abcdefghijklmnopqrstuvwxyz123456";
    const response = await postAudit(testServer, {
      command: "audit",
      cliVersion: "0.1.0",
      payloadVersion: "1",
      project: {},
      files: [
        {
          path: "src/app/api/projects/route.ts",
          sizeBytes: 440,
          content: `
            const stripeSecret = "${rawSecret}";

            export async function POST(req: Request) {
              const body = await req.json();
              await prisma.project.create({
                data: { name: body.name, stripeSecret },
              });
              return Response.json({ ok: true });
            }
          `,
        },
      ],
      options: {},
    });

    const text = await response.text();
    expect(response.status).toBe(200);
    expect(() => parseJsonObject(text)).not.toThrow();
    expectCleanPublicJson(text);
    expect(text).not.toContain(rawSecret);

    const json = parseJsonObject(text);
    const summary = getObject(json.summary);
    const findings = getArray(json.findings);
    const scan = getObject(json.scan);
    const contractCoverage = getObject(json.contractCoverage);
    const metrics = getObject(json.metrics);

    expect(summary.findingsCount).toEqual(expect.any(Number));
    expect(Number(summary.findingsCount)).toBeGreaterThan(0);
    expect(scan).toMatchObject({
      type: "audit",
      complete: true,
      detectorErrorCount: 0,
    });
    expect(contractCoverage.patternsRun).toBe(expectedAuditV2PatternIds.length);
    expect(contractCoverage.patternIdsRun).toEqual(expectedAuditV2PatternIds);
    expect(metrics.rulesRun).toEqual(expectedAuditV2PatternIds);
    expect(metrics.ruleVersion).toBe(
      `audit-v2:${expectedAuditV2PatternIds.length}`,
    );
    expect(json.terminalReport).toBeUndefined();
    expect(json.serverBuild).toBeUndefined();

    const firstFinding = getObject(findings[0]);
    expect(firstFinding.id).toMatch(/^SEC-\d{3}$/);
    expect(firstFinding.message).not.toBe(
      "A security-sensitive implementation risk was detected.",
    );
    expect(firstFinding.confidence).toMatch(/^(high|medium|low)$/);
    expect(firstFinding.launchBlocking).toEqual(expect.any(Boolean));
    expect(firstFinding.evidence).toEqual(expect.any(String));
    expect(firstFinding.recommendation).toEqual(expect.any(String));
    expect(
      findings.some((finding) => {
        const item = getObject(finding);
        return (
          typeof item.fingerprint === "string" ||
          Array.isArray(item.fingerprints)
        );
      }),
    ).toBe(true);
  }, 30_000);

  it("serializes scan limitations without crashing or leaking internals", async () => {
    const response = await postAudit(testServer, {
      command: "audit",
      cliVersion: "0.1.0",
      payloadVersion: "1",
      project: {},
      files: [
        {
          path: "README.md",
          sizeBytes: 16,
          content: "# Documentation\n",
        },
      ],
      options: {},
    });

    const text = await response.text();
    expect(response.status).toBe(200);
    expect(() => parseJsonObject(text)).not.toThrow();
    expectCleanPublicJson(text);

    const json = parseJsonObject(text);
    const scan = getObject(json.scan);
    const limitations = getArray(scan.limitations);

    expect(scan).toMatchObject({
      type: "audit",
      complete: false,
      detectorErrorCount: 0,
    });
    expect(limitations.length).toBeGreaterThan(0);
    expect(getObject(json.contractCoverage).patternsRun).toBe(
      expectedAuditV2PatternIds.length,
    );
  }, 30_000);

  it("returns safe actionable error JSON for malformed Run Audit requests", async () => {
    const response = await postAudit(testServer, "{");
    const text = await response.text();

    expect(response.status).toBe(400);
    expect(() => parseJsonObject(text)).not.toThrow();
    expectCleanPublicJson(text);

    const json = parseJsonObject(text);
    expect(getObject(json.error)).toEqual({
      message: "Invalid JSON request body.",
      statusCode: 400,
    });
  });
});
