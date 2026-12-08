-- Procli Beta database schema
-- Target: Supabase Postgres / standard Postgres
--
-- Important privacy rule:
-- This schema stores beta users, API key hashes, usage counters, and small scan metadata only.
-- It does NOT store source code, raw project payloads, or full scan results.

create table if not exists procli_users (
  id text primary key,
  email text not null unique,
  display_name text,
  google_id text unique,
  status text not null default 'active',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists procli_api_keys (
  id text primary key,
  user_id text not null references procli_users(id) on delete cascade,
  key_hash text not null unique,
  key_prefix text not null,
  key_last4 text not null,
  status text not null default 'active',
  created_at timestamptz not null default now(),
  last_used_at timestamptz,
  revoked_at timestamptz
);

create table if not exists procli_usage_counters (
  id text primary key,
  user_id text not null references procli_users(id) on delete cascade,
  api_key_id text not null references procli_api_keys(id) on delete cascade,
  command text not null,
  period_type text not null,
  period_key text not null,
  count integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),

  constraint procli_usage_counters_command_check
    check (command in ('audit', 'quality')),

  constraint procli_usage_counters_period_type_check
    check (period_type in ('daily', 'monthly')),

  constraint procli_usage_counters_count_check
    check (count >= 0),

  constraint procli_usage_counters_unique_period
    unique (user_id, api_key_id, command, period_type, period_key)
);

create table if not exists procli_scan_events (
  id text primary key,
  user_id text not null references procli_users(id) on delete cascade,
  api_key_id text not null references procli_api_keys(id) on delete cascade,
  command text not null,
  created_at timestamptz not null default now(),
  payload_size_bytes integer not null default 0,
  summary_risk text,
  findings_count integer,

  constraint procli_scan_events_command_check
    check (command in ('audit', 'quality')),

  constraint procli_scan_events_payload_size_check
    check (payload_size_bytes >= 0),

  constraint procli_scan_events_findings_count_check
    check (findings_count is null or findings_count >= 0)
);

create unique index if not exists procli_api_keys_one_active_per_user_idx
  on procli_api_keys(user_id)
  where status = 'active';

create index if not exists procli_api_keys_user_id_idx
  on procli_api_keys(user_id);

create index if not exists procli_usage_counters_lookup_idx
  on procli_usage_counters(user_id, api_key_id, command, period_type, period_key);

create index if not exists procli_scan_events_user_created_at_idx
  on procli_scan_events(user_id, created_at desc);

create index if not exists procli_scan_events_command_created_at_idx
  on procli_scan_events(command, created_at desc);


create index if not exists procli_users_google_id_idx
  on procli_users(google_id);
