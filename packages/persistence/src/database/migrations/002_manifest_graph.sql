-- Procli Assurance Graph (manifest) persistence — design §15.
--
-- One graph per scan; provenance + evidence on every element. Content-addressed
-- by repo_hash (+ requirement/claim/CI hashes) so identical inputs return the
-- identical graph. This schema stores the deterministic FACT LAYER: nodes,
-- edges, findings, reconciliation, claims, runtime evidence, journeys, and
-- client acceptance.
--
-- Privacy note: source code is never stored. Provenance ranges (file + lines)
-- ARE stored because they are the graph's evidence anchors; the client
-- projection layer (§13) strips them before any client-role response.

create table if not exists procli_scans (
  id text primary key,
  repo text not null,
  branch text not null,
  commit text not null,
  repo_hash text not null,
  stack text,
  status text not null default 'pending',
  coverage double precision not null default 0,
  created_at timestamptz not null default now(),
  finished_at timestamptz
);

create index if not exists procli_scans_repo_hash_idx on procli_scans (repo_hash);

create table if not exists procli_nodes (
  scan_id text not null references procli_scans(id) on delete cascade,
  id text not null,
  family text not null,
  type text not null,
  label text not null,
  provenance_json jsonb not null,
  evidence text not null,
  confidence text not null,
  meta_json jsonb not null default '{}'::jsonb,
  primary key (scan_id, id)
);

create table if not exists procli_edges (
  scan_id text not null references procli_scans(id) on delete cascade,
  id text not null,
  from_id text not null,
  to_id text,
  type text not null,
  status text not null,
  evidence text not null,
  provenance_json jsonb not null,
  reason text,
  primary key (scan_id, id)
);

create index if not exists procli_edges_from_idx on procli_edges (scan_id, from_id);
create index if not exists procli_edges_to_idx on procli_edges (scan_id, to_id);

create table if not exists procli_findings (
  scan_id text not null references procli_scans(id) on delete cascade,
  id text not null,
  producer text not null,
  rule_id text not null,
  severity text not null,
  title text not null,
  target_node text,
  target_edge text,
  loc_json jsonb not null,
  primary key (scan_id, id)
);

-- Intended spec is scoped to a project (survives across scans).
create table if not exists procli_requirements (
  project_id text not null,
  id text not null,
  capability text not null,
  journey_json jsonb,
  expects_json jsonb,
  anchors_json jsonb,
  primary key (project_id, id)
);

create table if not exists procli_reconciliation (
  scan_id text not null references procli_scans(id) on delete cascade,
  row_id text not null,
  requirement_id text,
  state text not null,
  bound_by text not null,
  evidence_refs_json jsonb not null default '[]'::jsonb,
  primary key (scan_id, row_id)
);

create index if not exists procli_reconciliation_requirement_idx
  on procli_reconciliation (scan_id, requirement_id);

create table if not exists procli_claims (
  scan_id text not null references procli_scans(id) on delete cascade,
  id text not null,
  template_id text,
  verdict text not null,
  bound_by text not null,
  unmet_json jsonb not null default '[]'::jsonb,
  primary key (scan_id, id)
);

create table if not exists procli_runtime_evidence (
  scan_id text not null references procli_scans(id) on delete cascade,
  path_key text not null,
  kind text not null,
  covered boolean not null default false,
  source_report text,
  primary key (scan_id, path_key)
);

create table if not exists procli_journeys (
  scan_id text not null references procli_scans(id) on delete cascade,
  id text not null,
  capability text not null,
  ordered_node_ids_json jsonb not null default '[]'::jsonb,
  status text not null,
  primary key (scan_id, id)
);

-- Client sign-off (§13/§16 acceptance).
create table if not exists procli_acceptance (
  project_id text not null,
  scan_id text not null references procli_scans(id) on delete cascade,
  capability text not null,
  decision text not null,
  decided_by text,
  decided_at timestamptz not null default now(),
  primary key (project_id, scan_id, capability)
);
