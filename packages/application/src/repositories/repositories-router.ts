/**
 * The repository-connection router.
 *
 * Pure `(request) => response`, so every route below is testable without a
 * socket, a browser, or a GitHub account.
 *
 * Unlike the workspace read routes, these are tenant-scoped rather than
 * project-scoped: connecting a repository is what *creates* a project, so there
 * is no project to resolve a role against yet. Authorization is therefore the
 * tenant membership the caller's credential resolves to, checked by the service
 * before it writes anything.
 */
import type {
  ConnectInstallationRequest,
  ConnectRepositoryRequest,
  StartWorkspaceRunRequest,
} from "@procli/contracts";

import { RepositoryConnectionError, toRepositoryConnectionError } from "./repository-ports";
import type { RepositoryConnectionService } from "./repository-connection-service";
import type { RepositoryActor } from "./repository-ports";
import type { WorkspaceRunService } from "./workspace-run-service";

export interface RepositoriesRequest {
  readonly method: string;
  /** Segments after `/api/repositories`. */
  readonly segments: readonly string[];
  readonly body: unknown;
  readonly actor: RepositoryActor;
}

export interface RepositoriesResponse {
  readonly status: number;
  readonly body: unknown;
}

export interface RepositoriesRouterDeps {
  readonly connections: RepositoryConnectionService;
  readonly runs: WorkspaceRunService;
}

function readString(body: unknown, key: string): string | undefined {
  if (!body || typeof body !== "object") return undefined;
  const value = (body as Record<string, unknown>)[key];
  return typeof value === "string" && value.trim().length > 0 ? value.trim() : undefined;
}

function errorBody(error: RepositoryConnectionError, correlationId: string): unknown {
  return {
    error: {
      code: error.code,
      message: error.message,
      retryable: error.retryable,
      correlationId,
    },
  };
}

/**
 * Which HTTP status a named failure deserves.
 *
 * The mapping is by cause, not by convenience: a rate limit is 429 so a client
 * can back off on the status alone, a provider that is down is 503 because the
 * request was fine and the dependency was not, and a misconfigured deployment
 * is 500 because it is our fault and no retry by the caller will help.
 */
function statusFor(error: RepositoryConnectionError): number {
  switch (error.code) {
    case "PROVIDER_RATE_LIMITED":
      return 429;
    case "PROVIDER_TIMEOUT":
    case "PROVIDER_UNREACHABLE":
      return 503;
    case "PROVIDER_NOT_CONFIGURED":
    case "PROVIDER_CREDENTIALS_INVALID":
      return 500;
    case "ACTOR_NOT_PROVISIONED":
    case "PROVIDER_FORBIDDEN":
      return 403;
    case "INSTALLATION_MISSING_ON_PROVIDER":
    case "REPOSITORY_MISSING_ON_PROVIDER":
    case "REPOSITORY_NOT_CONNECTED":
    case "BRANCH_NOT_FOUND":
      return 404;
    // The request was valid and the repository is real; what failed is that
    // its content exceeds what this deployment reads, which is what 413 says.
    case "REPOSITORY_TOO_LARGE":
      return 413;
    case "INSTALLATION_OWNED_BY_ANOTHER_TENANT":
    case "INSTALLATION_NOT_LINKED":
    case "INSTALL_HANDSHAKE_INVALID":
      return 409;
    default:
      return 500;
  }
}

export async function routeRepositories(
  request: RepositoriesRequest,
  deps: RepositoriesRouterDeps,
): Promise<RepositoriesResponse> {
  const { actor } = request;

  try {
    const [first, second] = request.segments;

    if (!first) {
      if (request.method === "GET") {
        return { status: 200, body: await deps.connections.readOverview(actor) };
      }

      if (request.method === "POST") {
        const installationId = readString(request.body, "installationId");
        const fullName = readString(request.body, "fullName");

        if (!installationId || !fullName) {
          throw new RepositoryConnectionError({
            code: "CONNECTION_FAILED",
            message: "A repository connection needs both an installation and a repository name.",
            retryable: false,
          });
        }

        const connectRequest: ConnectRepositoryRequest = {
          provider: "github",
          installationId,
          fullName,
          branch: readString(request.body, "branch"),
          projectName: readString(request.body, "projectName"),
        };

        return {
          status: 201,
          body: await deps.connections.connectRepository(actor, connectRequest),
        };
      }

      return methodNotAllowed(actor.correlationId);
    }

    if (first === "installations" && request.method === "POST") {
      const installationId = readString(request.body, "installationId");

      if (!installationId || !/^\d+$/.test(installationId)) {
        // A non-numeric id never came from GitHub's redirect. Refusing it here
        // means a hand-edited link cannot reach the provider call at all.
        throw new RepositoryConnectionError({
          code: "INSTALL_HANDSHAKE_INVALID",
          message: "That GitHub installation reference is not valid. Start the connection again.",
          retryable: false,
        });
      }

      const installRequest: ConnectInstallationRequest = { provider: "github", installationId };

      return {
        status: 201,
        body: await deps.connections.linkInstallation(actor, installRequest.installationId),
      };
    }

    // `/connected` — this workspace's own connections, without asking the
    // provider anything. Read by every workspace page's shell, so it must not
    // fail or slow down when GitHub does.
    if (first === "connected" && !second && request.method === "GET") {
      return { status: 200, body: { connected: await deps.connections.readConnected(actor) } };
    }

    // `/runs/:runId` — polling one run. Placed before the repository routes so a
    // run id is never mistaken for a repository id.
    if (first === "runs" && request.method === "GET") {
      const run = second ? await deps.runs.find(second, actor) : null;

      if (!run) return notFound(actor.correlationId);

      return { status: 200, body: run };
    }

    const repositoryId = decodeURIComponent(first);

    if (!second && request.method === "DELETE") {
      await deps.connections.disconnectRepository(actor, repositoryId);
      return { status: 204, body: null };
    }

    if (second === "runs" && request.method === "POST") {
      const runRequest: StartWorkspaceRunRequest = { branch: readString(request.body, "branch") };

      return {
        status: 202,
        body: await deps.runs.startRun({
          actor,
          repositoryId,
          branch: runRequest.branch,
        }),
      };
    }

    return notFound(actor.correlationId);
  } catch (error) {
    const failure = toRepositoryConnectionError(error);
    return { status: statusFor(failure), body: errorBody(failure, actor.correlationId) };
  }
}

function notFound(correlationId: string): RepositoriesResponse {
  return {
    status: 404,
    body: {
      error: {
        code: "RESOURCE_NOT_FOUND",
        message: "The requested item does not exist or is not available to you.",
        retryable: false,
        correlationId,
      },
    },
  };
}

function methodNotAllowed(correlationId: string): RepositoriesResponse {
  return {
    status: 405,
    body: {
      error: {
        code: "METHOD_NOT_ALLOWED",
        message: "That method is not supported on this route.",
        retryable: false,
        correlationId,
      },
    },
  };
}
