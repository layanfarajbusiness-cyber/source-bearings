import { createServer } from "node:http";
import { afterEach, describe, expect, it } from "vitest";

import { handleManifestRequest } from "../../apps/api/src/http/controllers/workspace-api";
import { createInMemoryWorkspaceStore } from "@procli/persistence/workspace/workspace-store";
import type { WorkspaceInput, RawConnection } from "@procli/analysis/workspace";
import { scan, prov, node } from "../workspace/fixtures";

type TestServer = {
  url: string;
  close: () => Promise<void>;
};

function buildInput(): WorkspaceInput {
  const page = node({ type: "page", label: "Login", provenance: prov("app/login/page.tsx", 1, 20) });
  const route = node({
    type: "api-route",
    label: "POST /api/login",
    provenance: prov("app/login/api/route.ts", 1, 30),
    meta: { method: "POST", routePattern: "/api/login" },
  });
  const connection: RawConnection = {
    edge: { from: page.id, to: route.id, type: "calls", provenance: prov("app/login/page.tsx", 8, 9) },
    candidate: { callerExists: true, routeExists: true, callerMethod: "POST", routeMethods: ["POST"] },
  };
  return {
    scan: scan(),
    nodes: [page, route],
    edges: [],
    connections: [connection],
    requirements: [{ id: "r1", capability: "Login", anchors: ["login"] }],
  };
}

async function startManifestServer(): Promise<TestServer> {
  const store = createInMemoryWorkspaceStore();
  const server = createServer((request, response) => {
    void handleManifestRequest({ request, response, store });
  });

  await new Promise<void>((resolve) => {
    server.listen(0, "127.0.0.1", resolve);
  });

  const address = server.address();
  if (!address || typeof address === "string") {
    throw new Error("Could not start test server.");
  }

  return {
    url: `http://127.0.0.1:${address.port}/v1/manifest`,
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
  delete process.env.PROCLI_MANIFEST_ENGINEERING_SECRET;
  delete process.env.PROCLI_MANIFEST_CLIENT_SECRET;
  delete process.env.PROCLI_DASHBOARD_SECRET;
});

describe("manifest API authorization", () => {
  it("rejects manifest requests without an authenticated role", async () => {
    const server = await startManifestServer();
    try {
      const response = await fetch(`${server.url}/scan`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(buildInput()),
      });

      expect(response.status).toBe(401);
    } finally {
      await server.close();
    }
  });

  it("binds engineering and client roles to separate secrets", async () => {
    process.env.PROCLI_MANIFEST_ENGINEERING_SECRET = "engineering-secret";
    process.env.PROCLI_MANIFEST_CLIENT_SECRET = "client-secret";

    const server = await startManifestServer();
    try {
      const created = await fetch(`${server.url}/scan`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-procli-role": "engineering",
          "x-procli-manifest-engineering-secret": "engineering-secret",
        },
        body: JSON.stringify(buildInput()),
      });
      expect(created.status).toBe(201);

      const graphAsClient = await fetch(`${server.url}/scan/scan-1/graph`, {
        headers: {
          "x-procli-role": "client",
          "x-procli-manifest-client-secret": "client-secret",
        },
      });
      expect(graphAsClient.status).toBe(403);

      const clientMap = await fetch(`${server.url}/scan/scan-1/client-map`, {
        headers: {
          "x-procli-role": "client",
          "x-procli-manifest-client-secret": "client-secret",
        },
      });
      const body = await clientMap.json();
      const serialized = JSON.stringify(body);

      expect(clientMap.status).toBe(200);
      expect(serialized).not.toContain("provenance");
      expect(serialized).not.toContain("app/login/page.tsx");
    } finally {
      await server.close();
    }
  });
});
