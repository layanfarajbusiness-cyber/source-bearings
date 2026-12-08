import { createServer } from "node:http";
import { afterAll, beforeAll, describe, expect, test } from "vitest";

import { handleBetaUserRequest } from "../../apps/api/src/http/controllers/beta-users-api";
import { createInMemoryServerStore } from "@procli/persistence/store/in-memory-store";

type TestServer = {
  url: string;
  close: () => Promise<void>;
};

async function startTestServer(): Promise<TestServer> {
  process.env.PROCLI_KEY_PEPPER = "test-pepper";
    process.env.PROCLI_ONBOARDING_SECRET = "test-onboarding-secret";

  const store = createInMemoryServerStore();

  const server = createServer((request, response) => {
    void handleBetaUserRequest({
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

describe("beta user API", () => {
  let testServer: TestServer;

  beforeAll(async () => {
    testServer = await startTestServer();
  });

  afterAll(async () => {
    await testServer.close();
  });

  test("creates a beta user and returns plaintext API key once", async () => {
    const response = await fetch(`${testServer.url}/v1/beta/users`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
          "x-procli-onboarding-secret": "test-onboarding-secret",
      },
      body: JSON.stringify({
        email: "Beta@Example.com",
        name: "Beta User",
        googleId: "google-beta-123",
      }),
    });

    expect(response.status).toBe(201);

    const json = await response.json();

    expect(json.user.email).toBe("beta@example.com");
    expect(json.user.name).toBe("Beta User");
    expect(json.plainTextApiKey).toMatch(/^procli_beta_sk_/);
    expect(json.apiKey.keyPrefix).toBe("procli_beta_sk");
    expect(json.instructions.loginCommand).toBe("procli login");
  });

  test("rejects invalid email", async () => {
    const response = await fetch(`${testServer.url}/v1/beta/users`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
          "x-procli-onboarding-secret": "test-onboarding-secret",
      },
      body: JSON.stringify({
        email: "not-an-email",
      }),
    });

    expect(response.status).toBe(400);
  });

  test("rejects normal API-key callers without the onboarding admin secret", async () => {
    const response = await fetch(`${testServer.url}/v1/beta/users`, {
      method: "POST",
      headers: {
        authorization: "Bearer procli_beta_sk_normal_user",
        "content-type": "application/json",
      },
      body: JSON.stringify({
        email: "normal-user@example.com",
      }),
    });
    const body = await response.json();

    expect(response.status).toBe(401);
    expect(body.error.message).toBe("Unauthorized beta onboarding request.");
    expect(JSON.stringify(body)).not.toContain("plainTextApiKey");
  });

  test("rejects non-POST requests", async () => {
    const response = await fetch(`${testServer.url}/v1/beta/users`, {
      method: "GET",
    });

    expect(response.status).toBe(405);
  });
});
