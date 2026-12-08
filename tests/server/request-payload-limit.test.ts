import { createServer } from "node:http";
import { afterEach, describe, expect, test } from "vitest";

import { handleBetaUserRequest } from "../../apps/api/src/http/controllers/beta-users-api";
import { handleCloudApiRequest } from "../../apps/api/src/http/controllers/cloud-api";
import { createInMemoryServerStore } from "@procli/persistence/store/in-memory-store";
import { createBetaUserWithApiKey } from "@procli/application/identity/create-beta-user";

type TestServer = {
  url: string;
  close: () => Promise<void>;
};

async function startTestServer(
  handler: Parameters<typeof createServer>[0],
): Promise<TestServer> {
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

function setTinyPayloadLimit(): void {
  process.env.PROCLI_KEY_PEPPER = "test-pepper";
  process.env.PROCLI_DAILY_LIMIT = "100";
  process.env.PROCLI_MONTHLY_LIMIT = "100";
  process.env.PROCLI_MAX_PAYLOAD_MB = "0.0001";
  process.env.PROCLI_SERVER_ENGINE_MODE = "test-placeholder";
}

afterEach(() => {
  delete process.env.PROCLI_KEY_PEPPER;
  delete process.env.PROCLI_DAILY_LIMIT;
  delete process.env.PROCLI_MONTHLY_LIMIT;
  delete process.env.PROCLI_MAX_PAYLOAD_MB;
  delete process.env.PROCLI_SERVER_ENGINE_MODE;
});

describe("server request payload limits", () => {
  test("rejects oversized beta user requests", async () => {
    setTinyPayloadLimit();

    const store = createInMemoryServerStore();

    const testServer = await startTestServer((request, response) => {
      void handleBetaUserRequest({
        request,
        response,
        store,
      });
    });

    try {
      const response = await fetch(`${testServer.url}/v1/beta/users`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
        },
        body: JSON.stringify({
          email: "payload@example.com",
          name: "x".repeat(1000),
        }),
      });

      expect(response.status).toBe(413);

      const json = await response.json();

      expect(json.error.message).toContain("Request payload is too large");
    } finally {
      await testServer.close();
    }
  });

  test("rejects oversized cloud analysis requests before analysis runs", async () => {
    setTinyPayloadLimit();

    const store = createInMemoryServerStore();

    const created = await createBetaUserWithApiKey({
      email: "payload-cloud@example.com",
      store,
    });

    const testServer = await startTestServer((request, response) => {
      void handleCloudApiRequest({
        request,
        response,
        store,
      });
    });

    try {
      const response = await fetch(`${testServer.url}/v1/quality`, {
        method: "POST",
        headers: {
          authorization: `Bearer ${created.plainTextApiKey}`,
          "content-type": "application/json",
        },
        body: JSON.stringify({
          command: "quality",
          cliVersion: "0.1.0",
          payloadVersion: "1",
          project: {
            name: "huge-project",
            files: [
              {
                path: "src/index.ts",
                content: "x".repeat(1000),
              },
            ],
          },
          options: {},
        }),
      });

      expect(response.status).toBe(413);

      const json = await response.json();

      expect(json.error.message).toContain("Request payload is too large");
    } finally {
      await testServer.close();
    }
  });
});
