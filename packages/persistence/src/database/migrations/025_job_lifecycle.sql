-- Job lifecycle: heartbeats, cancellation, progress and a partial terminal state.
--
-- Migration 020 gave `procli_jobs` a durable queue with leases, deduplication,
-- bounded attempts and a dead state. Three things were missing, and each of
-- them is the difference between a job system that looks correct and one that
-- behaves correctly under the conditions production actually produces.
--
--  1. **Heartbeats.** A lease is a fixed window. Without renewal the window has
--     to be as long as the slowest job, which means a worker that dies holds
--     its job hostage for that whole window. With renewal the window can be
--     short, and a dead worker's job is reclaimed in seconds.
--
--  2. **Cancellation.** A user who cancels a repository run should not wait for
--     it to finish. Cancellation is *requested* rather than applied, because
--     killing a job mid-write is how a half-written projection outlives the
--     thing that was building it — the handler checks at safe points and stops
--     itself.
--
--  3. **A partial state.** `succeeded` and `dead` cannot express "the scan ran,
--     four of five analyzers worked". Phase 3 is explicit that a failed or
--     partial scan must never appear clean, and without a state for it the only
--     options are to call it success (a lie) or to call it failure (throwing
--     away work the user can use).
--
-- Progress lives here rather than in a side table so a stage update commits
-- with the heartbeat that proves the worker is alive, and so reading a job's
-- status is one row read.

alter table procli_jobs
  add column if not exists stage text,
  add column if not exists progress_completed integer not null default 0
    check (progress_completed >= 0),
  add column if not exists progress_total integer
    check (progress_total is null or progress_total >= 0),
  add column if not exists cancellation_requested_at timestamptz,
  add column if not exists heartbeat_at timestamptz;

-- `partial` joins the terminal states. Existing rows are unaffected: the
-- constraint is widened, never narrowed, so no current value becomes invalid.
alter table procli_jobs drop constraint if exists procli_jobs_status_check;
alter table procli_jobs add constraint procli_jobs_status_check
  check (status in ('queued', 'processing', 'succeeded', 'partial', 'dead', 'cancelled'));

-- Supports the queue-depth gauge without scanning the table per kind.
create index if not exists procli_jobs_kind_status_idx
  on procli_jobs (kind, status, available_at);

/*
 * Renews a lease and records progress in the same statement.
 *
 * Returns false when the lease is no longer this worker's — because it expired
 * and another worker claimed the job, or because the job was completed or
 * cancelled underneath it. A worker that gets false must stop touching the job:
 * continuing would mean two workers writing the same result.
 *
 * The cancellation flag rides back on the same call so a handler learns about a
 * cancellation request at its next heartbeat rather than needing a second poll.
 */
create or replace function procli_heartbeat_job(
  p_tenant_id text,
  p_job_id text,
  p_lease_token text,
  p_lease_seconds integer,
  p_stage text,
  p_progress_completed integer,
  p_progress_total integer
)
returns table (renewed boolean, cancellation_requested boolean)
language plpgsql security definer
set search_path = pg_catalog, public
as $$
begin
  if p_lease_seconds < 10 or p_lease_seconds > 3600 then
    raise exception 'lease seconds out of range';
  end if;

  return query
  with renewed_job as (
    update public.procli_jobs j set
      lease_expires_at = now() + make_interval(secs => p_lease_seconds),
      heartbeat_at = now(),
      stage = coalesce(left(p_stage, 100), j.stage),
      progress_completed = coalesce(p_progress_completed, j.progress_completed),
      progress_total = coalesce(p_progress_total, j.progress_total),
      updated_at = now()
    where j.tenant_id = p_tenant_id and j.id = p_job_id
      and j.status = 'processing' and j.lease_token = p_lease_token
    returning j.cancellation_requested_at
  )
  select true, (select cancellation_requested_at is not null from renewed_job)
  from renewed_job;

  -- No row updated means the lease is gone. Say so rather than returning
  -- nothing, so a caller cannot mistake an empty result for a renewal.
  if not found then
    return query select false, false;
  end if;
end
$$;

/*
 * Requests cancellation.
 *
 * A queued job is cancelled outright — nothing has started, so there is no
 * partial work to protect. A processing job is only flagged; its handler stops
 * at the next safe point. Anything already terminal is left alone, because
 * cancelling a finished job would rewrite history.
 */
create or replace function procli_cancel_job(
  p_tenant_id text,
  p_job_id text
)
returns text
language plpgsql security definer
set search_path = pg_catalog, public
as $$
declare v_status text;
begin
  update public.procli_jobs set
    status = case when status = 'queued' then 'cancelled' else status end,
    cancellation_requested_at = coalesce(cancellation_requested_at, now()),
    finished_at = case when status = 'queued' then now() else finished_at end,
    lease_owner = case when status = 'queued' then null else lease_owner end,
    lease_token = case when status = 'queued' then null else lease_token end,
    updated_at = now()
  where tenant_id = p_tenant_id and id = p_job_id
    and status in ('queued', 'processing')
  returning status into v_status;

  return v_status;
end
$$;

/*
 * Finishes a job that did some but not all of its work.
 *
 * Terminal, like `succeeded`: the job is not retried, because retrying would
 * redo the parts that worked. The result carries what succeeded and what did
 * not, so the surface reading it can say which is which instead of showing a
 * clean scan.
 */
create or replace function procli_partial_job(
  p_tenant_id text,
  p_job_id text,
  p_lease_token text,
  p_result_json jsonb,
  p_error_code text,
  p_safe_error_message text
)
returns boolean
language sql security definer
set search_path = pg_catalog, public
as $$
  update public.procli_jobs set
    status = 'partial', result_json = p_result_json,
    last_error_code = left(p_error_code, 100),
    last_error_message = left(p_safe_error_message, 500),
    lease_owner = null, lease_token = null, lease_expires_at = null,
    finished_at = now(), updated_at = now()
  where tenant_id = p_tenant_id and id = p_job_id and status = 'processing'
    and lease_token = p_lease_token
  returning true
$$;

/*
 * Queue depth per kind and status, across every tenant.
 *
 * Aggregate counts only — no tenant column, no ids — so the gauge it feeds
 * cannot become a way to read one customer's activity from a dashboard.
 */
create or replace function procli_job_queue_depth()
returns table (kind text, status text, depth bigint)
language sql security definer
set search_path = pg_catalog, public
stable
as $$
  select j.kind, j.status, count(*)
  from public.procli_jobs j
  where j.status in ('queued', 'processing')
  group by j.kind, j.status
$$;
