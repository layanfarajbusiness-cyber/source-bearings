-- Terminal job failures stop being retried.
--
-- `procli_fail_job` decided retry purely by attempt count: every failure was
-- queued again until the attempts ran out. The runtime already classifies its
-- failures — `JobFailure` carries `retryable` or `terminal`, and the analysis
-- handler sets it from the connection error the run threw — and that
-- classification was thrown away here. All it could influence was the backoff,
-- which it set to an hour.
--
-- The effect on a repository run is the whole bug: a run that failed because
-- the GitHub installation is not linked, or the branch does not exist, or the
-- repository is no longer shared with the app, is not going to succeed on a
-- second attempt. It was re-queued five times an hour apart, so for five hours
-- the connect page could only report it as queued — a button that appears to
-- do nothing, for a fault that was known the moment it happened.
--
-- So the caller now says which kind of failure it was, and a terminal one goes
-- straight to the dead letter where the API can read its code and tell the
-- person what to fix. A retryable one is unchanged: attempts, backoff, and the
-- dead letter when the budget runs out.
--
-- The old six-argument function is dropped rather than left beside the new one.
-- Two overloads differing only by a defaulted argument make every existing
-- call ambiguous, and an ambiguous call fails at runtime — in the failure path,
-- which is the worst place to discover it.

drop function if exists procli_fail_job(text, text, text, text, text, integer);

create or replace function procli_fail_job(
  p_tenant_id text,
  p_job_id text,
  p_lease_token text,
  p_error_code text,
  p_safe_error_message text,
  p_backoff_seconds integer,
  p_terminal boolean
)
returns text
language plpgsql security definer
set search_path = pg_catalog, public
as $$
declare v_status text;
begin
  update public.procli_jobs set
    status = case
      when p_terminal or attempts >= max_attempts then 'dead'
      else 'queued'
    end,
    available_at = now() + make_interval(secs => least(3600, greatest(1, p_backoff_seconds))),
    lease_owner = null, lease_token = null, lease_expires_at = null,
    last_error_code = left(p_error_code, 100),
    last_error_message = left(p_safe_error_message, 500),
    finished_at = case
      when p_terminal or attempts >= max_attempts then now()
      else null
    end,
    updated_at = now()
  where tenant_id = p_tenant_id and id = p_job_id and status = 'processing'
    and lease_token = p_lease_token
  returning status into v_status;
  return v_status;
end
$$;

revoke all on function procli_fail_job(text, text, text, text, text, integer, boolean) from public;
