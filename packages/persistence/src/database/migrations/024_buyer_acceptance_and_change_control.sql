-- Buyer review, acceptance, change control and notifications.
--
-- Phase 2's aggregates — change orders, acceptance conditions — are stored as
-- documents in procli_aggregate_documents (migration 014), which already
-- carries row-level security, the version column used as the optimistic-
-- concurrency token, and the tenant predicate. Adding a table per aggregate
-- would mean a migration for every field one of them learned.
--
-- What needs real tables is everything the document store cannot do:
--
--   1. Resolve an invitation from a token before a tenant is known. Every
--      other read in this schema runs inside a tenant-bound transaction; an
--      invitee has no tenant yet, which is the whole point of an invitation.
--   2. Poll for work across tenants. The notification worker asks "what is due
--      to be sent anywhere", which no tenant-scoped document read can answer.
--   3. Hold commercial figures as fixed-precision decimals that SQL can total.
--      A change register kept only as JSON cannot be summed by the database.
--   4. Hold generated export bytes, for the same reason evidence bytes are not
--      in an aggregate: a change-order read should not pull a PDF through JSON.
--
-- Forward-only. Nothing here rewrites migrations 001-023.

-- ---------------------------------------------------------------------------
-- Invitation delivery and token resolution
-- ---------------------------------------------------------------------------

-- Delivery evidence, kept beside the invitation rather than inside it.
--
-- Separate columns rather than a JSON blob because each is independently
-- absent: a provider that gives no receipt leaves delivered_at null while
-- opened_at is set, and a column that is null means "we do not know" rather
-- than "it did not happen". A blob would let a writer omit the distinction.
alter table procli_invitations
  add column if not exists delivered_at timestamptz,
  add column if not exists opened_at timestamptz,
  add column if not exists provider_message_id text,
  add column if not exists delivery_failed_at timestamptz,
  add column if not exists delivery_failure_reason text,
  add column if not exists resend_count integer not null default 0,
  add column if not exists last_sent_at timestamptz not null default now(),
  add column if not exists invitation_message text;

-- One live invitation per address per project.
--
-- Partial on PENDING so an address that was invited, revoked and invited again
-- is fine, while two simultaneously valid credentials to the same mailbox are
-- not — both could be accepted, by two different accounts.
create unique index if not exists procli_invitations_live_idx
  on procli_invitations (tenant_id, project_id, lower(email))
  where status = 'PENDING';

create index if not exists procli_invitations_expiry_idx
  on procli_invitations (expires_at)
  where status = 'PENDING';

-- Resolving a token to the project it belongs to.
--
-- The one read in this schema that runs outside a tenant-bound transaction,
-- because the caller holding the token has no tenant yet. It is a SECURITY
-- DEFINER function rather than a relaxed policy so that the exception is
-- exactly one query with exactly one shape, reviewable in one place.
--
-- What it returns is the minimum needed to open a tenant-bound transaction and
-- do the real work: the ids, and nothing else. Not the email, not the role, not
-- the project name — a caller who guessed a token hash learns only that some
-- invitation exists, which they already knew by holding the hash.
--
-- The lookup is by exact hash. Nothing here compares tokens; the caller hashes
-- what was presented and looks the hash up, so a timing difference in this
-- function cannot leak a token's prefix.
create or replace function procli_resolve_invitation_token(p_token_hash text)
returns table (invitation_id text, tenant_id text, project_id text)
language sql
security definer
set search_path = public
stable
as $$
  select id, tenant_id, project_id
    from procli_invitations
   where token_hash = p_token_hash
   limit 1;
$$;

comment on function procli_resolve_invitation_token(text) is
  'Resolves an invitation token hash to its ids only. The single pre-tenant read; returns no invitation content.';

-- ---------------------------------------------------------------------------
-- Change order register
-- ---------------------------------------------------------------------------

-- The commercial register.
--
-- The change order document holds the whole record; this table exists so the
-- register can be listed, filtered and — the part a document cannot do —
-- totalled by the database. A finance question ("what have we approved on this
-- project") should not require reading every JSON document in the tenant.
--
-- cost_impact_minor is a bigint count of minor units and cost_impact_scale
-- says how many decimal places those units represent. Deliberately not
-- numeric(18,4): a fixed SQL scale would have to be either wrong for JPY (which
-- has none) or wrong for BHD (which has three), and storing minor units with
-- their scale means the stored integer is exactly what the domain holds. Both
-- are exact; neither is floating point, which is the rule that matters.
create table if not exists procli_change_orders (
  tenant_id text not null references procli_tenants(id) on delete cascade,
  change_order_id text not null,
  project_id text not null references procli_projects(id) on delete cascade,
  change_order_number text not null,
  state text not null,
  title text not null,
  reason text not null,
  originator_user_id text not null references procli_collaboration_users(id),
  originator_side text not null check (originator_side in ('BUILDER', 'BUYER')),
  current_scope_version integer not null check (current_scope_version >= 1),
  proposed_scope_version integer check (proposed_scope_version >= 1),
  currency text check (currency ~ '^[A-Z]{3}$'),
  cost_impact_minor bigint,
  cost_impact_scale integer check (cost_impact_scale between 0 and 6),
  tax_treatment text check (tax_treatment in ('EXCLUSIVE', 'INCLUSIVE', 'NOT_APPLICABLE')),
  schedule_impact_days integer,
  revised_target_date date,
  affects_accepted_scope boolean not null default false,
  implemented_in_snapshot_id text,
  decided_by text references procli_collaboration_users(id),
  decided_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (tenant_id, change_order_id),
  constraint procli_change_orders_state_check check (
    state in (
      'DRAFT', 'SUBMITTED', 'ASSESSMENT_REQUIRED', 'PROPOSAL_READY', 'BUYER_REVIEW',
      'APPROVED', 'REJECTED', 'WITHDRAWN', 'IMPLEMENTING', 'READY_FOR_VERIFICATION',
      'VERIFIED', 'CLOSED'
    )
  ),
  -- A cost is three fields or none. A currency without an amount, or an amount
  -- without a scale, is a figure that cannot be read back correctly.
  constraint procli_change_orders_cost_complete check (
    (currency is null and cost_impact_minor is null and cost_impact_scale is null)
    or (currency is not null and cost_impact_minor is not null and cost_impact_scale is not null)
  ),
  -- An approved change must name the scope version it created. Without it the
  -- commercial register and the delivery definition cannot be reconciled.
  constraint procli_change_orders_approved_has_version check (
    state <> 'APPROVED' or proposed_scope_version is not null
  )
);

create unique index if not exists procli_change_orders_number_idx
  on procli_change_orders (tenant_id, project_id, change_order_number);

create index if not exists procli_change_orders_project_idx
  on procli_change_orders (tenant_id, project_id, updated_at desc);

-- The open register: what is still waiting on somebody.
create index if not exists procli_change_orders_open_idx
  on procli_change_orders (tenant_id, project_id, state)
  where state not in ('REJECTED', 'WITHDRAWN', 'CLOSED');

alter table procli_change_orders enable row level security;
alter table procli_change_orders force row level security;
create policy procli_change_orders_isolation on procli_change_orders
  using (tenant_id = procli_current_tenant_id())
  with check (tenant_id = procli_current_tenant_id());

-- A decided change order's commercial terms are fixed.
--
-- The state may still advance through implementation and verification, and the
-- scope version it produced may be written once. Everything the parties agreed
-- to — the price, the currency, the tax treatment, the schedule — is refused.
create or replace function procli_change_order_terms_are_fixed()
returns trigger as $$
begin
  if old.state in ('APPROVED', 'REJECTED', 'IMPLEMENTING', 'READY_FOR_VERIFICATION',
                   'VERIFIED', 'CLOSED') then
    if new.currency is distinct from old.currency
       or new.cost_impact_minor is distinct from old.cost_impact_minor
       or new.cost_impact_scale is distinct from old.cost_impact_scale
       or new.tax_treatment is distinct from old.tax_treatment
       or new.schedule_impact_days is distinct from old.schedule_impact_days
       or new.change_order_number is distinct from old.change_order_number
       or new.decided_by is distinct from old.decided_by
       or new.decided_at is distinct from old.decided_at then
      raise exception 'the commercial terms of a decided change order are fixed';
    end if;
  end if;
  return new;
end;
$$ language plpgsql;

drop trigger if exists procli_change_order_terms_fixed on procli_change_orders;
create trigger procli_change_order_terms_fixed
  before update on procli_change_orders
  for each row execute function procli_change_order_terms_are_fixed();

-- ---------------------------------------------------------------------------
-- Acceptance condition register
-- ---------------------------------------------------------------------------

-- Conditions, indexed so the due ones can be found.
--
-- The reminder worker asks "which conditions fall due in the next week, across
-- every project" — a question with no tenant in it, which is why the due-date
-- index is not tenant-leading.
create table if not exists procli_acceptance_condition_register (
  tenant_id text not null references procli_tenants(id) on delete cascade,
  condition_id text not null,
  project_id text not null references procli_projects(id) on delete cascade,
  condition_code text not null,
  state text not null check (
    state in ('OPEN', 'IN_PROGRESS', 'SATISFACTION_CLAIMED', 'MET', 'WAIVED', 'FAILED')
  ),
  blocking boolean not null,
  responsible_party text not null check (responsible_party in ('BUILDER', 'BUYER', 'THIRD_PARTY')),
  responsible_user_id text references procli_collaboration_users(id),
  due_date date,
  verification_method text not null,
  subject_kind text not null,
  subject_id text not null,
  acceptance_record_id text,
  satisfied_snapshot_id text,
  satisfied_at timestamptz,
  -- Set when the reminder for this due date has been enqueued, so a worker
  -- running every hour does not send twenty-four reminders in a day.
  reminder_sent_at timestamptz,
  overdue_notified_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (tenant_id, condition_id)
);

create unique index if not exists procli_acceptance_condition_code_idx
  on procli_acceptance_condition_register (tenant_id, project_id, condition_code);

create index if not exists procli_acceptance_condition_project_idx
  on procli_acceptance_condition_register (tenant_id, project_id, state);

-- Cross-tenant, for the reminder worker. Partial on unsettled states so the
-- scan never walks conditions nobody has to act on.
create index if not exists procli_acceptance_condition_due_idx
  on procli_acceptance_condition_register (due_date)
  where due_date is not null and state not in ('MET', 'WAIVED');

alter table procli_acceptance_condition_register enable row level security;
alter table procli_acceptance_condition_register force row level security;
create policy procli_acceptance_condition_register_isolation
  on procli_acceptance_condition_register
  using (tenant_id = procli_current_tenant_id())
  with check (tenant_id = procli_current_tenant_id());

-- ---------------------------------------------------------------------------
-- Notification outbox
-- ---------------------------------------------------------------------------

-- Durable notifications.
--
-- Written in the same transaction as the state change that caused them, so a
-- notification cannot describe something that did not happen, and something
-- that happened cannot fail to notify because a mail provider was briefly down.
--
-- The body text is stored rather than rebuilt at send time. That is deliberate:
-- a message rebuilt later would say whatever the templates say *then*, and a
-- record of what someone was actually told is worth more than a record of what
-- they would be told today.
create table if not exists procli_notification_outbox (
  id text primary key,
  tenant_id text not null references procli_tenants(id) on delete cascade,
  project_id text not null references procli_projects(id) on delete cascade,
  kind text not null,
  channel text not null check (channel in ('EMAIL', 'IN_APP')),
  recipient_user_id text not null references procli_collaboration_users(id),
  recipient_email text not null,
  recipient_display_name text,
  subject text not null,
  body text not null,
  action_label text not null,
  -- Relative to the web app's origin, so one stored row renders correctly in
  -- every environment and can never carry a link to another deployment.
  target_path text not null,
  status text not null default 'PENDING'
    check (status in ('PENDING', 'SENDING', 'SENT', 'FAILED', 'ABANDONED')),
  attempts integer not null default 0,
  next_attempt_at timestamptz not null default now(),
  last_error text,
  provider_message_id text,
  -- The deduplication key. Unique globally, not per tenant: it already carries
  -- the object id, and a global constraint means a bug that produced the same
  -- key under two tenants fails loudly instead of mailing someone twice.
  idempotency_key text not null unique,
  created_at timestamptz not null default now(),
  sent_at timestamptz
);

-- The worker's claim query: what is due, oldest first, across every tenant.
create index if not exists procli_notification_outbox_due_idx
  on procli_notification_outbox (next_attempt_at)
  where status in ('PENDING', 'FAILED');

create index if not exists procli_notification_outbox_project_idx
  on procli_notification_outbox (tenant_id, project_id, created_at desc);

-- Row-level security still applies to everything except the worker, which
-- connects with a role that is granted this table explicitly. The policy is
-- what stops an API request reading another tenant's notification text.
alter table procli_notification_outbox enable row level security;
alter table procli_notification_outbox force row level security;
create policy procli_notification_outbox_isolation on procli_notification_outbox
  using (tenant_id = procli_current_tenant_id())
  with check (tenant_id = procli_current_tenant_id());

-- ---------------------------------------------------------------------------
-- Snapshot comparison and reacceptance
-- ---------------------------------------------------------------------------

-- What changed between two packages, and what it means.
--
-- Recorded rather than recomputed on read. The classification decides whether a
-- buyer is asked to accept again, so it has to be the same answer every time it
-- is shown — a comparison recomputed against live data would change its mind
-- when an engine version moved, and the buyer would be told something different
-- from what they were told yesterday with no event in between.
create table if not exists procli_package_comparisons (
  tenant_id text not null references procli_tenants(id) on delete cascade,
  comparison_id text not null,
  project_id text not null references procli_projects(id) on delete cascade,
  previous_package_id text not null,
  current_package_id text not null,
  previous_commit_sha text not null,
  current_commit_sha text not null,
  classification text not null,
  acceptance_effect text not null check (
    acceptance_effect in (
      'no_effect', 'review_recommended', 'reacceptance_required', 'emergency_change_review'
    )
  ),
  comparison_incomplete boolean not null default false,
  detail_json jsonb not null,
  -- Set when a buyer confirms they have seen what changed. Null while the
  -- acknowledgement is outstanding, which is what blocks a new decision.
  acknowledged_by text references procli_collaboration_users(id),
  acknowledged_at timestamptz,
  created_at timestamptz not null default now(),
  primary key (tenant_id, comparison_id)
);

create unique index if not exists procli_package_comparisons_pair_idx
  on procli_package_comparisons (tenant_id, previous_package_id, current_package_id);

create index if not exists procli_package_comparisons_project_idx
  on procli_package_comparisons (tenant_id, project_id, created_at desc);

alter table procli_package_comparisons enable row level security;
alter table procli_package_comparisons force row level security;
create policy procli_package_comparisons_isolation on procli_package_comparisons
  using (tenant_id = procli_current_tenant_id())
  with check (tenant_id = procli_current_tenant_id());

-- A recorded comparison is a historical finding. Only the acknowledgement may
-- be written after the fact.
create or replace function procli_package_comparison_is_immutable()
returns trigger as $$
begin
  if new.previous_package_id is distinct from old.previous_package_id
     or new.current_package_id is distinct from old.current_package_id
     or new.previous_commit_sha is distinct from old.previous_commit_sha
     or new.current_commit_sha is distinct from old.current_commit_sha
     or new.classification is distinct from old.classification
     or new.acceptance_effect is distinct from old.acceptance_effect
     or new.detail_json is distinct from old.detail_json then
    raise exception 'a recorded package comparison is immutable except for acknowledgement';
  end if;
  return new;
end;
$$ language plpgsql;

drop trigger if exists procli_package_comparison_immutable on procli_package_comparisons;
create trigger procli_package_comparison_immutable
  before update on procli_package_comparisons
  for each row execute function procli_package_comparison_is_immutable();

-- ---------------------------------------------------------------------------
-- Acceptance pack exports
-- ---------------------------------------------------------------------------

-- Generated acceptance packs.
--
-- A job row and its bytes. The job is durable because generation reads a lot of
-- records and a buyer clicking "download" should not hold an HTTP connection
-- open while it happens; the bytes are stored because a pack is a record of
-- what was handed over, and regenerating it later against live data would
-- produce a different document with the same name.
--
-- The visibility profile in force at generation is stored on the row. An export
-- already handed over cannot be retroactively narrowed, and a later widening
-- does not reach back into it.
create table if not exists procli_acceptance_pack_exports (
  tenant_id text not null references procli_tenants(id) on delete cascade,
  export_id text not null,
  project_id text not null references procli_projects(id) on delete cascade,
  review_package_id text not null,
  snapshot_id text not null,
  status text not null default 'PENDING'
    check (status in ('PENDING', 'GENERATING', 'READY', 'FAILED')),
  format text not null check (format in ('JSON', 'DOCUMENT')),
  visibility_profile_id text not null references procli_visibility_profiles(id),
  requested_by text not null references procli_collaboration_users(id),
  -- SHA-256 over the pack content, so a downloaded file can be checked against
  -- what the system says it generated.
  pack_hash text,
  content bytea,
  byte_size bigint check (byte_size >= 0),
  media_type text,
  filename text,
  failure_reason text,
  requested_at timestamptz not null default now(),
  generated_at timestamptz,
  primary key (tenant_id, export_id),
  -- A ready export has bytes and a hash. Anything else is a job that has not
  -- finished, and must not be downloadable.
  constraint procli_acceptance_pack_ready_check check (
    status <> 'READY'
    or (content is not null and pack_hash is not null and byte_size is not null
        and media_type is not null and filename is not null)
  )
);

create index if not exists procli_acceptance_pack_exports_project_idx
  on procli_acceptance_pack_exports (tenant_id, project_id, requested_at desc);

create index if not exists procli_acceptance_pack_exports_pending_idx
  on procli_acceptance_pack_exports (requested_at)
  where status in ('PENDING', 'GENERATING');

alter table procli_acceptance_pack_exports enable row level security;
alter table procli_acceptance_pack_exports force row level security;
create policy procli_acceptance_pack_exports_isolation on procli_acceptance_pack_exports
  using (tenant_id = procli_current_tenant_id())
  with check (tenant_id = procli_current_tenant_id());

-- ---------------------------------------------------------------------------
-- Abuse controls
-- ---------------------------------------------------------------------------

-- A counter for actions that can be aimed at someone who did not ask for them.
--
-- Invitations mail a stranger; a public token endpoint can be guessed at; a
-- file download can be pulled in a loop. All three need a limit that survives a
-- process restart, which an in-memory counter does not.
--
-- Keyed by bucket and subject rather than by user: the subject of an invitation
-- limit is the address being mailed, and the subject of a token limit is the
-- client address, neither of which is an authenticated user.
create table if not exists procli_rate_counters (
  bucket text not null,
  subject text not null,
  window_started_at timestamptz not null,
  count integer not null default 0,
  primary key (bucket, subject)
);

create index if not exists procli_rate_counters_window_idx
  on procli_rate_counters (window_started_at);

comment on table procli_rate_counters is
  'Durable abuse counters for invitations, public token endpoints and downloads. Not tenant-scoped: its subjects are addresses and clients, which exist before a tenant is known.';
