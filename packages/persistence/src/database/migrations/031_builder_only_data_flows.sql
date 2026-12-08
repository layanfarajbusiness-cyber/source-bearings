-- Traced data flows, and the bounded source excerpts that explain them.
--
-- Builder Only follows one value from where it enters the application to where
-- it is stored, sent or shown. That tracing happens during the workspace run,
-- while the repository archive is still in memory, and these tables are what
-- survives it.
--
-- What is stored is derived data. `flow_json` is a `DataFlowDto`: steps,
-- values, field mappings, edges and evidence references. It carries no source
-- text, no expression bodies and nothing executable — the excerpts beside it
-- are the only place source appears, and they are deliberately constrained.
--
-- Each excerpt is a redacted window around one evidence range, capped in both
-- characters and lines before it is written. They exist because the provider
-- reads whole repository archives and has no single-file read: a
-- fetch-on-demand source explorer would download the entire repository to show
-- six lines. Capturing the window once, while the file is already open, is the
-- only design that is both honest about provenance and usable.
--
-- They are a separate table rather than a field inside `flow_json` because
-- they are filtered by role. A reader who may not see source receives the
-- evidence reference without its location or text, and a role check that has
-- to reach inside a JSON document is a role check somebody will forget.
--
-- Both tables are scoped to a snapshot and replaced as a set. Rebuilding
-- commit B rewrites commit B's rows and leaves commit A exactly as a reviewer
-- read it.

create table if not exists procli_builder_only_data_flows (
  tenant_id text not null references procli_tenants(id) on delete cascade,
  project_id text not null references procli_projects(id) on delete cascade,
  snapshot_id text not null references procli_repository_snapshots(id) on delete cascade,
  -- Stable for the same starting point across snapshots: derived from the
  -- snapshot and the entry point's canonical key, never from a row number.
  flow_id text not null,
  -- The canonical subject the flow starts from. Never a second identity for a
  -- server action, an endpoint or a route: the same id the knowledge graph,
  -- the route catalogue and every journey step use.
  start_subject_id text not null,
  flow_json jsonb not null,
  -- How many starting points the run found, carried on every row of the run.
  -- Coverage is the ratio of flows traced to starting points found, and
  -- without the denominator a reader cannot tell a complete flow set from one
  -- a budget cut short.
  eligible_entry_count integer not null default 0,
  extractor_id text not null,
  extractor_version text not null,
  extracted_at timestamptz not null,
  primary key (tenant_id, project_id, snapshot_id, flow_id)
);

create index if not exists procli_builder_only_data_flows_snapshot_idx
  on procli_builder_only_data_flows (tenant_id, project_id, snapshot_id, flow_id);

-- Answering "where does the data from this form go?" is a lookup by starting
-- subject, and without this it is a scan of every flow in the snapshot.
create index if not exists procli_builder_only_data_flows_subject_idx
  on procli_builder_only_data_flows (tenant_id, project_id, snapshot_id, start_subject_id);

create table if not exists procli_builder_only_data_flow_excerpts (
  tenant_id text not null references procli_tenants(id) on delete cascade,
  project_id text not null references procli_projects(id) on delete cascade,
  snapshot_id text not null references procli_repository_snapshots(id) on delete cascade,
  flow_id text not null,
  evidence_id text not null,
  path text not null,
  -- The evidence range this excerpt explains.
  start_line integer not null,
  end_line integer not null,
  -- Where the stored text begins, which is at or above `start_line`: a reader
  -- needs the lines around a range to understand it. Keeping both lets the
  -- viewer number lines correctly and still highlight the range that matters.
  excerpt_start_line integer not null,
  -- Null when the text could not be made safe — key material, for instance.
  -- Null and empty are different answers: one is a refusal with a reason, the
  -- other reads as a blank file.
  excerpt_text text,
  language text,
  limitation_codes jsonb not null default '[]',
  primary key (tenant_id, project_id, snapshot_id, flow_id, evidence_id),
  constraint procli_builder_only_data_flow_excerpts_range
    check (start_line >= 1 and end_line >= start_line and excerpt_start_line >= 1
           and excerpt_start_line <= start_line),
  -- The store's contract with the rest of the platform, enforced by the
  -- database rather than only by the writer: a bounded excerpt is evidence, an
  -- unbounded one is a copy of the repository.
  constraint procli_builder_only_data_flow_excerpts_bounded
    check (excerpt_text is null or length(excerpt_text) <= 4000)
);

create index if not exists procli_builder_only_data_flow_excerpts_flow_idx
  on procli_builder_only_data_flow_excerpts
     (tenant_id, project_id, snapshot_id, flow_id, evidence_id);

alter table procli_builder_only_data_flows enable row level security;
alter table procli_builder_only_data_flows force row level security;
create policy procli_builder_only_data_flows_isolation on procli_builder_only_data_flows
  using (tenant_id = procli_current_tenant_id())
  with check (tenant_id = procli_current_tenant_id());

alter table procli_builder_only_data_flow_excerpts enable row level security;
alter table procli_builder_only_data_flow_excerpts force row level security;
create policy procli_builder_only_data_flow_excerpts_isolation
  on procli_builder_only_data_flow_excerpts
  using (tenant_id = procli_current_tenant_id())
  with check (tenant_id = procli_current_tenant_id());
