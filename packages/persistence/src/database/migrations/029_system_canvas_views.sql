-- Saved canvas views: what a person arranged, wrote and drew on the map.
--
-- Everything in this table is authored by a human. Node positions, sticky
-- notes, hand-drawn groups and hypothesis arrows are all somebody's reading of
-- the system, and none of them are evidence about the repository.
--
-- They live in their own table for exactly that reason. A note stored on a
-- subject row would travel with that subject into every projection, every
-- export and every comparison, and there would be nothing in the shape of the
-- data to stop it being read as something the extractor found. Here, a
-- canonical read cannot pick this up by accident: it is not in the subject
-- table, it is not in the relationship table, and a hypothesis link has no
-- relationship type, no evidence and no confidence to offer anything that
-- expects a canonical relationship.
--
-- `revision` is the concurrency control. A save states the revision it was
-- editing and the update matches on it, so two people saving at once do not
-- silently overwrite each other — the second is refused and shown what is
-- stored.

create table if not exists procli_system_canvas_views (
  id text primary key,
  tenant_id text not null references procli_tenants(id) on delete cascade,
  project_id text not null references procli_projects(id) on delete cascade,
  title text not null,
  description text,
  -- A view either describes one snapshot for good, or follows the latest
  -- analysis and accepts that its annotations may lose what they point at.
  snapshot_policy text not null check (snapshot_policy in ('PINNED', 'FOLLOW_LATEST')),
  snapshot_id text references procli_repository_snapshots(id) on delete set null,
  lens text not null default 'architecture',
  hidden_subject_types jsonb not null default '[]',
  node_positions jsonb not null default '{}',
  collapsed_group_ids jsonb not null default '[]',
  pinned_subject_ids jsonb not null default '[]',
  notes jsonb not null default '[]',
  manual_groups jsonb not null default '[]',
  hypothesis_links jsonb not null default '[]',
  visibility text not null default 'PRIVATE' check (visibility in ('PRIVATE', 'PROJECT')),
  created_by text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  revision integer not null default 1,
  -- A pinned view without a snapshot is a follow-latest view wearing the wrong
  -- label, and would quietly change what it describes.
  constraint procli_system_canvas_views_pinned_has_snapshot
    check (snapshot_policy <> 'PINNED' or snapshot_id is not null)
);

create index if not exists procli_system_canvas_views_project_idx
  on procli_system_canvas_views (tenant_id, project_id, updated_at desc);

alter table procli_system_canvas_views enable row level security;
alter table procli_system_canvas_views force row level security;
create policy procli_system_canvas_views_isolation on procli_system_canvas_views
  using (tenant_id = procli_current_tenant_id())
  with check (tenant_id = procli_current_tenant_id());
