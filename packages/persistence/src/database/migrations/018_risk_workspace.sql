-- What could go wrong: read models and the two governance lifecycles the risk
-- workspace genuinely owns.
--
-- Three kinds of table live here, and the split is the whole design.
--
-- `procli_risk_projections` holds derived read models. Every row is disposable:
-- it can be rebuilt from canonical sources at any time, which is why it carries
-- the projection version that produced it. A row written by older logic is
-- ignored on read and rebuilt rather than served, so a rule change cannot leave
-- stale conclusions in circulation.
--
-- `procli_risk_acceptance_decisions` and `procli_risk_reconsideration_cases`
-- hold decisions. These are not derived and cannot be rebuilt — they are what
-- people decided, and they are append-only by trigger rather than by
-- convention. A new version of a decision is a new row pointing at the same
-- decision id, so the sequence of judgements stays readable years later.
--
-- `procli_risk_observation_dispositions` records suppression and promotion of
-- technical observations. The observation itself belongs to its engine; what is
-- stored here is what a person decided to do about it, and why.
--
-- Nothing in this file can mark a finding resolved. Resolution belongs to the
-- canonical owner, and there is deliberately no column here that could express
-- it — the structural version of "a delivery is never cleared by a button".

create table if not exists procli_risk_projections (
  tenant_id text not null references procli_tenants(id) on delete cascade,
  project_id text not null references procli_projects(id) on delete cascade,
  -- Empty string rather than null, so the primary key stays usable when no
  -- scope or snapshot is selected.
  delivery_scope_id text not null default '',
  snapshot_id text not null default '',
  role_projection text not null check (
    role_projection in ('BUILDER', 'BUYER', 'REVIEWER', 'APPROVER', 'OBSERVER')
  ),
  -- `<family>` or `<family>:<view>`. The family prefix is what a targeted
  -- invalidation matches on, so suppressing one observation does not cost the
  -- whole workspace its cache.
  view_key text not null,
  projection_version text not null,
  projected_at timestamptz not null,
  projected_source_version bigint,
  payload_json jsonb not null,
  updated_at timestamptz not null default now(),
  primary key (tenant_id, project_id, role_projection, view_key, delivery_scope_id, snapshot_id)
);

create index if not exists procli_risk_projections_project_idx
  on procli_risk_projections (tenant_id, project_id, projected_at desc);

create index if not exists procli_risk_projections_family_idx
  on procli_risk_projections (tenant_id, project_id, (split_part(view_key, ':', 1)));

alter table procli_risk_projections enable row level security;
alter table procli_risk_projections force row level security;
create policy procli_risk_projections_isolation on procli_risk_projections
  using (tenant_id = procli_current_tenant_id())
  with check (tenant_id = procli_current_tenant_id());

-- Risk acceptance. Accepting a risk is not resolving it: the source finding
-- stays canonical and open, and this row records only who decided to carry it,
-- against which exact version, for how long, and what remains if it happens.
create table if not exists procli_risk_acceptance_decisions (
  row_id text primary key,
  -- Stable across versions. `(decision_id, version)` is the natural key.
  decision_id text not null,
  version integer not null default 1,
  tenant_id text not null references procli_tenants(id) on delete cascade,
  project_id text not null references procli_projects(id) on delete cascade,
  -- The exact source version accepted. A newer version of the finding is a
  -- different risk and is deliberately not covered by this decision.
  source_risk_id text not null,
  source_version integer not null,
  source_title text not null,
  delivery_scope_id text,
  snapshot_id text references procli_repository_snapshots(id) on delete set null,
  authority_id text not null references procli_collaboration_users(id),
  authority_role text not null,
  rationale text not null,
  residual_consequence text not null,
  conditions jsonb not null default '[]',
  effective_at timestamptz not null,
  expires_at timestamptz,
  reassessment_trigger_codes jsonb not null default '[]',
  state text not null check (
    state in (
      'PROPOSED', 'APPROVED', 'ACTIVE', 'REASSESSMENT_REQUIRED',
      'REJECTED', 'WITHDRAWN', 'EXPIRED', 'REVOKED', 'SUPERSEDED'
    )
  ),
  visibility_class text not null default 'PROJECT' check (
    visibility_class in ('PUBLIC', 'PROJECT', 'BUILDER_ONLY', 'SPECIALIST_ONLY')
  ),
  -- Recorded rather than applied. A later revocation does not retroactively
  -- invalidate a decision that was validly made at the time.
  authority_revoked_at timestamptz,
  scope_changed_at timestamptz,
  condition_breached boolean not null default false,
  -- Required. A retried request must not create a second decision.
  idempotency_key text not null,
  created_by text not null references procli_collaboration_users(id),
  created_at timestamptz not null default now(),
  unique (tenant_id, decision_id, version),
  unique (tenant_id, project_id, idempotency_key)
);

create index if not exists procli_risk_acceptance_source_idx
  on procli_risk_acceptance_decisions (tenant_id, project_id, source_risk_id, version desc);

create index if not exists procli_risk_acceptance_expiry_idx
  on procli_risk_acceptance_decisions (tenant_id, expires_at)
  where state = 'ACTIVE' and expires_at is not null;

alter table procli_risk_acceptance_decisions enable row level security;
alter table procli_risk_acceptance_decisions force row level security;
create policy procli_risk_acceptance_decisions_isolation on procli_risk_acceptance_decisions
  using (tenant_id = procli_current_tenant_id())
  with check (tenant_id = procli_current_tenant_id());

-- Reconsideration. A challenge to how evidence was interpreted, never to the
-- evidence itself. Approving one changes the governed disposition; the engine
-- output that produced the finding is untouched and stays readable.
create table if not exists procli_risk_reconsideration_cases (
  row_id text primary key,
  case_id text not null,
  version integer not null default 1,
  tenant_id text not null references procli_tenants(id) on delete cascade,
  project_id text not null references procli_projects(id) on delete cascade,
  source_type text not null,
  source_id text not null,
  source_version integer not null,
  source_title text not null,
  snapshot_id text references procli_repository_snapshots(id) on delete set null,
  challenge_type text not null check (
    challenge_type in (
      'FALSE_POSITIVE', 'WRONG_SCOPE', 'WRONG_RELEVANCE', 'WRONG_SEVERITY',
      'DUPLICATE', 'SUPERSEDED_EVIDENCE', 'ENGINE_LIMITATION', 'OTHER'
    )
  ),
  argument text not null,
  counter_evidence_ids jsonb not null default '[]',
  requested_by text not null references procli_collaboration_users(id),
  specialist_reviewer_id text references procli_collaboration_users(id),
  state text not null check (
    state in (
      'DRAFT', 'SUBMITTED', 'UNDER_REVIEW', 'MORE_EVIDENCE_REQUIRED',
      'APPROVED', 'REJECTED', 'WITHDRAWN', 'STALE'
    )
  ),
  decision_rationale text,
  visibility_class text not null default 'PROJECT' check (
    visibility_class in ('PUBLIC', 'PROJECT', 'BUILDER_ONLY', 'SPECIALIST_ONLY')
  ),
  idempotency_key text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (tenant_id, case_id, version),
  unique (tenant_id, project_id, idempotency_key)
);

create index if not exists procli_risk_reconsideration_source_idx
  on procli_risk_reconsideration_cases (tenant_id, project_id, source_id, version desc);

alter table procli_risk_reconsideration_cases enable row level security;
alter table procli_risk_reconsideration_cases force row level security;
create policy procli_risk_reconsideration_cases_isolation on procli_risk_reconsideration_cases
  using (tenant_id = procli_current_tenant_id())
  with check (tenant_id = procli_current_tenant_id());

-- What a person decided to do about a technical observation. Suppression hides
-- an advisory from the default view; it never deletes it, which is why the
-- reason, the actor, the scope and the expiry are all required columns rather
-- than optional metadata.
create table if not exists procli_risk_observation_dispositions (
  id text primary key,
  tenant_id text not null references procli_tenants(id) on delete cascade,
  project_id text not null references procli_projects(id) on delete cascade,
  observation_id text not null,
  disposition text not null check (disposition in ('SUPPRESSED', 'PROMOTED')),
  reason text not null,
  scope text not null,
  -- Promotion requires a supporting policy. Without one, promotion becomes a
  -- way to escalate anything by opinion, and the advisory register stops being
  -- a place anybody is willing to file things.
  policy_code text,
  promoted_to_family text,
  promoted_risk_id text,
  evidence_ids jsonb not null default '[]',
  actor_id text not null references procli_collaboration_users(id),
  recorded_at timestamptz not null default now(),
  expires_at timestamptz,
  idempotency_key text not null,
  unique (tenant_id, project_id, idempotency_key),
  constraint procli_risk_promotion_requires_policy check (
    disposition <> 'PROMOTED' or (policy_code is not null and promoted_to_family is not null)
  )
);

create index if not exists procli_risk_observation_dispositions_idx
  on procli_risk_observation_dispositions (tenant_id, project_id, observation_id, recorded_at desc);

alter table procli_risk_observation_dispositions enable row level security;
alter table procli_risk_observation_dispositions force row level security;
create policy procli_risk_observation_dispositions_isolation
  on procli_risk_observation_dispositions
  using (tenant_id = procli_current_tenant_id())
  with check (tenant_id = procli_current_tenant_id());

-- Governance history is the record a buyer relies on years later. Superseding a
-- decision writes a new version row; editing or deleting one is rejected by the
-- database rather than merely discouraged by the application.
drop trigger if exists procli_risk_acceptance_decisions_append_only
  on procli_risk_acceptance_decisions;
create trigger procli_risk_acceptance_decisions_append_only
  before update or delete on procli_risk_acceptance_decisions
  for each row execute function procli_reject_mutation();

drop trigger if exists procli_risk_reconsideration_cases_append_only
  on procli_risk_reconsideration_cases;
create trigger procli_risk_reconsideration_cases_append_only
  before update or delete on procli_risk_reconsideration_cases
  for each row execute function procli_reject_mutation();

drop trigger if exists procli_risk_observation_dispositions_append_only
  on procli_risk_observation_dispositions;
create trigger procli_risk_observation_dispositions_append_only
  before update or delete on procli_risk_observation_dispositions
  for each row execute function procli_reject_mutation();
