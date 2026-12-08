/** Stable beta entitlement boundary, deliberately independent of billing. */
export interface ProductEntitlements {
  readonly plan: 'free_beta';
  readonly qualityScansPerDay: number;
  readonly scansPerMonth: number;
  readonly features: Readonly<{
    githubRepositories: true;
    organizationWorkspaces: true;
    apiKeys: true;
  }>;
}

export function resolveProductEntitlements(input: {
  dailyLimit: number;
  monthlyLimit: number;
}): ProductEntitlements {
  if (!Number.isInteger(input.dailyLimit) || input.dailyLimit <= 0) throw new Error('dailyLimit must be positive.');
  if (!Number.isInteger(input.monthlyLimit) || input.monthlyLimit <= 0) throw new Error('monthlyLimit must be positive.');
  return {
    plan: 'free_beta',
    qualityScansPerDay: input.dailyLimit,
    scansPerMonth: input.monthlyLimit,
    features: { githubRepositories: true, organizationWorkspaces: true, apiKeys: true },
  };
}
