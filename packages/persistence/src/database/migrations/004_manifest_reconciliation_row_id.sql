-- Backfill the manifest reconciliation row key introduced after migration 002.
-- `requirement_id` must stay nullable because scope-drift rows intentionally
-- represent implementation with no matching requirement.

alter table if exists procli_reconciliation
  add column if not exists row_id text;

update procli_reconciliation
set row_id = coalesce(requirement_id, 'scope-drift:' || md5(evidence_refs_json::text || bound_by || state))
where row_id is null;

alter table if exists procli_reconciliation
  alter column row_id set not null;

alter table if exists procli_reconciliation
  drop constraint if exists procli_reconciliation_pkey;

alter table if exists procli_reconciliation
  add primary key (scan_id, row_id);

create index if not exists procli_reconciliation_requirement_idx
  on procli_reconciliation (scan_id, requirement_id);
