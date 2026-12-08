/**
 * HTTP adapter for the manifest API. Parses the request, resolves the caller's
 * role, and delegates to the pure `routeManifest`. Kept thin so all routing
 * logic stays testable without a live socket.
 *
 * Role note: `x-procli-role` selects the requested manifest role, but the HTTP
 * boundary only honors it when the matching server-side role secret is present.
 * The redaction guarantee does not depend on role selection: `/client-map` only
 * ever serializes the redacted projection.
 */
import type { IncomingHttpHeaders, IncomingMessage, ServerResponse } from "node:http";
import { timingSafeEqual } from "node:crypto";
import { readRequestBodyWithLimit, PayloadTooLargeError } from "../read-body-with-limit";
import {
  routeManifest,
  type WorkspaceRole,
  type RouterRequest,
} from "@procli/application/workspace/workspace-router";
import { bindWorkspaceStore, type WorkspaceStore } from "@procli/persistence/workspace/workspace-store";

const MANIFEST_PREFIX = "/v1/manifest";

class WorkspaceAuthError extends Error {
  readonly status: number;

  constructor(message: string, status: number) {
    super(message);
    this.name = "WorkspaceAuthError";
    this.status = status;
  }
}

function readHeader(headers: IncomingHttpHeaders, name: string): string | undefined {
  const value = headers[name];
  return Array.isArray(value) ? value[0] : value;
}

function roleSecret(role: WorkspaceRole): string | undefined {
  if (role === "engineering") {
    return process.env.PROCLI_MANIFEST_ENGINEERING_SECRET ?? process.env.PROCLI_DASHBOARD_SECRET;
  }
  return process.env.PROCLI_MANIFEST_CLIENT_SECRET;
}

function roleSecretHeader(headers: IncomingHttpHeaders, role: WorkspaceRole): string | undefined {
  if (role === "engineering") {
    return (
      readHeader(headers, "x-procli-manifest-engineering-secret") ??
      readHeader(headers, "x-procli-dashboard-secret")
    );
  }
  return readHeader(headers, "x-procli-manifest-client-secret");
}

function secretsEqual(received: string, expected: string): boolean {
  const receivedBuffer = Buffer.from(received);
  const expectedBuffer = Buffer.from(expected);
  return (
    receivedBuffer.length === expectedBuffer.length &&
    timingSafeEqual(receivedBuffer, expectedBuffer)
  );
}

export function resolveManifestRole(headers: IncomingHttpHeaders): WorkspaceRole {
  const requested = readHeader(headers, "x-procli-role");
  const role: WorkspaceRole | undefined =
    requested === "engineering" || requested === "client" ? requested : undefined;

  if (!role) {
    throw new WorkspaceAuthError("Missing manifest role.", 401);
  }

  const expected = roleSecret(role);
  if (!expected || expected.trim().length === 0) {
    throw new WorkspaceAuthError(`Manifest ${role} secret is not configured.`, 500);
  }

  const received = roleSecretHeader(headers, role);
  if (!received || !secretsEqual(received, expected)) {
    throw new WorkspaceAuthError("Unauthorized manifest request.", 401);
  }

  return role;
}

function parseQuery(url: string): Record<string, string> {
  const queryIndex = url.indexOf("?");
  if (queryIndex === -1) {
    return {};
  }
  const params = new URLSearchParams(url.slice(queryIndex + 1));
  const out: Record<string, string> = {};
  for (const [key, value] of params) {
    out[key] = value;
  }
  return out;
}

function sendJson(response: ServerResponse, status: number, body: unknown): void {
  response.statusCode = status;
  response.setHeader("content-type", "application/json; charset=utf-8");
  response.end(JSON.stringify(body, null, 2));
}

export function isManifestPath(pathOnly: string | undefined): boolean {
  return !!pathOnly && (pathOnly === MANIFEST_PREFIX || pathOnly.startsWith(`${MANIFEST_PREFIX}/`));
}

export async function handleManifestRequest(input: {
  request: IncomingMessage;
  response: ServerResponse;
  store: WorkspaceStore;
  /** Set only by the central Clerk boundary after stored membership resolution. */
  trustedRole?: WorkspaceRole;
}): Promise<void> {
  const { request, response, store } = input;
  const url = request.url ?? "";
  const pathOnly = url.split("?")[0];
  const segments = pathOnly
    .slice(MANIFEST_PREFIX.length)
    .split("/")
    .filter((segment) => segment.length > 0);
  let role: WorkspaceRole;

  try {
    role = input.trustedRole ?? resolveManifestRole(request.headers);
  } catch (thrown) {
    if (thrown instanceof WorkspaceAuthError) {
      sendJson(response, thrown.status, { error: { message: thrown.message, status: thrown.status } });
      return;
    }
    throw thrown;
  }

  let body: unknown = undefined;
  if (request.method === "POST") {
    try {
      const raw = await readRequestBodyWithLimit(request);
      body = raw.length > 0 ? JSON.parse(raw) : {};
    } catch (thrown) {
      if (thrown instanceof PayloadTooLargeError) {
        sendJson(response, 413, { error: { message: "Payload too large.", status: 413 } });
        return;
      }
      sendJson(response, 400, { error: { message: "Invalid JSON body.", status: 400 } });
      return;
    }
  }

  const routerRequest: RouterRequest = {
    method: request.method ?? "GET",
    segments,
    query: parseQuery(url),
    body,
    role,
  };

  try {
    const tenantId = readHeader(request.headers, 'x-procli-tenant');
    const userId = readHeader(request.headers, 'x-procli-user');
    const scopedStore = input.trustedRole && tenantId
      ? bindWorkspaceStore(store, { tenantId, userId: userId ?? null })
      : store;
    const result = await routeManifest(routerRequest, scopedStore);
    sendJson(response, result.status, result.body);
  } catch (thrown) {
    const message = thrown instanceof Error ? thrown.message : String(thrown);
    sendJson(response, 500, { error: { message, status: 500 } });
  }
}
