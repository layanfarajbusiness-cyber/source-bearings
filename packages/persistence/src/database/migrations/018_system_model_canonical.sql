-- The canonical system model: subjects, relationships, evidence and the runs
-- that produced them.
--
-- Migration 016 deliberately stored only read models here and said the
-- canonical model belongs to the extraction pipeline and its own tables. These
-- are those tables.
--
-- Three commitments shape the schema.
--
-- Provenance is structural, not conventional. A subject row cannot be written
-- without the snapshot it belongs to, and every claim that says
-- "repository-derived" is expected to carry evidence rows behind it. The
-- distinction between "we looked and found nothing" and "extraction never ran"
-- is carried by `procli_system_model_builds` and
-- `procli_system_extraction_runs`, not inferred from an empty subject list.
--
-- Snapshots own their model. Every row is keyed by snapshot, so a later commit
-- produces a new model beside the old one rather than overwriting it. A review
-- or acceptance decision that pointed at last week's model still resolves to
-- what was actually shown at the time.
--
-- Evidence never carries a secret. `excerpt_redacted` is written by the
-- redaction stage; the raw source is not stored here, and a row whose excerpt
-- could not be redacted safely carries a limitation code and no excerpt at all.

/* ------------------------------------------------------------------ builds */

-- One model build per (project, snapshot). Holds the outcome the workspace
-- reads before it reads a single subject: which extraction domains are
-- available, which are partial, and why.
create table if not exists procli_system_model_builds (
  tenant_id text not null references procli_tenants(id) on delete cascade,
  project_id text not null references procli_projects(id) on delete cascade,
  snapshot_id text not null references procli_repository_snapshots(id) on delete cascade,
  model_version text not null,
  logic_version text not null,
  state text not null check (
    state in ('BUILDING', 'COMPLETE', 'COMPLETE_WITH_LIMITATIONS', 'PARTIAL', 'FAILED')
  ),
  -- Per-domain availability, so a count can say "unavailable" instead of zero.
  domain_status_json jsonb not null default '{}',
  limitation_codes jsonb not null default '[]',
  subject_count integer not null default 0,
  relationship_count integer not null default 0,
  unresolved_count integer not null default 0,
  started_at timestamptz not null,
  completed_at timestamptz,
  updated_at timestamptz not null default now(),
  primary key (tenant_id, project_id, snapshot_id)
);

create index if not exists procli_system_model_builds_project_idx
  on procli_system_model_builds (tenant_id, project_id, started_at desc);

alter table procli_system_model_builds enable row level security;
alter table procli_system_model_builds force row level security;
create policy procli_system_model_builds_isolation on procli_system_model_builds
  using (tenant_id = procli_current_tenant_id())
  with check (tenant_id = procli_current_tenant_id());

/* ---------------------------------------------------------- extraction runs */

-- One row per extractor per build. An extractor that failed, was unsupported
-- or was skipped is recorded exactly as such: the alternative is a model that
-- reports zero data stores because the data-store extractor crashed.
create table if not exists procli_system_extraction_runs (
  id text primary key,
  tenant_id text not null references procli_tenants(id) on delete cascade,
  project_id text not null references procli_projects(id) on delete cascade,
  snapshot_id text not null references procli_repository_snapshots(id) on delete cascade,
  extractor_id text not null,
  extractor_version text not null,
  configuration_hash text not null,
  outcome text not null check (
    outcome in ('SUCCEEDED', 'SUCCEEDED_WITH_LIMITATIONS', 'FAILED', 'UNSUPPORTED', 'SKIPPED')
  ),
  subject_types jsonb not null default '[]',
  input_manifest_hash text not null,
  output_manifest_hash text,
  subject_count integer not null default 0,
  relationship_count integer not null default 0,
  expected_subjects integer,
  warning_codes jsonb not null default '[]',
  limitation_codes jsonb not null default '[]',
  limitation text,
  duration_ms integer,
  started_at timestamptz not null,
  completed_at timestamptz,
  unique (tenant_id, project_id, snapshot_id, extractor_id)
);

create index if not exists procli_system_extraction_runs_snapshot_idx
  on procli_system_extraction_runs (tenant_id, project_id, snapshot_id);

alter table procli_system_extraction_runs enable row level security;
alter table procli_system_extraction_runs force row level security;
create policy procli_system_extraction_runs_isolation on procli_system_extraction_runs
  using (tenant_id = procli_current_tenant_id())
  with check (tenant_id = procli_current_tenant_id());

/* ---------------------------------------------------------------- evidence */

-- Source evidence, normalized. Line ranges and redacted excerpts live here;
-- raw file content does not. `visibility_class` is evaluated at request time
-- rather than baked into a projection, so a change of audience changes what is
-- served without a reprojection.
create table if not exists procli_system_evidence (
  id text primary key,
  tenant_id text not null references procli_tenants(id) on delete cascade,
  project_id text not null references procli_projects(id) on delete cascade,
  snapshot_id text references procli_repository_snapshots(id) on delete cascade,
  evidence_type text not null,
  origin text not null check (
    origin in ('REPOSITORY', 'RUNTIME', 'TEST', 'AUDIT', 'QUALITY', 'DECLARATION',
               'BUYER_CONFIRMATION', 'REVIEW_DECISION', 'ACCEPTANCE_DECISION',
               'EXTERNAL', 'INFERENCE', 'UNKNOWN')
  ),
  label text not null,
  repository_id text references procli_repositories(id) on delete set null,
  commit_sha text,
  path text,
  content_hash text,
  start_line integer,
  end_line integer,
  start_column integer,
  end_column integer,
  symbol_name text,
  symbol_kind text,
  language text,
  -- Bounded and redacted. Never the raw range.
  excerpt_redacted text,
  excerpt_hash text,
  -- Runtime evidence is bound to the scenario that produced it.
  scenario_json jsonb,
  artifact_ref_json jsonb,
  extractor_id text,
  extractor_version text,
  derivation_version text,
  visibility_class text not null default 'BUILDER_ONLY',
  sensitivity_class text not null default 'ORDINARY',
  validity_state text not null default 'CURRENT' check (
    validity_state in ('CURRENT', 'STALE', 'SUPERSEDED', 'PARTIAL', 'INSUFFICIENT',
                       'RESTRICTED', 'UNAVAILABLE', 'INVALID', 'EXPIRED', 'DISPUTED', 'CONFIRMED')
  ),
  confidence text not null default 'MEDIUM' check (confidence in ('HIGH', 'MEDIUM', 'LOW', 'UNKNOWN')),
  limitation_codes jsonb not null default '[]',
  created_at timestamptz not null default now(),
  expires_at timestamptz
);

create index if not exists procli_system_evidence_snapshot_idx
  on procli_system_evidence (tenant_id, project_id, snapshot_id);

alter table procli_system_evidence enable row level security;
alter table procli_system_evidence force row level security;
create policy procli_system_evidence_isolation on procli_system_evidence
  using (tenant_id = procli_current_tenant_id())
  with check (tenant_id = procli_current_tenant_id());

/* ---------------------------------------------------------------- subjects */

-- Canonical subjects. The unique key is (project, snapshot, type, canonical
-- key) rather than anything derived from a file path or a display label:
-- moving a file or renaming a route must not mint a second subject, because
-- two subjects for one route drift and then disagree in front of a buyer.
create table if not exists procli_system_subjects (
  id text primary key,
  tenant_id text not null references procli_tenants(id) on delete cascade,
  project_id text not null references procli_projects(id) on delete cascade,
  snapshot_id text not null references procli_repository_snapshots(id) on delete cascade,
  subject_type text not null,
  canonical_key text not null,
  human_name text not null,
  technical_name text,
  purpose text,
  repository_id text references procli_repositories(id) on delete set null,
  primary_evidence_ids jsonb not null default '[]',
  supporting_evidence_ids jsonb not null default '[]',
  origin text not null,
  confidence text not null check (confidence in ('HIGH', 'MEDIUM', 'LOW', 'UNKNOWN')),
  lifecycle_state text not null check (
    lifecycle_state in ('ACTIVE', 'UNRESOLVED', 'EXTERNAL', 'DECLARED', 'REMOVED', 'SUPERSEDED', 'STALE')
  ),
  buyer_visible boolean not null default false,
  buyer_safe_name text,
  -- Evidence-backed facts for the detail panel. Never free-form prose.
  detail_json jsonb not null default '{}',
  limitation_codes jsonb not null default '[]',
  extractor_id text,
  extractor_version text,
  derivation_version text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (tenant_id, project_id, snapshot_id, subject_type, canonical_key)
);

create index if not exists procli_system_subjects_snapshot_idx
  on procli_system_subjects (tenant_id, project_id, snapshot_id, subject_type);

alter table procli_system_subjects enable row level security;
alter table procli_system_subjects force row level security;
create policy procli_system_subjects_isolation on procli_system_subjects
  using (tenant_id = procli_current_tenant_id())
  with check (tenant_id = procli_current_tenant_id());

/* ----------------------------------------------------------- relationships */

-- Canonical relationships. `target_subject_id` is nullable on purpose: an
-- unresolved target stays unresolved and keeps the literal it could not
-- resolve, rather than being guessed at to make a graph look complete.
create table if not exists procli_system_relationships (
  id text primary key,
  tenant_id text not null references procli_tenants(id) on delete cascade,
  project_id text not null references procli_projects(id) on delete cascade,
  snapshot_id text not null references procli_repository_snapshots(id) on delete cascade,
  source_subject_id text not null references procli_system_subjects(id) on delete cascade,
  target_subject_id text references procli_system_subjects(id) on delete cascade,
  unresolved_target_ref text,
  candidate_target_ids jsonb not null default '[]',
  relationship_type text not null,
  evidence_ids jsonb not null default '[]',
  origin text not null,
  confidence text not null check (confidence in ('HIGH', 'MEDIUM', 'LOW', 'UNKNOWN')),
  direction text not null default 'DIRECTED' check (direction in ('DIRECTED', 'UNDIRECTED')),
  runtime_observed boolean not null default false,
  inferred boolean not null default false,
  buyer_visible boolean not null default false,
  limitation_codes jsonb not null default '[]',
  extractor_id text,
  extractor_version text,
  derivation_version text,
  created_at timestamptz not null default now()
);

-- One edge per (source, target-or-unresolved-literal, type) in a snapshot.
-- Evidence accumulates onto the existing row instead of producing duplicates.
-- A unique index rather than a table constraint, because the key coalesces the
-- two mutually exclusive target columns and constraints take no expressions.
create unique index if not exists procli_system_relationships_identity_idx
  on procli_system_relationships (
    tenant_id, project_id, snapshot_id, source_subject_id, relationship_type,
    coalesce(target_subject_id, ''), coalesce(unresolved_target_ref, '')
  );

create index if not exists procli_system_relationships_source_idx
  on procli_system_relationships (tenant_id, project_id, snapshot_id, source_subject_id);
create index if not exists procli_system_relationships_target_idx
  on procli_system_relationships (tenant_id, project_id, snapshot_id, target_subject_id);

alter table procli_system_relationships enable row level security;
alter table procli_system_relationships force row level security;
create policy procli_system_relationships_isolation on procli_system_relationships
  using (tenant_id = procli_current_tenant_id())
  with check (tenant_id = procli_current_tenant_id());

/* ------------------------------------------------------------ declarations */

-- Builder declarations. A declaration is an additional claim, never an edit:
-- `corrects_statement_id` points at what it disagrees with and the original
-- stays readable, so a contradiction between a builder and the source is
-- visible rather than resolved in favour of whoever wrote last.
create table if not exists procli_system_declarations (
  id text primary key,
  tenant_id text not null references procli_tenants(id) on delete cascade,
  project_id text not null references procli_projects(id) on delete cascade,
  -- Deliberately not foreign keys. A declaration outlives the snapshot it was
  -- written against: rebuilding a model deletes and rewrites subject rows, and
  -- a cascade or a set-null would either destroy the declaration or attempt an
  -- UPDATE the append-only trigger rejects, failing the rebuild. The subject is
  -- re-associated by canonical key on read.
  snapshot_id text,
  subject_id text,
  subject_canonical_key text,
  field text not null,
  statement text not null,
  reason text,
  corrects_statement_id text,
  supersedes_declaration_id text,
  revision integer not null default 1,
  buyer_visible boolean not null default false,
  declared_by text not null references procli_collaboration_users(id) on delete restrict,
  declared_at timestamptz not null,
  -- The command that created it, so a retried request does not create a second.
  idempotency_key text not null,
  unique (tenant_id, project_id, idempotency_key)
);

create index if not exists procli_system_declarations_subject_idx
  on procli_system_declarations (tenant_id, project_id, subject_id);

alter table procli_system_declarations enable row level security;
alter table procli_system_declarations force row level security;
create policy procli_system_declarations_isolation on procli_system_declarations
  using (tenant_id = procli_current_tenant_id())
  with check (tenant_id = procli_current_tenant_id());


/* ----------------------------------------------- confirmations and disputes */

-- A buyer's response to one exact statement version. It proves agreement with
-- what was shown, not that the code behaves that way — so it never changes a
-- claim's origin, and a revised statement needs its own confirmation.
create table if not exists procli_system_claim_responses (
  id text primary key,
  tenant_id text not null references procli_tenants(id) on delete cascade,
  project_id text not null references procli_projects(id) on delete cascade,
  -- Not a foreign key, for the same reason as the declaration table above.
  snapshot_id text,
  claim_id text not null,
  -- The exact statement text that was on screen, hashed. A confirmation whose
  -- hash no longer matches the current statement is shown as attached to the
  -- older version rather than silently carried forward.
  statement_hash text not null,
  response text not null check (response in ('CONFIRMED', 'DISPUTED', 'CLARIFICATION_REQUESTED')),
  comment text,
  responded_by text not null references procli_collaboration_users(id) on delete restrict,
  responded_at timestamptz not null,
  idempotency_key text not null,
  unique (tenant_id, project_id, idempotency_key)
);

create index if not exists procli_system_claim_responses_claim_idx
  on procli_system_claim_responses (tenant_id, project_id, claim_id);

alter table procli_system_claim_responses enable row level security;
alter table procli_system_claim_responses force row level security;
create policy procli_system_claim_responses_isolation on procli_system_claim_responses
  using (tenant_id = procli_current_tenant_id())
  with check (tenant_id = procli_current_tenant_id());

/* --------------------------------------------------------- append-only-ness */

-- Declarations and claim responses are history, not state. A builder changing
-- their mind is a superseding row; a buyer withdrawing a confirmation is a new
-- response. Editing either in place would rewrite what someone was shown at the
-- moment they agreed to it — which is the one thing a confirmation is for.
--
-- The trigger applies to the owner too, which REVOKE alone would not.
drop trigger if exists procli_system_declarations_append_only on procli_system_declarations;
create trigger procli_system_declarations_append_only
  before update or delete on procli_system_declarations
  for each row execute function procli_reject_mutation();

drop trigger if exists procli_system_claim_responses_append_only on procli_system_claim_responses;
create trigger procli_system_claim_responses_append_only
  before update or delete on procli_system_claim_responses
  for each row execute function procli_reject_mutation();

do $$
begin
  execute 'revoke update, delete on procli_system_declarations from public';
  execute 'revoke update, delete on procli_system_claim_responses from public';
exception
  when insufficient_privilege then
    raise notice 'Could not revoke from public; the append-only triggers still apply.';
end
$$;
