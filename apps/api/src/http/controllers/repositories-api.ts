/**
 * The node:http adapter for repository connection.
 *
 * Parse, resolve the caller, call the pure router, write the response.
 *
 * Identity is tenant-scoped here rather than project-scoped, which is the one
 * real difference from the workspace read controllers: connecting a repository
 * is what creates a project, so there is no project membership to resolve
 * against yet. The tenant and user still come from the credential the edge
 * resolved — never from a header a caller can choose for themselves — and the
 * service refuses to write anything for a caller with no active membership.
 */
import type { IncomingMessage, ServerResponse } from "node:http";

import { createCorrelationId } from "@procli/shared/scan-errors";
import {
  routeRepositories,
  type RepositoriesRouterDeps,
} from "@procli/application/repositories/repositories-router";

import { readRequestBodyWithLimit } from "../read-body-with-limit";

/** `/api/repositories` and everything under it. */
const PATH_PATTERN = /^\/api\/repositories(?:\/(.*))?$/;

export function isRepositoriesPath(path: string | undefined): boolean {
  return typeof path === "string" && PATH_PATTERN.test(path);
}

function sendJson(response: ServerResponse, status: number, body: unknown): void {
  if (status === 204 || body === null) {
    response.writeHead(status);
    response.end();
    return;
  }

  const payload = JSON.stringify(body);
  response.writeHead(status, {
    "Content-Type": "application/json",
    "Content-Length": Buffer.byteLength(payload),
    // A connection list is per-caller and changes the moment they act on it.
    "Cache-Control": "no-store",
  });
  response.end(payload);
}

function headerValue(request: IncomingMessage, name: string): string | null {
  const raw = request.headers[name];
  if (Array.isArray(raw)) return raw[0] ?? null;
  return typeof raw === "string" && raw.length > 0 ? raw : null;
}

export interface HandleRepositoriesRequestInput {
  readonly request: IncomingMessage;
  readonly response: ServerResponse;
  readonly deps: RepositoriesRouterDeps;
}

export async function handleRepositoriesRequest(
  input: HandleRepositoriesRequestInput,
): Promise<void> {
  const { request, response, deps } = input;
  const correlationId = createCorrelationId("repositories");

  try {
    const [pathOnly] = (request.url ?? "").split("?");
    const match = PATH_PATTERN.exec(pathOnly ?? "");

    if (!match) {
      sendJson(response, 404, notFoundBody(correlationId));
      return;
    }

    const tenantId = headerValue(request, "x-procli-tenant");
    const userId = headerValue(request, "x-procli-user");

    // No identity gets the same answer as a route that does not exist, so the
    // API cannot be used to find out whether a workspace has repositories.
    if (!tenantId || !userId) {
      sendJson(response, 404, notFoundBody(correlationId));
      return;
    }

    const body =
      request.method === "GET" || request.method === "HEAD" || request.method === "DELETE"
        ? null
        : JSON.parse((await readRequestBodyWithLimit(request)) || "null");

    const result = await routeRepositories(
      {
        method: request.method ?? "GET",
        segments: (match[1] ?? "").split("/").filter(Boolean),
        body,
        actor: { tenantId, userId, correlationId },
      },
      deps,
    );

    sendJson(response, result.status, result.body);
  } catch (error) {
    console.error(JSON.stringify({
      level: "error",
      service: "procli-api",
      event: "repository_request_failed",
      correlationId,
      errorType: error instanceof Error ? error.name : "UnknownError",
    }));

    sendJson(response, 500, {
      error: {
        code: "INTERNAL_ERROR",
        message: "Something went wrong handling this request.",
        retryable: true,
        correlationId,
      },
    });
  }
}

function notFoundBody(correlationId: string): unknown {
  return {
    error: {
      code: "RESOURCE_NOT_FOUND",
      message: "The requested item does not exist or is not available to you.",
      retryable: false,
      correlationId,
    },
  };
}
