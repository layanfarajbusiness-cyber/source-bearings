-- Builder-buyer collaboration: identity, tenancy, repositories, snapshots.
--
-- Additive. No existing procli_* table is altered.
--
-- Row-level security is enabled on every table here and the connecting role
-- must NOT have BYPASSRLS. Supabase's default `postgres` role does have it,
-- which would make every policy below silently inert — the queries succeed and
-- the policies simply never apply. `create-collaboration-store.ts` asserts this
-- at startup and refuses to boot in production when it is true.
--
-- RLS owns the tenant boundary only. Project-level narrowing (a buyer sees one
-- project, not the whole tenant) stays in the application layer, where the
-- share and grant graph lives; encoding that graph in policies would make them
-- as complex as the domain and impossible to test without a live database.
--
-- Privacy: source code is never stored. Provenance ranges are, because they are
-- the evidence anchors; the visibility serializers decide who may see them.

-- ---------------------------------------------------------------------------
-- Tenant context helpers
-- ---------------------------------------------------------------------------

-- Transaction-local settings, written by withTenantTransaction() as
-- set_config('app.tenant_id', $1, true). The `true` missing-ok argument means
-- an unset value returns NULL rather than raising, and NULL compared against
-- tenant_id yields NULL, which filters every row. An unset context therefore
-- sees nothing, which is the correct default.
create or replace function procli_current_tenant_id() returns text
  language sql
  stable
as $$
  select nullif(current_setting('app.tenant_id', true), '')
$$;

create or replace function procli_current_user_id() returns text
  language sql
  stable
as $$
  select nullif(current_setting('app.user_id', true), '')
$$;

-- ---------------------------------------------------------------------------
-- Tenants and organizations
-- ---------------------------------------------------------------------------

create table if not exists procli_tenants (
  id text primary key,
  name text not null,
  slug text not null unique,
  status text not null default 'active'
    check (status in ('active', 'suspended', 'closed')),
  created_at timestamptz not null default now()
);

-- An organization with a null tenant_id is external: a buyer or independent
-- reviewer organization that has no workspace of its own and exists only as the
-- other party to a project.
create table if not exists procli_organizations (
  id text primary key,
  tenant_id text references procli_tenants(id) on delete cascade,
  name text not null,
  organization_type text not null
    check (organization_type in ('builder', 'buyer', 'reviewer')),
  is_external boolean not null default false,
  created_at timestamptz not null default now()
);

create index if not exists procli_organizations_tenant_idx
  on procli_organizations (tenant_id);

-- ---------------------------------------------------------------------------
-- Collaboration users
-- ---------------------------------------------------------------------------

-- Deliberately not procli_users. That table is the beta CLI account: it is read
-- by API-key verification with no tenant context (so enabling RLS on it would
-- break the CLI), its email is globally unique, and it assumes one active key
-- per person. A buyer is invited, holds no API key, and may legitimately belong
-- to two tenants. procli_user_id links the two when the same human is both.
create table if not exists procli_collaboration_users (
  id text primary key,
  email text not null unique,
  display_name text not null,
  status text not null default 'invited'
    check (status in ('invited', 'active', 'disabled')),
  procli_user_id text references procli_users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists procli_collaboration_users_procli_user_idx
  on procli_collaboration_users (procli_user_id);

create table if not exists procli_tenant_memberships (
  tenant_id text not null references procli_tenants(id) on delete cascade,
  user_id text not null references procli_collaboration_users(id) on delete cascade,
  role text not null,
  status text not null default 'active'
    check (status in ('active', 'suspended', 'removed')),
  created_at timestamptz not null default now(),
  primary key (tenant_id, user_id)
);

create index if not exists procli_tenant_memberships_user_idx
  on procli_tenant_memberships (user_id);

-- ---------------------------------------------------------------------------
-- Projects
-- ---------------------------------------------------------------------------

create table if not exists procli_projects (
  id text primary key,
  tenant_id text not null references procli_tenants(id) on delete cascade,
  builder_organization_id text not null references procli_organizations(id),
  buyer_organization_id text references procli_organizations(id),
  name text not null,
  description text,
  status text not null default 'draft'
    check (status in (
      'draft',
      'repository_connected',
      'analysis_in_progress',
      'builder_review',
      'shared_with_buyer',
      'buyer_review',
      'remediation',
      'ready_for_acceptance',
      'accepted',
      'accepted_with_conditions',
      'rejected',
      'archived'
    )),
  default_visibility_profile_id text,
  created_by text not null references procli_collaboration_users(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  version integer not null default 1
);

create index if not exists procli_projects_tenant_idx
  on procli_projects (tenant_id, status);

-- A buyer's access is project-scoped guest membership: they never join the
-- builder tenant, so revoking this removes exactly one project's access.
create table if not exists procli_project_memberships (
  project_id text not null references procli_projects(id) on delete cascade,
  user_id text not null references procli_collaboration_users(id) on delete cascade,
  tenant_id text not null references procli_tenants(id) on delete cascade,
  organization_id text not null references procli_organizations(id),
  role text not null,
  status text not null default 'active'
    check (status in ('active', 'suspended', 'removed')),
  is_project_owner boolean not null default false,
  visibility_profile_id text,
  invited_by text references procli_collaboration_users(id),
  joined_at timestamptz,
  created_at timestamptz not null default now(),
  primary key (project_id, user_id)
);

create index if not exists procli_project_memberships_user_idx
  on procli_project_memberships (user_id, status);

create index if not exists procli_project_memberships_tenant_idx
  on procli_project_memberships (tenant_id);

-- ---------------------------------------------------------------------------
-- Repositories and snapshots
-- ---------------------------------------------------------------------------

-- credential_reference points at a secrets manager. It must never contain a
-- provider token.
create table if not exists procli_repositories (
  id text primary key,
  tenant_id text not null references procli_tenants(id) on delete cascade,
  project_id text not null references procli_projects(id) on delete cascade,
  provider text not null
    check (provider in ('github', 'gitlab', 'uploaded_git', 'uploaded_snapshot')),
  provider_repository_id text,
  owner_name text,
  repository_name text not null,
  remote_url text,
  default_branch text,
  visibility text check (visibility in ('private', 'internal', 'public')),
  connection_status text not null default 'connected',
  credential_reference text,
  connected_by text not null references procli_collaboration_users(id),
  connected_at timestamptz not null default now(),
  disconnected_at timestamptz
);

create index if not exists procli_repositories_project_idx
  on procli_repositories (project_id);

create table if not exists procli_repository_access_audit (
  id text primary key,
  tenant_id text not null references procli_tenants(id) on delete cascade,
  repository_id text not null references procli_repositories(id) on delete cascade,
  actor_user_id text references procli_collaboration_users(id),
  action text not null,
  result text not null,
  metadata_json jsonb not null default '{}'::jsonb,
  occurred_at timestamptz not null default now()
);

create index if not exists procli_repository_access_audit_repo_idx
  on procli_repository_access_audit (repository_id, occurred_at desc);

-- An immutable commit of one repository in one project. Every anchor and every
-- acceptance decision hangs off exactly one of these.
--
-- Deliberately not procli_scans. That table is an analysis *run*: its id arrives
-- in the request body, it carries no tenant, and POST /scan is content-address
-- deduped and returns an EXISTING row when the inputs hash matches — so two
-- tenants scanning the same open-source commit resolve to one row. Pointing an
-- acceptance record at that would be both a correctness and a privacy defect.
-- A snapshot also has to support several runs (initial analysis, then a rescan
-- of the same commit after a fix), which a 1:1 scan row cannot express.
create table if not exists procli_repository_snapshots (
  id text primary key,
  tenant_id text not null references procli_tenants(id) on delete cascade,
  project_id text not null references procli_projects(id) on delete cascade,
  repository_id text not null references procli_repositories(id) on delete cascade,
  branch_name text not null,
  commit_sha text not null,
  tree_sha text,
  commit_message text,
  commit_author_name text,
  commit_authored_at timestamptz,
  captured_at timestamptz not null default now(),
  capture_status text not null default 'captured',
  snapshot_content_hash text,
  -- Nullable link to the fact layer's analysis run. Not a cascade: deleting a
  -- scan must not delete the snapshot an acceptance record points at.
  manifest_scan_id text references procli_scans(id) on delete set null,
  analysis_coverage_json jsonb not null default '{}'::jsonb,
  source_archive_object_key text,
  manifest_object_key text,
  unique (repository_id, commit_sha, snapshot_content_hash)
);

create index if not exists procli_repository_snapshots_project_time_idx
  on procli_repository_snapshots (project_id, captured_at desc);

create index if not exists procli_repository_snapshots_scan_idx
  on procli_repository_snapshots (manifest_scan_id);

-- Links an analysis run to the snapshot it analysed, without altering
-- procli_scans itself.
create table if not exists procli_snapshot_scans (
  snapshot_id text not null references procli_repository_snapshots(id) on delete cascade,
  scan_id text not null references procli_scans(id) on delete cascade,
  tenant_id text not null references procli_tenants(id) on delete cascade,
  analysis_profile_version text not null,
  recorded_at timestamptz not null default now(),
  primary key (snapshot_id, scan_id)
);

-- ---------------------------------------------------------------------------
-- Row-level security
-- ---------------------------------------------------------------------------

alter table procli_tenants enable row level security;
alter table procli_tenants force row level security;
create policy procli_tenants_isolation on procli_tenants
  using (id = procli_current_tenant_id())
  with check (id = procli_current_tenant_id());

-- An external organization has no tenant of its own, so it is visible to any
-- tenant that has a project with it. Ownership is expressed by projects, not by
-- the organization row.
alter table procli_organizations enable row level security;
alter table procli_organizations force row level security;
create policy procli_organizations_isolation on procli_organizations
  using (
    tenant_id = procli_current_tenant_id()
    or (
      tenant_id is null
      and exists (
        select 1 from procli_projects p
        where p.tenant_id = procli_current_tenant_id()
          and (
            p.builder_organization_id = procli_organizations.id
            or p.buyer_organization_id = procli_organizations.id
          )
      )
    )
  )
  with check (tenant_id = procli_current_tenant_id() or tenant_id is null);

-- A user is not tenant-scoped: the same person may hold a tenant membership in
-- one workspace and a project-scoped guest membership in another. Visibility
-- follows either relationship.
--
-- Split per command deliberately. Postgres falls back to the USING expression
-- as the WITH CHECK when none is given, so a single policy here would make
-- creating a user impossible: the membership that authorises reading the row
-- cannot exist until the row does. Reads and updates are gated on membership;
-- inserts are not, because a bare user row is an email and a display name, and
-- the protection that matters is that nobody outside the tenant can read it
-- back or attach it to anything.
alter table procli_collaboration_users enable row level security;
alter table procli_collaboration_users force row level security;

create policy procli_collaboration_users_read on procli_collaboration_users
  for select
  using (
    exists (
      select 1 from procli_tenant_memberships m
      where m.user_id = procli_collaboration_users.id
        and m.tenant_id = procli_current_tenant_id()
    )
    or exists (
      select 1 from procli_project_memberships pm
      where pm.user_id = procli_collaboration_users.id
        and pm.tenant_id = procli_current_tenant_id()
    )
  );

create policy procli_collaboration_users_insert on procli_collaboration_users
  for insert
  with check (true);

create policy procli_collaboration_users_update on procli_collaboration_users
  for update
  using (
    exists (
      select 1 from procli_tenant_memberships m
      where m.user_id = procli_collaboration_users.id
        and m.tenant_id = procli_current_tenant_id()
    )
    or exists (
      select 1 from procli_project_memberships pm
      where pm.user_id = procli_collaboration_users.id
        and pm.tenant_id = procli_current_tenant_id()
    )
  )
  with check (
    exists (
      select 1 from procli_tenant_memberships m
      where m.user_id = procli_collaboration_users.id
        and m.tenant_id = procli_current_tenant_id()
    )
    or exists (
      select 1 from procli_project_memberships pm
      where pm.user_id = procli_collaboration_users.id
        and pm.tenant_id = procli_current_tenant_id()
    )
  );

alter table procli_tenant_memberships enable row level security;
alter table procli_tenant_memberships force row level security;
create policy procli_tenant_memberships_isolation on procli_tenant_memberships
  using (tenant_id = procli_current_tenant_id())
  with check (tenant_id = procli_current_tenant_id());

alter table procli_projects enable row level security;
alter table procli_projects force row level security;
create policy procli_projects_isolation on procli_projects
  using (tenant_id = procli_current_tenant_id())
  with check (tenant_id = procli_current_tenant_id());

alter table procli_project_memberships enable row level security;
alter table procli_project_memberships force row level security;
create policy procli_project_memberships_isolation on procli_project_memberships
  using (tenant_id = procli_current_tenant_id())
  with check (tenant_id = procli_current_tenant_id());

alter table procli_repositories enable row level security;
alter table procli_repositories force row level security;
create policy procli_repositories_isolation on procli_repositories
  using (tenant_id = procli_current_tenant_id())
  with check (tenant_id = procli_current_tenant_id());

alter table procli_repository_access_audit enable row level security;
alter table procli_repository_access_audit force row level security;
create policy procli_repository_access_audit_isolation on procli_repository_access_audit
  using (tenant_id = procli_current_tenant_id())
  with check (tenant_id = procli_current_tenant_id());

alter table procli_repository_snapshots enable row level security;
alter table procli_repository_snapshots force row level security;
create policy procli_repository_snapshots_isolation on procli_repository_snapshots
  using (tenant_id = procli_current_tenant_id())
  with check (tenant_id = procli_current_tenant_id());

alter table procli_snapshot_scans enable row level security;
alter table procli_snapshot_scans force row level security;
create policy procli_snapshot_scans_isolation on procli_snapshot_scans
  using (tenant_id = procli_current_tenant_id())
  with check (tenant_id = procli_current_tenant_id());
