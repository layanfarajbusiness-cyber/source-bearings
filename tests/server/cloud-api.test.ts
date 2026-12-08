import { createServer } from "node:http";
import { afterAll, beforeAll, describe, expect, test } from "vitest";

import { handleCloudApiRequest } from "../../apps/api/src/http/controllers/cloud-api";
import { createInMemoryServerStore } from "@procli/persistence/store/in-memory-store";
import { createBetaUserWithApiKey } from "@procli/application/identity/create-beta-user";

type TestServer = {
  url: string;
  apiKey: string;
  close: () => Promise<void>;
};

async function startTestServer(): Promise<TestServer> {
  process.env.PROCLI_KEY_PEPPER = "test-pepper";
  process.env.PROCLI_DAILY_LIMIT = "2";
  process.env.PROCLI_MONTHLY_LIMIT = "100";
  process.env.PROCLI_SERVER_ENGINE_MODE = "test-placeholder";

  const store = createInMemoryServerStore();

  const created = await createBetaUserWithApiKey({
    email: "endpoint@example.com",
    name: "Endpoint User",
    googleId: "endpoint-google",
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
    throw new Error("Could not start test server.");
  }

  return {
    url: `http://127.0.0.1:${address.port}`,
    apiKey: created.plainTextApiKey,
    close: () =>
      new Promise<void>((resolve, reject) => {
        server.close((error) => {
          if (error) {
            reject(error);
            return;
          }

          resolve();
        });
      }),
  };
}

describe("cloud API endpoints", () => {
  let testServer: TestServer;

  beforeAll(async () => {
    testServer = await startTestServer();
  });

  afterAll(async () => {
    await testServer.close();
  });

  test("accepts authorized quality requests", async () => {
    const response = await fetch(`${testServer.url}/v1/quality`, {
      method: "POST",
      headers: {
        authorization: `Bearer ${testServer.apiKey}`,
        "content-type": "application/json",
      },
      body: JSON.stringify({
        command: "quality",
        cliVersion: "0.1.0",
        payloadVersion: "1",
        project: {},
        files: [],
        options: {},
      }),
    });

    expect(response.status).toBe(200);

    const json = await response.json();

    expect(json.summary.findingsCount).toBe(1);
    expect(json.findings[0].engine).toBe("quality");
    expect(json.findings[0].title).toBe("Cloud test placeholder");
    expect(json.terminalReport).toBeUndefined();
    expect(json.serverBuild).toBeUndefined();
  });

  test("rejects missing API key", async () => {
    const response = await fetch(`${testServer.url}/v1/audit`, {
      method: "POST",
      body: JSON.stringify({
        command: "audit",
      }),
    });

    expect(response.status).toBe(401);
  });

  test("enforces daily limits", async () => {
    const first = await fetch(`${testServer.url}/v1/audit`, {
      method: "POST",
      headers: {
        authorization: `Bearer ${testServer.apiKey}`,
        "content-type": "application/json",
      },
      body: JSON.stringify({ command: "audit" }),
    });

    const second = await fetch(`${testServer.url}/v1/audit`, {
      method: "POST",
      headers: {
        authorization: `Bearer ${testServer.apiKey}`,
        "content-type": "application/json",
      },
      body: JSON.stringify({ command: "audit" }),
    });

    const third = await fetch(`${testServer.url}/v1/audit`, {
      method: "POST",
      headers: {
        authorization: `Bearer ${testServer.apiKey}`,
        "content-type": "application/json",
      },
      body: JSON.stringify({ command: "audit" }),
    });

    expect(first.status).toBe(200);
    expect(second.status).toBe(200);
    expect(third.status).toBe(429);
  });
});
