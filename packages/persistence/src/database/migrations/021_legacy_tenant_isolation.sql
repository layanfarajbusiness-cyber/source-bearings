-- Tenant-isolate the original manifest graph. These tables predate the SaaS
-- model and were deliberately global; new writes must now name a tenant.

insert into procli_tenants (id, name, slug, status, workspace_type, created_at, updated_at)
values ('tenant_legacy_migration', 'Migrated legacy data', 'migrated-legacy-data',
        'suspended', 'organization', now(), now())
on conflict (id) do nothing;

alter table procli_scans add column if not exists tenant_id text;
update procli_scans s set tenant_id = coalesce(
  (select ss.tenant_id from procli_snapshot_scans ss where ss.scan_id = s.id limit 1),
  'tenant_legacy_migration'
) where s.tenant_id is null;
alter table procli_scans alter column tenant_id set not null;
do $$ begin
  alter table procli_scans add constraint procli_scans_tenant_fk
    foreign key (tenant_id) references procli_tenants(id) on delete cascade;
exception when duplicate_object then null; end $$;
create unique index if not exists procli_scans_tenant_id_id_idx on procli_scans (tenant_id, id);
create index if not exists procli_scans_tenant_cache_idx on procli_scans (tenant_id, repo_hash);

alter table procli_nodes add column if not exists tenant_id text;
alter table procli_edges add column if not exists tenant_id text;
alter table procli_findings add column if not exists tenant_id text;
alter table procli_reconciliation add column if not exists tenant_id text;
alter table procli_claims add column if not exists tenant_id text;
alter table procli_runtime_evidence add column if not exists tenant_id text;
alter table procli_journeys add column if not exists tenant_id text;
alter table procli_scan_documents add column if not exists tenant_id text;

update procli_nodes r set tenant_id = s.tenant_id from procli_scans s where r.scan_id = s.id and r.tenant_id is null;
update procli_edges r set tenant_id = s.tenant_id from procli_scans s where r.scan_id = s.id and r.tenant_id is null;
update procli_findings r set tenant_id = s.tenant_id from procli_scans s where r.scan_id = s.id and r.tenant_id is null;
update procli_reconciliation r set tenant_id = s.tenant_id from procli_scans s where r.scan_id = s.id and r.tenant_id is null;
update procli_claims r set tenant_id = s.tenant_id from procli_scans s where r.scan_id = s.id and r.tenant_id is null;
update procli_runtime_evidence r set tenant_id = s.tenant_id from procli_scans s where r.scan_id = s.id and r.tenant_id is null;
update procli_journeys r set tenant_id = s.tenant_id from procli_scans s where r.scan_id = s.id and r.tenant_id is null;
update procli_scan_documents r set tenant_id = s.tenant_id from procli_scans s where r.scan_id = s.id and r.tenant_id is null;

alter table procli_nodes alter column tenant_id set not null;
alter table procli_edges alter column tenant_id set not null;
alter table procli_findings alter column tenant_id set not null;
alter table procli_reconciliation alter column tenant_id set not null;
alter table procli_claims alter column tenant_id set not null;
alter table procli_runtime_evidence alter column tenant_id set not null;
alter table procli_journeys alter column tenant_id set not null;
alter table procli_scan_documents alter column tenant_id set not null;

-- Project-owned legacy records use the real collaboration project tenant when
-- one exists. Orphaned pre-SaaS rows are retained in the suspended migration
-- tenant rather than discarded.
alter table procli_requirements add column if not exists tenant_id text;
update procli_requirements r set tenant_id = coalesce(
  (select p.tenant_id from procli_projects p where p.id = r.project_id limit 1),
  'tenant_legacy_migration'
) where r.tenant_id is null;
alter table procli_requirements alter column tenant_id set not null;

alter table procli_acceptance add column if not exists tenant_id text;
update procli_acceptance r set tenant_id = coalesce(
  (select s.tenant_id from procli_scans s where s.id = r.scan_id limit 1),
  (select p.tenant_id from procli_projects p where p.id = r.project_id limit 1),
  'tenant_legacy_migration'
) where r.tenant_id is null;
alter table procli_acceptance alter column tenant_id set not null;

-- Every legacy tenant column references a tenant. Scan children also carry a
-- composite FK, so a child cannot name Tenant A beside Tenant B's scan id.
do $$
declare t text;
begin
  foreach t in array array[
    'procli_nodes','procli_edges','procli_findings','procli_reconciliation',
    'procli_claims','procli_runtime_evidence','procli_journeys',
    'procli_scan_documents','procli_requirements','procli_acceptance'
  ] loop
    begin
      execute format('alter table %I add constraint %I foreign key (tenant_id) references procli_tenants(id) on delete cascade',
        t, t || '_tenant_fk');
    exception when duplicate_object then null;
    end;
  end loop;
end $$;

do $$
declare t text;
begin
  foreach t in array array[
    'procli_nodes','procli_edges','procli_findings','procli_reconciliation',
    'procli_claims','procli_runtime_evidence','procli_journeys','procli_scan_documents'
  ] loop
    begin
      execute format('alter table %I add constraint %I foreign key (tenant_id, scan_id) references procli_scans(tenant_id, id) on delete cascade',
        t, t || '_tenant_scan_fk');
    exception when duplicate_object then null;
    end;
  end loop;
end $$;

-- Strengthen the already-tenant-owned snapshot links too.
do $$ begin
  alter table procli_repository_snapshots add constraint procli_repository_snapshots_tenant_scan_fk
    foreign key (tenant_id, manifest_scan_id) references procli_scans(tenant_id, id);
exception when duplicate_object then null; end $$;
do $$ begin
  alter table procli_snapshot_scans add constraint procli_snapshot_scans_tenant_scan_fk
    foreign key (tenant_id, scan_id) references procli_scans(tenant_id, id) on delete cascade;
exception when duplicate_object then null; end $$;

-- RLS is fail-closed when app.tenant_id is unset.
do $$
declare t text;
begin
  foreach t in array array[
    'procli_scans','procli_nodes','procli_edges','procli_findings',
    'procli_reconciliation','procli_claims','procli_runtime_evidence',
    'procli_journeys','procli_scan_documents','procli_requirements','procli_acceptance'
  ] loop
    execute format('alter table %I enable row level security', t);
    execute format('alter table %I force row level security', t);
    execute format('drop policy if exists %I on %I', t || '_isolation', t);
    execute format(
      'create policy %I on %I using (tenant_id = procli_current_tenant_id()) with check (tenant_id = procli_current_tenant_id())',
      t || '_isolation', t);
  end loop;
end $$;
