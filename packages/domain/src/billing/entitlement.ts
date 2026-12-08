/**
 * Entitlement decisions.
 *
 * One function decides whether a workspace may do a metered thing, and both the
 * API and the UI go through it. Phase 3 is explicit that product decisions must
 * not be hardcoded in scattered UI checks, and the reason is not consistency
 * for its own sake: a limit enforced only in the browser is not a limit, and a
 * limit enforced in the API but *shown* differently in the UI produces a button
 * that fails when pressed.
 *
 * So the shape here is deliberate. `decide` returns a structured answer — an
 * outcome, the limit, the usage, and what to do about it — rather than a
 * boolean. The API turns it into an error; the UI turns the same value into the
 * message beside the disabled button. Neither re-derives it.
 */
import type { Entitlements, SubscriptionStatus } from './subscription';
import { accessPolicyFor } from './subscription';

/** The metered actions. Adding one here is what makes it enforceable. */
export type MeteredAction =
  | 'create_project'
  | 'invite_builder'
  | 'start_repository_run'
  | 'advanced_export';

export type EntitlementOutcome =
  | 'allowed'
  | 'limit_reached'
  | 'not_included'
  | 'billing_suspended';

export interface EntitlementDecision {
  readonly outcome: EntitlementOutcome;
  readonly allowed: boolean;
  readonly action: MeteredAction;
  /** The ceiling, or null when the plan does not meter this action. */
  readonly limit: number | null;
  /** Usage counted *before* the action being asked about. */
  readonly used: number;
  /** What a person is told at the point they attempted the action. */
  readonly reason: string;
  /** What would resolve it. Empty when nothing the customer does would. */
  readonly recovery: string;
}

/** Current consumption, measured by the caller against durable state. */
export interface UsageSnapshot {
  readonly activeProjects: number;
  readonly builderSeats: number;
  readonly repositoryRunsThisPeriod: number;
}

export interface EntitlementQuery {
  readonly action: MeteredAction;
  readonly entitlements: Entitlements;
  readonly usage: UsageSnapshot;
  readonly status: SubscriptionStatus;
  /**
   * Size of the thing being added, where the limit is a quantity rather than a
   * count. Defaults to one unit.
   */
  readonly amount?: number;
}

interface MeterDefinition {
  readonly limitOf: (entitlements: Entitlements) => number | null;
  readonly usedOf: (usage: UsageSnapshot) => number;
  readonly noun: string;
}

/** Count-based meters. A feature flag is handled separately below. */
const METERS: Partial<Record<MeteredAction, MeterDefinition>> = {
  create_project: {
    limitOf: (entitlements) => entitlements.activeProjects,
    usedOf: (usage) => usage.activeProjects,
    noun: 'active projects',
  },
  invite_builder: {
    limitOf: (entitlements) => entitlements.builderSeats,
    usedOf: (usage) => usage.builderSeats,
    noun: 'builder seats',
  },
  start_repository_run: {
    limitOf: (entitlements) => entitlements.repositoryRunsPerPeriod,
    usedOf: (usage) => usage.repositoryRunsThisPeriod,
    noun: 'repository runs this billing period',
  },
};

/** Actions a plan either includes or does not, with no quantity. */
const FEATURES: Partial<Record<MeteredAction, (entitlements: Entitlements) => boolean>> = {
  advanced_export: (entitlements) => entitlements.advancedExports,
};

function decision(
  query: EntitlementQuery,
  outcome: EntitlementOutcome,
  limit: number | null,
  used: number,
  reason: string,
  recovery: string,
): EntitlementDecision {
  return {
    outcome,
    allowed: outcome === 'allowed',
    action: query.action,
    limit,
    used,
    reason,
    recovery,
  };
}

/**
 * Decides one metered action.
 *
 * Billing state is checked first and separately. A suspended workspace is not
 * "over its project limit" — it is not creating anything at all — and telling
 * someone to upgrade when the real problem is a declined card sends them to the
 * wrong page.
 */
export function decide(query: EntitlementQuery): EntitlementDecision {
  const { action, entitlements, usage, status } = query;
  const meter = METERS[action];
  const used = meter ? meter.usedOf(usage) : 0;
  const limit = meter ? meter.limitOf(entitlements) : null;

  const policy = accessPolicyFor(status);
  if (!policy.canCreate) {
    return decision(
      query,
      'billing_suspended',
      limit,
      used,
      policy.reason,
      'Update the payment method or start a subscription. Nothing already recorded is affected.',
    );
  }

  const feature = FEATURES[action];
  if (feature) {
    return feature(entitlements)
      ? decision(query, 'allowed', null, 0, 'Included in this plan.', '')
      : decision(
          query,
          'not_included',
          null,
          0,
          'This export is not included in the current plan.',
          'Change to a plan that includes it.',
        );
  }

  if (!meter) {
    // An action with no meter and no feature flag is unmetered by definition.
    // Defaulting to allowed is safe here precisely because adding an action to
    // the union without a rule is a visible, reviewable omission.
    return decision(query, 'allowed', null, 0, 'Not metered by this plan.', '');
  }

  // `null` is unmetered, not zero. Conflating them would silently block every
  // action on an unlimited plan.
  if (limit === null) {
    return decision(query, 'allowed', null, used, 'Unlimited on this plan.', '');
  }

  const amount = query.amount ?? 1;
  if (used + amount > limit) {
    return decision(
      query,
      'limit_reached',
      limit,
      used,
      `This plan includes ${limit} ${meter.noun}, and ${used} are in use.`,
      'Change plan, or release one that is no longer needed. Nothing is deleted either way.',
    );
  }

  return decision(query, 'allowed', limit, used, 'Within the plan limit.', '');
}

/**
 * Every action's decision at once, for the UI capability response.
 *
 * The UI gets the *same* decisions the API will make rather than a parallel set
 * of its own rules. That is what stops a button being offered for something the
 * API will refuse, and what keeps the limit message identical in both places.
 */
export function describeCapabilities(input: {
  readonly entitlements: Entitlements;
  readonly usage: UsageSnapshot;
  readonly status: SubscriptionStatus;
}): Record<MeteredAction, EntitlementDecision> {
  const actions: MeteredAction[] = [
    'create_project',
    'invite_builder',
    'start_repository_run',
    'advanced_export',
  ];

  return Object.fromEntries(
    actions.map((action) => [action, decide({ ...input, action })]),
  ) as Record<MeteredAction, EntitlementDecision>;
}
