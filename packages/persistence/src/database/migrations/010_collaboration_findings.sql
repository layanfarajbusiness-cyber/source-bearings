-- Builder-buyer collaboration: finding identity, remediation, rescans.
--
-- Layered on top of the fact layer. procli_findings stays exactly as it is;
-- occurrences reference it by id.

-- The conceptual problem, persisting across commits.
create table if not exists procli_finding_issues (
  id text primary key,
  tenant_id text not null references procli_tenants(id) on delete cascade,
  project_id text not null references procli_projects(id) on delete cascade,
  issue_code text not null,
  engine text not null check (engine in ('procli-quality', 'procli-audit')),
  rule_family text not null,
  -- Excludes line numbers and the snapshot: it answers "is this the same
  -- problem", not "is this the same location".
  fingerprint text not null,
  -- Excludes the file too, so an issue whose code moved can still be
  -- recognised. Matched only as a fallback, at lower confidence.
  relocation_fingerprint text not null,
  first_seen_snapshot_id text not null references procli_repository_snapshots(id),
  last_seen_snapshot_id text not null references procli_repository_snapshots(id),
  lifecycle text not null default 'open' check (
    lifecycle in (
      'open', 'resolved_by_rescan', 'accepted_risk',
      'withdrawn_after_reconsideration', 'amended', 'not_applicable'
    )
  ),
  -- Once true, stays true. This is what makes "a shared finding cannot
  -- silently disappear" enforceable.
  disclosed_to_buyer boolean not null default false,
  created_at timestamptz not null default now(),
  version integer not null default 1,
  unique (tenant_id, project_id, fingerprint)
);

create index if not exists procli_finding_issues_project_idx
  on procli_finding_issues (project_id, lifecycle);

-- What an engine reported at one snapshot.
create table if not exists procli_finding_occurrences (
  id text primary key,
  tenant_id text not null references procli_tenants(id) on delete cascade,
  project_id text not null references procli_projects(id) on delete cascade,
  snapshot_id text not null references procli_repository_snapshots(id) on delete cascade,
  issue_id text references procli_finding_issues(id) on delete set null,
  -- The fact layer's id, verbatim. It encodes the line range, so it is
  -- inherently per-occurrence.
  manifest_finding_id text not null,
  engine text not null,
  rule_id text not null,
  severity text not null,
  launch_blocking boolean not null default false,
  relative_path text not null,
  start_line integer not null,
  end_line integer not null,
  symbol text,
  behaviour text,
  fingerprint text not null,
  created_at timestamptz not null default now(),
  unique (snapshot_id, manifest_finding_id)
);

create index if not exists procli_finding_occurrences_issue_idx
  on procli_finding_occurrences (issue_id, snapshot_id);

-- How an occurrence was matched to an issue, so the linkage is auditable
-- rather than asserted.
create table if not exists procli_finding_issue_matches (
  id text primary key,
  tenant_id text not null references procli_tenants(id) on delete cascade,
  occurrence_id text not null references procli_finding_occurrences(id) on delete cascade,
  issue_id text not null references procli_finding_issues(id) on delete cascade,
  method text not null check (
    method in ('exact_fingerprint', 'relocated_symbol', 'rule_family_and_symbol', 'unmatched')
  ),
  confidence text not null check (confidence in ('high', 'medium', 'low')),
  confirmed_by text references procli_collaboration_users(id),
  confirmed_at timestamptz,
  created_at timestamptz not null default now()
);

create table if not exists procli_remediation_items (
  id text primary key,
  tenant_id text not null references procli_tenants(id) on delete cascade,
  project_id text not null references procli_projects(id) on delete cascade,
  remediation_code text not null,
  source_snapshot_id text not null references procli_repository_snapshots(id),
  target_snapshot_id text references procli_repository_snapshots(id),
  issue_id text references procli_finding_issues(id) on delete set null,
  buyer_request_id text references procli_buyer_requests(id) on delete set null,
  title text not null,
  description text,
  owner_user_id text references procli_collaboration_users(id),
  target_branch text,
  state text not null default 'open',
  fix_commit_sha text,
  pull_request_url text,
  builder_response text,
  submitted_for_rescan_at timestamptz,
  verified_at timestamptz,
  -- 'verified' only when a rescan of the target commit produced no occurrence
  -- of the targeted issue. Not a claim anyone can set directly.
  verification_result text check (
    verification_result in ('verified', 'not_verified', 'pending')
  ),
  due_at timestamptz,
  created_at timestamptz not null default now(),
  version integer not null default 1,
  unique (tenant_id, project_id, remediation_code)
);

create index if not exists procli_remediation_items_project_idx
  on procli_remediation_items (project_id, state);

create table if not exists procli_rescan_runs (
  id text primary key,
  tenant_id text not null references procli_tenants(id) on delete cascade,
  project_id text not null references procli_projects(id) on delete cascade,
  remediation_id text references procli_remediation_items(id) on delete cascade,
  target_commit_sha text not null,
  snapshot_id text references procli_repository_snapshots(id) on delete set null,
  manifest_scan_id text references procli_scans(id) on delete set null,
  status text not null default 'queued'
    check (status in ('queued', 'running', 'completed', 'failed', 'cancelled')),
  failure_code text,
  failure_message_safe text,
  requested_by text not null references procli_collaboration_users(id),
  requested_at timestamptz not null default now(),
  completed_at timestamptz,
  version integer not null default 1
);

-- The before/after comparison a fix is judged on.
create table if not exists procli_remediation_verifications (
  id text primary key,
  tenant_id text not null references procli_tenants(id) on delete cascade,
  remediation_id text not null references procli_remediation_items(id) on delete cascade,
  rescan_run_id text not null references procli_rescan_runs(id) on delete cascade,
  resolved_issue_ids_json jsonb not null default '[]'::jsonb,
  still_present_issue_ids_json jsonb not null default '[]'::jsonb,
  relocated_issue_ids_json jsonb not null default '[]'::jsonb,
  -- Reported alongside, never netted off against the resolved set: the buyer
  -- asked about one behaviour, and a new problem elsewhere is not a detail to
  -- fold into that answer.
  newly_introduced_occurrence_ids_json jsonb not null default '[]'::jsonb,
  route_deltas_json jsonb not null default '[]'::jsonb,
  verification_result text not null,
  created_at timestamptz not null default now()
);

alter table procli_finding_issues enable row level security;
alter table procli_finding_issues force row level security;
create policy procli_finding_issues_isolation on procli_finding_issues
  using (tenant_id = procli_current_tenant_id())
  with check (tenant_id = procli_current_tenant_id());

alter table procli_finding_occurrences enable row level security;
alter table procli_finding_occurrences force row level security;
create policy procli_finding_occurrences_isolation on procli_finding_occurrences
  using (tenant_id = procli_current_tenant_id())
  with check (tenant_id = procli_current_tenant_id());

alter table procli_finding_issue_matches enable row level security;
alter table procli_finding_issue_matches force row level security;
create policy procli_finding_issue_matches_isolation on procli_finding_issue_matches
  using (tenant_id = procli_current_tenant_id())
  with check (tenant_id = procli_current_tenant_id());

alter table procli_remediation_items enable row level security;
alter table procli_remediation_items force row level security;
create policy procli_remediation_items_isolation on procli_remediation_items
  using (tenant_id = procli_current_tenant_id())
  with check (tenant_id = procli_current_tenant_id());

alter table procli_rescan_runs enable row level security;
alter table procli_rescan_runs force row level security;
create policy procli_rescan_runs_isolation on procli_rescan_runs
  using (tenant_id = procli_current_tenant_id())
  with check (tenant_id = procli_current_tenant_id());

alter table procli_remediation_verifications enable row level security;
alter table procli_remediation_verifications force row level security;
create policy procli_remediation_verifications_isolation on procli_remediation_verifications
  using (tenant_id = procli_current_tenant_id())
  with check (tenant_id = procli_current_tenant_id());

-- A verification is the evidence a fix was accepted on.
drop trigger if exists procli_remediation_verifications_append_only
  on procli_remediation_verifications;
create trigger procli_remediation_verifications_append_only
  before update or delete on procli_remediation_verifications
  for each row execute function procli_reject_mutation();
