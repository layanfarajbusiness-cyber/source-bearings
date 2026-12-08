import { describe, expect, test } from 'vitest';

import { hashApiKey } from '@procli/persistence/keys/api-key-hash';
import { createSaasStore, type SaasActor } from '@procli/persistence/saas/saas-store';
import { createFakePgPool, normalizeStatement } from './fake-pg-pool';

const actor = (tenantId: string, suffix: string): SaasActor => ({
  clerkUserId: `clerk-${suffix}`, clerkOrganizationId: null, procliUserId: `procli-${suffix}`,
  userId: `user-${suffix}`, tenantId, tenantName: tenantId, workspaceType: 'personal', role: 'OWNER',
});

describe('tenant-scoped API key lifecycle', () => {
  test('creates display-once material, rotates atomically, revokes, and rejects cross-tenant IDs', async () => {
    type Key = { id: string; tenant: string; user: string; name: string; hash: string; prefix: string; last4: string; status: string; created: string };
    const keys = new Map<string, Key>();
    const pool = createFakePgPool({ handler(sql, values) {
      const q = normalizeStatement(sql);
      if (q.startsWith('insert into procli_api_keys')) {
        keys.set(String(values[0]), { id: String(values[0]), tenant: String(values[1]), user: String(values[2]), name: String(values[3]), hash: String(values[4]), prefix: String(values[5]), last4: String(values[6]), status: 'active', created: String(values[7]) });
      }
      if (q.startsWith('select id, tenant_id') && q.includes('from procli_api_keys')) {
        return [...keys.values()].filter((key) => key.tenant === values[0] && key.user === values[1]).map((key) => ({ id: key.id, tenant_id: key.tenant, user_id: key.user, name: key.name, key_prefix: key.prefix, key_last4: key.last4, status: key.status, created_at: key.created }));
      }
      if (q.startsWith('select name from procli_api_keys')) {
        const key = keys.get(String(values[1]));
        return key && key.tenant === values[0] && key.user === values[2] && key.status === 'active' ? [{ name: key.name }] : [];
      }
      if (q.startsWith("update procli_api_keys set status = 'revoked'")) {
        const key = keys.get(String(values[1]));
        const allowed = key && key.tenant === values[0] && (values.length < 3 || key.user === values[2]) && key.status === 'active';
        if (allowed && key) { key.status = 'revoked'; return q.includes('returning id') ? [{ id: key.id }] : []; }
      }
      if (q.startsWith('select * from procli_authenticate_api_key')) {
        const key = [...keys.values()].find((candidate) => candidate.hash === values[0] && candidate.status === 'active');
        return key ? [{ api_key_id: key.id, procli_user_id: key.user, collaboration_user_id: `collab-${key.user}`, tenant_id: key.tenant, key_prefix: key.prefix, key_last4: key.last4, key_name: key.name }] : [];
      }
      return [];
    }});
    const store = createSaasStore({ pool });
    const owner = actor('tenant-a', 'a');
    const outsider = actor('tenant-b', 'b');
    const pepper = 'p'.repeat(32);

    const created = await store.createApiKey(owner, 'Laptop', pepper);
    expect(created.plainTextKey).toMatch(/^procli_beta_sk_/);
    expect(JSON.stringify(pool.allStatements())).not.toContain(created.plainTextKey);
    expect(await store.listApiKeys(outsider)).toEqual([]);
    expect(await store.rotateApiKey(outsider, created.id, pepper)).toBeNull();
    expect((await store.authenticateApiKey(hashApiKey(created.plainTextKey, pepper)))?.tenantId).toBe('tenant-a');

    const rotated = await store.rotateApiKey(owner, created.id, pepper);
    expect(rotated?.plainTextKey).not.toBe(created.plainTextKey);
    expect(await store.authenticateApiKey(hashApiKey(created.plainTextKey, pepper))).toBeNull();
    expect(await store.revokeApiKey(outsider, rotated!.id)).toBe(false);
    expect(await store.revokeApiKey(owner, rotated!.id)).toBe(true);
    expect(await store.authenticateApiKey(hashApiKey(rotated!.plainTextKey, pepper))).toBeNull();
  });
});
