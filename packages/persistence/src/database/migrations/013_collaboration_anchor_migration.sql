-- Builder-buyer collaboration: anchor migration, reviewers, exports.
--
-- When a newer snapshot is analysed, an anchor recorded against the previous
-- one may no longer point anywhere. These tables hold the *proposals*. The
-- original anchor is never rewritten — it stays bound to its snapshot, which is
-- what lets a decision made against it still be read correctly later.

create table if not exists procli_anchor_migration_runs (
  id text primary key,
  tenant_id text not null references procli_tenants(id) on delete cascade,
  project_id text not null references procli_projects(id) on delete cascade,
  from_snapshot_id text not null references procli_repository_snapshots(id) on delete cascade,
  to_snapshot_id text not null references procli_repository_snapshots(id) on delete cascade,
  status text not null default 'completed',
  candidates_total integer not null default 0,
  candidates_requiring_confirmation integer not null default 0,
  created_by text not null references procli_collaboration_users(id),
  created_at timestamptz not null default now()
);

create table if not exists procli_anchor_migration_candidates (
  id text primary key,
  tenant_id text not null references procli_tenants(id) on delete cascade,
  run_id text not null references procli_anchor_migration_runs(id) on delete cascade,
  original_anchor_id text not null references procli_collaboration_anchors(id) on delete cascade,
  target_snapshot_id text not null references procli_repository_snapshots(id) on delete cascade,
  -- Null whenever the cascade declined to propose one: a removed route, a split
  -- object, or evidence too weak to place it.
  proposed_anchor_id text references procli_collaboration_anchors(id) on delete set null,
  status text not null check (
    status in (
      'exact', 'high_confidence_moved', 'candidate_requires_confirmation',
      'anchor_removed', 'route_removed', 'split_into_multiple',
      'merged_into_another', 'unresolved'
    )
  ),
  confidence text not null check (confidence in ('high', 'medium', 'low')),
  -- Why this status, in words a reviewer can act on.
  rationale text not null,
  signals_json jsonb not null default '{}'::jsonb,
  -- Only an exact high-confidence match is ever applied without this being set.
  requires_confirmation boolean not null default true,
  confirmed_by text references procli_collaboration_users(id),
  confirmed_at timestamptz,
  rejected_by text references procli_collaboration_users(id),
  rejected_at timestamptz,
  rejection_reason text,
  applied_at timestamptz,
  created_at timestamptz not null default now(),
  version integer not null default 1
);

create index if not exists procli_anchor_migration_candidates_run_idx
  on procli_anchor_migration_candidates (run_id, requires_confirmation);

-- An independent reviewer sees configured evidence and may decide
-- reconsiderations. They cannot change repository-derived facts and take no
-- acceptance decision.
create table if not exists procli_reviewer_assignments (
  id text primary key,
  tenant_id text not null references procli_tenants(id) on delete cascade,
  project_id text not null references procli_projects(id) on delete cascade,
  reviewer_user_id text not null references procli_collaboration_users(id),
  scope text not null default 'reconsideration',
  reconsideration_id text references procli_reconsiderations(id) on delete cascade,
  visibility_profile_id text references procli_visibility_profiles(id),
  assigned_by text not null references procli_collaboration_users(id),
  assigned_at timestamptz not null default now(),
  revoked_at timestamptz
);

create table if not exists procli_export_jobs (
  id text primary key,
  tenant_id text not null references procli_tenants(id) on delete cascade,
  project_id text not null references procli_projects(id) on delete cascade,
  snapshot_id text references procli_repository_snapshots(id) on delete set null,
  export_type text not null,
  format text not null,
  -- The profile in force when the export was produced. A later narrowing does
  -- not retroactively alter an export already handed over.
  visibility_profile_id text not null references procli_visibility_profiles(id),
  status text not null default 'queued',
  object_key text,
  content_hash text,
  requested_by text not null references procli_collaboration_users(id),
  requested_at timestamptz not null default now(),
  completed_at timestamptz
);

alter table procli_anchor_migration_runs enable row level security;
alter table procli_anchor_migration_runs force row level security;
create policy procli_anchor_migration_runs_isolation on procli_anchor_migration_runs
  using (tenant_id = procli_current_tenant_id())
  with check (tenant_id = procli_current_tenant_id());

alter table procli_anchor_migration_candidates enable row level security;
alter table procli_anchor_migration_candidates force row level security;
create policy procli_anchor_migration_candidates_isolation
  on procli_anchor_migration_candidates
  using (tenant_id = procli_current_tenant_id())
  with check (tenant_id = procli_current_tenant_id());

alter table procli_reviewer_assignments enable row level security;
alter table procli_reviewer_assignments force row level security;
create policy procli_reviewer_assignments_isolation on procli_reviewer_assignments
  using (tenant_id = procli_current_tenant_id())
  with check (tenant_id = procli_current_tenant_id());

alter table procli_export_jobs enable row level security;
alter table procli_export_jobs force row level security;
create policy procli_export_jobs_isolation on procli_export_jobs
  using (tenant_id = procli_current_tenant_id())
  with check (tenant_id = procli_current_tenant_id());

-- ---------------------------------------------------------------------------
-- Retire the legacy acceptance vertical
-- ---------------------------------------------------------------------------
--
-- procli_acceptance modelled a one-shot, per-capability sign-off with three
-- decisions and no snapshot binding, superseded by the immutable, signed,
-- snapshot-bound route and project records above.
--
-- Deliberately NOT dropped. Dropping is irreversible against a live instance,
-- and the constraint for this work is that existing procli_* tables stay
-- intact. The application no longer reads or writes it; this comment is the
-- record of why it is still there.
do $$
begin
  execute $c$comment on table procli_acceptance is
    'DEPRECATED. Superseded by procli_route_acceptance_records and procli_project_acceptance_records, which are immutable, signed and bound to one snapshot. Retained for historical data; no longer read or written by the application.'$c$;
exception
  when undefined_table then
    raise notice 'procli_acceptance is not present; nothing to deprecate.';
end
$$;
