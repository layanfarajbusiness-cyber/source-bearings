-- Builder-buyer collaboration: share packages and invitations.
--
-- A share freezes what the buyer reviews. The route set, coverage, engine
-- versions and finding occurrences are copied into these tables at freeze time
-- and never re-read from the live project, because a decision has to be
-- pointable-at afterwards.

create table if not exists procli_share_packages (
  id text primary key,
  tenant_id text not null references procli_tenants(id) on delete cascade,
  project_id text not null references procli_projects(id) on delete cascade,
  repository_id text not null references procli_repositories(id) on delete cascade,
  snapshot_id text not null references procli_repository_snapshots(id) on delete cascade,
  commit_sha text not null,
  visibility_profile_id text not null references procli_visibility_profiles(id),
  analysis_coverage_json jsonb not null default '{}'::jsonb,
  engine_versions_json jsonb not null default '{}'::jsonb,
  builder_delivery_note text not null default '',
  scope_statement text not null default '',
  status text not null default 'active'
    check (status in ('active', 'withdrawn', 'superseded')),
  withdrawn_reason text,
  superseded_by_share_id text references procli_share_packages(id),
  -- Hash over the frozen content, so a later mutation of these rows is
  -- detectable. Deliberately excludes status: withdrawing a package is not
  -- tampering with it.
  content_hash text not null,
  created_by text not null references procli_collaboration_users(id),
  created_at timestamptz not null default now(),
  version integer not null default 1
);

create index if not exists procli_share_packages_project_idx
  on procli_share_packages (project_id, status, created_at desc);

create table if not exists procli_share_package_routes (
  share_id text not null references procli_share_packages(id) on delete cascade,
  tenant_id text not null references procli_tenants(id) on delete cascade,
  route_id text not null,
  -- Excluded routes are recorded, not omitted: "we deliberately did not share
  -- the admin tooling" is part of the scope statement.
  excluded boolean not null default false,
  primary key (share_id, route_id)
);

-- Finding occurrences as they stood at freeze time. A later re-analysis does
-- not alter what the buyer was shown.
create table if not exists procli_share_package_findings (
  share_id text not null references procli_share_packages(id) on delete cascade,
  tenant_id text not null references procli_tenants(id) on delete cascade,
  occurrence_id text not null,
  issue_id text not null,
  engine text not null,
  rule_id text not null,
  severity text not null,
  launch_blocking boolean not null default false,
  route_ids_json jsonb not null default '[]'::jsonb,
  primary key (share_id, occurrence_id)
);

-- Only the token hash is stored, so a leaked table yields no usable invitations.
create table if not exists procli_invitations (
  id text primary key,
  tenant_id text not null references procli_tenants(id) on delete cascade,
  project_id text not null references procli_projects(id) on delete cascade,
  email text not null,
  intended_role text not null,
  organization_id text references procli_organizations(id),
  visibility_profile_id text not null references procli_visibility_profiles(id),
  token_hash text not null unique,
  expires_at timestamptz not null,
  status text not null default 'PENDING'
    check (status in ('PENDING', 'ACCEPTED', 'EXPIRED', 'REVOKED', 'REPLACED')),
  revoked_reason text,
  replaced_by_invitation_id text references procli_invitations(id),
  confidentiality_ack_required boolean not null default false,
  invited_by text not null references procli_collaboration_users(id),
  accepted_by text references procli_collaboration_users(id),
  created_at timestamptz not null default now(),
  accepted_at timestamptz,
  version integer not null default 1
);

create index if not exists procli_invitations_project_idx
  on procli_invitations (project_id, status);

alter table procli_share_packages enable row level security;
alter table procli_share_packages force row level security;
create policy procli_share_packages_isolation on procli_share_packages
  using (tenant_id = procli_current_tenant_id())
  with check (tenant_id = procli_current_tenant_id());

alter table procli_share_package_routes enable row level security;
alter table procli_share_package_routes force row level security;
create policy procli_share_package_routes_isolation on procli_share_package_routes
  using (tenant_id = procli_current_tenant_id())
  with check (tenant_id = procli_current_tenant_id());

alter table procli_share_package_findings enable row level security;
alter table procli_share_package_findings force row level security;
create policy procli_share_package_findings_isolation on procli_share_package_findings
  using (tenant_id = procli_current_tenant_id())
  with check (tenant_id = procli_current_tenant_id());

alter table procli_invitations enable row level security;
alter table procli_invitations force row level security;
create policy procli_invitations_isolation on procli_invitations
  using (tenant_id = procli_current_tenant_id())
  with check (tenant_id = procli_current_tenant_id());
