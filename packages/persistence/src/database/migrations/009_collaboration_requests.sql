-- Builder-buyer collaboration: anchors, buyer requests, discussion.

-- An anchor stays bound to the snapshot it was created against. A newer
-- snapshot may suggest a corresponding anchor, but never replaces the original
-- (see procli_anchor_migration_candidates in migration 013).
create table if not exists procli_collaboration_anchors (
  id text primary key,
  tenant_id text not null references procli_tenants(id) on delete cascade,
  project_id text not null references procli_projects(id) on delete cascade,
  snapshot_id text not null references procli_repository_snapshots(id) on delete cascade,
  anchor_type text not null,
  anchor_object_id text not null,
  route_id text,
  -- Deterministic key for dedupe: snapshot plus type plus object.
  anchor_key text not null,
  created_at timestamptz not null default now(),
  unique (snapshot_id, anchor_type, anchor_object_id)
);

create index if not exists procli_collaboration_anchors_key_idx
  on procli_collaboration_anchors (tenant_id, anchor_key);

create table if not exists procli_buyer_requests (
  id text primary key,
  tenant_id text not null references procli_tenants(id) on delete cascade,
  project_id text not null references procli_projects(id) on delete cascade,
  snapshot_id text not null references procli_repository_snapshots(id) on delete cascade,
  share_id text references procli_share_packages(id) on delete set null,
  anchor_id text references procli_collaboration_anchors(id) on delete set null,
  route_id text,

  -- Stable across snapshots. Individual anchors and occurrences are versioned;
  -- the code the buyer quotes is not.
  request_code text not null,
  request_type text not null check (
    request_type in (
      'behavior_incorrect',
      'requirement_missing',
      'wording_change',
      'permission_concern',
      'user_experience_issue',
      'data_concern',
      'business_rule_clarification',
      'acceptance_condition',
      'question'
    )
  ),
  title text not null,
  description text not null,
  expected_behavior text,
  business_impact text,
  acceptance_condition text,
  priority text not null default 'medium'
    check (priority in ('low', 'medium', 'high', 'critical')),
  state text not null default 'DRAFT',
  assigned_to text references procli_collaboration_users(id),
  remediation_verification text,
  created_by text not null references procli_collaboration_users(id),
  created_at timestamptz not null default now(),
  due_at timestamptz,
  resolved_at timestamptz,
  version integer not null default 1,
  unique (tenant_id, project_id, request_code)
);

create index if not exists procli_buyer_requests_project_state_idx
  on procli_buyer_requests (project_id, state, created_at desc);

-- Every state change, with who and why. The request's current state is a
-- convenience; this is the record.
create table if not exists procli_buyer_request_transitions (
  id text primary key,
  tenant_id text not null references procli_tenants(id) on delete cascade,
  buyer_request_id text not null references procli_buyer_requests(id) on delete cascade,
  from_state text not null,
  to_state text not null,
  event text not null,
  actor_user_id text not null references procli_collaboration_users(id),
  actor_role text not null,
  reason text,
  occurred_at timestamptz not null default now()
);

create index if not exists procli_buyer_request_transitions_request_idx
  on procli_buyer_request_transitions (buyer_request_id, occurred_at);

create table if not exists procli_discussion_messages (
  id text primary key,
  tenant_id text not null references procli_tenants(id) on delete cascade,
  project_id text not null references procli_projects(id) on delete cascade,
  buyer_request_id text references procli_buyer_requests(id) on delete cascade,
  anchor_id text references procli_collaboration_anchors(id) on delete set null,
  author_user_id text not null references procli_collaboration_users(id),
  body_markdown text not null,
  message_type text not null default 'comment' check (
    message_type in (
      'comment', 'clarification', 'evidence_added', 'proposal',
      'decision', 'system_update', 'rescan_result', 'access_change'
    )
  ),
  visibility text not null default 'shared'
    check (visibility in ('builder_only', 'shared', 'buyer_only', 'reviewers')),
  -- A deleted message leaves a tombstone. The immutable audit event records
  -- what it said; the thread records that something was withdrawn.
  deleted_at timestamptz,
  edited_at timestamptz,
  created_at timestamptz not null default now(),
  version integer not null default 1
);

create index if not exists procli_discussion_messages_request_idx
  on procli_discussion_messages (buyer_request_id, created_at);

-- Prior versions of an edited message. Editing is permitted for a limited
-- period; what the message previously said is not erased.
create table if not exists procli_discussion_message_revisions (
  id text primary key,
  tenant_id text not null references procli_tenants(id) on delete cascade,
  message_id text not null references procli_discussion_messages(id) on delete cascade,
  body_markdown text not null,
  superseded_at timestamptz not null default now()
);

alter table procli_collaboration_anchors enable row level security;
alter table procli_collaboration_anchors force row level security;
create policy procli_collaboration_anchors_isolation on procli_collaboration_anchors
  using (tenant_id = procli_current_tenant_id())
  with check (tenant_id = procli_current_tenant_id());

alter table procli_buyer_requests enable row level security;
alter table procli_buyer_requests force row level security;
create policy procli_buyer_requests_isolation on procli_buyer_requests
  using (tenant_id = procli_current_tenant_id())
  with check (tenant_id = procli_current_tenant_id());

alter table procli_buyer_request_transitions enable row level security;
alter table procli_buyer_request_transitions force row level security;
create policy procli_buyer_request_transitions_isolation on procli_buyer_request_transitions
  using (tenant_id = procli_current_tenant_id())
  with check (tenant_id = procli_current_tenant_id());

alter table procli_discussion_messages enable row level security;
alter table procli_discussion_messages force row level security;
create policy procli_discussion_messages_isolation on procli_discussion_messages
  using (tenant_id = procli_current_tenant_id())
  with check (tenant_id = procli_current_tenant_id());

alter table procli_discussion_message_revisions enable row level security;
alter table procli_discussion_message_revisions force row level security;
create policy procli_discussion_message_revisions_isolation on procli_discussion_message_revisions
  using (tenant_id = procli_current_tenant_id())
  with check (tenant_id = procli_current_tenant_id());

-- A request's transition history is evidence of who decided what, so it cannot
-- be rewritten.
drop trigger if exists procli_buyer_request_transitions_append_only
  on procli_buyer_request_transitions;
create trigger procli_buyer_request_transitions_append_only
  before update or delete on procli_buyer_request_transitions
  for each row execute function procli_reject_mutation();
