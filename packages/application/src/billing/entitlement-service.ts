/**
 * The entitlement service.
 *
 * One place an API command asks "may this workspace do this", and one place the
 * UI asks "what may it do". Phase 3 forbids scattering product decisions across
 * UI checks, and the reason is concrete: a limit enforced only in the browser
 * is not a limit, and a limit enforced in the API but *described* differently
 * in the UI produces a button that fails when pressed.
 *
 * Two properties this service is built to guarantee.
 *
 * **It never grants a role.** It answers about the workspace, never about the
 * person. Whether a caller may act on a project is an authorization question
 * answered before this service is reached, and the two must not be combined —
 * a paid plan that granted access would let someone buy into a delivery.
 *
 * **It fails toward the customer on its own errors, and away from them on
 * missing state.** A workspace with no subscription row at all is not entitled
 * to anything; a workspace whose usage query threw is entitled to whatever its
 * plan says, because refusing a paying customer over our own outage is worse
 * than briefly allowing one project too many.
 */
import {
  decide,
  describeCapabilities,
  effectiveStatus,
  type EntitlementDecision,
  type Entitlements,
  type MeteredAction,
  type Subscription,
  type UsageSnapshot,
} from "@procli/domain/billing";

export class EntitlementError extends Error {
  constructor(
    public readonly decision: EntitlementDecision,
    public readonly status = 402,
  ) {
    super(decision.reason);
    this.name = "EntitlementError";
  }
}

/** What the service needs to read. Narrow, so a test can stand it up. */
export interface EntitlementSources {
  findSubscription(tenantId: string): Promise<Subscription | null>;
  findPlanEntitlements(planId: string): Promise<Entitlements | null>;
  /**
   * Current consumption.
   *
   * Seats and projects are counted from the tables that own them rather than
   * from a counter, because a counter that can drift from the thing it counts
   * eventually will, and the failure is refusing a customer something they paid
   * for.
   */
  readUsage(tenantId: string, periodStart: string | null): Promise<UsageSnapshot>;
}

/**
 * Entitlements for a workspace with no subscription at all.
 *
 * Zero of everything, and no exports. Deliberately not a free tier: a workspace
 * reaches this state by having no billing record, which is a provisioning gap
 * rather than a product decision, and the right response is to send someone to
 * start a trial rather than to silently invent one.
 */
const UNSUBSCRIBED: Entitlements = {
  activeProjects: 0,
  builderSeats: 0,
  repositoryRunsPerPeriod: 0,
  advancedExports: false,
  retentionDays: null,
};

const EMPTY_USAGE: UsageSnapshot = {
  activeProjects: 0,
  builderSeats: 0,
  repositoryRunsThisPeriod: 0,
};

export interface EntitlementServiceDeps {
  readonly sources: EntitlementSources;
  readonly now?: () => Date;
}

export interface WorkspaceBilling {
  readonly subscription: Subscription | null;
  readonly entitlements: Entitlements;
  readonly usage: UsageSnapshot;
  readonly status: ReturnType<typeof effectiveStatus>;
}

export class EntitlementService {
  private readonly sources: EntitlementSources;
  private readonly now: () => Date;

  constructor(deps: EntitlementServiceDeps) {
    this.sources = deps.sources;
    this.now = deps.now ?? (() => new Date());
  }

  /**
   * Everything needed to decide, read once.
   *
   * Read together rather than per-action so a capability response and the
   * command that follows it see one consistent picture — otherwise the UI can
   * be told it has two projects left by a read that raced the one the API used.
   */
  async describe(tenantId: string): Promise<WorkspaceBilling> {
    const nowIso = this.now().toISOString();
    const subscription = await this.sources.findSubscription(tenantId);

    if (!subscription) {
      return {
        subscription: null,
        entitlements: UNSUBSCRIBED,
        usage: EMPTY_USAGE,
        // No subscription is not a lapsed one. `expired` is the state whose
        // message tells someone to subscribe, which is the correct next step.
        status: "expired",
      };
    }

    const status = effectiveStatus({ subscription, now: nowIso });
    const entitlements =
      (await this.sources.findPlanEntitlements(subscription.planId)) ?? UNSUBSCRIBED;

    let usage = EMPTY_USAGE;
    try {
      usage = await this.sources.readUsage(tenantId, subscription.currentPeriodStart);
    } catch {
      // Our outage, not the customer's problem. Zero usage means every limit
      // reads as available, which briefly allows one project too many — far
      // better than refusing a paying customer because a count query failed.
      usage = EMPTY_USAGE;
    }

    return { subscription, entitlements, usage, status };
  }

  /** The decision, without throwing. Used by the capability response. */
  async check(tenantId: string, action: MeteredAction, amount?: number): Promise<EntitlementDecision> {
    const billing = await this.describe(tenantId);
    return decide({
      action,
      entitlements: billing.entitlements,
      usage: billing.usage,
      status: billing.status,
      ...(amount === undefined ? {} : { amount }),
    });
  }

  /**
   * The decision, throwing when refused.
   *
   * The form an API command uses, so a caller cannot forget to inspect the
   * result — the failure mode of a boolean return is a command that checks the
   * entitlement and then proceeds anyway.
   */
  async require(tenantId: string, action: MeteredAction, amount?: number): Promise<void> {
    const decision = await this.check(tenantId, action, amount);
    if (!decision.allowed) throw new EntitlementError(decision);
  }

  /**
   * Every action's decision, for the UI.
   *
   * The same decisions the API will make, from the same read — not a parallel
   * set of rules that can disagree.
   */
  async capabilities(tenantId: string): Promise<{
    readonly status: string;
    readonly planId: string | null;
    readonly trialEndsAt: string | null;
    readonly currentPeriodEnd: string | null;
    readonly graceEndsAt: string | null;
    readonly entitlements: Entitlements;
    readonly usage: UsageSnapshot;
    readonly actions: Record<MeteredAction, EntitlementDecision>;
  }> {
    const billing = await this.describe(tenantId);

    return {
      status: billing.status,
      planId: billing.subscription?.planId ?? null,
      trialEndsAt: billing.subscription?.trialEndsAt ?? null,
      currentPeriodEnd: billing.subscription?.currentPeriodEnd ?? null,
      graceEndsAt: billing.subscription?.graceEndsAt ?? null,
      entitlements: billing.entitlements,
      usage: billing.usage,
      actions: describeCapabilities({
        entitlements: billing.entitlements,
        usage: billing.usage,
        status: billing.status,
      }),
    };
  }
}
