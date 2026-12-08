-- How is the system built: read models.
--
-- Only projections live here. The canonical system model — subjects,
-- relationships and their evidence — belongs to the extraction pipeline and its
-- own tables; storing a second copy under this workspace would create exactly
-- the disconnected duplicate the architecture forbids.
--
-- Every row carries the projection version that produced it. A row written by
-- older logic is ignored on read and rebuilt, so a rule change cannot leave
-- outdated conclusions in circulation.

create table if not exists procli_system_projections (
  tenant_id text not null references procli_tenants(id) on delete cascade,
  project_id text not null references procli_projects(id) on delete cascade,
  -- Empty string rather than null, so the primary key stays usable before a
  -- snapshot has been selected.
  snapshot_id text not null default '',
  role_projection text not null check (
    role_projection in ('BUILDER', 'BUYER', 'REVIEWER', 'APPROVER', 'OBSERVER')
  ),
  route_key text not null,
  projection_version text not null,
  projected_at timestamptz not null,
  payload_json jsonb not null,
  updated_at timestamptz not null default now(),
  primary key (tenant_id, project_id, role_projection, route_key, snapshot_id)
);

create index if not exists procli_system_projections_project_idx
  on procli_system_projections (tenant_id, project_id, projected_at desc);

alter table procli_system_projections enable row level security;
alter table procli_system_projections force row level security;
create policy procli_system_projections_isolation on procli_system_projections
  using (tenant_id = procli_current_tenant_id())
  with check (tenant_id = procli_current_tenant_id());
