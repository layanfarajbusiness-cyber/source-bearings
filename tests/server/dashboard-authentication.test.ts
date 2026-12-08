import { createSign, generateKeyPairSync } from 'node:crypto';
import { describe, expect, test } from 'vitest';

import { authenticateDashboardRequest, DashboardAuthError } from '../../apps/api/src/auth/authenticate-dashboard';
import type { ApiRuntimeConfig } from '../../apps/api/src/bootstrap/env/runtime';
import type { SaasActor, SaasStore } from '@procli/persistence/saas/saas-store';

const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const jwtKey = publicKey.export({ type: 'spki', format: 'pem' }).toString();
const origin = 'https://app.example.test';

function token(claims: Record<string, unknown>): string {
  const now = Math.floor(Date.now() / 1000);
  const encode = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url');
  const unsigned = `${encode({ alg: 'RS256', typ: 'JWT', kid: 'test' })}.${encode({ iss: 'https://procli-test.clerk.accounts.dev', sub: 'user_1', sid: 'sess_1', azp: origin, iat: now, nbf: now - 1, exp: now + 60, ...claims })}`;
  const signature = createSign('RSA-SHA256').update(unsigned).sign(privateKey).toString('base64url');
  return `${unsigned}.${signature}`;
}

const config = { clerkSecretKey: 'sk_test_unused', clerkJwtKey: jwtKey, clerkAuthorizedParties: [origin] } as ApiRuntimeConfig;
const request = (authorization?: string) => ({ headers: authorization ? { authorization } : {} }) as never;

describe('dashboard Clerk authentication', () => {
  test('returns 401 for missing and expired sessions', async () => {
    const store = { resolveClerkActor: async () => null } as unknown as SaasStore;
    await expect(authenticateDashboardRequest({ request: request(), store, config })).rejects.toMatchObject({ status: 401 });
    await expect(authenticateDashboardRequest({ request: request(`Bearer ${token({ exp: 1 })}`), store, config })).rejects.toMatchObject({ status: 401 });
  });

  test('returns 403 for a verified organization identity without stored membership', async () => {
    const store = { resolveClerkActor: async () => null } as unknown as SaasStore;
    await expect(authenticateDashboardRequest({ request: request(`Bearer ${token({ org_id: 'org_1' })}`), store, config })).rejects.toEqual(expect.objectContaining<Partial<DashboardAuthError>>({ status: 403, code: 'ORGANIZATION_MEMBERSHIP_REQUIRED' }));
  });

  test('returns only the stored actor, never role or tenant claims', async () => {
    const stored = { clerkUserId: 'user_1', clerkOrganizationId: 'org_1', procliUserId: 'internal-user', userId: 'collab-user', tenantId: 'tenant-stored', tenantName: 'Stored', workspaceType: 'organization', role: 'TENANT_ADMIN' } satisfies SaasActor;
    const store = { resolveClerkActor: async () => stored } as unknown as SaasStore;
    const actor = await authenticateDashboardRequest({ request: request(`Bearer ${token({ org_id: 'org_1', tenant_id: 'tenant-attacker', role: 'owner' })}`), store, config });
    expect(actor).toBe(stored); expect(actor.tenantId).toBe('tenant-stored'); expect(actor.role).toBe('TENANT_ADMIN');
  });
});
