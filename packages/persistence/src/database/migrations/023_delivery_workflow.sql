-- Delivery definition, evidence and review packages.
--
-- The four delivery aggregates — project profile, delivery scope, evidence
-- item, review package — are stored as documents in procli_aggregate_documents
-- (migration 014), which already carries row-level security, the version
-- column used as the optimistic-concurrency token, and the tenant predicate.
-- Adding four tables that would immediately need a migration for every field
-- the delivery model learns would buy nothing.
--
-- What does need real tables is everything the document store cannot do:
--
--   1. Indexed, tenant-scoped listing of projects for the portfolio page. The
--      document store can list by project id; it cannot answer "every project
--      in this workspace, newest first, excluding archived" without reading
--      every document in the tenant.
--   2. File bytes. Evidence uploads must not live in an aggregate document —
--      a review package read would then pull every attached file through JSON.
--
-- There is deliberately no upload-session table. An evidence upload is one
-- request that either lands whole or does not land at all, so progress,
-- cancellation and retry are the client's abort signal rather than server
-- state; a session table would be rows to reap in exchange for nothing the
-- workflow reads.
--
-- Forward-only. Nothing here rewrites migrations 001-022, and the project
-- status column added below coexists with procli_projects.status rather than
-- replacing it; the two are kept in step by status-compatibility.ts.

-- ---------------------------------------------------------------------------
-- Delivery-facing project index
-- ---------------------------------------------------------------------------

create table if not exists procli_project_delivery (
  tenant_id text not null references procli_tenants(id) on delete cascade,
  project_id text not null references procli_projects(id) on delete cascade,
  name text not null,
  delivery_status text not null,
  owner_user_id text not null references procli_collaboration_users(id),
  buyer_kind text not null default 'NONE'
    check (buyer_kind in ('NONE', 'PLACEHOLDER', 'ORGANIZATION')),
  buyer_name text,
  target_delivery_date date,
  internal_reference text,
  current_scope_id text,
  selected_snapshot_id text,
  archived_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (tenant_id, project_id),
  constraint procli_project_delivery_status_check check (
    delivery_status in (
      'DRAFT', 'IN_PROGRESS', 'READY_FOR_REVIEW', 'UNDER_REVIEW',
      'CHANGES_REQUESTED', 'ACCEPTED', 'ACCEPTED_WITH_CONDITIONS',
      'CLOSED', 'ARCHIVED'
    )
  ),
  -- A placeholder buyer without a name would render as an empty label; an
  -- organization buyer without one would mean the join is the only way to
  -- know who this is for, which is the read this table exists to avoid.
  constraint procli_project_delivery_buyer_name_check check (
    buyer_kind = 'NONE' or (buyer_name is not null and length(buyer_name) > 0)
  )
);

-- The portfolio list: this tenant's projects, most recently touched first.
-- Partial on archived_at so the common read never walks archived rows.
create index if not exists procli_project_delivery_active_idx
  on procli_project_delivery (tenant_id, updated_at desc)
  where archived_at is null;

create index if not exists procli_project_delivery_status_idx
  on procli_project_delivery (tenant_id, delivery_status, updated_at desc);

alter table procli_project_delivery enable row level security;
alter table procli_project_delivery force row level security;
create policy procli_project_delivery_isolation on procli_project_delivery
  using (tenant_id = procli_current_tenant_id())
  with check (tenant_id = procli_current_tenant_id());

-- ---------------------------------------------------------------------------
-- Evidence objects
-- ---------------------------------------------------------------------------

-- Stored bytes for uploaded evidence.
--
-- The bytes are held in a bytea column rather than shelled out to object
-- storage. That is a deployment choice, not a design one: the storage port in
-- the application layer is what the rest of the system talks to, and a
-- deployment that wants S3 swaps the adapter without touching a caller. Keeping
-- the default in Postgres means the durability, the backup story and the
-- row-level security policy are the same ones every other record already has,
-- rather than a second system that has to be secured separately.
create table if not exists procli_evidence_objects (
  tenant_id text not null references procli_tenants(id) on delete cascade,
  storage_key text not null,
  project_id text not null references procli_projects(id) on delete cascade,
  -- The name the uploader's browser supplied, kept for display and download.
  -- Never used to derive storage_key: a caller-chosen name must not decide
  -- where bytes land, or what they can overwrite.
  original_filename text not null,
  media_type text not null,
  byte_size bigint not null check (byte_size >= 0),
  -- SHA-256 over the stored bytes. A download can be checked against it, and a
  -- re-upload of identical content is detectable without reading the blob.
  digest text not null,
  content bytea not null,
  uploaded_by text not null references procli_collaboration_users(id),
  created_at timestamptz not null default now(),
  primary key (tenant_id, storage_key)
);

create index if not exists procli_evidence_objects_project_idx
  on procli_evidence_objects (tenant_id, project_id, created_at desc);

alter table procli_evidence_objects enable row level security;
alter table procli_evidence_objects force row level security;
create policy procli_evidence_objects_isolation on procli_evidence_objects
  using (tenant_id = procli_current_tenant_id())
  with check (tenant_id = procli_current_tenant_id());

-- ---------------------------------------------------------------------------
-- Submitted review packages
-- ---------------------------------------------------------------------------

-- The index of frozen packages.
--
-- The package document holds the frozen contents; this table exists so a
-- submitted package can be listed and looked up by its content hash without
-- scanning documents, and so the immutability rule is a database constraint
-- rather than only a handler check.
create table if not exists procli_review_package_submissions (
  tenant_id text not null references procli_tenants(id) on delete cascade,
  review_package_id text not null,
  project_id text not null references procli_projects(id) on delete cascade,
  scope_aggregate_id text not null,
  scope_version integer not null check (scope_version >= 1),
  snapshot_id text not null,
  content_hash text not null,
  submitted_by text not null references procli_collaboration_users(id),
  submitted_at timestamptz not null,
  superseded_by text,
  primary key (tenant_id, review_package_id)
);

create index if not exists procli_review_package_submissions_project_idx
  on procli_review_package_submissions (tenant_id, project_id, submitted_at desc);

-- One submission per project per scope version per snapshot. A retried submit
-- that got past the idempotency log would otherwise write a second row
-- claiming the same delivery was submitted twice.
create unique index if not exists procli_review_package_submissions_binding_idx
  on procli_review_package_submissions (tenant_id, project_id, scope_aggregate_id, snapshot_id);

alter table procli_review_package_submissions enable row level security;
alter table procli_review_package_submissions force row level security;
create policy procli_review_package_submissions_isolation on procli_review_package_submissions
  using (tenant_id = procli_current_tenant_id())
  with check (tenant_id = procli_current_tenant_id());

-- A submitted package is a historical document. UPDATE is permitted only to
-- record that a later package superseded it; every other column is fixed.
create or replace function procli_review_submission_is_immutable()
returns trigger as $$
begin
  if new.review_package_id is distinct from old.review_package_id
     or new.project_id is distinct from old.project_id
     or new.scope_aggregate_id is distinct from old.scope_aggregate_id
     or new.scope_version is distinct from old.scope_version
     or new.snapshot_id is distinct from old.snapshot_id
     or new.content_hash is distinct from old.content_hash
     or new.submitted_by is distinct from old.submitted_by
     or new.submitted_at is distinct from old.submitted_at then
    raise exception 'submitted review packages are immutable except for supersession';
  end if;
  return new;
end;
$$ language plpgsql;

drop trigger if exists procli_review_submission_immutable
  on procli_review_package_submissions;
create trigger procli_review_submission_immutable
  before update on procli_review_package_submissions
  for each row execute function procli_review_submission_is_immutable();
