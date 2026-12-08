import { createServer } from "node:http";
import { afterEach, describe, expect, test } from "vitest";

import { verifyAdminSecret } from "../../apps/api/src/auth/verify-admin-secret";
import { handleCloudApiRequest } from "../../apps/api/src/http/controllers/cloud-api";
import { createInMemoryServerStore } from "@procli/persistence/store/in-memory-store";
import { createBetaUserWithApiKey } from "@procli/application/identity/create-beta-user";

type TestServer = {
  url: string;
  close: () => Promise<void>;
};

async function startCloudServer(): Promise<TestServer> {
  const store = createInMemoryServerStore();
  const created = await createBetaUserWithApiKey({
    email: "security-boundary@example.com",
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
    url: `http://127.0.0.1:${address.port}?apiKey=${encodeURIComponent(created.plainTextApiKey)}`,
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

afterEach(() => {
  delete process.env.PROCLI_ADMIN_SECRET;
  delete process.env.PROCLI_KEY_PEPPER;
  delete process.env.PROCLI_DAILY_LIMIT;
  delete process.env.PROCLI_MONTHLY_LIMIT;
  delete process.env.PROCLI_MAX_PAYLOAD_MB;
  delete process.env.PROCLI_SERVER_ENGINE_MODE;
});

describe("server authorization hardening", () => {
  test("admin helper denies non-admin secrets and allows the configured admin secret", () => {
    process.env.PROCLI_ADMIN_SECRET = "admin_secret_that_is_not_client_controlled";

    expect(() => verifyAdminSecret(undefined)).toThrow("Invalid admin secret.");
    expect(() => verifyAdminSecret("wrong")).toThrow("Invalid admin secret.");
    expect(() => verifyAdminSecret("admin_secret_that_is_not_client_controlled")).not.toThrow();
  });

  test("API-key cloud scans cannot use client-provided server root paths", async () => {
    process.env.PROCLI_KEY_PEPPER = "test-pepper";
    process.env.PROCLI_DAILY_LIMIT = "100";
    process.env.PROCLI_MONTHLY_LIMIT = "100";
    process.env.PROCLI_MAX_PAYLOAD_MB = "1";

    const testServer = await startCloudServer();
    const url = new URL(testServer.url);
    const apiKey = url.searchParams.get("apiKey") || "";

    try {
      const response = await fetch(`${url.origin}/v1/quality`, {
        method: "POST",
        headers: {
          authorization: `Bearer ${apiKey}`,
          "content-type": "application/json",
        },
        body: JSON.stringify({
          command: "quality",
          cliVersion: "0.1.0",
          payloadVersion: "1",
          project: {
            name: "attacker-controlled",
            rootPath: "C:/Users/example/private",
          },
          files: [],
          options: {},
        }),
      });
      const body = await response.json();
      const serialized = JSON.stringify(body);

      expect(response.status).toBe(400);
      expect(body.error.message).toBe(
        "Cloud scans require uploaded file content. Server filesystem paths are not accepted.",
      );
      expect(serialized).not.toContain("C:/Users/example/private");
    } finally {
      await testServer.close();
    }
  });

  test("API-key cloud scans reject uploaded files outside the materialized scan root", async () => {
    process.env.PROCLI_KEY_PEPPER = "test-pepper";
    process.env.PROCLI_DAILY_LIMIT = "100";
    process.env.PROCLI_MONTHLY_LIMIT = "100";
    process.env.PROCLI_MAX_PAYLOAD_MB = "1";

    const testServer = await startCloudServer();
    const url = new URL(testServer.url);
    const apiKey = url.searchParams.get("apiKey") || "";

    try {
      for (const path of ["../secret.ts", "/etc/passwd"]) {
        const response = await fetch(`${url.origin}/v1/quality`, {
          method: "POST",
          headers: {
            authorization: `Bearer ${apiKey}`,
            "content-type": "application/json",
          },
          body: JSON.stringify({
            command: "quality",
            cliVersion: "0.1.0",
            payloadVersion: "1",
            project: {
              name: "attacker-controlled",
            },
            files: [
              {
                path,
                content: "export const secret = true;",
                sizeBytes: 27,
              },
            ],
            options: {},
          }),
        });
        const body = await response.json();
        const serialized = JSON.stringify(body);

        expect(response.status).toBe(400);
        expect(body.error.message).toBe("Invalid uploaded file path.");
        expect(serialized).not.toContain(path);
      }
    } finally {
      await testServer.close();
    }
  });
});
