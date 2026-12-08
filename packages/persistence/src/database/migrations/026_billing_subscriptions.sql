-- Subscriptions, plans and entitlement usage.
--
-- The shape here follows two rules from the billing domain, and both are about
-- what billing must not be allowed to do.
--
-- **Billing is not authorization.** There is no role, membership or project
-- grant anywhere in this migration. A subscription row says what a workspace
-- may do; it never says who may act on a project. Keeping them in separate
-- tables with no join between them is what makes "a paid entitlement never
-- grants a project role" a property of the schema rather than a convention.
--
-- **Losing entitlement destroys nothing.** Nothing here cascades into projects,
-- evidence or acceptance records. A lapsed subscription changes what is
-- allowed next; it does not reach into history. `on delete cascade` from the
-- tenant is the one exception, and that is tenant closure — a deliberate,
-- separate act — not non-payment.
--
-- Plans are stored rather than hardcoded so pricing can change without a
-- deploy, and prices carry the provider's own identifier because the provider
-- is authoritative about what a customer is actually charged. Neither is ever
-- accepted from a browser: a caller who could name the price could name a
-- cheaper one.

create table if not exists procli_billing_plans (
  plan_id text primary key,
  name text not null,
  status text not null default 'available'
    check (status in ('available', 'legacy')),
  -- Entitlements as columns rather than JSON: they are queried, compared and
  -- constrained, and a null here means unmetered rather than absent.
  active_projects integer check (active_projects is null or active_projects >= 0),
  builder_seats integer check (builder_seats is null or builder_seats >= 0),
  buyer_seats integer check (buyer_seats is null or buyer_seats >= 0),
  repository_runs_per_period integer
    check (repository_runs_per_period is null or repository_runs_per_period >= 0),
  evidence_storage_bytes bigint
    check (evidence_storage_bytes is null or evidence_storage_bytes >= 0),
  acceptance_pack_exports boolean not null default false,
  advanced_exports boolean not null default false,
  retention_days integer check (retention_days is null or retention_days > 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists procli_billing_prices (
  provider_price_id text primary key,
  plan_id text not null references procli_billing_plans(plan_id) on delete restrict,
  billing_interval text not null check (billing_interval in ('monthly', 'annual')),
  -- Minor units and an explicit currency. Never a float: a rounding error in a
  -- recurring charge is a rounding error that recurs.
  amount_minor bigint not null check (amount_minor >= 0),
  currency text not null check (currency in ('USD', 'EUR', 'GBP', 'JPY')),
  active boolean not null default true,
  created_at timestamptz not null default now()
);

create unique index if not exists procli_billing_prices_active_idx
  on procli_billing_prices (plan_id, billing_interval)
  where active;

-- Plans and prices are catalogue data, identical for every tenant, and are
-- deliberately not row-level-security tables: there is nothing tenant-specific
-- in them to isolate, and every workspace may see what it could buy.

create table if not exists procli_subscriptions (
  subscription_id text not null,
  tenant_id text not null references procli_tenants(id) on delete cascade,
  plan_id text not null references procli_billing_plans(plan_id) on delete restrict,
  status text not null
    check (status in ('trialing', 'active', 'past_due', 'suspended', 'cancelled', 'expired')),
  billing_interval text not null check (billing_interval in ('monthly', 'annual')),
  provider_customer_id text,
  provider_subscription_id text,
  current_period_start timestamptz,
  current_period_end timestamptz,
  trial_ends_at timestamptz,
  grace_ends_at timestamptz,
  cancel_at_period_end boolean not null default false,
  cancelled_at timestamptz,
  -- The provider event that last moved this row. Webhooks are authoritative but
  -- unordered, so an event older than this is discarded rather than replayed
  -- backwards — otherwise a retried `updated` resurrects a cancelled
  -- subscription.
  last_event_at timestamptz,
  last_event_id text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (tenant_id, subscription_id)
);

-- One live subscription per workspace. Two would make "what may this workspace
-- do" ambiguous, and the ambiguity would be resolved differently by whichever
-- query ran first.
create unique index if not exists procli_subscriptions_one_live_idx
  on procli_subscriptions (tenant_id)
  where status in ('trialing', 'active', 'past_due', 'suspended');

-- Resolves an inbound webhook to a tenant before a tenant is known.
create unique index if not exists procli_subscriptions_provider_idx
  on procli_subscriptions (provider_subscription_id)
  where provider_subscription_id is not null;

alter table procli_subscriptions enable row level security;
alter table procli_subscriptions force row level security;
create policy procli_subscriptions_isolation on procli_subscriptions
  using (tenant_id = procli_current_tenant_id())
  with check (tenant_id = procli_current_tenant_id());

/*
 * Invoices, as references rather than as a ledger.
 *
 * Procli does not compute what a customer owes — the provider does, and keeping
 * our own arithmetic beside it would only create a second number to disagree
 * with. What is stored is enough to show a billing history and to link out:
 * amounts as the provider stated them, and its own identifiers.
 */
create table if not exists procli_billing_invoices (
  invoice_id text not null,
  tenant_id text not null references procli_tenants(id) on delete cascade,
  provider_invoice_id text not null,
  status text not null
    check (status in ('draft', 'open', 'paid', 'uncollectible', 'void', 'refunded', 'disputed')),
  amount_minor bigint not null,
  currency text not null check (currency in ('USD', 'EUR', 'GBP', 'JPY')),
  -- Tax and customer metadata as the provider supplied them. Never computed
  -- here: tax determination is the provider's job and getting it wrong is not
  -- a bug we are equipped to own.
  provider_metadata_json jsonb not null default '{}'::jsonb,
  issued_at timestamptz,
  paid_at timestamptz,
  hosted_url text,
  created_at timestamptz not null default now(),
  primary key (tenant_id, invoice_id)
);

create unique index if not exists procli_billing_invoices_provider_idx
  on procli_billing_invoices (provider_invoice_id);

alter table procli_billing_invoices enable row level security;
alter table procli_billing_invoices force row level security;
create policy procli_billing_invoices_isolation on procli_billing_invoices
  using (tenant_id = procli_current_tenant_id())
  with check (tenant_id = procli_current_tenant_id());

/*
 * Metered usage per billing period.
 *
 * Only for the meters that reset — repository runs. Seats and active projects
 * are counted from the tables that own them, because a counter that can drift
 * from the thing it counts will eventually drift, and the failure mode is
 * refusing a customer an action they are entitled to.
 */
create table if not exists procli_billing_usage (
  tenant_id text not null references procli_tenants(id) on delete cascade,
  period_start timestamptz not null,
  meter text not null check (meter in ('repository_runs')),
  used bigint not null default 0 check (used >= 0),
  updated_at timestamptz not null default now(),
  primary key (tenant_id, period_start, meter)
);

alter table procli_billing_usage enable row level security;
alter table procli_billing_usage force row level security;
create policy procli_billing_usage_isolation on procli_billing_usage
  using (tenant_id = procli_current_tenant_id())
  with check (tenant_id = procli_current_tenant_id());

create table if not exists procli_billing_events (
  provider text not null,
  event_id text not null,
  event_type text not null,
  event_at timestamptz not null,
  received_at timestamptz not null default now(),
  processed_at timestamptz,
  primary key (provider, event_id)
);

-- Supports the webhook-age and backlog metrics without scanning the table.
create index if not exists procli_billing_events_unprocessed_idx
  on procli_billing_events (received_at)
  where processed_at is null;

/*
 * Records a webhook delivery exactly once.
 *
 * Returns true the first time an event id is seen and false afterwards, in one
 * statement, so two concurrent deliveries of the same retry cannot both decide
 * they are first. This is the replay guard: signature verification proves the
 * provider sent it, and this proves we have not already acted on it.
 *
 * Deliberately global rather than tenant-scoped, because it runs before the
 * tenant is known — the event has to be resolved to a subscription first.
 */
create or replace function procli_record_billing_event(
  p_provider text,
  p_event_id text,
  p_event_type text,
  p_event_at timestamptz
)
returns boolean
language plpgsql security definer
set search_path = pg_catalog, public
as $$
declare v_inserted boolean;
begin
  insert into public.procli_billing_events (provider, event_id, event_type, event_at)
  values (p_provider, p_event_id, p_event_type, p_event_at)
  on conflict (provider, event_id) do nothing
  returning true into v_inserted;

  return coalesce(v_inserted, false);
end
$$;
