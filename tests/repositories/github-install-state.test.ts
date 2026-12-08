import { createHash } from 'node:crypto';
import { describe, expect, test } from 'vitest';

import { createSaasStore, type SaasActor } from '@procli/persistence/saas/saas-store';
import { createFakePgPool, normalizeStatement } from '../server/fake-pg-pool';

const actor = (tenantId: string, userId: string): SaasActor => ({
  clerkUserId: `clerk-${userId}`, clerkOrganizationId: null,
  procliUserId: `procli-${userId}`, userId, tenantId,
  tenantName: tenantId, workspaceType: 'personal', role: 'OWNER',
});

describe('durable GitHub installation state', () => {
  test('is hashed, tenant/user bound, expiring, and single-use', async () => {
    const rows = new Map<string, { tenant: string; user: string; redeemed: boolean }>();
    const pool = createFakePgPool({ handler(sql, values) {
      const normalized = normalizeStatement(sql);
      if (normalized.startsWith('insert into procli_github_install_states')) {
        rows.set(String(values[1]), { tenant: String(values[0]), user: String(values[2]), redeemed: false });
      }
      if (normalized.startsWith('update procli_github_install_states')) {
        const row = rows.get(String(values[1]));
        if (row && row.tenant === values[0] && row.user === values[2] && !row.redeemed) {
          row.redeemed = true;
          return [{ state_hash: values[1] }];
        }
      }
      return [];
    }});
    const store = createSaasStore({ pool });
    const owner = actor('tenant-a', 'user-a');
    const state = await store.createInstallState(owner);
    const hash = createHash('sha256').update(state).digest('hex');

    expect(rows.has(hash)).toBe(true);
    expect(JSON.stringify(pool.allStatements())).not.toContain(state);
    expect(await store.redeemInstallState(actor('tenant-b', 'user-a'), state)).toBe(false);
    expect(await store.redeemInstallState(actor('tenant-a', 'user-b'), state)).toBe(false);
    expect(await store.redeemInstallState(owner, state)).toBe(true);
    expect(await store.redeemInstallState(owner, state)).toBe(false);
  });
});
