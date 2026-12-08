import type { IncomingMessage, ServerResponse } from 'node:http';

import type { RepositoryConnectionService } from '@procli/application/repositories/repository-connection-service';
import { resolveProductEntitlements } from '@procli/application/entitlements/resolve-entitlements';
import type { SaasActor, SaasStore } from '@procli/persistence/saas/saas-store';
import { gitHubAppInstallUrl } from '@procli/github';
import { createCorrelationId } from '@procli/shared/scan-errors';

import { PayloadTooLargeError, readRequestBodyWithLimit } from '../read-body-with-limit';

function send(response: ServerResponse, status: number, body: unknown, correlationId: string): void {
  const payload = JSON.stringify(body);
  response.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'content-length': Buffer.byteLength(payload),
    'cache-control': 'no-store',
    'x-correlation-id': correlationId,
  });
  response.end(payload);
}

async function body(request: IncomingMessage): Promise<Record<string, unknown>> {
  const raw = await readRequestBodyWithLimit(request);
  if (!raw.trim()) return {};
  const parsed: unknown = JSON.parse(raw);
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('JSON object required.');
  return parsed as Record<string, unknown>;
}

function value(input: Record<string, unknown>, name: string): string | null {
  const candidate = input[name];
  return typeof candidate === 'string' && candidate.trim() ? candidate.trim() : null;
}

function publicActor(actor: SaasActor): Record<string, unknown> {
  return {
    tenantId: actor.tenantId,
    tenantName: actor.tenantName,
    workspaceType: actor.workspaceType,
    role: actor.role,
    clerkOrganizationId: actor.clerkOrganizationId,
  };
}

export async function handleSaasRequest(input: {
  request: IncomingMessage;
  response: ServerResponse;
  actor: SaasActor;
  store: SaasStore;
  keyPepper: string;
  dailyLimit: number;
  monthlyLimit: number;
  repositories: RepositoryConnectionService;
}): Promise<boolean> {
  const { request, response, actor, store } = input;
  const path = request.url?.split('?')[0] ?? '';
  const correlationId = createCorrelationId('saas');

  try {
    if (path === '/v1/session' && request.method === 'GET') {
      send(response, 200, {
        actor: publicActor(actor),
        workspaces: await store.listWorkspaces(actor.clerkUserId),
        entitlements: resolveProductEntitlements({ dailyLimit: input.dailyLimit, monthlyLimit: input.monthlyLimit }),
      }, correlationId);
      return true;
    }

    if (path === '/v1/api-keys' && request.method === 'GET') {
      send(response, 200, { keys: await store.listApiKeys(actor) }, correlationId);
      return true;
    }

    if (path === '/v1/api-keys' && request.method === 'POST') {
      const parsed = await body(request);
      const created = await store.createApiKey(actor, value(parsed, 'name') ?? 'CLI key', input.keyPepper);
      send(response, 201, { key: created, displayOnce: true }, correlationId);
      return true;
    }

    const keyMatch = /^\/v1\/api-keys\/([^/]+)(?:\/(rotate))?$/.exec(path);
    if (keyMatch && request.method === 'POST' && keyMatch[2] === 'rotate') {
      const rotated = await store.rotateApiKey(actor, decodeURIComponent(keyMatch[1] ?? ''), input.keyPepper);
      if (!rotated) send(response, 404, { error: { code: 'RESOURCE_NOT_FOUND', message: 'API key not found.', correlationId } }, correlationId);
      else send(response, 201, { key: rotated, displayOnce: true }, correlationId);
      return true;
    }
    if (keyMatch && request.method === 'DELETE' && !keyMatch[2]) {
      const revoked = await store.revokeApiKey(actor, decodeURIComponent(keyMatch[1] ?? ''));
      send(response, revoked ? 204 : 404, revoked ? null : { error: { code: 'RESOURCE_NOT_FOUND', message: 'API key not found.', correlationId } }, correlationId);
      return true;
    }

    if (path === '/v1/github/install-state' && request.method === 'POST') {
      const installUrl = gitHubAppInstallUrl();
      if (!installUrl) {
        send(response, 503, { error: { code: 'PROVIDER_NOT_CONFIGURED', message: 'GitHub App is not configured.', correlationId } }, correlationId);
        return true;
      }
      const state = await store.createInstallState(actor);
      const target = new URL(installUrl);
      target.searchParams.set('state', state);
      send(response, 201, { installUrl: target.toString(), expiresInSeconds: 900 }, correlationId);
      return true;
    }

    if (path === '/v1/github/callback' && request.method === 'POST') {
      const parsed = await body(request);
      const state = value(parsed, 'state');
      const installationId = value(parsed, 'installationId');
      if (!state || !installationId || !/^\d+$/.test(installationId) || !(await store.redeemInstallState(actor, state))) {
        send(response, 409, { error: { code: 'INSTALL_HANDSHAKE_INVALID', message: 'The GitHub installation handshake is invalid or expired.', correlationId } }, correlationId);
        return true;
      }
      const installation = await input.repositories.linkInstallation({
        tenantId: actor.tenantId,
        userId: actor.userId,
        correlationId,
      }, installationId);
      send(response, 201, installation, correlationId);
      return true;
    }
  } catch (error) {
    if (error instanceof PayloadTooLargeError) {
      send(response, 413, { error: { code: 'PAYLOAD_TOO_LARGE', message: error.message, correlationId } }, correlationId);
      return true;
    }
    if (error instanceof SyntaxError) {
      send(response, 400, { error: { code: 'INVALID_JSON', message: 'Invalid JSON request body.', correlationId } }, correlationId);
      return true;
    }
    const message = error instanceof Error ? error.message : '';
    const conflict = /unique|duplicate|already exists/i.test(message);
    send(response, conflict ? 409 : 500, {
      error: {
        code: conflict ? 'CONFLICT' : 'INTERNAL_ERROR',
        message: conflict ? 'A resource with that name already exists.' : 'The request could not be completed.',
        correlationId,
      },
    }, correlationId);
    return true;
  }

  return false;
}
