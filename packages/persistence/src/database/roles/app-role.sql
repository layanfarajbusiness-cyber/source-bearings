-- Procli application role — the SQL-console version of `npm run db:provision-app-role`.
--
-- Use this when the database is only reachable through a web SQL editor
-- (Supabase, Neon, RDS Query Editor). The npm command is preferred where it can
-- run: it grants table by table from the catalog, and re-narrows the append-only
-- tables every time it runs. This file uses `ALL TABLES IN SCHEMA public`, which
-- is equivalent on a database dedicated to Procli and broader on one that is not.
--
-- Run it as the role that OWNS the procli_ tables — the same role the migrations
-- ran as. Replace the password below first.
--
-- Afterwards, point the server's DATABASE_URL at procli_app. Keep the owner's
-- connection string for migrations (PROCLI_MIGRATION_DATABASE_URL).

-- ---------------------------------------------------------------------------
-- 1. The role: it owns nothing and cannot bypass row-level security
-- ---------------------------------------------------------------------------

do $$
begin
  if exists (select 1 from pg_roles where rolname = 'procli_app') then
    -- Re-asserts the attributes; does not touch an existing password.
    execute 'alter role procli_app with login nosuperuser nocreatedb nocreaterole '
         || 'noreplication nobypassrls noinherit';
  else
    execute format(
      'create role procli_app with login nosuperuser nocreatedb nocreaterole '
      || 'noreplication nobypassrls noinherit password %L',
      'REPLACE_WITH_A_LONG_RANDOM_SECRET'
    );
  end if;
end
$$;

-- ---------------------------------------------------------------------------
-- 2. Reaching the database and the schema
-- ---------------------------------------------------------------------------

-- GRANT CONNECT needs a literal database name, so it is formatted here rather
-- than hard-coded to whatever this file's author happened to be using.
do $$
begin
  execute format('grant connect on database %I to procli_app', current_database());
end
$$;

grant usage on schema public to procli_app;

-- ---------------------------------------------------------------------------
-- 3. The privileges the running server actually uses
-- ---------------------------------------------------------------------------

grant select, insert, update, delete on all tables in schema public to procli_app;

-- bigserial columns (procli_event_outbox.sequence) draw from these.
grant usage, select on all sequences in schema public to procli_app;

-- Includes the SECURITY DEFINER authentication lookups from migration 007,
-- whose execution is revoked from PUBLIC.
grant execute on all functions in schema public to procli_app;

-- ---------------------------------------------------------------------------
-- 4. History is recorded and read, never rewritten
-- ---------------------------------------------------------------------------

-- The append-only triggers refuse a rewrite for everyone, including an owner.
-- Withholding the privilege as well means the application is refused before the
-- trigger is even consulted. Retention and offboarding run as the owner, which
-- still reaches the `app.allow_history_deletion` escape hatch.
--
-- The tables are found rather than listed: an append-only table is one carrying
-- the trigger that enforces it, so a migration that adds another is covered the
-- next time this file runs.
do $$
declare
  history record;
begin
  for history in
    select distinct c.relname
      from pg_trigger t
      join pg_class c on c.oid = t.tgrelid
      join pg_namespace n on n.oid = c.relnamespace
      join pg_proc p on p.oid = t.tgfoid
     where n.nspname = 'public'
       and not t.tgisinternal
       and p.proname = 'procli_reject_mutation'
  loop
    execute format('revoke update, delete on public.%I from procli_app', history.relname);
  end loop;
end
$$;

-- ---------------------------------------------------------------------------
-- 5. Tables a later migration adds
-- ---------------------------------------------------------------------------

-- Default privileges follow the role that creates the object, so this only
-- applies to objects created by the role running this file — which is the role
-- migrations run as. Re-run this file after a migration adds an append-only
-- table, so section 4 takes UPDATE and DELETE back.
alter default privileges in schema public
  grant select, insert, update, delete on tables to procli_app;

alter default privileges in schema public
  grant usage, select on sequences to procli_app;

-- Functions too, and this one was missing.
--
-- Section 3 grants execute on the functions that exist when this file runs.
-- Without a default for the ones a later migration adds, the runtime role can
-- read and write every table and still not call the functions the code reaches
-- them through — which is not a permission error anyone predicts from the
-- symptom. Migration 025 added four job-lifecycle functions and the worker
-- could not execute any of them: jobs were claimed and then died on their first
-- heartbeat, and the only visible effect was that queued work never finished.
alter default privileges in schema public
  grant execute on functions to procli_app;

-- ---------------------------------------------------------------------------
-- 6. Verify before deploying
-- ---------------------------------------------------------------------------

-- Both must be false. If they are not, the server will refuse to start, and it
-- is right to: every tenant isolation policy would be inert.
select rolname, rolsuper, rolbypassrls
  from pg_roles
 where rolname = 'procli_app';
