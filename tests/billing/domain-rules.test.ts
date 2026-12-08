/**
 * The rules the billing domain exists to enforce.
 *
 * Grouped by the way this product could take money and then behave badly,
 * rather than by module. Two of those ways are structural and worth naming up
 * front, because most of the tests below are one of them:
 *
 *  - Billing granting access it should not. A subscription state must never
 *    become a project role, and a limit must never be enforced in a way a
 *    browser can talk its way out of.
 *  - Billing taking away something that was never ours to take. A workspace
 *    that stops paying loses the ability to start new work — never its
 *    projects or the analysis already taken of them.
 */
import { describe, expect, it } from 'vitest';

import {
  accessPolicyFor,
  addMoney,
  decide,
  describeCapabilities,
  effectiveStatus,
  formatMoney,
  isTerminalStatus,
  mayReadExistingWork,
  mayStartNewWork,
  money,
  MoneyError,
  multiplyMoney,
  subtractMoney,
  type Entitlements,
  type Subscription,
  type UsageSnapshot,
} from '@procli/domain/billing';

const PLAN: Entitlements = {
  activeProjects: 3,
  builderSeats: 5,
  repositoryRunsPerPeriod: 100,
  advancedExports: false,
  retentionDays: 365,
};

const EMPTY_USAGE: UsageSnapshot = {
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
    lastEventAt: '2026-01-01T00:00:00.000Z',
    lastEventId: 'evt_1',
    ...overrides,
  };
}

describe('money never loses precision', () => {
  it('refuses a fractional minor unit rather than rounding it', () => {
    // A caller passing 10.5 cents has a bug — most likely major units by
    // mistake — and rounding silently turns their bug into a charge.
    expect(() => money(10.5, 'USD')).toThrow(MoneyError);
  });

  it('refuses to combine currencies rather than picking one', () => {
    expect(() => addMoney(money(100, 'USD'), money(100, 'EUR'))).toThrow(/USD with EUR/);
  });

  it('adds and subtracts exactly where floats would not', () => {
    // 0.1 + 0.2 !== 0.3 in binary floating point. In minor units it is exact.
    const total = addMoney(money(10, 'USD'), money(20, 'USD'));
    expect(total.amountMinor).toBe(30);
    expect(subtractMoney(total, money(30, 'USD')).amountMinor).toBe(0);
  });

  it('multiplies by a whole quantity only', () => {
    expect(multiplyMoney(money(4900, 'USD'), 5).amountMinor).toBe(24500);
    expect(() => multiplyMoney(money(4900, 'USD'), 1.5)).toThrow(MoneyError);
  });

  it('formats by the currency exponent rather than assuming two places', () => {
    // The yen has no subdivision. Formatting 1000 JPY as 10.00 would be wrong
    // by two orders of magnitude.
    expect(formatMoney(money(4900, 'USD'))).toBe('49.00 USD');
    expect(formatMoney(money(1000, 'JPY'))).toBe('1000 JPY');
    expect(formatMoney(money(-500, 'GBP'))).toBe('-5.00 GBP');
  });

  it('refuses an unsupported currency', () => {
    expect(() => money(100, 'XYZ' as never)).toThrow(MoneyError);
  });
});

describe('losing entitlement never removes what already exists', () => {
  it('keeps every billing state readable', () => {
    // Analysis already taken is the workspace's own record. Withholding it to
    // collect a debt would make this product unsafe to build a business on.
    for (const status of ['trialing', 'active', 'past_due', 'suspended', 'cancelled', 'expired'] as const) {
      expect(accessPolicyFor(status).canRead).toBe(true);
    }
    expect(mayReadExistingWork()).toBe(true);
  });

  it('stops new work only once grace has run out', () => {
    expect(mayStartNewWork('trialing')).toBe(true);
    expect(mayStartNewWork('active')).toBe(true);
    // Deliberately allowed: the grace period exists so a failed card does not
    // stop work mid-flight.
    expect(mayStartNewWork('past_due')).toBe(true);
    expect(mayStartNewWork('suspended')).toBe(false);
    expect(mayStartNewWork('cancelled')).toBe(false);
  });

  it('tells a suspended workspace that its history is safe', () => {
    expect(accessPolicyFor('suspended').reason).toMatch(/their analysis stay readable/);
  });
});

describe('status is a function of time, not only of stored rows', () => {
  it('treats an elapsed trial as expired without waiting for an event', () => {
    // Nothing writes a row when a trial ends. Provider webhooks are not clocks.
    const trial = subscription({ status: 'trialing', trialEndsAt: '2026-01-05T00:00:00.000Z' });

    expect(effectiveStatus({ subscription: trial, now: '2026-01-04T23:59:00.000Z' })).toBe('trialing');
    expect(effectiveStatus({ subscription: trial, now: '2026-01-05T00:00:01.000Z' })).toBe('expired');
  });

  it('suspends a past-due workspace when grace elapses', () => {
    const pastDue = subscription({ status: 'past_due', graceEndsAt: '2026-01-15T00:00:00.000Z' });

    expect(effectiveStatus({ subscription: pastDue, now: '2026-01-10T00:00:00.000Z' })).toBe('past_due');
    expect(effectiveStatus({ subscription: pastDue, now: '2026-01-16T00:00:00.000Z' })).toBe('suspended');
  });

  it('treats a missing grace end as no grace rather than infinite grace', () => {
    // Reading a missing value as unlimited tolerance is how an unpaid
    // workspace runs forever.
    const pastDue = subscription({ status: 'past_due', graceEndsAt: null });
    expect(effectiveStatus({ subscription: pastDue, now: '2026-01-02T00:00:00.000Z' })).toBe('suspended');
  });

  it('leaves a terminal status alone', () => {
    const cancelled = subscription({ status: 'cancelled' });
    expect(effectiveStatus({ subscription: cancelled, now: '2030-01-01T00:00:00.000Z' })).toBe('cancelled');
    expect(isTerminalStatus('expired')).toBe(true);
  });
});

describe('entitlement decisions', () => {
  it('allows an action inside the limit', () => {
    const result = decide({
      action: 'create_project',
      entitlements: PLAN,
      usage: { ...EMPTY_USAGE, activeProjects: 2 },
      status: 'active',
    });

    expect(result.allowed).toBe(true);
  });

  it('refuses at the limit and says what would resolve it', () => {
    const result = decide({
      action: 'create_project',
      entitlements: PLAN,
      usage: { ...EMPTY_USAGE, activeProjects: 3 },
      status: 'active',
    });

    expect(result.outcome).toBe('limit_reached');
    expect(result.reason).toContain('3 active projects');
    expect(result.recovery).toContain('Nothing is deleted');
  });

  it('treats null as unmetered rather than as zero', () => {
    // Conflating them would block every action on an unlimited plan, and the
    // two are easy to confuse when the value comes from a nullable column.
    const unlimited = { ...PLAN, activeProjects: null };
    const result = decide({
      action: 'create_project',
      entitlements: unlimited,
      usage: { ...EMPTY_USAGE, activeProjects: 9999 },
      status: 'active',
    });

    expect(result.allowed).toBe(true);
    expect(result.limit).toBeNull();
  });

  it('counts the size of what is being added, not just one unit', () => {
    const result = decide({
      action: 'start_repository_run',
      entitlements: PLAN,
      usage: { ...EMPTY_USAGE, repositoryRunsThisPeriod: 90 },
      status: 'active',
      amount: 20,
    });

    expect(result.outcome).toBe('limit_reached');
  });

  it('separates a suspended workspace from one that is over its limit', () => {
    // Telling someone to upgrade when the real problem is a declined card
    // sends them to the wrong page.
    const result = decide({
      action: 'create_project',
      entitlements: PLAN,
      usage: EMPTY_USAGE,
      status: 'suspended',
    });

    expect(result.outcome).toBe('billing_suspended');
    expect(result.reason).toMatch(/grace period ended/i);
  });

  it('distinguishes a feature not included from a limit reached', () => {
    const result = decide({
      action: 'advanced_export',
      entitlements: PLAN,
      usage: EMPTY_USAGE,
      status: 'active',
    });

    expect(result.outcome).toBe('not_included');
    expect(
      decide({
        action: 'advanced_export',
        entitlements: { ...PLAN, advancedExports: true },
        usage: EMPTY_USAGE,
        status: 'active',
      }).allowed,
    ).toBe(true);
  });

  it('gives the UI the same decisions the API will make', () => {
    // A capability response derived from separate rules is how a button gets
    // offered for something the API then refuses.
    const usage = { ...EMPTY_USAGE, activeProjects: 3 };
    const capabilities = describeCapabilities({ entitlements: PLAN, usage, status: 'active' });

    expect(capabilities.create_project).toEqual(
      decide({ action: 'create_project', entitlements: PLAN, usage, status: 'active' }),
    );
    expect(capabilities.create_project.allowed).toBe(false);
    expect(capabilities.invite_builder.allowed).toBe(true);
  });
});
