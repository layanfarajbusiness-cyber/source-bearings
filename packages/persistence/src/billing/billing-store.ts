/**
 * Billing persistence.
 *
 * Reads workspace capabilities and tracks usage in PostgreSQL. Every tenant-scoped
 * statement runs inside `withTenantTransaction`, so the row-level-security
 * policies see the tenant binding they read — the same rule as everywhere else
 * in this package, and the reason it matters more here is that a subscription
 * row read across tenants would tell one customer what another is paying.
 *
 * Project and seat counts come from their owning tables. Repository runs are
 * counted here because the meter resets each period.
 */
import type {
  BillingInterval,
  Currency,
  Entitlements,
  Plan,
  Subscription,
  SubscriptionStatus,
} from "@procli/domain/billing";

import { withTenantTransaction, type PgPool } from "../database/pg-pool";
import { markDurable } from "../durability";

type Row = Record<string, unknown>;

function text(value: unknown): string {
  return String(value ?? "");
}

function nullableIso(value: unknown): string | null {
  return value ? new Date(String(value)).toISOString() : null;
}

/**
 * Reads a nullable limit column.
 *
 * `null` means unmetered and must survive the trip out of the database as
 * `null` rather than becoming 0 — the two mean opposite things, and `Number(null)`
 * is 0, which is exactly how an unlimited plan turns into a plan that blocks
 * everything.
 */
function nullableCount(value: unknown): number | null {
  return value === null || value === undefined ? null : Number(value);
}

function toEntitlements(row: Row): Entitlements {
  return {
    activeProjects: nullableCount(row.active_projects),
    builderSeats: nullableCount(row.builder_seats),
    repositoryRunsPerPeriod: nullableCount(row.repository_runs_per_period),
    advancedExports: row.advanced_exports === true,
    retentionDays: nullableCount(row.retention_days),
  };
}

function toSubscription(row: Row): Subscription {
  return {
    subscriptionId: text(row.subscription_id),
    tenantId: text(row.tenant_id),
    planId: text(row.plan_id),
    status: text(row.status) as SubscriptionStatus,
    interval: text(row.billing_interval) as BillingInterval,
    providerCustomerId: row.provider_customer_id ? text(row.provider_customer_id) : null,
    providerSubscriptionId: row.provider_subscription_id
      ? text(row.provider_subscription_id)
      : null,
    currentPeriodStart: nullableIso(row.current_period_start),
    currentPeriodEnd: nullableIso(row.current_period_end),
    trialEndsAt: nullableIso(row.trial_ends_at),
    graceEndsAt: nullableIso(row.grace_ends_at),
    cancelAtPeriodEnd: row.cancel_at_period_end === true,
    cancelledAt: nullableIso(row.cancelled_at),
    lastEventAt: nullableIso(row.last_event_at),
    lastEventId: row.last_event_id ? text(row.last_event_id) : null,
  };
}

export interface BillingStore {
  findSubscription(tenantId: string): Promise<Subscription | null>;
  findPlan(planId: string): Promise<Plan | null>;
  listPlans(): Promise<Plan[]>;
  readPeriodUsage(tenantId: string, periodStart: string, meter: string): Promise<number>;
  incrementPeriodUsage(
    tenantId: string,
    periodStart: string,
    meter: string,
    amount: number,
  ): Promise<void>;
}

export function createBillingStore(input: { readonly pool: PgPool }): BillingStore {
  const { pool } = input;

  const inTenant = <T>(tenantId: string, work: (client: never) => Promise<T>): Promise<T> =>
    withTenantTransaction(pool, { tenantId, userId: null }, work as never);

  return markDurable(
    {
      async findSubscription(tenantId) {
        return inTenant(tenantId, async (client: never) => {
          const result = await (client as { query: PgPool["query"] }).query<Row>(
            `select * from procli_subscriptions
              where tenant_id = $1
              order by created_at desc
              limit 1`,
            [tenantId],
          );
          return result.rows[0] ? toSubscription(result.rows[0]) : null;
        });
      },

      async findPlan(planId) {
        const plans = await this.listPlans();
        return plans.find((plan) => plan.planId === planId) ?? null;
      },

      async listPlans() {
        // Catalogue data, identical for every tenant and deliberately outside
        // row-level security: there is nothing tenant-specific to isolate, and
        // every workspace may see what it could buy.
        const result = await pool.query<Row>(
          `select p.*, r.provider_price_id, r.billing_interval, r.amount_minor, r.currency
             from procli_billing_plans p
             left join procli_billing_prices r
               on r.plan_id = p.plan_id and r.active
            where p.status = 'available'
            order by p.plan_id, r.billing_interval`,
        );

        const byPlan = new Map<string, Plan>();
        for (const row of result.rows) {
          const planId = text(row.plan_id);
          const existing = byPlan.get(planId);
          const prices = existing ? [...existing.prices] : [];

          if (row.provider_price_id) {
            prices.push({
              interval: text(row.billing_interval) as BillingInterval,
              amount: {
                amountMinor: Number(row.amount_minor),
                currency: text(row.currency) as Currency,
              },
              providerPriceId: text(row.provider_price_id),
            });
          }

          byPlan.set(planId, {
            planId,
            name: text(row.name),
            prices,
            entitlements: toEntitlements(row),
          });
        }

        return [...byPlan.values()];
      },

      async readPeriodUsage(tenantId, periodStart, meter) {
        return inTenant(tenantId, async (client: never) => {
          const result = await (client as { query: PgPool["query"] }).query<{ used: string }>(
            `select used from procli_billing_usage
              where tenant_id = $1 and period_start = $2 and meter = $3`,
            [tenantId, periodStart, meter],
          );
          return Number(result.rows[0]?.used ?? 0);
        });
      },

      async incrementPeriodUsage(tenantId, periodStart, meter, amount) {
        await inTenant(tenantId, async (client: never) => {
          // Incremented in SQL rather than read-modify-written, so two
          // concurrent runs cannot both read the same value and each store
          // one more than it.
          await (client as { query: PgPool["query"] }).query(
            `insert into procli_billing_usage (tenant_id, period_start, meter, used)
             values ($1,$2,$3,$4)
             on conflict (tenant_id, period_start, meter) do update set
               used = procli_billing_usage.used + excluded.used,
               updated_at = now()`,
            [tenantId, periodStart, meter, amount],
          );
        });
      },
    },
    "postgres",
  );
}
