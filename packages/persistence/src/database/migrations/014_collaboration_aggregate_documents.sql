-- Builder-buyer collaboration: aggregate documents.
--
-- A command reads and writes a whole aggregate. The typed columns in migrations
-- 008-013 exist for referential integrity and SQL analytics; projecting an
-- aggregate into them on every write would mean each new field on an aggregate
-- needed a migration before a command could round-trip it, and would put the
-- read model's shaping work on the command path.
--
-- So the command path stores the aggregate as a document, keyed by tenant, kind
-- and id, with its version alongside. The version column is the optimistic
-- concurrency token: writes carry `where version < excluded.version`, so a
-- stale write affects no rows rather than silently winning.

create table if not exists procli_aggregate_documents (
  tenant_id text not null references procli_tenants(id) on delete cascade,
  aggregate_type text not null,
  aggregate_id text not null,
  version integer not null,
  document_json jsonb not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (tenant_id, aggregate_type, aggregate_id)
);

create index if not exists procli_aggregate_documents_type_idx
  on procli_aggregate_documents (tenant_id, aggregate_type, updated_at desc);

alter table procli_aggregate_documents enable row level security;
alter table procli_aggregate_documents force row level security;
create policy procli_aggregate_documents_isolation on procli_aggregate_documents
  using (tenant_id = procli_current_tenant_id())
  with check (tenant_id = procli_current_tenant_id());
