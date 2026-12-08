-- Builder-buyer collaboration: acceptance conditions and decisions.
--
-- Acceptance records are immutable. Correcting one means recording a
-- superseding decision that points at it, so the original and the correction
-- both survive and the history reads as "they decided X, then later decided Y"
-- rather than "they decided Y".
--
-- Every decision names exactly one snapshot. There is deliberately no column,
-- and no code path, that moves a decision to another snapshot.

create table if not exists procli_acceptance_conditions (
  id text primary key,
  tenant_id text not null references procli_tenants(id) on delete cascade,
  project_id text not null references procli_projects(id) on delete cascade,
  snapshot_id text not null references procli_repository_snapshots(id) on delete cascade,
  condition_code text not null,
  route_id text,
  anchor_id text references procli_collaboration_anchors(id) on delete set null,
  buyer_request_id text references procli_buyer_requests(id) on delete set null,
  description text not null,
  evidence_expected text,
  responsible_party text,
  blocking boolean not null default true,
  state text not null default 'OPEN' check (
    state in (
      'OPEN', 'ACKNOWLEDGED', 'IMPLEMENTATION_IN_PROGRESS', 'EVIDENCE_SUBMITTED',
      'SATISFIED', 'WAIVED', 'REJECTED', 'EXPIRED', 'REOPENED'
    )
  ),
  target_date timestamptz,
  expires_at timestamptz,
  -- Satisfaction requires a target snapshot, builder evidence and buyer
  -- confirmation. The columns exist so an unconfirmed claim is visibly
  -- unconfirmed.
  satisfied_snapshot_id text references procli_repository_snapshots(id),
  builder_evidence text,
  confirmed_by text references procli_collaboration_users(id),
  confirmed_at timestamptz,
  -- A waiver is a decision in its own right and records who made it and why.
  waived_by text references procli_collaboration_users(id),
  waiver_reason text,
  waiver_compensating_control text,
  waiver_review_date timestamptz,
  created_by text not null references procli_collaboration_users(id),
  created_at timestamptz not null default now(),
  version integer not null default 1,
  unique (tenant_id, project_id, condition_code)
);

create index if not exists procli_acceptance_conditions_project_idx
  on procli_acceptance_conditions (project_id, state);

create table if not exists procli_route_acceptance_records (
  id text primary key,
  tenant_id text not null references procli_tenants(id) on delete cascade,
  project_id text not null references procli_projects(id) on delete cascade,
  snapshot_id text not null references procli_repository_snapshots(id) on delete cascade,
  commit_sha text not null,
  share_id text not null references procli_share_packages(id),
  route_id text not null,
  decision text not null check (
    decision in (
      'accepted', 'accepted_with_conditions', 'changes_required',
      'rejected', 'insufficient_evidence'
    )
  ),
  decision_summary text not null,
  condition_ids_json jsonb not null default '[]'::jsonb,
  residual_risks_json jsonb not null default '[]'::jsonb,
  -- What the buyer was told they were accepting. Part of the signed content.
  acknowledged_limitations_json jsonb not null default '[]'::jsonb,
  decided_by text not null references procli_collaboration_users(id),
  decided_at timestamptz not null default now(),
  supersedes_id text references procli_route_acceptance_records(id),
  signature_hash text not null
);

create index if not exists procli_route_acceptance_snapshot_idx
  on procli_route_acceptance_records (snapshot_id, route_id);

create table if not exists procli_project_acceptance_records (
  id text primary key,
  tenant_id text not null references procli_tenants(id) on delete cascade,
  project_id text not null references procli_projects(id) on delete cascade,
  snapshot_id text not null references procli_repository_snapshots(id) on delete cascade,
  commit_sha text not null,
  share_id text not null references procli_share_packages(id),
  decision text not null,
  decision_summary text not null,
  route_decision_ids_json jsonb not null default '[]'::jsonb,
  -- A project may be accepted with routes excluded. Recording which is part of
  -- what was accepted.
  excluded_route_ids_json jsonb not null default '[]'::jsonb,
  unresolved_items_json jsonb not null default '[]'::jsonb,
  condition_ids_json jsonb not null default '[]'::jsonb,
  residual_risks_json jsonb not null default '[]'::jsonb,
  acknowledged_limitations_json jsonb not null default '[]'::jsonb,
  decided_by text not null references procli_collaboration_users(id),
  -- The builder may acknowledge the decision. They cannot edit it.
  acknowledged_by_builder text references procli_collaboration_users(id),
  acknowledged_at timestamptz,
  decided_at timestamptz not null default now(),
  supersedes_id text references procli_project_acceptance_records(id),
  signature_hash text not null
);

create index if not exists procli_project_acceptance_snapshot_idx
  on procli_project_acceptance_records (project_id, snapshot_id);

-- The immutable export. Content is captured at generation time so a pack
-- reproduces exactly, whatever changed afterwards.
create table if not exists procli_acceptance_packs (
  id text primary key,
  tenant_id text not null references procli_tenants(id) on delete cascade,
  project_id text not null references procli_projects(id) on delete cascade,
  snapshot_id text not null references procli_repository_snapshots(id) on delete cascade,
  project_acceptance_id text references procli_project_acceptance_records(id),
  content_json jsonb not null,
  pack_hash text not null,
  visibility_profile_id text references procli_visibility_profiles(id),
  generated_by text not null references procli_collaboration_users(id),
  generated_at timestamptz not null default now()
);

-- What a newer commit does to an existing acceptance. The old record is never
-- rewritten; this records what the new commit needs.
create table if not exists procli_acceptance_staleness_signals (
  id text primary key,
  tenant_id text not null references procli_tenants(id) on delete cascade,
  project_id text not null references procli_projects(id) on delete cascade,
  accepted_snapshot_id text not null references procli_repository_snapshots(id) on delete cascade,
  new_snapshot_id text not null references procli_repository_snapshots(id) on delete cascade,
  classification text not null,
  effect text not null check (
    effect in ('no_effect', 'review_recommended', 'reacceptance_required', 'emergency_change_review')
  ),
  affected_route_ids_json jsonb not null default '[]'::jsonb,
  summary text not null,
  created_at timestamptz not null default now()
);

alter table procli_acceptance_conditions enable row level security;
alter table procli_acceptance_conditions force row level security;
create policy procli_acceptance_conditions_isolation on procli_acceptance_conditions
  using (tenant_id = procli_current_tenant_id())
  with check (tenant_id = procli_current_tenant_id());

alter table procli_route_acceptance_records enable row level security;
alter table procli_route_acceptance_records force row level security;
create policy procli_route_acceptance_records_isolation on procli_route_acceptance_records
  using (tenant_id = procli_current_tenant_id())
  with check (tenant_id = procli_current_tenant_id());

alter table procli_project_acceptance_records enable row level security;
alter table procli_project_acceptance_records force row level security;
create policy procli_project_acceptance_records_isolation on procli_project_acceptance_records
  using (tenant_id = procli_current_tenant_id())
  with check (tenant_id = procli_current_tenant_id());

alter table procli_acceptance_packs enable row level security;
alter table procli_acceptance_packs force row level security;
create policy procli_acceptance_packs_isolation on procli_acceptance_packs
  using (tenant_id = procli_current_tenant_id())
  with check (tenant_id = procli_current_tenant_id());

alter table procli_acceptance_staleness_signals enable row level security;
alter table procli_acceptance_staleness_signals force row level security;
create policy procli_acceptance_staleness_signals_isolation
  on procli_acceptance_staleness_signals
  using (tenant_id = procli_current_tenant_id())
  with check (tenant_id = procli_current_tenant_id());

-- Acceptance records and packs carry contractual weight. A correction is a new
-- superseding row, never an edit; the trigger applies to the owner too, which
-- REVOKE alone would not.
drop trigger if exists procli_route_acceptance_records_append_only
  on procli_route_acceptance_records;
create trigger procli_route_acceptance_records_append_only
  before update or delete on procli_route_acceptance_records
  for each row execute function procli_reject_mutation();

drop trigger if exists procli_project_acceptance_records_append_only
  on procli_project_acceptance_records;
create trigger procli_project_acceptance_records_append_only
  before update or delete on procli_project_acceptance_records
  for each row execute function procli_reject_mutation();

drop trigger if exists procli_acceptance_packs_append_only on procli_acceptance_packs;
create trigger procli_acceptance_packs_append_only
  before update or delete on procli_acceptance_packs
  for each row execute function procli_reject_mutation();

do $$
begin
  execute 'revoke update, delete on procli_route_acceptance_records from public';
  execute 'revoke update, delete on procli_project_acceptance_records from public';
  execute 'revoke update, delete on procli_acceptance_packs from public';
exception
  when insufficient_privilege then
    raise notice 'Could not revoke from public; the append-only triggers still apply.';
end
$$;
