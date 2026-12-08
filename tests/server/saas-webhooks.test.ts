import { createHmac } from 'node:crypto';
import { PassThrough } from 'node:stream';
import { describe, expect, test } from 'vitest';

import type { SaasStore } from '@procli/persistence/saas/saas-store';
import { handleClerkWebhook, handleGitHubWebhook } from '../../apps/api/src/http/controllers/webhooks';

function request(body: string, headers: Record<string, string>): PassThrough & { method: string; headers: Record<string, string> } {
  const stream = new PassThrough() as PassThrough & { method: string; headers: Record<string, string> };
  stream.method = 'POST'; stream.headers = headers; stream.end(body); return stream;
}

function response(): { status: number; body: string; writeHead(status: number): void; end(body: string): void } {
  return { status: 0, body: '', writeHead(status) { this.status = status; }, end(body) { this.body = body; } };
}

function storeHarness() {
  const deliveries = new Set<string>();
  const calls: string[] = [];
  const store = {
    async recordWebhookDelivery(input: { provider: string; deliveryId: string }) { const key = `${input.provider}:${input.deliveryId}`; if (deliveries.has(key)) return false; deliveries.add(key); return true; },
    async markWebhookProcessed(provider: string, id: string) { calls.push(`processed:${provider}:${id}`); },
    async releaseWebhookDelivery(provider: string, id: string) { deliveries.delete(`${provider}:${id}`); },
    async provisionClerkUser() { calls.push('clerk-user'); return { procliUserId: 'p', userId: 'u', tenantId: 't' }; },
    async deactivateClerkUser() {}, async syncClerkOrganization() { return 't'; }, async syncClerkMembership() {},
    async tenantForGitHubInstallation() { return 'tenant-a'; },
    async updateGitHubInstallation(input: { status: string }) { calls.push(`github:${input.status}`); },
    async syncGitHubRepositories() {},
  } as unknown as SaasStore;
  return { store, calls };
}

describe('signed webhook boundary', () => {
  test('Clerk verifies the raw Svix signature and rejects a replay', async () => {
    process.env.PROCLI_MAX_PAYLOAD_MB = '1';
    const secret = `whsec_${Buffer.from('clerk-webhook-test-secret').toString('base64')}`;
    const body = JSON.stringify({ type: 'user.created', data: { id: 'user_1', primary_email_address_id: 'email_1', email_addresses: [{ id: 'email_1', email_address: 'verified@example.test', verification: { status: 'verified' } }] } });
    const id = 'msg_1'; const timestamp = Math.floor(Date.now() / 1000);
    const signature = `v1,${createHmac('sha256', Buffer.from(secret.slice('whsec_'.length), 'base64')).update(`${id}.${timestamp}.${body}`).digest('base64')}`;
    const headers = { 'svix-id': id, 'svix-timestamp': String(timestamp), 'svix-signature': signature };
    const harness = storeHarness();
    const first = response(); await handleClerkWebhook({ request: request(body, headers) as never, response: first as never, store: harness.store, signingSecret: secret });
    const forged = response(); await handleClerkWebhook({ request: request(body, { ...headers, 'svix-signature': 'v1,forged' }) as never, response: forged as never, store: harness.store, signingSecret: secret });
    const replay = response(); await handleClerkWebhook({ request: request(body, headers) as never, response: replay as never, store: harness.store, signingSecret: secret });
    expect(first.status).toBe(200); expect(forged.status).toBe(400); expect(replay.status).toBe(200); expect(replay.body).toContain('duplicate');
    expect(harness.calls.filter((call) => call === 'clerk-user')).toHaveLength(1);
  });

  test('GitHub requires SHA-256 HMAC and delivery-id idempotency', async () => {
    process.env.PROCLI_MAX_PAYLOAD_MB = '1';
    const secret = 'github-webhook-test-secret';
    const body = JSON.stringify({ action: 'suspend', installation: { id: 42 } });
    const headers = { 'x-github-event': 'installation', 'x-github-delivery': 'delivery-1', 'x-hub-signature-256': `sha256=${createHmac('sha256', secret).update(body).digest('hex')}` };
    const harness = storeHarness();
    const first = response(); await handleGitHubWebhook({ request: request(body, headers) as never, response: first as never, store: harness.store, signingSecret: secret });
    const replay = response(); await handleGitHubWebhook({ request: request(body, headers) as never, response: replay as never, store: harness.store, signingSecret: secret });
    const invalid = response(); await handleGitHubWebhook({ request: request(body, { ...headers, 'x-github-delivery': 'delivery-2', 'x-hub-signature-256': 'sha256=bad' }) as never, response: invalid as never, store: harness.store, signingSecret: secret });
    expect(first.status).toBe(200); expect(replay.body).toContain('duplicate'); expect(invalid.status).toBe(401);
    expect(harness.calls.filter((call) => call === 'github:suspended')).toHaveLength(1);
  });
});
