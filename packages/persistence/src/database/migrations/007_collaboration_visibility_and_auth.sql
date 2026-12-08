-- Builder-buyer collaboration: visibility profiles and the authentication lookup.
--
-- ---------------------------------------------------------------------------
-- Visibility profiles
-- ---------------------------------------------------------------------------
--
-- What a given member is permitted to see. Enforced by the server serializers,
-- which build each response by whitelist — a field the profile excludes is
-- absent from the payload rather than hidden by the client.
--
-- File paths and line numbers are separate flags from code excerpts on purpose.
-- A buyer can legitimately be told "this is in the checkout handler at line 40"
-- as a way to reason about scope, without being shown the code itself.

create table if not exists procli_visibility_profiles (
  id text primary key,
  tenant_id text not null references procli_tenants(id) on delete cascade,
  name text not null,
  code_visibility text not null default 'none'
    check (code_visibility in ('none', 'selected_excerpts', 'all_evidence_excerpts')),
  show_file_paths boolean not null default false,
  show_line_numbers boolean not null default false,
  show_quality_details boolean not null default true,
  show_security_details boolean not null default true,
  show_engine_limitations boolean not null default true,
  show_internal_builder_notes boolean not null default false,
  allow_export boolean not null default true,
  created_by text references procli_collaboration_users(id),
  created_at timestamptz not null default now(),
  unique (tenant_id, name)
);

alter table procli_visibility_profiles enable row level security;
alter table procli_visibility_profiles force row level security;
create policy procli_visibility_profiles_isolation on procli_visibility_profiles
  using (tenant_id = procli_current_tenant_id())
  with check (tenant_id = procli_current_tenant_id());

-- ---------------------------------------------------------------------------
-- Authentication lookup
-- ---------------------------------------------------------------------------
--
-- Resolving who is calling is circular under row-level security. The policy on
-- procli_collaboration_users grants visibility through tenant or project
-- membership, but membership cannot be consulted until the caller is known, and
-- the caller is not known until the row is read.
--
-- The controlled way out is a SECURITY DEFINER function: it runs with the
-- definer's rights, so it can read the row, but it is deliberately narrow —
-- it takes an ALREADY-AUTHENTICATED procli_users.id (established against
-- procli_api_keys, which carries no RLS) and returns identity fields only. It
-- returns no tenant data, no project data, and nothing that could be used to
-- enumerate: an unknown id yields no rows.
--
-- search_path is pinned so a caller cannot shadow procli_collaboration_users
-- with a table of their own and have the definer's rights applied to it.

create or replace function procli_authenticate_collaboration_user(
  p_procli_user_id text
)
returns table (
  id text,
  email text,
  display_name text,
  status text,
  procli_user_id text
)
language sql
security definer
set search_path = pg_catalog, public
stable
as $$
  select
    u.id,
    u.email,
    u.display_name,
    u.status,
    u.procli_user_id
  from public.procli_collaboration_users u
  where u.procli_user_id = p_procli_user_id
    and u.status = 'active'
$$;

-- The lookup by email exists for the invitation-acceptance flow, where the
-- caller proves control of an address before any membership exists. Same
-- narrowness: identity fields only, active users only.
create or replace function procli_authenticate_collaboration_user_by_email(
  p_email text
)
returns table (
  id text,
  email text,
  display_name text,
  status text,
  procli_user_id text
)
language sql
security definer
set search_path = pg_catalog, public
stable
as $$
  select
    u.id,
    u.email,
    u.display_name,
    u.status,
    u.procli_user_id
  from public.procli_collaboration_users u
  where lower(u.email) = lower(p_email)
    and u.status = 'active'
$$;

-- Memberships are what turn an identity into an authorised actor. Reading them
-- requires knowing the tenant, which is what the caller is trying to discover,
-- so this too is definer-rights and narrow: it lists only the memberships of
-- the given user, and only their scope fields.
create or replace function procli_list_memberships_for_user(
  p_user_id text
)
returns table (
  project_id text,
  tenant_id text,
  organization_id text,
  role text,
  status text,
  is_project_owner boolean,
  visibility_profile_id text
)
language sql
security definer
set search_path = pg_catalog, public
stable
as $$
  select
    m.project_id,
    m.tenant_id,
    m.organization_id,
    m.role,
    m.status,
    m.is_project_owner,
    m.visibility_profile_id
  from public.procli_project_memberships m
  where m.user_id = p_user_id
    and m.status = 'active'
$$;

-- Definer-rights functions are executable by anyone who can reach the database
-- unless restricted, so limit them to the roles that actually authenticate.
do $$
begin
  execute 'revoke all on function procli_authenticate_collaboration_user(text) from public';
  execute 'revoke all on function procli_authenticate_collaboration_user_by_email(text) from public';
  execute 'revoke all on function procli_list_memberships_for_user(text) from public';
exception
  when insufficient_privilege then
    raise notice 'Could not revoke function execution from public.';
end
$$;
