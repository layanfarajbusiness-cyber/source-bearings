-- Composite tenant foreign keys stop a valid Tenant A row from pointing at a
-- known Tenant B id. RLS controls visibility; these constraints control graph
-- integrity even during privileged migrations and background work.

create unique index if not exists procli_organizations_tenant_id_uidx on procli_organizations (tenant_id, id);
create unique index if not exists procli_projects_tenant_id_uidx on procli_projects (tenant_id, id);
create unique index if not exists procli_repositories_tenant_id_uidx on procli_repositories (tenant_id, id);
create unique index if not exists procli_repository_snapshots_tenant_id_uidx on procli_repository_snapshots (tenant_id, id);
create unique index if not exists procli_api_keys_tenant_id_uidx on procli_api_keys (tenant_id, id);
create unique index if not exists procli_finding_issues_tenant_id_uidx on procli_finding_issues (tenant_id, id);
create unique index if not exists procli_finding_occurrences_tenant_id_uidx on procli_finding_occurrences (tenant_id, id);
create unique index if not exists procli_remediation_items_tenant_id_uidx on procli_remediation_items (tenant_id, id);
create unique index if not exists procli_rescan_runs_tenant_id_uidx on procli_rescan_runs (tenant_id, id);

do $$ begin
  alter table procli_projects add constraint procli_projects_tenant_builder_org_fk
    foreign key (tenant_id, builder_organization_id) references procli_organizations(tenant_id, id);
exception when duplicate_object then null; end $$;
do $$ begin
  alter table procli_project_memberships add constraint procli_project_memberships_tenant_project_fk
    foreign key (tenant_id, project_id) references procli_projects(tenant_id, id) on delete cascade;
exception when duplicate_object then null; end $$;
do $$ begin
  alter table procli_repositories add constraint procli_repositories_tenant_project_fk
    foreign key (tenant_id, project_id) references procli_projects(tenant_id, id) on delete cascade;
exception when duplicate_object then null; end $$;
do $$ begin
  alter table procli_repository_access_audit add constraint procli_repository_access_audit_tenant_repo_fk
    foreign key (tenant_id, repository_id) references procli_repositories(tenant_id, id) on delete cascade;
exception when duplicate_object then null; end $$;
do $$ begin
  alter table procli_repository_snapshots add constraint procli_repository_snapshots_tenant_project_fk
    foreign key (tenant_id, project_id) references procli_projects(tenant_id, id) on delete cascade;
exception when duplicate_object then null; end $$;
do $$ begin
  alter table procli_repository_snapshots add constraint procli_repository_snapshots_tenant_repo_fk
    foreign key (tenant_id, repository_id) references procli_repositories(tenant_id, id) on delete cascade;
exception when duplicate_object then null; end $$;
do $$ begin
  alter table procli_snapshot_scans add constraint procli_snapshot_scans_tenant_snapshot_fk
    foreign key (tenant_id, snapshot_id) references procli_repository_snapshots(tenant_id, id) on delete cascade;
exception when duplicate_object then null; end $$;
do $$ begin
  alter table procli_usage_counters add constraint procli_usage_counters_tenant_key_fk
    foreign key (tenant_id, api_key_id) references procli_api_keys(tenant_id, id) on delete cascade;
exception when duplicate_object then null; end $$;
do $$ begin
  alter table procli_scan_events add constraint procli_scan_events_tenant_key_fk
    foreign key (tenant_id, api_key_id) references procli_api_keys(tenant_id, id) on delete cascade;
exception when duplicate_object then null; end $$;

do $$ begin
  alter table procli_finding_issues add constraint procli_finding_issues_tenant_project_fk
    foreign key (tenant_id, project_id) references procli_projects(tenant_id, id) on delete cascade;
exception when duplicate_object then null; end $$;
do $$ begin
  alter table procli_finding_issues add constraint procli_finding_issues_tenant_first_snapshot_fk
    foreign key (tenant_id, first_seen_snapshot_id) references procli_repository_snapshots(tenant_id, id);
exception when duplicate_object then null; end $$;
do $$ begin
  alter table procli_finding_issues add constraint procli_finding_issues_tenant_last_snapshot_fk
    foreign key (tenant_id, last_seen_snapshot_id) references procli_repository_snapshots(tenant_id, id);
exception when duplicate_object then null; end $$;
do $$ begin
  alter table procli_finding_occurrences add constraint procli_finding_occurrences_tenant_project_fk
    foreign key (tenant_id, project_id) references procli_projects(tenant_id, id) on delete cascade;
exception when duplicate_object then null; end $$;
do $$ begin
  alter table procli_finding_occurrences add constraint procli_finding_occurrences_tenant_snapshot_fk
    foreign key (tenant_id, snapshot_id) references procli_repository_snapshots(tenant_id, id) on delete cascade;
exception when duplicate_object then null; end $$;
do $$ begin
  alter table procli_finding_occurrences add constraint procli_finding_occurrences_tenant_issue_fk
    foreign key (tenant_id, issue_id) references procli_finding_issues(tenant_id, id) on delete set null (issue_id);
exception when duplicate_object then null; end $$;
do $$ begin
  alter table procli_finding_issue_matches add constraint procli_finding_matches_tenant_occurrence_fk
    foreign key (tenant_id, occurrence_id) references procli_finding_occurrences(tenant_id, id) on delete cascade;
exception when duplicate_object then null; end $$;
do $$ begin
  alter table procli_finding_issue_matches add constraint procli_finding_matches_tenant_issue_fk
    foreign key (tenant_id, issue_id) references procli_finding_issues(tenant_id, id) on delete cascade;
exception when duplicate_object then null; end $$;
do $$ begin
  alter table procli_remediation_items add constraint procli_remediation_items_tenant_project_fk
    foreign key (tenant_id, project_id) references procli_projects(tenant_id, id) on delete cascade;
exception when duplicate_object then null; end $$;
do $$ begin
  alter table procli_rescan_runs add constraint procli_rescan_runs_tenant_project_fk
    foreign key (tenant_id, project_id) references procli_projects(tenant_id, id) on delete cascade;
exception when duplicate_object then null; end $$;
do $$ begin
  alter table procli_rescan_runs add constraint procli_rescan_runs_tenant_remediation_fk
    foreign key (tenant_id, remediation_id) references procli_remediation_items(tenant_id, id) on delete cascade;
exception when duplicate_object then null; end $$;
do $$ begin
  alter table procli_remediation_verifications add constraint procli_remediation_verifications_tenant_remediation_fk
    foreign key (tenant_id, remediation_id) references procli_remediation_items(tenant_id, id) on delete cascade;
exception when duplicate_object then null; end $$;
do $$ begin
  alter table procli_remediation_verifications add constraint procli_remediation_verifications_tenant_rescan_fk
    foreign key (tenant_id, rescan_run_id) references procli_rescan_runs(tenant_id, id) on delete cascade;
exception when duplicate_object then null; end $$;
