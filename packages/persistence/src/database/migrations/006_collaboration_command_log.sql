-- Builder-buyer collaboration: command log, domain events, outbox, audit trail.
--
-- Comes before the feature tables because every phase writes through it.
--
-- Three of these tables are append-only and have UPDATE and DELETE revoked at
-- the role level. That is the point of them: an event or an audit record that
-- can be edited afterwards is not evidence of anything. Corrections are new
-- rows, never rewrites.

-- ---------------------------------------------------------------------------
-- Idempotency
-- ---------------------------------------------------------------------------

-- One row per accepted command. A retry with the same id returns the recorded
-- response; the same id carrying a different payload is rejected rather than
-- replayed, which is why the payload hash is stored and not just the id.
create table if not exists procli_command_log (
  tenant_id text not null references procli_tenants(id) on delete cascade,
  command_id text not null,
  command_type text not null,
  project_id text references procli_projects(id) on delete cascade,
  actor_user_id text references procli_collaboration_users(id),
  payload_hash text not null,
  response_json jsonb not null,
  correlation_id text not null,
  recorded_at timestamptz not null default now(),
  primary key (tenant_id, command_id)
);

create index if not exists procli_command_log_recorded_idx
  on procli_command_log (tenant_id, recorded_at desc);

-- ---------------------------------------------------------------------------
-- Aggregate versions
-- ---------------------------------------------------------------------------

-- Aggregates carry their own `version` column for the optimistic-concurrency
-- UPDATE ... WHERE version = $expected, which is one atomic round-trip. This
-- table is the signal cursor only: it gives the outbox a monotonic position per
-- aggregate without taking a lock on the aggregate itself.
create table if not exists procli_aggregate_versions (
  tenant_id text not null references procli_tenants(id) on delete cascade,
  aggregate_type text not null,
  aggregate_id text not null,
  version integer not null default 0,
  updated_at timestamptz not null default now(),
  primary key (tenant_id, aggregate_type, aggregate_id)
);

-- ---------------------------------------------------------------------------
-- Per-project sequences
-- ---------------------------------------------------------------------------

-- Backs the human-facing codes (REQ-0041). Allocated inside the command
-- transaction with SELECT ... FOR UPDATE so two concurrent requests cannot
-- receive the same number.
create table if not exists procli_project_sequences (
  tenant_id text not null references procli_tenants(id) on delete cascade,
  project_id text not null references procli_projects(id) on delete cascade,
  sequence_name text not null,
  last_value integer not null default 0,
  primary key (project_id, sequence_name)
);

-- ---------------------------------------------------------------------------
-- Domain events (append-only)
-- ---------------------------------------------------------------------------

-- stream_version is the aggregate's version AFTER the event, so the unique
-- constraint makes a concurrent second writer fail on insert rather than
-- interleave two histories.
create table if not exists procli_domain_events (
  id text primary key,
  tenant_id text not null references procli_tenants(id) on delete cascade,
  project_id text references procli_projects(id) on delete cascade,
  stream_type text not null,
  stream_id text not null,
  stream_version integer not null,
  event_type text not null,
  payload_json jsonb not null default '{}'::jsonb,
  metadata_json jsonb not null default '{}'::jsonb,
  occurred_at timestamptz not null default now(),
  unique (stream_type, stream_id, stream_version)
);

create index if not exists procli_domain_events_stream_idx
  on procli_domain_events (tenant_id, stream_type, stream_id, stream_version);

create index if not exists procli_domain_events_project_time_idx
  on procli_domain_events (project_id, occurred_at desc);

-- ---------------------------------------------------------------------------
-- Outbox
-- ---------------------------------------------------------------------------

-- Carries invalidation signals only — object type, id and version, never the
-- object. A client receiving one refetches through the query path, where the
-- visibility profile is applied. `sequence` is monotonic per tenant so a
-- polling client can resume with ?since=.
create table if not exists procli_event_outbox (
  id text primary key,
  sequence bigserial not null,
  tenant_id text not null references procli_tenants(id) on delete cascade,
  project_id text references procli_projects(id) on delete cascade,
  event_id text references procli_domain_events(id) on delete cascade,
  topic text not null,
  signal_json jsonb not null,
  published_at timestamptz,
  attempts integer not null default 0,
  next_attempt_at timestamptz,
  created_at timestamptz not null default now()
);

create index if not exists procli_event_outbox_unpublished_idx
  on procli_event_outbox (published_at, next_attempt_at)
  where published_at is null;

create index if not exists procli_event_outbox_cursor_idx
  on procli_event_outbox (tenant_id, sequence);

-- ---------------------------------------------------------------------------
-- Audit trail (append-only)
-- ---------------------------------------------------------------------------

-- The sixteen things §28 requires of every critical event. Nullable columns
-- record absence explicitly — an action outside any snapshot, a creation with
-- no prior state — rather than leaving the field unconsidered.
--
-- ip_address and user_agent are recorded "according to privacy policy": a
-- deployment that does not retain them writes null.
create table if not exists procli_audit_log (
  id text primary key,
  tenant_id text not null references procli_tenants(id) on delete cascade,
  project_id text not null references procli_projects(id) on delete cascade,
  actor_user_id text not null references procli_collaboration_users(id),
  actor_role text not null,
  organization_id text not null references procli_organizations(id),
  snapshot_id text references procli_repository_snapshots(id) on delete set null,
  object_type text not null,
  object_id text not null,
  event text not null,
  old_state text,
  new_state text,
  occurred_at timestamptz not null default now(),
  correlation_id text not null,
  ip_address text,
  user_agent text,
  command_id text not null,
  visibility_profile_id text not null,
  reason text
);

create index if not exists procli_audit_log_object_idx
  on procli_audit_log (tenant_id, object_type, object_id, occurred_at desc);

create index if not exists procli_audit_log_actor_idx
  on procli_audit_log (tenant_id, actor_user_id, occurred_at desc);

create index if not exists procli_audit_log_project_time_idx
  on procli_audit_log (project_id, occurred_at desc);

-- ---------------------------------------------------------------------------
-- Append-only enforcement
-- ---------------------------------------------------------------------------

-- An event or audit record that can be rewritten is not evidence of anything.
--
-- REVOKE alone does not achieve this. A table's owner holds its privileges
-- implicitly rather than through a grant, so revoking from PUBLIC leaves the
-- owner able to update and delete — and the application connects as the owner
-- in the deployments this targets. The revoke is kept for non-owner roles, but
-- the actual enforcement is a trigger, which applies to everyone including the
-- owner and fails loudly rather than silently doing nothing.
--
-- Corrections are new rows: a superseding event, an amended finding record.
-- Never a rewrite.

-- UPDATE is refused unconditionally: there is no legitimate reason to rewrite
-- a recorded event or audit row.
--
-- DELETE is refused too, but with one deliberate escape hatch. Retention and
-- offboarding (§24) do have to remove history eventually, and a cascade from
-- deleting a tenant has to be able to complete. Rather than leaving deletion
-- open, the retention job announces itself by setting a transaction-local flag;
-- an ordinary application transaction never sets it and therefore can never
-- delete. The flag cannot enable an UPDATE.
create or replace function procli_reject_mutation() returns trigger
  language plpgsql
as $$
begin
  if tg_op = 'DELETE'
     and coalesce(current_setting('app.allow_history_deletion', true), 'off') = 'on'
  then
    return old;
  end if;

  raise exception
    'permission denied: % is append-only; record a superseding row instead of rewriting history',
    tg_table_name
    using errcode = 'insufficient_privilege';
end;
$$;

do $$
begin
  execute 'revoke update, delete on procli_domain_events from public';
  execute 'revoke update, delete on procli_audit_log from public';
  execute 'revoke update, delete on procli_command_log from public';
exception
  when insufficient_privilege then
    raise notice 'Could not revoke from public; the append-only triggers still apply.';
end
$$;

drop trigger if exists procli_domain_events_append_only on procli_domain_events;
create trigger procli_domain_events_append_only
  before update or delete on procli_domain_events
  for each row execute function procli_reject_mutation();

drop trigger if exists procli_audit_log_append_only on procli_audit_log;
create trigger procli_audit_log_append_only
  before update or delete on procli_audit_log
  for each row execute function procli_reject_mutation();

-- The command log is append-only for the same reason: the recorded response is
-- what a retry receives, so a rewrite would change what an already-answered
-- request is deemed to have returned.
drop trigger if exists procli_command_log_append_only on procli_command_log;
create trigger procli_command_log_append_only
  before update or delete on procli_command_log
  for each row execute function procli_reject_mutation();

-- ---------------------------------------------------------------------------
-- Row-level security
-- ---------------------------------------------------------------------------

alter table procli_command_log enable row level security;
alter table procli_command_log force row level security;
create policy procli_command_log_isolation on procli_command_log
  using (tenant_id = procli_current_tenant_id())
  with check (tenant_id = procli_current_tenant_id());

alter table procli_aggregate_versions enable row level security;
alter table procli_aggregate_versions force row level security;
create policy procli_aggregate_versions_isolation on procli_aggregate_versions
  using (tenant_id = procli_current_tenant_id())
  with check (tenant_id = procli_current_tenant_id());

alter table procli_project_sequences enable row level security;
alter table procli_project_sequences force row level security;
create policy procli_project_sequences_isolation on procli_project_sequences
  using (tenant_id = procli_current_tenant_id())
  with check (tenant_id = procli_current_tenant_id());

alter table procli_domain_events enable row level security;
alter table procli_domain_events force row level security;
create policy procli_domain_events_isolation on procli_domain_events
  using (tenant_id = procli_current_tenant_id())
  with check (tenant_id = procli_current_tenant_id());

alter table procli_event_outbox enable row level security;
alter table procli_event_outbox force row level security;
create policy procli_event_outbox_isolation on procli_event_outbox
  using (tenant_id = procli_current_tenant_id())
  with check (tenant_id = procli_current_tenant_id());

alter table procli_audit_log enable row level security;
alter table procli_audit_log force row level security;
create policy procli_audit_log_isolation on procli_audit_log
  using (tenant_id = procli_current_tenant_id())
  with check (tenant_id = procli_current_tenant_id());
