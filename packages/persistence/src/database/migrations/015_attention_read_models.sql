-- What needs attention: read models and workspace workflow state.
--
-- Two kinds of table live here, and the split is deliberate.
--
-- `procli_attention_projections` holds derived read models. Every row is
-- disposable: it can be rebuilt from canonical sources at any time, which is
-- why it carries the projection version that produced it. A row written by
-- older logic is ignored on read and rebuilt rather than served, so a rule
-- change cannot leave stale conclusions in circulation.
--
-- The workflow tables hold state the attention workspace genuinely owns —
-- whether a user has seen an activity event, and what they did with a
-- recommendation. Neither is canonical about the delivery: dismissing a
-- recommendation does not touch the finding behind it, and acknowledging an
-- event does not change what happened.

create table if not exists procli_attention_projections (
  tenant_id text not null references procli_tenants(id) on delete cascade,
  project_id text not null references procli_projects(id) on delete cascade,
  -- Empty string rather than null, so the primary key stays usable when no
  -- scope or snapshot is selected.
  delivery_scope_id text not null default '',
  snapshot_id text not null default '',
  role_projection text not null check (
    role_projection in ('BUILDER', 'BUYER', 'REVIEWER', 'APPROVER', 'OBSERVER')
  ),
  route_key text not null,
  projection_version text not null,
  projected_at timestamptz not null,
  projected_source_version bigint,
  payload_json jsonb not null,
  updated_at timestamptz not null default now(),
  primary key (tenant_id, project_id, role_projection, route_key, delivery_scope_id, snapshot_id)
);

create index if not exists procli_attention_projections_project_idx
  on procli_attention_projections (tenant_id, project_id, projected_at desc);

alter table procli_attention_projections enable row level security;
alter table procli_attention_projections force row level security;
create policy procli_attention_projections_isolation on procli_attention_projections
  using (tenant_id = procli_current_tenant_id())
  with check (tenant_id = procli_current_tenant_id());

-- Read state is per user. Two people looking at the same project have
-- different unseen sets, and one acknowledging an event does not clear it for
-- the other.
create table if not exists procli_attention_activity_reads (
  tenant_id text not null references procli_tenants(id) on delete cascade,
  project_id text not null references procli_projects(id) on delete cascade,
  activity_id text not null,
  user_id text not null references procli_collaboration_users(id) on delete cascade,
  read_state text not null check (read_state in ('SEEN', 'OPENED', 'ACKNOWLEDGED')),
  recorded_at timestamptz not null,
  primary key (tenant_id, project_id, activity_id, user_id)
);

alter table procli_attention_activity_reads enable row level security;
alter table procli_attention_activity_reads force row level security;
create policy procli_attention_activity_reads_isolation on procli_attention_activity_reads
  using (tenant_id = procli_current_tenant_id())
  with check (tenant_id = procli_current_tenant_id());

-- Recommendation feedback is append-only per user and recommendation. The
-- reason is optional by design: requiring one would produce reasons nobody
-- means, and the decision itself is the record that matters.
create table if not exists procli_attention_recommendation_feedback (
  tenant_id text not null references procli_tenants(id) on delete cascade,
  project_id text not null references procli_projects(id) on delete cascade,
  recommendation_id text not null,
  actor_id text not null references procli_collaboration_users(id) on delete cascade,
  feedback_state text not null check (
    feedback_state in ('ACTIVE', 'STARTED', 'SNOOZED', 'DISMISSED', 'INCORRECT')
  ),
  reason text,
  snoozed_until timestamptz,
  recorded_at timestamptz not null,
  primary key (tenant_id, project_id, recommendation_id, actor_id)
);

alter table procli_attention_recommendation_feedback enable row level security;
alter table procli_attention_recommendation_feedback force row level security;
create policy procli_attention_recommendation_feedback_isolation
  on procli_attention_recommendation_feedback
  using (tenant_id = procli_current_tenant_id())
  with check (tenant_id = procli_current_tenant_id());

-- A refresh request is a queue entry for the projection worker, not a
-- recalculation of readiness. Readiness belongs to the readiness domains and is
-- never recomputed from here.
create table if not exists procli_attention_refresh_requests (
  tenant_id text not null references procli_tenants(id) on delete cascade,
  project_id text not null references procli_projects(id) on delete cascade,
  requested_at timestamptz not null,
  completed_at timestamptz,
  primary key (tenant_id, project_id, requested_at)
);

create index if not exists procli_attention_refresh_pending_idx
  on procli_attention_refresh_requests (tenant_id, project_id)
  where completed_at is null;

alter table procli_attention_refresh_requests enable row level security;
alter table procli_attention_refresh_requests force row level security;
create policy procli_attention_refresh_requests_isolation on procli_attention_refresh_requests
  using (tenant_id = procli_current_tenant_id())
  with check (tenant_id = procli_current_tenant_id());
