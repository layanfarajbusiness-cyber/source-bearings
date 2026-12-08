import { describe, expect, test } from 'vitest';
import { resolveProductEntitlements } from '@procli/application/entitlements/resolve-entitlements';

describe('free beta entitlement boundary', () => {
  test('preserves configured quotas without a payment provider', () => {
    expect(resolveProductEntitlements({ dailyLimit: 10, monthlyLimit: 200 })).toEqual({
      plan: 'free_beta', qualityScansPerDay: 10, scansPerMonth: 200,
      features: { githubRepositories: true, organizationWorkspaces: true, apiKeys: true },
    });
  });
});
