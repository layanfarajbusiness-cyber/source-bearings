/**
 * The service an API command consults before a metered action.
 *
 * The tests below are mostly about the two ways this service could be wrong in
 * a way nobody notices until a customer complains: refusing someone who has
 * paid, and allowing someone who has not.
 */
import { describe, expect, it, vi } from 'vitest';

import {
  EntitlementError,
  EntitlementService,
  type EntitlementSources,
} from '@procli/application/billing/entitlement-service';
import type { Entitlements, Subscription, UsageSnapshot } from '@procli/domain/billing';

const PLAN: Entitlements = {
  activeProjects: 2,
  builderSeats: 5,
  repositoryRunsPerPeriod: 50,
  advancedExports: false,
  retentionDays: 365,
};

const NO_USAGE: UsageSnapshot = {
  activeProjects: 0,
  builderSeats: 0,
  repositoryRunsThisPeriod: 0,
};

function subscription(overrides: Partial<Subscription> = {}): Subscription {
  return {
    subscriptionId: 'sub_1',
    tenantId: 'ten_1',
    planId: 'plan_team',
    status: 'active',
    interval: 'monthly',
    providerCustomerId: 'cus_1',
    providerSubscriptionId: 'psub_1',
    currentPeriodStart: '2026-01-01T00:00:00.000Z',
    currentPeriodEnd: '2026-02-01T00:00:00.000Z',
    trialEndsAt: null,
    graceEndsAt: null,
    cancelAtPeriodEnd: false,
    cancelledAt: null,
    lastEventAt: null,
    lastEventId: null,
    ...overrides,
  };
}

function service(
  overrides: Partial<EntitlementSources> = {},
  now = '2026-01-15T00:00:00.000Z',
): EntitlementService {
  const sources: EntitlementSources = {
    findSubscription: async () => subscription(),
    findPlanEntitlements: async () => PLAN,
    readUsage: async () => NO_USAGE,
    ...overrides,
  };

  return new EntitlementService({ sources, now: () => new Date(now) });
}

describe('a workspace with no subscription', () => {
  it('is entitled to nothing', () => {
    // Reaching this state means a provisioning gap, not a free tier. Inventing
    // a free allowance here would silently become a product decision nobody
    // made.
    const created = service({ findSubscription: async () => null });

    return created.check('ten_1', 'create_project').then((decision) => {
      expect(decision.allowed).toBe(false);
    });
  });

  it('is told to subscribe rather than to fix a payment', async () => {
    const created = service({ findSubscription: async () => null });
    const capabilities = await created.capabilities('ten_1');

    expect(capabilities.status).toBe('expired');
    expect(capabilities.planId).toBeNull();
  });
});

describe('enforcement', () => {
  it('allows an action inside the limit', async () => {
    const created = service({
      readUsage: async () => ({ ...NO_USAGE, activeProjects: 1 }),
    });

    await expect(created.require('ten_1', 'create_project')).resolves.toBeUndefined();
  });

  it('throws at the limit so a command cannot proceed by forgetting to look', async () => {
    // The failure mode of returning a boolean is a command that checks the
    // entitlement and then carries on regardless.
    const created = service({
      readUsage: async () => ({ ...NO_USAGE, activeProjects: 2 }),
    });

    await expect(created.require('ten_1', 'create_project')).rejects.toBeInstanceOf(EntitlementError);
  });

  it('carries the decision on the error so the API can explain itself', async () => {
    const created = service({
      readUsage: async () => ({ ...NO_USAGE, activeProjects: 2 }),
    });

    const error = await created.require('ten_1', 'create_project').catch((thrown) => thrown);

    expect(error).toBeInstanceOf(EntitlementError);
    expect((error as EntitlementError).status).toBe(402);
    expect((error as EntitlementError).decision.outcome).toBe('limit_reached');
    expect((error as EntitlementError).decision.recovery).toContain('Nothing is deleted');
  });

  it('refuses a suspended workspace with a billing reason, not a limit reason', async () => {
    const created = service({
      findSubscription: async () =>
        subscription({ status: 'past_due', graceEndsAt: '2026-01-10T00:00:00.000Z' }),
    });

    const decision = await created.check('ten_1', 'create_project');
    expect(decision.outcome).toBe('billing_suspended');
  });

  it('still allows work during the grace period', async () => {
    // The grace period exists so a failed card does not stop a delivery
    // mid-flight. A builder who cannot submit is not helped by a payment page.
    const created = service({
      findSubscription: async () =>
        subscription({ status: 'past_due', graceEndsAt: '2026-01-20T00:00:00.000Z' }),
    });

    await expect(created.require('ten_1', 'create_project')).resolves.toBeUndefined();
  });
});

describe('our failures are not the customer problem', () => {
  it('does not refuse a paying customer because a usage query threw', async () => {
    // Briefly allowing one project too many is far better than refusing
    // somebody who has paid because a count query failed.
    const created = service({
      readUsage: async () => {
        throw new Error('database unavailable');
      },
    });

    await expect(created.require('ten_1', 'create_project')).resolves.toBeUndefined();
  });

  it('treats an unknown plan as entitled to nothing rather than to everything', async () => {
    // The opposite default would let a typo in a plan id hand out unlimited use.
    const created = service({ findPlanEntitlements: async () => null });

    await expect(created.require('ten_1', 'create_project')).rejects.toBeInstanceOf(EntitlementError);
  });
});

describe('capabilities match enforcement', () => {
  it('gives the UI the same answers the API will give', async () => {
    // A capability response derived separately is how a button gets offered for
    // something the API then refuses.
    const usage = { ...NO_USAGE, activeProjects: 2 };
    const created = service({ readUsage: async () => usage });

    const capabilities = await created.capabilities('ten_1');
    const direct = await created.check('ten_1', 'create_project');

    expect(capabilities.actions.create_project).toEqual(direct);
    expect(capabilities.actions.create_project.allowed).toBe(false);
    expect(capabilities.actions.invite_builder.allowed).toBe(true);
  });

  it('reads the subscription once for the whole picture', async () => {
    // Per-action reads let the UI be told it has two projects left by a read
    // that raced the one the API used.
    const findSubscription = vi.fn().mockResolvedValue(subscription());
    const created = service({ findSubscription });

    await created.capabilities('ten_1');

    expect(findSubscription).toHaveBeenCalledOnce();
  });

  it('reports the trial deadline so the UI can warn before it lapses', async () => {
    const created = service({
      findSubscription: async () =>
        subscription({ status: 'trialing', trialEndsAt: '2026-01-20T00:00:00.000Z' }),
    });

    const capabilities = await created.capabilities('ten_1');
    expect(capabilities.status).toBe('trialing');
    expect(capabilities.trialEndsAt).toBe('2026-01-20T00:00:00.000Z');
  });

  it('sees a trial as expired once its deadline passes, with no event required', async () => {
    const created = service({
      findSubscription: async () =>
        subscription({ status: 'trialing', trialEndsAt: '2026-01-10T00:00:00.000Z' }),
    });

    const capabilities = await created.capabilities('ten_1');
    expect(capabilities.status).toBe('expired');
    expect(capabilities.actions.create_project.allowed).toBe(false);
  });
});

describe('entitlement is never a role', () => {
  it('answers about the workspace and says nothing about a person', async () => {
    // There is no user id in the question or the answer. Whether a caller may
    // act on a project is decided before this service is reached, and combining
    // the two would let someone buy into a delivery.
    const created = service();
    const capabilities = await created.capabilities('ten_1');

    expect(Object.keys(capabilities)).not.toContain('userId');
    expect(JSON.stringify(capabilities)).not.toContain('role');
  });
});
