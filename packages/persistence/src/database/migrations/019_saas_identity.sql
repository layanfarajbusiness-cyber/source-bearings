-- Clerk-backed SaaS identity and tenant-scoped API keys.
-- Forward-only: this extends the beta and collaboration models without
-- rewriting any historical migration.

alter table procli_users
  add column if not exists clerk_user_id text,
  add column if not exists lifecycle_state text not null default 'active',
  add column if not exists primary_email_verified_at timestamptz,
  add column if not exists deleted_at timestamptz;

create unique index if not exists procli_users_clerk_user_id_idx
  on procli_users (clerk_user_id) where clerk_user_id is not null;

alter table procli_tenants
  add column if not exists workspace_type text not null default 'organization',
  add column if not exists clerk_organization_id text,
  add column if not exists owner_user_id text references procli_users(id) on delete set null,
  add column if not exists updated_at timestamptz not null default now(),
  add column if not exists deleted_at timestamptz;

do $$ begin
  alter table procli_tenants add constraint procli_tenants_workspace_type_check
    check (workspace_type in ('personal', 'organization'));
exception when duplicate_object then null; end $$;

create unique index if not exists procli_tenants_clerk_org_idx
  on procli_tenants (clerk_organization_id) where clerk_organization_id is not null;
create unique index if not exists procli_tenants_personal_owner_idx
  on procli_tenants (owner_user_id) where workspace_type = 'personal' and deleted_at is null;

alter table procli_collaboration_users
  add column if not exists clerk_user_id text,
  add column if not exists deleted_at timestamptz;

create unique index if not exists procli_collaboration_users_clerk_idx
  on procli_collaboration_users (clerk_user_id) where clerk_user_id is not null;

create table if not exists procli_external_identities (
  provider text not null check (provider in ('clerk')),
  external_id text not null,
  user_id text references procli_users(id) on delete cascade,
  tenant_id text references procli_tenants(id) on delete cascade,
  identity_type text not null check (identity_type in ('user', 'organization')),
  lifecycle_state text not null default 'active'
    check (lifecycle_state in ('active', 'disabled', 'deleted')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (provider, external_id),
  check (
    (identity_type = 'user' and user_id is not null and tenant_id is null) or
    (identity_type = 'organization' and tenant_id is not null and user_id is null)
  )
);

-- Give every pre-SaaS user an idempotent personal workspace. This also gives
-- existing beta API keys a real tenant instead of inventing a shared tenant.
insert into procli_tenants (id, name, slug, status, workspace_type, owner_user_id)
select
  'tenant_personal_' || substr(md5(u.id), 1, 24),
  coalesce(nullif(u.display_name, ''), split_part(u.email, '@', 1)) || '''s workspace',
  'personal-' || substr(md5(u.id), 1, 24),
  case when u.status = 'disabled' then 'suspended' else 'active' end,
  'personal',
  u.id
from procli_users u
on conflict do nothing;

insert into procli_collaboration_users
  (id, email, display_name, status, procli_user_id, clerk_user_id, created_at, updated_at)
select
  'collab_' || substr(md5(u.id), 1, 24),
  lower(u.email),
  coalesce(nullif(u.display_name, ''), split_part(u.email, '@', 1)),
  case when u.status = 'disabled' then 'disabled' else 'active' end,
  u.id,
  u.clerk_user_id,
  u.created_at,
  u.updated_at
from procli_users u
on conflict (email) do update set
  procli_user_id = coalesce(procli_collaboration_users.procli_user_id, excluded.procli_user_id),
  clerk_user_id = coalesce(procli_collaboration_users.clerk_user_id, excluded.clerk_user_id),
  updated_at = greatest(procli_collaboration_users.updated_at, excluded.updated_at);

insert into procli_organizations
  (id, tenant_id, name, organization_type, is_external)
select
  'org_personal_' || substr(md5(u.id), 1, 24),
  'tenant_personal_' || substr(md5(u.id), 1, 24),
  coalesce(nullif(u.display_name, ''), split_part(u.email, '@', 1)) || '''s workspace',
  'builder',
  false
from procli_users u
on conflict (id) do nothing;

insert into procli_tenant_memberships (tenant_id, user_id, role, status)
select
  'tenant_personal_' || substr(md5(u.id), 1, 24),
  cu.id,
  'TENANT_OWNER',
  case when u.status = 'disabled' then 'suspended' else 'active' end
from procli_users u
join procli_collaboration_users cu on cu.procli_user_id = u.id
on conflict (tenant_id, user_id) do update set status = excluded.status;

alter table procli_api_keys
  add column if not exists tenant_id text,
  add column if not exists name text not null default 'CLI key',
  add column if not exists created_by_user_id text references procli_users(id) on delete cascade,
  add column if not exists rotated_from_id text references procli_api_keys(id) on delete set null,
  add column if not exists expires_at timestamptz;

update procli_api_keys k set
  tenant_id = 'tenant_personal_' || substr(md5(k.user_id), 1, 24),
  created_by_user_id = k.user_id
where tenant_id is null or created_by_user_id is null;

alter table procli_api_keys alter column tenant_id set not null;
alter table procli_api_keys alter column created_by_user_id set not null;
do $$ begin
  alter table procli_api_keys add constraint procli_api_keys_tenant_fk
    foreign key (tenant_id) references procli_tenants(id) on delete cascade;
exception when duplicate_object then null; end $$;

drop index if exists procli_api_keys_one_active_per_user_idx;
create index if not exists procli_api_keys_tenant_user_idx
  on procli_api_keys (tenant_id, user_id, created_at desc);
create unique index if not exists procli_api_keys_active_name_idx
  on procli_api_keys (tenant_id, user_id, lower(name)) where status = 'active';

alter table procli_usage_counters add column if not exists tenant_id text;
update procli_usage_counters c set tenant_id = k.tenant_id
from procli_api_keys k where c.api_key_id = k.id and c.tenant_id is null;
alter table procli_usage_counters alter column tenant_id set not null;
do $$ begin
  alter table procli_usage_counters add constraint procli_usage_counters_tenant_fk
    foreign key (tenant_id) references procli_tenants(id) on delete cascade;
exception when duplicate_object then null; end $$;

alter table procli_scan_events add column if not exists tenant_id text;
update procli_scan_events e set tenant_id = k.tenant_id
from procli_api_keys k where e.api_key_id = k.id and e.tenant_id is null;
alter table procli_scan_events alter column tenant_id set not null;
do $$ begin
  alter table procli_scan_events add constraint procli_scan_events_tenant_fk
    foreign key (tenant_id) references procli_tenants(id) on delete cascade;
exception when duplicate_object then null; end $$;

-- RLS on beta tables is now possible because every row has a tenant.
alter table procli_api_keys enable row level security;
alter table procli_api_keys force row level security;
drop policy if exists procli_api_keys_isolation on procli_api_keys;
create policy procli_api_keys_isolation on procli_api_keys
  using (tenant_id = procli_current_tenant_id())
  with check (tenant_id = procli_current_tenant_id());

alter table procli_usage_counters enable row level security;
alter table procli_usage_counters force row level security;
drop policy if exists procli_usage_counters_isolation on procli_usage_counters;
create policy procli_usage_counters_isolation on procli_usage_counters
  using (tenant_id = procli_current_tenant_id())
  with check (tenant_id = procli_current_tenant_id());

alter table procli_scan_events enable row level security;
alter table procli_scan_events force row level security;
drop policy if exists procli_scan_events_isolation on procli_scan_events;
create policy procli_scan_events_isolation on procli_scan_events
  using (tenant_id = procli_current_tenant_id())
  with check (tenant_id = procli_current_tenant_id());

-- First-request provisioning. The function is idempotent and owns the entire
-- user + personal-workspace transaction. Execution is granted only to runtime
-- roles by the role provisioner.
create or replace function procli_provision_clerk_user(
  p_clerk_user_id text,
  p_email text,
  p_display_name text,
  p_email_verified boolean default true
)
returns table (procli_user_id text, collaboration_user_id text, personal_tenant_id text)
language plpgsql security definer
set search_path = pg_catalog, public
as $$
declare
  v_user_id text;
  v_collab_id text;
  v_tenant_id text;
  v_email text := lower(trim(p_email));
begin
  if p_clerk_user_id is null or p_clerk_user_id = '' or v_email = '' then
    raise exception 'verified Clerk user id and email are required';
  end if;

  select id into v_user_id from public.procli_users where clerk_user_id = p_clerk_user_id;
  if v_user_id is null then
    select id into v_user_id from public.procli_users where email = v_email;
  end if;
  v_user_id := coalesce(v_user_id, 'user_' || substr(md5(p_clerk_user_id), 1, 28));

  insert into public.procli_users
    (id, email, display_name, clerk_user_id, status, lifecycle_state,
     primary_email_verified_at, created_at, updated_at)
  values
    (v_user_id, v_email, nullif(trim(p_display_name), ''), p_clerk_user_id,
     'active', 'active', case when p_email_verified then now() else null end, now(), now())
  on conflict (id) do update set
    email = excluded.email,
    display_name = excluded.display_name,
    clerk_user_id = excluded.clerk_user_id,
    status = 'active', lifecycle_state = 'active', deleted_at = null,
    primary_email_verified_at = coalesce(excluded.primary_email_verified_at,
      public.procli_users.primary_email_verified_at), updated_at = now();

  insert into public.procli_external_identities
    (provider, external_id, user_id, identity_type, lifecycle_state)
  values ('clerk', p_clerk_user_id, v_user_id, 'user', 'active')
  on conflict (provider, external_id) do update set
    user_id = excluded.user_id, lifecycle_state = 'active', updated_at = now();

  v_tenant_id := 'tenant_personal_' || substr(md5(v_user_id), 1, 24);
  perform set_config('app.tenant_id', v_tenant_id, true);
  perform set_config('app.user_id', v_user_id, true);

  insert into public.procli_tenants
    (id, name, slug, status, workspace_type, owner_user_id, created_at, updated_at)
  values
    (v_tenant_id, coalesce(nullif(trim(p_display_name), ''), split_part(v_email, '@', 1)) || '''s workspace',
     'personal-' || substr(md5(v_user_id), 1, 24), 'active', 'personal', v_user_id, now(), now())
  on conflict (id) do update set status = 'active', deleted_at = null, updated_at = now();

  v_collab_id := 'collab_' || substr(md5(v_user_id), 1, 24);
  insert into public.procli_collaboration_users
    (id, email, display_name, status, procli_user_id, clerk_user_id, created_at, updated_at)
  values
    (v_collab_id, v_email, coalesce(nullif(trim(p_display_name), ''), split_part(v_email, '@', 1)),
     'active', v_user_id, p_clerk_user_id, now(), now())
  on conflict (email) do update set
    display_name = excluded.display_name, status = 'active',
    procli_user_id = excluded.procli_user_id, clerk_user_id = excluded.clerk_user_id,
    deleted_at = null, updated_at = now()
  returning id into v_collab_id;

  insert into public.procli_organizations
    (id, tenant_id, name, organization_type, is_external, created_at)
  values
    ('org_personal_' || substr(md5(v_user_id), 1, 24), v_tenant_id,
     coalesce(nullif(trim(p_display_name), ''), split_part(v_email, '@', 1)) || '''s workspace',
     'builder', false, now())
  on conflict (id) do nothing;

  insert into public.procli_tenant_memberships (tenant_id, user_id, role, status, created_at)
  values (v_tenant_id, v_collab_id, 'TENANT_OWNER', 'active', now())
  on conflict (tenant_id, user_id) do update set role = 'TENANT_OWNER', status = 'active';

  return query select v_user_id, v_collab_id, v_tenant_id;
end
$$;

create or replace function procli_sync_clerk_organization(
  p_clerk_organization_id text,
  p_name text,
  p_slug text,
  p_deleted boolean default false
)
returns text
language plpgsql security definer
set search_path = pg_catalog, public
as $$
declare v_tenant_id text := 'tenant_org_' || substr(md5(p_clerk_organization_id), 1, 24);
begin
  perform set_config('app.tenant_id', v_tenant_id, true);
  insert into public.procli_tenants
    (id, name, slug, status, workspace_type, clerk_organization_id, created_at, updated_at, deleted_at)
  values
    (v_tenant_id, p_name, 'clerk-' || substr(md5(p_clerk_organization_id), 1, 24),
     case when p_deleted then 'closed' else 'active' end, 'organization',
     p_clerk_organization_id, now(), now(), case when p_deleted then now() else null end)
  on conflict (id) do update set
    name = excluded.name, status = excluded.status,
    clerk_organization_id = excluded.clerk_organization_id,
    updated_at = now(), deleted_at = excluded.deleted_at;

  insert into public.procli_external_identities
    (provider, external_id, tenant_id, identity_type, lifecycle_state)
  values ('clerk', p_clerk_organization_id, v_tenant_id, 'organization',
    case when p_deleted then 'deleted' else 'active' end)
  on conflict (provider, external_id) do update set
    tenant_id = excluded.tenant_id, lifecycle_state = excluded.lifecycle_state, updated_at = now();
  return v_tenant_id;
end
$$;

create or replace function procli_sync_clerk_membership(
  p_clerk_organization_id text,
  p_clerk_user_id text,
  p_role text,
  p_status text
)
returns void
language plpgsql security definer
set search_path = pg_catalog, public
as $$
declare v_tenant_id text; v_collab_id text; v_role text;
begin
  select t.id into v_tenant_id from public.procli_tenants t
    where t.clerk_organization_id = p_clerk_organization_id;
  select u.id into v_collab_id from public.procli_collaboration_users u
    where u.clerk_user_id = p_clerk_user_id;
  if v_tenant_id is null or v_collab_id is null then
    raise exception 'Clerk organization and user must be synchronized before membership';
  end if;
  perform set_config('app.tenant_id', v_tenant_id, true);
  perform set_config('app.user_id', v_collab_id, true);
  v_role := case
    when p_role in ('org:admin', 'admin', 'TENANT_ADMIN') then 'TENANT_ADMIN'
    when p_role in ('org:owner', 'owner', 'TENANT_OWNER') then 'TENANT_OWNER'
    else 'BUILDER_ENGINEER'
  end;
  insert into public.procli_tenant_memberships (tenant_id, user_id, role, status, created_at)
  values (v_tenant_id, v_collab_id, v_role,
    case when p_status = 'active' then 'active' else 'removed' end, now())
  on conflict (tenant_id, user_id) do update set role = excluded.role, status = excluded.status;
end
$$;

create or replace function procli_resolve_clerk_actor(
  p_clerk_user_id text,
  p_clerk_organization_id text default null
)
returns table (
  procli_user_id text,
  collaboration_user_id text,
  tenant_id text,
  tenant_name text,
  workspace_type text,
  membership_role text
)
language sql security definer
set search_path = pg_catalog, public
stable
as $$
  select pu.id, cu.id, t.id, t.name, t.workspace_type, m.role
  from public.procli_users pu
  join public.procli_collaboration_users cu on cu.procli_user_id = pu.id
  join public.procli_tenant_memberships m on m.user_id = cu.id and m.status = 'active'
  join public.procli_tenants t on t.id = m.tenant_id and t.status = 'active' and t.deleted_at is null
  where pu.clerk_user_id = p_clerk_user_id
    and pu.status = 'active' and pu.lifecycle_state = 'active' and pu.deleted_at is null
    and cu.status = 'active' and cu.deleted_at is null
    and (
      (p_clerk_organization_id is null and t.workspace_type = 'personal' and t.owner_user_id = pu.id)
      or (p_clerk_organization_id is not null and t.clerk_organization_id = p_clerk_organization_id)
    )
  limit 1
$$;

create or replace function procli_list_clerk_workspaces(p_clerk_user_id text)
returns table (tenant_id text, name text, workspace_type text, clerk_organization_id text, role text)
language sql security definer
set search_path = pg_catalog, public
stable
as $$
  select t.id, t.name, t.workspace_type, t.clerk_organization_id, m.role
  from public.procli_users pu
  join public.procli_collaboration_users cu on cu.procli_user_id = pu.id
  join public.procli_tenant_memberships m on m.user_id = cu.id and m.status = 'active'
  join public.procli_tenants t on t.id = m.tenant_id and t.status = 'active' and t.deleted_at is null
  where pu.clerk_user_id = p_clerk_user_id and pu.status = 'active'
  order by t.workspace_type, lower(t.name)
$$;

create or replace function procli_deactivate_clerk_user(
  p_clerk_user_id text,
  p_deleted boolean
)
returns void
language plpgsql security definer
set search_path = pg_catalog, public
as $$
declare
  v_state text := case when p_deleted then 'deleted' else 'disabled' end;
begin
  update public.procli_users
     set status = 'disabled', lifecycle_state = v_state,
         deleted_at = case when p_deleted then now() else deleted_at end,
         updated_at = now()
   where clerk_user_id = p_clerk_user_id;

  update public.procli_collaboration_users
     set status = 'disabled',
         deleted_at = case when p_deleted then now() else deleted_at end,
         updated_at = now()
   where clerk_user_id = p_clerk_user_id;
end
$$;

revoke all on function procli_provision_clerk_user(text, text, text, boolean) from public;
revoke all on function procli_sync_clerk_organization(text, text, text, boolean) from public;
revoke all on function procli_sync_clerk_membership(text, text, text, text) from public;
revoke all on function procli_resolve_clerk_actor(text, text) from public;
revoke all on function procli_list_clerk_workspaces(text) from public;
revoke all on function procli_deactivate_clerk_user(text, boolean) from public;
