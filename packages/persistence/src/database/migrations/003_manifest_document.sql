-- Manifest scan document store — design §8 ("graph JSON blob; nodes/edges/flags
-- rows"). The structured rows in 002 back SQL analytics; this table holds the
-- canonical, content-addressed scan document for exact retrieval so a read
-- returns byte-identical results without recomputation.
--
-- Privacy note: the document is the deterministic fact layer (graph + verdicts),
-- never source code. The projection layer strips internal fields for client-role
-- reads (§13).

create table if not exists procli_scan_documents (
  scan_id text primary key references procli_scans(id) on delete cascade,
  repo_hash text not null,
  overall text not null,
  document_json jsonb not null,
  created_at timestamptz not null default now()
);

create index if not exists procli_scan_documents_repo_hash_idx
  on procli_scan_documents (repo_hash);

-- Punch-list conditions for approve-after-fixes acceptance decisions (§W).
alter table if exists procli_acceptance
  add column if not exists conditions_json jsonb not null default '[]'::jsonb;
