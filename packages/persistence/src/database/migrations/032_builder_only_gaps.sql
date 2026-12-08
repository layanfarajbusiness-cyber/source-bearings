-- The gap analysis, the notes people leave on it, and the record of who left them.
--
-- Builder Only's diagnostic layer combines the canonical graph, the
-- reconstructed pages, the journeys and the traced data flows into one answer
-- to "what should I look at first?". That combination happens during the
-- workspace run, while everything it reads is still in memory, and these
-- tables are what survives it.
--
-- What is stored is derived data. The three JSON documents hold findings,
-- reconciliation records and duplication candidates: evidence references,
-- normalized structure and composed sentences. None of them carries source
-- text, expression bodies or anything executable — the excerpts beside them
-- are the only place source appears, and they are bounded in both characters
-- and lines before they are written, exactly as the page and data-flow
-- excerpts are.
--
-- One document per snapshot rather than a row per finding. Every request reads
-- all three lists together: the summary counts across them, the catalogue
-- groups across them, and snapshot comparison compares all of them at once. A
-- row-per-finding schema would buy a query nobody makes and cost a migration
-- every time the contract gained a field.
--
-- `coverage_json` is stored rather than recomputed on read, and that is the
-- load-bearing part of this table. Comparing two snapshots asks what the
-- *earlier* run could see; a coverage reading derived from today's code would
-- answer with today's capabilities, and a finding would be reported as
-- resolved because the analyzer improved rather than because anybody fixed
-- anything.
--
-- Annotations are deliberately NOT scoped to a snapshot. They are keyed by the
-- finding's stable fingerprint, so a note written against a problem at commit
-- A is still attached to the same problem at commit B. When the problem's
-- identity genuinely changes the note is reported as orphaned rather than
-- reattached — moving somebody's "this is intentional" onto a different
-- finding is worse than losing the link.

create table if not exists procli_builder_only_gap_analyses (
  tenant_id text not null references procli_tenants(id) on delete cascade,
  project_id text not null references procli_projects(id) on delete cascade,
  snapshot_id text not null references procli_repository_snapshots(id) on delete cascade,
  -- `GapFindingDto[]`: fingerprints, classifications, impacts and evidence
  -- references. The fingerprint is derived from the category, subcategory and
  -- the canonical subjects involved — never from the title, which is prose and
  -- gets reworded.
  findings_json jsonb not null default '[]',
  -- `ReconciliationRecordDto[]`: what a frontend path asks of a backend, what
  -- the backend offers, and why the two were paired. The pairing basis is
  -- stored with the record so a reader can check the match rather than trust
  -- it.
  reconciliation_json jsonb not null default '[]',
  -- `DuplicationCandidateDto[]`: normalized structure on both sides, what is
  -- shared and what differs. Structure only; no source text.
  duplication_json jsonb not null default '[]',
  -- What this run could see, per domain, at the time it ran. Read by snapshot
  -- comparison to decide whether a finding's absence is a fix or a blind spot.
  coverage_json jsonb not null default '[]',
  limitation_codes jsonb not null default '[]',
  -- True when an analyzer stopped on its own bound rather than on its input. A
  -- truncated analysis that reported itself as complete would let a reader
  -- conclude the rest of the application is clean.
  truncated boolean not null default false,
  analyzer_id text not null,
  -- Bumped when what counts as a finding changes. Comparison across a change
  -- to this is refused rather than attempted, because two analyzers disagreeing
  -- about what a finding is produce a churn of invented fixes and regressions.
  analyzer_version text not null,
  analysed_at timestamptz not null,
  primary key (tenant_id, project_id, snapshot_id)
);

create table if not exists procli_builder_only_gap_excerpts (
  tenant_id text not null references procli_tenants(id) on delete cascade,
  project_id text not null references procli_projects(id) on delete cascade,
  snapshot_id text not null references procli_repository_snapshots(id) on delete cascade,
  evidence_id text not null,
  path text not null,
  -- The evidence range this excerpt explains.
  start_line integer not null,
  end_line integer not null,
  -- Where the stored text begins, at or above `start_line`: a reader needs the
  -- lines around a range to understand it. Keeping both lets the viewer number
  -- lines correctly and still highlight the range that matters.
  excerpt_start_line integer not null,
  -- Null when the text could not be made safe — key material, for instance.
  -- Null and empty are different answers: one is a refusal with a reason, the
  -- other reads as a blank file.
  excerpt_text text,
  language text,
  limitation_codes jsonb not null default '[]',
  primary key (tenant_id, project_id, snapshot_id, evidence_id),
  constraint procli_builder_only_gap_excerpts_range
    check (start_line >= 1 and end_line >= start_line and excerpt_start_line >= 1
           and excerpt_start_line <= start_line),
  -- The store's contract with the rest of the platform, enforced by the
  -- database rather than only by the writer: a bounded excerpt is evidence, an
  -- unbounded one is a copy of the repository.
  constraint procli_builder_only_gap_excerpts_bounded
    check (excerpt_text is null or length(excerpt_text) <= 4000)
);

create table if not exists procli_builder_only_gap_annotations (
  tenant_id text not null references procli_tenants(id) on delete cascade,
  project_id text not null references procli_projects(id) on delete cascade,
  -- The finding's stable fingerprint, not its id. An id is scoped to one
  -- snapshot; a note keyed by one would come loose the moment the project was
  -- analysed again, which is the moment it is most needed.
  finding_fingerprint text not null,
  status text not null,
  note text,
  reason text,
  author_user_id text not null,
  updated_at timestamptz not null,
  primary key (tenant_id, project_id, finding_fingerprint),
  constraint procli_builder_only_gap_annotations_status
    check (status in ('ACKNOWLEDGED', 'INTENTIONAL', 'FALSE_POSITIVE',
                      'NEEDS_INVESTIGATION', 'RESOLVED_EXTERNALLY')),
  -- The same bounds the domain enforces, enforced again here. A validator that
  -- only exists in application code is a validator one new caller bypasses.
  constraint procli_builder_only_gap_annotations_bounded
    check ((note is null or length(note) <= 2000)
           and (reason is null or length(reason) <= 400))
);

-- Append-only. The annotation row above is the current decision; this is the
-- record of how it got there. "Who decided this was a false positive, and
-- when?" is the first question asked when it turns out not to be one.
create table if not exists procli_builder_only_gap_annotation_audit (
  id bigserial primary key,
  tenant_id text not null references procli_tenants(id) on delete cascade,
  project_id text not null references procli_projects(id) on delete cascade,
  finding_fingerprint text not null,
  previous_status text,
  status text not null,
  actor_user_id text not null,
  reason text,
  at timestamptz not null
);

create index if not exists procli_builder_only_gap_annotation_audit_finding_idx
  on procli_builder_only_gap_annotation_audit
     (tenant_id, project_id, finding_fingerprint, at);

alter table procli_builder_only_gap_analyses enable row level security;
alter table procli_builder_only_gap_analyses force row level security;
create policy procli_builder_only_gap_analyses_isolation on procli_builder_only_gap_analyses
  using (tenant_id = procli_current_tenant_id())
  with check (tenant_id = procli_current_tenant_id());

alter table procli_builder_only_gap_excerpts enable row level security;
alter table procli_builder_only_gap_excerpts force row level security;
create policy procli_builder_only_gap_excerpts_isolation on procli_builder_only_gap_excerpts
  using (tenant_id = procli_current_tenant_id())
  with check (tenant_id = procli_current_tenant_id());

alter table procli_builder_only_gap_annotations enable row level security;
alter table procli_builder_only_gap_annotations force row level security;
create policy procli_builder_only_gap_annotations_isolation
  on procli_builder_only_gap_annotations
  using (tenant_id = procli_current_tenant_id())
  with check (tenant_id = procli_current_tenant_id());

alter table procli_builder_only_gap_annotation_audit enable row level security;
alter table procli_builder_only_gap_annotation_audit force row level security;
create policy procli_builder_only_gap_annotation_audit_isolation
  on procli_builder_only_gap_annotation_audit
  using (tenant_id = procli_current_tenant_id())
  with check (tenant_id = procli_current_tenant_id());
