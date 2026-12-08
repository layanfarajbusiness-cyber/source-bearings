import { describe, expect, test } from "vitest";

import { RepositoryConnectionError } from "@procli/application/repositories/repository-ports";
import {
  routeRepositories,
  type RepositoriesRouterDeps,
} from "@procli/application/repositories/repositories-router";

import { actor } from "./fixtures";

/**
 * The router is pure, so these assert the contract the HTTP adapter depends on:
 * which method and path reach which use case, and which status a named failure
 * is answered with.
 */
function deps(overrides: Partial<Record<string, unknown>> = {}): RepositoriesRouterDeps {
  return {
    connections: {
      readOverview: async () => ({ status: "CONNECTED" }),
      linkInstallation: async (_actor: unknown, id: string) => ({ installationId: id }),
      connectRepository: async (_actor: unknown, request: unknown) => request,
      disconnectRepository: async () => undefined,
      ...overrides,
    },
    runs: {
      startRun: async (input: unknown) => ({ state: "QUEUED", input }),
      find: (runId: string) => (runId === "run-known" ? { runId, state: "COMPLETED" } : null),
      ...(overrides.runs as object),
    },
  } as unknown as RepositoriesRouterDeps;
}

function request(overrides: Partial<Parameters<typeof routeRepositories>[0]> = {}) {
  return {
    method: "GET",
    segments: [] as string[],
    body: null,
    actor: actor(),
    ...overrides,
  };
}

describe("repositories router", () => {
  test("GET / returns the overview", async () => {
    const response = await routeRepositories(request(), deps());

    expect(response.status).toBe(200);
    expect(response.body).toMatchObject({ status: "CONNECTED" });
  });

  test("GET /connected returns the stored connections without reading the provider", async () => {
    const response = await routeRepositories(
      request({ segments: ["connected"] }),
      deps({
        readOverview: async () => {
          throw new Error("the provider-backed overview must not be read");
        },
        readConnected: async () => [{ repositoryId: "repo-1", projectId: "prj-1" }],
      }),
    );

    expect(response.status).toBe(200);
    expect(response.body).toEqual({ connected: [{ repositoryId: "repo-1", projectId: "prj-1" }] });
  });

  test("an installation id that did not come from GitHub is refused before any provider call", async () => {
    const response = await routeRepositories(
      request({
        method: "POST",
        segments: ["installations"],
        body: { installationId: "../../etc/passwd" },
      }),
      deps({
        linkInstallation: async () => {
          throw new Error("the provider must not be reached");
        },
      }),
    );

    expect(response.status).toBe(409);
    expect(response.body).toMatchObject({
      error: { code: "INSTALL_HANDSHAKE_INVALID" },
    });
  });

  test("connecting without a repository name is a stated refusal, not a crash", async () => {
    const response = await routeRepositories(
      request({ method: "POST", segments: [], body: { installationId: "42" } }),
      deps(),
    );

    expect(response.status).toBe(500);
    expect(response.body).toMatchObject({ error: { code: "CONNECTION_FAILED" } });
  });

  test("POST /:repositoryId/runs starts a run and answers 202", async () => {
    const response = await routeRepositories(
      request({ method: "POST", segments: ["repository-1", "runs"], body: { branch: "release" } }),
      deps(),
    );

    expect(response.status).toBe(202);
    expect(response.body).toMatchObject({
      input: { repositoryId: "repository-1", branch: "release" },
    });
  });

  test("a run id is never read as a repository id", async () => {
    const known = await routeRepositories(
      request({ method: "GET", segments: ["runs", "run-known"] }),
      deps(),
    );
    const unknown = await routeRepositories(
      request({ method: "GET", segments: ["runs", "run-missing"] }),
      deps(),
    );

    expect(known.status).toBe(200);
    expect(unknown.status).toBe(404);
  });

  test("DELETE /:repositoryId disconnects and returns no content", async () => {
    const response = await routeRepositories(
      request({ method: "DELETE", segments: ["repository-1"] }),
      deps(),
    );

    expect(response.status).toBe(204);
    expect(response.body).toBeNull();
  });

  test.each([
    ["PROVIDER_RATE_LIMITED", 429],
    ["PROVIDER_UNREACHABLE", 503],
    ["PROVIDER_CREDENTIALS_INVALID", 500],
    ["ACTOR_NOT_PROVISIONED", 403],
    ["REPOSITORY_MISSING_ON_PROVIDER", 404],
    ["INSTALLATION_OWNED_BY_ANOTHER_TENANT", 409],
  ] as const)("%s is answered with %i", async (code, status) => {
    const response = await routeRepositories(
      request(),
      deps({
        readOverview: async () => {
          throw new RepositoryConnectionError({ code, message: "no", retryable: false });
        },
      }),
    );

    expect(response.status).toBe(status);
    expect(response.body).toMatchObject({ error: { code, correlationId: "correlation-test" } });
  });

  test("an unexpected throw becomes a named failure that admits the cause is unknown", async () => {
    const response = await routeRepositories(
      request(),
      deps({
        readOverview: async () => {
          throw new TypeError("cannot read properties of undefined");
        },
      }),
    );

    expect(response.status).toBe(500);
    expect(response.body).toMatchObject({ error: { code: "CONNECTION_FAILED", retryable: true } });
    // The internal message never travels to the caller.
    expect(JSON.stringify(response.body)).not.toContain("undefined");
  });
});
