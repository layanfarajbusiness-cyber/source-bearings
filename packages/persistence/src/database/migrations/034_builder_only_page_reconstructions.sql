-- Every eligible route's page-reconstruction outcome.
--
-- `procli_builder_only_page_models` holds a row only when a page was built, so
-- a route whose extraction failed, was deferred by the time budget, or had no
-- page file left no trace, and the interface had to infer why from a 404. This
-- table holds one row per eligible route per snapshot whatever happened, so
-- "was it attempted, did it succeed, why not, would another pass help" each
-- have a stored answer.
--
-- Only safe classifications are stored. An exception raised while reading a
-- customer component can name their paths and symbols; it is reduced to a
-- reason code before it reaches this table.
--
-- Rows are upserted per route rather than replaced per snapshot, so a
-- continuation pass that reaches deferred routes settles them without
-- disturbing the routes an earlier pass already recorded.

create table if not exists procli_builder_only_page_reconstructions (
  tenant_id text not null references procli_tenants(id) on delete cascade,
  project_id text not null references procli_projects(id) on delete cascade,
  snapshot_id text not null references procli_repository_snapshots(id) on delete cascade,
  route_subject_id text not null,
  status text not null,
  reason_code text not null,
  page_file text,
  attempted boolean not null,
  extractor_id text not null,
  extractor_version text not null,
  completed_at timestamptz not null,
  limitation_codes jsonb not null default '[]',
  retryable boolean not null,
  deferred boolean not null,
  primary key (tenant_id, project_id, snapshot_id, route_subject_id),
  constraint procli_builder_only_page_reconstructions_status
    check (status in ('RECONSTRUCTED', 'PARTIAL', 'UNAVAILABLE'))
);

alter table procli_builder_only_page_reconstructions enable row level security;
alter table procli_builder_only_page_reconstructions force row level security;
create policy procli_builder_only_page_reconstructions_isolation
  on procli_builder_only_page_reconstructions
  using (tenant_id = procli_current_tenant_id())
  with check (tenant_id = procli_current_tenant_id());
