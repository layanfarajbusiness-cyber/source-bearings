-- Builder-buyer collaboration: reconsideration.
--
-- Reconsideration challenges the *interpretation* of evidence already in the
-- repository, as opposed to remediation, which changes the repository. A
-- builder who believes a finding is wrong should not have to change working
-- code to make it go away.
--
-- Nothing here deletes or overwrites a finding. An outcome is a new record
-- pointing at the original, which is why "no issue silently disappears" holds
-- structurally rather than by convention.

create table if not exists procli_reconsiderations (
  id text primary key,
  tenant_id text not null references procli_tenants(id) on delete cascade,
  project_id text not null references procli_projects(id) on delete cascade,
  issue_id text not null references procli_finding_issues(id) on delete cascade,
  occurrence_id text references procli_finding_occurrences(id) on delete set null,
  snapshot_id text not null references procli_repository_snapshots(id) on delete cascade,
  reconsideration_code text not null,
  reason_type text not null check (
    reason_type in (
      'incorrect_finding',
      'missing_context',
      'compensating_control',
      'not_applicable',
      'fixed_in_other_commit',
      'requires_manual_verification',
      'accepted_design_decision'
    )
  ),
  argument text not null,
  proposed_disposition text not null,
  state text not null default 'DRAFT',
  -- Whether an internal draft has been shared. Once a finding has been shown
  -- to the buyer its final outcome must be visible regardless of this.
  buyer_visibility text not null default 'builder_only'
    check (buyer_visibility in ('builder_only', 'shared')),
  submitted_by text not null references procli_collaboration_users(id),
  reviewed_by text references procli_collaboration_users(id),
  submitted_at timestamptz not null default now(),
  decided_at timestamptz,
  version integer not null default 1,
  unique (tenant_id, project_id, reconsideration_code)
);

create index if not exists procli_reconsiderations_issue_idx
  on procli_reconsiderations (issue_id, state);

create table if not exists procli_reconsideration_evidence (
  id text primary key,
  tenant_id text not null references procli_tenants(id) on delete cascade,
  reconsideration_id text not null references procli_reconsiderations(id) on delete cascade,
  evidence_kind text not null,
  -- Provenance ranges are stored; source content is not.
  relative_path text,
  start_line integer,
  end_line integer,
  commit_sha text,
  description text,
  external_reference text,
  added_by text not null references procli_collaboration_users(id),
  created_at timestamptz not null default now()
);

-- Immutable. The original finding is never edited; an outcome records what a
-- reviewer decided about it, and both survive.
create table if not exists procli_reconsideration_outcomes (
  id text primary key,
  tenant_id text not null references procli_tenants(id) on delete cascade,
  reconsideration_id text not null references procli_reconsiderations(id) on delete cascade,
  issue_id text not null references procli_finding_issues(id) on delete cascade,
  disposition text not null check (
    disposition in ('UPHELD', 'AMENDED', 'WITHDRAWN', 'MANUAL_REVIEW_REQUIRED', 'SUPERSEDED')
  ),
  reason text not null,
  decided_by text not null references procli_collaboration_users(id),
  decider_role text not null,
  -- Set when the disposition was reached because a rescan no longer produced
  -- the finding, rather than by human judgement. The strongest outcome, since
  -- it needs no judgement at all.
  decided_by_reanalysis boolean not null default false,
  engine_version text,
  registry_version text,
  decided_at timestamptz not null default now()
);

-- Records that an outcome must remain visible to the buyer, because the
-- finding was shown to them. Written in the same transaction as the outcome.
create table if not exists procli_reconsideration_disclosures (
  id text primary key,
  tenant_id text not null references procli_tenants(id) on delete cascade,
  reconsideration_id text not null references procli_reconsiderations(id) on delete cascade,
  outcome_id text not null references procli_reconsideration_outcomes(id) on delete cascade,
  issue_id text not null references procli_finding_issues(id) on delete cascade,
  buyer_summary text not null,
  disclosed_at timestamptz not null default now()
);

create index if not exists procli_reconsideration_disclosures_issue_idx
  on procli_reconsideration_disclosures (issue_id);

-- An amendment overlays a changed severity, confidence, scope or explanation.
-- The original finding record is untouched, so both readings remain available.
create table if not exists procli_finding_interpretation_overrides (
  id text primary key,
  tenant_id text not null references procli_tenants(id) on delete cascade,
  issue_id text not null references procli_finding_issues(id) on delete cascade,
  outcome_id text not null references procli_reconsideration_outcomes(id) on delete cascade,
  amended_severity text,
  amended_confidence text,
  amended_scope text,
  amended_explanation text,
  created_at timestamptz not null default now()
);

create table if not exists procli_risk_decisions (
  id text primary key,
  tenant_id text not null references procli_tenants(id) on delete cascade,
  project_id text not null references procli_projects(id) on delete cascade,
  issue_id text references procli_finding_issues(id) on delete set null,
  snapshot_id text not null references procli_repository_snapshots(id) on delete cascade,
  anchor_id text references procli_collaboration_anchors(id) on delete set null,
  state text not null default 'PROPOSED',
  description text not null,
  compensating_control text,
  -- Accepting risk is the buyer's act, and it is scoped to a snapshot and a
  -- period. It never becomes a standing exemption.
  accepted_by text references procli_collaboration_users(id),
  accepted_at timestamptz,
  expires_at timestamptz,
  review_by timestamptz,
  reason text,
  created_by text not null references procli_collaboration_users(id),
  created_at timestamptz not null default now(),
  version integer not null default 1
);

alter table procli_reconsiderations enable row level security;
alter table procli_reconsiderations force row level security;
create policy procli_reconsiderations_isolation on procli_reconsiderations
  using (tenant_id = procli_current_tenant_id())
  with check (tenant_id = procli_current_tenant_id());

alter table procli_reconsideration_evidence enable row level security;
alter table procli_reconsideration_evidence force row level security;
create policy procli_reconsideration_evidence_isolation on procli_reconsideration_evidence
  using (tenant_id = procli_current_tenant_id())
  with check (tenant_id = procli_current_tenant_id());

alter table procli_reconsideration_outcomes enable row level security;
alter table procli_reconsideration_outcomes force row level security;
create policy procli_reconsideration_outcomes_isolation on procli_reconsideration_outcomes
  using (tenant_id = procli_current_tenant_id())
  with check (tenant_id = procli_current_tenant_id());

alter table procli_reconsideration_disclosures enable row level security;
alter table procli_reconsideration_disclosures force row level security;
create policy procli_reconsideration_disclosures_isolation on procli_reconsideration_disclosures
  using (tenant_id = procli_current_tenant_id())
  with check (tenant_id = procli_current_tenant_id());

alter table procli_finding_interpretation_overrides enable row level security;
alter table procli_finding_interpretation_overrides force row level security;
create policy procli_finding_interpretation_overrides_isolation
  on procli_finding_interpretation_overrides
  using (tenant_id = procli_current_tenant_id())
  with check (tenant_id = procli_current_tenant_id());

alter table procli_risk_decisions enable row level security;
alter table procli_risk_decisions force row level security;
create policy procli_risk_decisions_isolation on procli_risk_decisions
  using (tenant_id = procli_current_tenant_id())
  with check (tenant_id = procli_current_tenant_id());

-- An outcome and its disclosure are what a buyer relies on later.
drop trigger if exists procli_reconsideration_outcomes_append_only
  on procli_reconsideration_outcomes;
create trigger procli_reconsideration_outcomes_append_only
  before update or delete on procli_reconsideration_outcomes
  for each row execute function procli_reject_mutation();

drop trigger if exists procli_reconsideration_disclosures_append_only
  on procli_reconsideration_disclosures;
create trigger procli_reconsideration_disclosures_append_only
  before update or delete on procli_reconsideration_disclosures
  for each row execute function procli_reject_mutation();
