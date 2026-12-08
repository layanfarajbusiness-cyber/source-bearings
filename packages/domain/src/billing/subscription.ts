/**
 * The subscription lifecycle.
 *
 * Provider-neutral on purpose. Nothing in this file knows what payment provider
 * is in use, because the states below are what *Procli* needs to decide what a
 * workspace may do, and that question does not change when the provider does.
 * The provider's own vocabulary is mapped onto this at the adapter boundary.
 *
 * The rule that shapes everything here: **a subscription state never grants a
 * project role.** Authorization answers "may this person act on this project";
 * billing answers "may this workspace do this at all". A paid plan that granted
 * access would be a way to buy your way into someone else's repository.
 *
 * The second rule: **losing entitlement never destroys anything.** A workspace
 * that stops paying loses the ability to start new work. It does not lose its
 * projects or the analysis already taken of them, which are its own record and
 * are not ours to delete.
 */
import type { Money } from './money';

/**
 * What a workspace's billing is doing.
 *
 * `past_due` and `suspended` are separate states rather than one, because they
 * call for different behaviour. Past-due means a payment failed and the grace
 * period is still running: the workspace keeps working while somebody fixes a
 * card. Suspended means the grace period expired: new work stops, existing work
 * becomes readable.
 */
export type SubscriptionStatus =
  | 'trialing'
  | 'active'
  | 'past_due'
  | 'suspended'
  | 'cancelled'
  | 'expired';

export type BillingInterval = 'monthly' | 'annual';

/** Terminal states, after which a subscription never becomes active again. */
const TERMINAL: readonly SubscriptionStatus[] = ['cancelled', 'expired'];

export function isTerminalStatus(status: SubscriptionStatus): boolean {
  return TERMINAL.includes(status);
}

export interface PlanPrice {
  readonly interval: BillingInterval;
  readonly amount: Money;
  /**
   * The provider's identifier for this price.
   *
   * Held rather than reconstructed, because the provider is authoritative about
   * what a customer is charged. It is never accepted from a browser: a caller
   * who could name the price could name a cheaper one.
   */
  readonly providerPriceId: string;
}

export interface Plan {
  readonly planId: string;
  readonly name: string;
  readonly prices: readonly PlanPrice[];
  readonly entitlements: Entitlements;
}

/**
 * What a plan allows.
 *
 * `null` means unmetered rather than zero. The distinction matters: a zero
 * would block the action entirely, and the two are easy to conflate when the
 * value arrives from a database column that is also nullable for "not set".
 */
export interface Entitlements {
  readonly activeProjects: number | null;
  readonly builderSeats: number | null;
  readonly repositoryRunsPerPeriod: number | null;
  readonly advancedExports: boolean;
  /** How long history is retained. `null` is indefinite. */
  readonly retentionDays: number | null;
}

export interface Subscription {
  readonly subscriptionId: string;
  readonly tenantId: string;
  readonly planId: string;
  readonly status: SubscriptionStatus;
  readonly interval: BillingInterval;
  /** Provider identifiers. Opaque here; meaningful only to the adapter. */
  readonly providerCustomerId: string | null;
  readonly providerSubscriptionId: string | null;
  readonly currentPeriodStart: string | null;
  readonly currentPeriodEnd: string | null;
  readonly trialEndsAt: string | null;
  /** When a past-due subscription stops being tolerated. */
  readonly graceEndsAt: string | null;
  readonly cancelAtPeriodEnd: boolean;
  readonly cancelledAt: string | null;
  /** Timestamp of the latest provider event stored on a legacy subscription. */
  readonly lastEventAt: string | null;
  readonly lastEventId: string | null;
}

/** How long a past-due workspace keeps working while somebody fixes a card. */
export const DEFAULT_GRACE_DAYS = 14;

export interface EvaluateInput {
  readonly subscription: Subscription;
  readonly now: string;
}

/**
 * The status a subscription actually has right now.
 *
 * Stored status plus the passage of time. A trial that ended at midnight is not
 * `trialing` at one minute past, and nothing will have written a row to say so
 * — provider webhooks are not clocks. Reading it as a function of `now` means
 * the answer is right even when no event has arrived.
 */
export function effectiveStatus(input: EvaluateInput): SubscriptionStatus {
  const { subscription, now } = input;
  const at = Date.parse(now);

  if (isTerminalStatus(subscription.status)) return subscription.status;

  if (subscription.status === 'trialing') {
    const trialEnd = subscription.trialEndsAt ? Date.parse(subscription.trialEndsAt) : null;
    if (trialEnd !== null && at >= trialEnd) return 'expired';
    return 'trialing';
  }

  if (subscription.status === 'past_due') {
    const graceEnd = subscription.graceEndsAt ? Date.parse(subscription.graceEndsAt) : null;
    // No recorded grace end means grace has not been granted, not that it is
    // infinite. Treating a missing value as unlimited tolerance is how an
    // unpaid workspace runs forever.
    if (graceEnd === null || at >= graceEnd) return 'suspended';
    return 'past_due';
  }

  return subscription.status;
}

/**
 * Whether a workspace may start new work.
 *
 * Trialing and active may. Past-due may, deliberately: the grace period exists
 * so a failed card does not stop work mid-flight, and a builder whose scan
 * will not start cannot be helped by a payment page.
 */
export function mayStartNewWork(status: SubscriptionStatus): boolean {
  return status === 'trialing' || status === 'active' || status === 'past_due';
}

/**
 * Whether a workspace may still read what it already has.
 *
 * Always. There is no billing state in which analysis already taken becomes
 * unreadable — withholding it to collect a debt would make this product unsafe
 * to depend on.
 */
export function mayReadExistingWork(): boolean {
  return true;
}

export interface AccessPolicy {
  readonly canCreate: boolean;
  readonly canRead: boolean;
  /** What a person is told, and what the UI explains before it blocks. */
  readonly reason: string;
}

export function accessPolicyFor(status: SubscriptionStatus): AccessPolicy {
  switch (status) {
    case 'trialing':
      return { canCreate: true, canRead: true, reason: 'Trial in progress.' };
    case 'active':
      return { canCreate: true, canRead: true, reason: 'Subscription active.' };
    case 'past_due':
      return {
        canCreate: true,
        canRead: true,
        reason: 'A payment failed. Update the payment method before the grace period ends.',
      };
    case 'suspended':
      return {
        canCreate: false,
        canRead: true,
        reason:
          'The grace period ended. Existing projects and their analysis stay readable; ' +
          'new work resumes when a payment succeeds.',
      };
    case 'cancelled':
      return {
        canCreate: false,
        canRead: true,
        reason:
          'The subscription was cancelled. Existing projects and their analysis stay ' +
          'readable; subscribe again to start new work.',
      };
    case 'expired':
    default:
      return {
        canCreate: false,
        canRead: true,
        reason:
          'The trial ended. Existing projects and their analysis stay readable; ' +
          'subscribe to start new work.',
      };
  }
}
