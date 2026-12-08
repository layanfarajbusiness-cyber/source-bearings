import { createServer } from "node:http";
import { afterEach, describe, expect, test } from "vitest";

import {
  handleHealthRequest,
  handleReadyRequest,
} from "../../apps/api/src/http/controllers/health-api";

type TestServer = {
  url: string;
  close: () => Promise<void>;
};

async function startTestServer(handler: Parameters<typeof createServer>[0]): Promise<TestServer> {
  const server = createServer(handler);

  await new Promise<void>((resolve) => {
    server.listen(0, "127.0.0.1", resolve);
  });

  const address = server.address();

  if (!address || typeof address === "string") {
    throw new Error("Could not start test server.");
  }

  return {
    url: `http://127.0.0.1:${address.port}`,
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

function clearReadinessEnv(): void {
  delete process.env.PROCLI_KEY_PEPPER;
  delete process.env.PROCLI_DAILY_LIMIT;
  delete process.env.PROCLI_MONTHLY_LIMIT;
  delete process.env.PROCLI_MAX_PAYLOAD_MB;
  delete process.env.PROCLI_SERVER_PORT;
}

function setValidReadinessEnv(): void {
  process.env.PROCLI_KEY_PEPPER = "x".repeat(32);
  process.env.PROCLI_DAILY_LIMIT = "10";
  process.env.PROCLI_MONTHLY_LIMIT = "200";
  process.env.PROCLI_MAX_PAYLOAD_MB = "1";
}

afterEach(() => {
  clearReadinessEnv();
});

describe("health API", () => {
  test("returns healthy status", async () => {
    const testServer = await startTestServer((request, response) => {
      handleHealthRequest({
        request,
        response,
      });
    });

    try {
      const response = await fetch(`${testServer.url}/health`);
      const json = await response.json();

      expect(response.status).toBe(200);
      expect(json).toEqual({
        ok: true,
        service: "procli-api",
        status: "healthy",
      });
    } finally {
      await testServer.close();
    }
  });

  test("returns not ready when required env vars are missing", async () => {
    clearReadinessEnv();

    const testServer = await startTestServer((request, response) => {
      handleReadyRequest({
        request,
        response,
      });
    });

    try {
      const response = await fetch(`${testServer.url}/ready`);
      const json = await response.json();

      expect(response.status).toBe(503);
      expect(json.ok).toBe(false);
      expect(json.status).toBe("not_ready");
      expect(json.issues.length).toBeGreaterThan(0);
    } finally {
      await testServer.close();
    }
  });

  test("returns ready when deployment env vars are valid", async () => {
    setValidReadinessEnv();

    const testServer = await startTestServer((request, response) => {
      handleReadyRequest({
        request,
        response,
      });
    });

    try {
      const response = await fetch(`${testServer.url}/ready`);
      const json = await response.json();

      expect(response.status).toBe(200);
      expect(json).toEqual({
        ok: true,
        service: "procli-api",
        status: "ready",
      });
    } finally {
      await testServer.close();
    }
  });

  test("rejects non-GET health requests", async () => {
    const testServer = await startTestServer((request, response) => {
      handleHealthRequest({
        request,
        response,
      });
    });

    try {
      const response = await fetch(`${testServer.url}/health`, {
        method: "POST",
      });

      expect(response.status).toBe(405);
    } finally {
      await testServer.close();
    }
  });
});
