/**
 * The node:http adapter for the Builder Only surface.
 *
 * Deliberately a near-copy of the system controller's shape rather than a
 * shared abstraction over both: they resolve the same principal and speak the
 * same error envelope, but they are two products' surfaces, and the moment one
 * needs a rule the other must not have, a shared handler becomes the place
 * where that rule leaks across. Extracting the identical parts would save
 * about forty lines and cost the separation the whole design rests on.
 *
 * The role is resolved from membership on the server, and the projection
 * behind the router decides what that role may see. Nothing is filtered in the
 * browser.
 */
import type { IncomingMessage, ServerResponse } from 'node:http';

import { createCorrelationId } from '@procli/shared/scan-errors';
import { resolvePrincipal } from '@procli/authorization/principals/resolve-principal';
import type { CollaborationStore } from '@procli/persistence/collaboration/collaboration-store';
import {
  routeBuilderOnly,
  type BuilderOnlyRouterDeps,
} from '@procli/application/builder-only/builder-only-router';
import type { RoleProjection } from '@procli/domain/system-model';

const PATH_PATTERN = /^\/api\/projects\/([^/]+)\/builder-only(?:\/(.*))?$/;

export function isBuilderOnlyPath(path: string | undefined): boolean {
  return typeof path === 'string' && PATH_PATTERN.test(path);
}

function sendJson(response: ServerResponse, status: number, body: unknown): void {
  const payload = JSON.stringify(body);
  response.writeHead(status, {
    'Content-Type': 'application/json',
    'Content-Length': Buffer.byteLength(payload),
  });
  response.end(payload);
}

function parseQuery(url: string): Record<string, string> {
  const [, rawQuery] = url.split('?');
  const query: Record<string, string> = {};

  for (const [key, value] of new URLSearchParams(rawQuery ?? '')) {
    query[key] = value;
  }

  return query;
}

/**
 * The request body, for the one path that takes one.
 *
 * Bounded before it is parsed rather than after. An unbounded read here is an
 * unauthenticated way to fill the process's memory, and the body this surface
 * accepts is a status, a note and a reason — a few kilobytes at the outside.
 */
const MAX_BODY_BYTES = 16 * 1024;

async function readJsonBody(request: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = [];
  let size = 0;

  for await (const chunk of request) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as string);
    size += buffer.length;
    if (size > MAX_BODY_BYTES) throw Object.assign(new Error('Body too large'), { statusCode: 413 });
    chunks.push(buffer);
  }

  if (chunks.length === 0) return undefined;

  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8')) as unknown;
  } catch {
    // Undefined rather than a throw: the router rejects a missing body with a
    // message naming the field, which is more use than "invalid JSON".
    return undefined;
  }
}

function headerValue(request: IncomingMessage, name: string): string | null {
  const raw = request.headers[name];
  if (Array.isArray(raw)) return raw[0] ?? null;
  return typeof raw === 'string' && raw.length > 0 ? raw : null;
}

/** Unrecognised roles fall to `OBSERVER`: least privilege when unsure. */
function toRoleProjection(role: string): RoleProjection {
  switch (role) {
    case 'TENANT_OWNER':
    case 'TENANT_ADMIN':
    case 'BUILDER_LEAD':
    case 'BUILDER_ENGINEER':
      return 'BUILDER';
    case 'BUILDER_REVIEWER':
    case 'INDEPENDENT_REVIEWER':
      return 'REVIEWER';
    default:
      return 'OBSERVER';
  }
}

function notFoundBody(correlationId: string): unknown {
  return {
    error: {
      code: 'RESOURCE_NOT_FOUND',
      message: 'The requested item does not exist or is not available to you.',
      correlationId,
      retryable: false,
    },
  };
}

export interface HandleBuilderOnlyRequestInput {
  readonly request: IncomingMessage;
  readonly response: ServerResponse;
  readonly store: CollaborationStore;
  readonly deps: BuilderOnlyRouterDeps;
}

export async function handleBuilderOnlyRequest(
  input: HandleBuilderOnlyRequestInput,
): Promise<void> {
  const { request, response, store, deps } = input;
  const correlationId = createCorrelationId('builder-only');

  try {
    const url = request.url ?? '';
    const [pathOnly] = url.split('?');
    const match = PATH_PATTERN.exec(pathOnly ?? '');

    if (!match) {
      sendJson(response, 404, notFoundBody(correlationId));
      return;
    }

    const projectId = decodeURIComponent(match[1] ?? '');
    const segments = (match[2] ?? '').split('/').filter(Boolean);

    const tenantId = headerValue(request, 'x-procli-tenant');
    const userId = headerValue(request, 'x-procli-user');

    if (!tenantId || !userId || !projectId) {
      sendJson(response, 404, notFoundBody(correlationId));
      return;
    }

    const actor = await resolvePrincipal({
      store,
      tenantId,
      projectId,
      userId,
      correlationId,
    });

    const method = request.method ?? 'GET';

    const result = await routeBuilderOnly(
      {
        method,
        segments,
        query: parseQuery(url),
        // Read only where a body can mean something. Draining the stream on a
        // GET would be work done for every read of every Builder Only surface
        // to serve one path that writes.
        body: method === 'POST' ? await readJsonBody(request) : undefined,
        actor: {
          tenantId: actor.tenantId,
          projectId: actor.projectId,
          userId: actor.userId,
          role: toRoleProjection(actor.role),
          correlationId,
        },
      },
      deps,
    );

    sendJson(response, result.status, result.body);
  } catch (error) {
    const status = (error as { statusCode?: number }).statusCode ?? 500;
    sendJson(response, status, {
      error: {
        code: status === 500 ? 'INTERNAL_ERROR' : 'RESOURCE_NOT_FOUND',
        message:
          status === 500
            ? 'Something went wrong handling this request.'
            : 'The requested item does not exist or is not available to you.',
        correlationId,
        retryable: status >= 500,
      },
    });
  }
}
