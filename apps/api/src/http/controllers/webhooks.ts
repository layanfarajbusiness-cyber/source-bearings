import { createHmac, timingSafeEqual } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { Webhook } from 'svix';

import type { SaasStore } from '@procli/persistence/saas/saas-store';
import { PayloadTooLargeError, readRequestBodyWithLimit } from '../read-body-with-limit';

function header(request: IncomingMessage, name: string): string | null {
  const value = request.headers[name];
  return Array.isArray(value) ? value[0] ?? null : value ?? null;
}

function send(response: ServerResponse, status: number, body: unknown): void {
  const payload = JSON.stringify(body);
  response.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'content-length': Buffer.byteLength(payload),
    'cache-control': 'no-store',
  });
  response.end(payload);
}

function object(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

function string(value: unknown): string {
  return typeof value === 'string' ? value : value === undefined || value === null ? '' : String(value);
}

function clerkEmail(data: Record<string, unknown>): { email: string; verified: boolean } | null {
  const primaryId = string(data.primary_email_address_id);
  const addresses = Array.isArray(data.email_addresses) ? data.email_addresses.map(object) : [];
  const primary = addresses.find((candidate) => string(candidate.id) === primaryId) ?? addresses[0];
  if (!primary) return null;
  const verification = object(primary.verification);
  return {
    email: string(primary.email_address).trim().toLowerCase(),
    verified: string(verification.status) === 'verified',
  };
}

async function processClerkEvent(store: SaasStore, event: Record<string, unknown>): Promise<void> {
  const type = string(event.type);
  const data = object(event.data);

  if (type === 'user.created' || type === 'user.updated') {
    if (data.banned === true || data.locked === true) {
      await store.deactivateClerkUser(string(data.id), false);
      return;
    }
    const email = clerkEmail(data);
    if (!email?.email || !email.verified) throw new Error('Clerk user has no verified primary email.');
    await store.provisionClerkUser({
      clerkUserId: string(data.id),
      email: email.email,
      displayName: [string(data.first_name), string(data.last_name)].filter(Boolean).join(' ') || email.email.split('@')[0] || 'Procli user',
      emailVerified: true,
    });
    return;
  }

  if (type === 'user.deleted') {
    await store.deactivateClerkUser(string(data.id), true);
    return;
  }

  if (type === 'organization.created' || type === 'organization.updated' || type === 'organization.deleted') {
    await store.syncClerkOrganization({
      clerkOrganizationId: string(data.id),
      name: string(data.name) || 'Clerk organization',
      slug: string(data.slug),
      deleted: type === 'organization.deleted',
    });
    return;
  }

  if (type.startsWith('organizationMembership.')) {
    const organization = object(data.organization);
    const publicUserData = object(data.public_user_data);
    await store.syncClerkMembership({
      clerkOrganizationId: string(organization.id),
      clerkUserId: string(publicUserData.user_id),
      role: string(data.role),
      status: type === 'organizationMembership.deleted' ? 'removed' : 'active',
    });
  }
}

export async function handleClerkWebhook(input: {
  request: IncomingMessage;
  response: ServerResponse;
  store: SaasStore;
  signingSecret: string;
}): Promise<void> {
  const { request, response, store } = input;
  if (request.method !== 'POST') return send(response, 405, { error: 'method_not_allowed' });

  let rawBody = '';
  let deliveryId = '';
  let recorded = false;
  try {
    rawBody = await readRequestBodyWithLimit(request);
    deliveryId = header(request, 'svix-id') ?? '';
    const timestamp = header(request, 'svix-timestamp') ?? '';
    const signature = header(request, 'svix-signature') ?? '';
    if (!deliveryId || !timestamp || !signature) throw new Error('missing Clerk webhook headers');
    const event = new Webhook(input.signingSecret).verify(rawBody, {
      'svix-id': deliveryId,
      'svix-timestamp': timestamp,
      'svix-signature': signature,
    }) as Record<string, unknown>;
    const eventType = string(event.type);
    if (!(await store.recordWebhookDelivery({ provider: 'clerk', deliveryId, eventType, rawBody }))) {
      return send(response, 200, { received: true, duplicate: true });
    }
    recorded = true;
    await processClerkEvent(store, event);
    await store.markWebhookProcessed('clerk', deliveryId);
    send(response, 200, { received: true });
  } catch (error) {
    if (recorded) await store.releaseWebhookDelivery('clerk', deliveryId).catch(() => undefined);
    send(response, error instanceof PayloadTooLargeError ? 413 : 400, { error: 'invalid_webhook' });
  }
}

function verifyGitHubSignature(rawBody: string, received: string | null, secret: string): boolean {
  if (!received?.startsWith('sha256=')) return false;
  const expected = `sha256=${createHmac('sha256', secret).update(rawBody, 'utf8').digest('hex')}`;
  const left = Buffer.from(received);
  const right = Buffer.from(expected);
  return left.length === right.length && timingSafeEqual(left, right);
}

function repositories(value: unknown): Array<{ id: string; fullName: string }> {
  if (!Array.isArray(value)) return [];
  return value.map(object).map((row) => ({ id: string(row.id), fullName: string(row.full_name) }))
    .filter((row) => row.id && row.fullName);
}

export async function handleGitHubWebhook(input: {
  request: IncomingMessage;
  response: ServerResponse;
  store: SaasStore;
  signingSecret: string;
}): Promise<void> {
  const { request, response, store } = input;
  if (request.method !== 'POST') return send(response, 405, { error: 'method_not_allowed' });

  let deliveryId = '';
  let recorded = false;
  try {
    const rawBody = await readRequestBodyWithLimit(request);
    if (!verifyGitHubSignature(rawBody, header(request, 'x-hub-signature-256'), input.signingSecret)) {
      return send(response, 401, { error: 'invalid_signature' });
    }
    deliveryId = header(request, 'x-github-delivery') ?? '';
    const eventType = header(request, 'x-github-event') ?? '';
    if (!deliveryId || !eventType) return send(response, 400, { error: 'missing_delivery_metadata' });
    if (!(await store.recordWebhookDelivery({ provider: 'github', deliveryId, eventType, rawBody }))) {
      return send(response, 200, { received: true, duplicate: true });
    }
    recorded = true;

    const payload = object(JSON.parse(rawBody));
    const installation = object(payload.installation);
    const installationId = string(installation.id);
    const tenantId = installationId ? await store.tenantForGitHubInstallation(installationId) : null;
    if (tenantId && eventType === 'installation') {
      const action = string(payload.action);
      if (action === 'deleted' || action === 'suspend' || action === 'unsuspend') {
        await store.updateGitHubInstallation({
          tenantId,
          installationId,
          status: action === 'deleted' ? 'deleted' : action === 'suspend' ? 'suspended' : 'active',
        });
      }
    }
    if (tenantId && eventType === 'installation_repositories') {
      const action = string(payload.action);
      if (action === 'added' || action === 'removed') {
        await store.syncGitHubRepositories({
          tenantId,
          installationId,
          action,
          repositories: repositories(action === 'added' ? payload.repositories_added : payload.repositories_removed),
        });
      }
    }
    await store.markWebhookProcessed('github', deliveryId);
    send(response, 200, { received: true });
  } catch (error) {
    if (recorded) await store.releaseWebhookDelivery('github', deliveryId).catch(() => undefined);
    send(response, error instanceof PayloadTooLargeError ? 413 : 400, { error: 'invalid_webhook' });
  }
}
