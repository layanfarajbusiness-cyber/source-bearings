-- Durable webhook/install handshakes, audit records, rate limits, and the
-- PostgreSQL-backed multi-tenant worker queue.

alter table procli_provider_installations
  add column if not exists status text not null default 'active',
  add column if not exists suspended_at timestamptz,
  add column if not exists deleted_at timestamptz,
  add column if not exists updated_at timestamptz not null default now();

do $$ begin
  alter table procli_provider_installations add constraint procli_provider_installations_status_check
    check (status in ('active', 'suspended', 'deleted'));
exception when duplicate_object then null; end $$;

create table if not exists procli_provider_repositories (
  tenant_id text not null references procli_tenants(id) on delete cascade,
  provider text not null check (provider in ('github')),
  installation_id text not null,
  provider_repository_id text not null,
  full_name text not null,
  active boolean not null default true,
  synchronized_at timestamptz not null default now(),
  primary key (tenant_id, provider, provider_repository_id),
  foreign key (tenant_id, provider, installation_id)
    references procli_provider_installations(tenant_id, provider, installation_id) on delete cascade
);

alter table procli_provider_repositories enable row level security;
alter table procli_provider_repositories force row level security;
create policy procli_provider_repositories_isolation on procli_provider_repositories
  using (tenant_id = procli_current_tenant_id())
  with check (tenant_id = procli_current_tenant_id());

create table if not exists procli_webhook_deliveries (
  provider text not null check (provider in ('clerk', 'github')),
  delivery_id text not null,
  event_type text not null,
  received_at timestamptz not null default now(),
  processed_at timestamptz,
  expires_at timestamptz not null,
  payload_sha256 text not null,
  primary key (provider, delivery_id)
);

create index if not exists procli_webhook_deliveries_expiry_idx
  on procli_webhook_deliveries (expires_at);

create table if not exists procli_github_install_states (
  tenant_id text not null references procli_tenants(id) on delete cascade,
  state_hash text not null,
  user_id text not null references procli_collaboration_users(id) on delete cascade,
  expires_at timestamptz not null,
  redeemed_at timestamptz,
  created_at timestamptz not null default now(),
  primary key (tenant_id, state_hash)
);

alter table procli_github_install_states enable row level security;
alter table procli_github_install_states force row level security;
create policy procli_github_install_states_isolation on procli_github_install_states
  using (tenant_id = procli_current_tenant_id())
  with check (tenant_id = procli_current_tenant_id());

create table if not exists procli_security_audit_log (
  id text not null,
  tenant_id text not null references procli_tenants(id) on delete cascade,
  actor_user_id text references procli_users(id) on delete set null,
  action text not null,
  target_type text not null,
  target_id text,
  correlation_id text,
  ip_hash text,
  metadata_json jsonb not null default '{}'::jsonb,
  occurred_at timestamptz not null default now(),
  primary key (tenant_id, id)
);

alter table procli_security_audit_log enable row level security;
alter table procli_security_audit_log force row level security;
create policy procli_security_audit_log_isolation on procli_security_audit_log
  using (tenant_id = procli_current_tenant_id())
  with check (tenant_id = procli_current_tenant_id());

-- Security history and the migration ledger are append-only. The role
-- provisioner discovers this trigger and withholds UPDATE/DELETE grants.
do $$ begin
  create trigger procli_security_audit_log_append_only
    before update or delete on procli_security_audit_log
    for each row execute function procli_reject_mutation();
exception when duplicate_object then null; end $$;

do $$ begin
  create trigger procli_schema_migrations_append_only
    before update or delete on procli_schema_migrations
    for each row execute function procli_reject_mutation();
exception when duplicate_object then null; end $$;

create table if not exists procli_rate_limit_windows (
  tenant_id text not null references procli_tenants(id) on delete cascade,
  subject_type text not null check (subject_type in ('user', 'tenant', 'api_key', 'ip')),
  subject_hash text not null,
  route_group text not null,
  window_start timestamptz not null,
  count integer not null default 0 check (count >= 0),
  expires_at timestamptz not null,
  primary key (tenant_id, subject_type, subject_hash, route_group, window_start)
);

alter table procli_rate_limit_windows enable row level security;
alter table procli_rate_limit_windows force row level security;
create policy procli_rate_limit_windows_isolation on procli_rate_limit_windows
  using (tenant_id = procli_current_tenant_id())
  with check (tenant_id = procli_current_tenant_id());

create table if not exists procli_jobs (
  id text not null,
  tenant_id text not null references procli_tenants(id) on delete cascade,
  kind text not null,
  deduplication_key text not null,
  payload_json jsonb not null,
  result_json jsonb,
  status text not null default 'queued'
    check (status in ('queued', 'processing', 'succeeded', 'dead', 'cancelled')),
  priority integer not null default 100,
  attempts integer not null default 0 check (attempts >= 0),
  max_attempts integer not null default 5 check (max_attempts between 1 and 25),
  available_at timestamptz not null default now(),
  lease_owner text,
  lease_token text,
  lease_expires_at timestamptz,
  last_error_code text,
  last_error_message text,
  created_by_user_id text references procli_users(id) on delete set null,
  created_at timestamptz not null default now(),
  started_at timestamptz,
  finished_at timestamptz,
  updated_at timestamptz not null default now(),
  primary key (tenant_id, id)
);

create unique index if not exists procli_jobs_active_dedup_idx
  on procli_jobs (tenant_id, kind, deduplication_key)
  where status in ('queued', 'processing');
create index if not exists procli_jobs_claim_idx
  on procli_jobs (status, available_at, priority, created_at);
create index if not exists procli_jobs_tenant_status_idx
  on procli_jobs (tenant_id, status, created_at desc);

alter table procli_jobs enable row level security;
alter table procli_jobs force row level security;
create policy procli_jobs_isolation on procli_jobs
  using (tenant_id = procli_current_tenant_id())
  with check (tenant_id = procli_current_tenant_id());

-- A narrow global API-key lookup. It reveals one active key's actor context
-- after the caller has already proved knowledge of the full high-entropy key.
create or replace function procli_authenticate_api_key(p_key_hash text)
returns table (
  api_key_id text,
  procli_user_id text,
  collaboration_user_id text,
  tenant_id text,
  key_prefix text,
  key_last4 text,
  key_name text
)
language sql security definer
set search_path = pg_catalog, public
stable
as $$
  select k.id, u.id, cu.id, k.tenant_id, k.key_prefix, k.key_last4, k.name
  from public.procli_api_keys k
  join public.procli_users u on u.id = k.user_id
  join public.procli_collaboration_users cu on cu.procli_user_id = u.id
  join public.procli_tenant_memberships m
    on m.tenant_id = k.tenant_id and m.user_id = cu.id and m.status = 'active'
  join public.procli_tenants t on t.id = k.tenant_id and t.status = 'active' and t.deleted_at is null
  where k.key_hash = p_key_hash and k.status = 'active'
    and (k.expires_at is null or k.expires_at > now())
    and u.status = 'active' and u.lifecycle_state = 'active' and u.deleted_at is null
    and cu.status = 'active' and cu.deleted_at is null
  limit 1
$$;

-- Global claim is deliberately available only through this function. The
-- worker role cannot SELECT arbitrary jobs across tenants; it gets one leased
-- row and then applies that row's tenant context for all tenant-owned reads.
create or replace function procli_claim_job(
  p_worker_id text,
  p_lease_token text,
  p_kinds text[],
  p_lease_seconds integer,
  p_global_limit integer,
  p_per_tenant_limit integer
)
returns table (
  id text,
  tenant_id text,
  kind text,
  payload_json jsonb,
  attempts integer,
  max_attempts integer,
  lease_token text
)
language plpgsql security definer
set search_path = pg_catalog, public
as $$
begin
  if p_lease_seconds < 10 or p_lease_seconds > 3600 then
    raise exception 'lease seconds out of range';
  end if;

  return query
  with candidate as (
    select j.tenant_id, j.id
    from public.procli_jobs j
    where j.kind = any(p_kinds)
      and (
        (j.status = 'queued' and j.available_at <= now()) or
        (j.status = 'processing' and j.lease_expires_at < now())
      )
      and j.attempts < j.max_attempts
      and (select count(*) from public.procli_jobs g where g.status = 'processing'
             and g.lease_expires_at >= now()) < greatest(1, p_global_limit)
      and (select count(*) from public.procli_jobs t where t.status = 'processing'
             and t.tenant_id = j.tenant_id and t.lease_expires_at >= now())
            < greatest(1, p_per_tenant_limit)
    order by j.priority asc, j.available_at asc, j.created_at asc
    for update skip locked
    limit 1
  ), claimed as (
    update public.procli_jobs j set
      status = 'processing', attempts = j.attempts + 1,
      lease_owner = p_worker_id, lease_token = p_lease_token,
      lease_expires_at = now() + make_interval(secs => p_lease_seconds),
      started_at = coalesce(j.started_at, now()), updated_at = now()
    from candidate c
    where j.tenant_id = c.tenant_id and j.id = c.id
    returning j.id, j.tenant_id, j.kind, j.payload_json, j.attempts, j.max_attempts, j.lease_token
  )
  select * from claimed;
end
$$;

create or replace function procli_complete_job(
  p_tenant_id text,
  p_job_id text,
  p_lease_token text,
  p_result_json jsonb
)
returns boolean
language sql security definer
set search_path = pg_catalog, public
as $$
  update public.procli_jobs set
    status = 'succeeded', result_json = p_result_json,
    lease_owner = null, lease_token = null, lease_expires_at = null,
    finished_at = now(), updated_at = now()
  where tenant_id = p_tenant_id and id = p_job_id and status = 'processing'
    and lease_token = p_lease_token
  returning true
$$;

create or replace function procli_fail_job(
  p_tenant_id text,
  p_job_id text,
  p_lease_token text,
  p_error_code text,
  p_safe_error_message text,
  p_backoff_seconds integer
)
returns text
language plpgsql security definer
set search_path = pg_catalog, public
as $$
declare v_status text;
begin
  update public.procli_jobs set
    status = case when attempts >= max_attempts then 'dead' else 'queued' end,
    available_at = now() + make_interval(secs => least(3600, greatest(1, p_backoff_seconds))),
    lease_owner = null, lease_token = null, lease_expires_at = null,
    last_error_code = left(p_error_code, 100),
    last_error_message = left(p_safe_error_message, 500),
    finished_at = case when attempts >= max_attempts then now() else null end,
    updated_at = now()
  where tenant_id = p_tenant_id and id = p_job_id and status = 'processing'
    and lease_token = p_lease_token
  returning status into v_status;
  return v_status;
end
$$;

create or replace function procli_tenant_for_github_installation(p_installation_id text)
returns text
language sql security definer
set search_path = pg_catalog, public
stable
as $$
  select tenant_id from public.procli_provider_installations
  where provider = 'github' and installation_id = p_installation_id
  limit 1
$$;

create or replace function procli_discover_worker_tenants()
returns table (tenant_id text)
language sql security definer
set search_path = pg_catalog, public
stable
as $$
  select distinct pending.tenant_id
  from (
    select o.tenant_id from public.procli_event_outbox o
      where o.published_at is null and (o.next_attempt_at is null or o.next_attempt_at <= now())
    union all
    select r.tenant_id from public.procli_attention_refresh_requests r where r.completed_at is null
    union all
    select j.tenant_id from public.procli_jobs j where j.status in ('queued', 'processing')
  ) pending
  join public.procli_tenants t on t.id = pending.tenant_id and t.status = 'active' and t.deleted_at is null
$$;

revoke all on function procli_authenticate_api_key(text) from public;
revoke all on function procli_claim_job(text, text, text[], integer, integer, integer) from public;
revoke all on function procli_complete_job(text, text, text, jsonb) from public;
revoke all on function procli_fail_job(text, text, text, text, text, integer) from public;
revoke all on function procli_tenant_for_github_installation(text) from public;
revoke all on function procli_discover_worker_tenants() from public;
