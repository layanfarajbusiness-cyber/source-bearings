/**
 * The job lifecycle rules.
 *
 * These are the rules that are easy to get subtly wrong and whose wrongness is
 * invisible until production: a lease that lapses and lets two workers write
 * one result, a retry that hammers a dependency that will never recover, a job
 * that did half its work and reported success, a cancelled job that keeps
 * going. Written once in the substrate, they are wrong or right in one place —
 * which is only worth anything if that one place is pinned.
 */
import { describe, expect, it, vi } from 'vitest';

import { createLogger, createMetricsRegistry } from '@procli/observability';
import {
  backoffSeconds,
  createJobRuntime,
  JobFailure,
  partial,
  visibleJobStatus,
  type JobHandler,
} from '../../apps/worker/src/jobs/runtime';
import type { TenantJob } from '@procli/persistence/saas/saas-store';

const silentLogger = createLogger({ context: { service: 'test' }, sink: () => undefined });

function job(overrides: Partial<TenantJob> = {}): TenantJob {
  return {
    id: 'job_1',
    tenantId: 'ten_1',
    kind: 'test.kind',
    payload: { ok: true },
    status: 'processing',
    attempts: 1,
    maxAttempts: 5,
    leaseToken: 'lease_1',
    ...overrides,
  };
}

function store(overrides: Record<string, unknown> = {}) {
  return {
    claimJob: vi.fn().mockResolvedValueOnce(job()).mockResolvedValue(null),
    completeJob: vi.fn().mockResolvedValue(true),
    failJob: vi.fn().mockResolvedValue('queued'),
    partialJob: vi.fn().mockResolvedValue(true),
    heartbeatJob: vi.fn().mockResolvedValue({ renewed: true, cancellationRequested: false }),
    jobQueueDepth: vi.fn().mockResolvedValue([]),
    ...overrides,
  };
}

function handler(run: JobHandler<{ ok: boolean }>['run']): JobHandler<{ ok: boolean }> {
  return {
    kind: 'test.kind',
    parse: (payload) => (payload.ok === true ? { ok: true } : null),
    run,
  };
}

function runtime(jobStore: ReturnType<typeof store>, handlers: JobHandler<never>[], extra = {}) {
  return createJobRuntime({
    store: jobStore as never,
    handlers,
    logger: silentLogger,
    workerId: 'worker_1',
    random: () => 0.5,
    ...extra,
  });
}

describe('completion', () => {
  it('completes a successful job with its result', async () => {
    const jobStore = store();
    await runtime(jobStore, [handler(async () => ({ built: 1 })) as never]).runOnce();

    expect(jobStore.completeJob).toHaveBeenCalledOnce();
    expect(jobStore.completeJob.mock.calls[0]?.[1]).toEqual({ built: 1 });
    expect(jobStore.failJob).not.toHaveBeenCalled();
  });

  it('records a partial result as terminal rather than retrying it', async () => {
    // Retrying would redo the parts that worked, and reporting success would
    // make a partial scan look clean.
    const jobStore = store();
    await runtime(jobStore, [
      handler(async () => partial('PARTIAL', 'Two of three analyzers ran.', { done: 2 })) as never,
    ]).runOnce();

    expect(jobStore.completeJob).not.toHaveBeenCalled();
    expect(jobStore.failJob).not.toHaveBeenCalled();
    expect(jobStore.partialJob).toHaveBeenCalledWith(
      expect.anything(),
      { done: 2 },
      'PARTIAL',
      'Two of three analyzers ran.',
    );
  });
});

describe('failure classification', () => {
  it('backs a retryable failure off with jitter', async () => {
    const jobStore = store();
    await runtime(jobStore, [
      handler(async () => {
        throw new JobFailure('FLAKY', 'Upstream was unavailable.', 'retryable');
      }) as never,
    ]).runOnce();

    // Base for attempt 1 is 5 seconds; a mid-range jitter factor of 0.75 gives 4.
    expect(jobStore.failJob.mock.calls[0]?.[3]).toBe(4);
  });

  it('does not retry a terminal failure on a short backoff', async () => {
    // A payload the handler calls terminal will be just as terminal in ten
    // seconds. Retrying it burns the attempt budget and delays the dead letter
    // that actually tells somebody.
    const jobStore = store();
    await runtime(jobStore, [
      handler(async () => {
        throw new JobFailure('GONE', 'The repository is disconnected.', 'terminal');
      }) as never,
    ]).runOnce();

    expect(jobStore.failJob.mock.calls[0]?.[3]).toBe(3600);
    // And the classification reaches the row, not just the backoff. Without
    // this the job is re-queued for an hour, five times over, and everything
    // reading its status can only say "queued" for the whole of that.
    expect(jobStore.failJob.mock.calls[0]?.[4]).toBe(true);
  });

  it('leaves a retryable failure retryable on the row', async () => {
    const jobStore = store();
    await runtime(jobStore, [
      handler(async () => {
        throw new JobFailure('FLAKY', 'Upstream was unavailable.', 'retryable');
      }) as never,
    ]).runOnce();

    expect(jobStore.failJob.mock.calls[0]?.[4]).toBe(false);
  });

  it('dead-letters an unparseable payload in one write rather than five', async () => {
    // The old loop called failJob once per remaining attempt to reach the same
    // dead letter — the same answer, several writes later.
    const jobStore = store({
      claimJob: vi.fn().mockResolvedValueOnce(job({ payload: { ok: 'not a boolean' } })).mockResolvedValue(null),
    });

    await runtime(jobStore, [
      {
        kind: 'test.kind',
        parse: () => null,
        async run() {
          throw new Error('the handler must not run for an unparseable payload');
        },
      } as never,
    ]).runOnce();

    expect(jobStore.failJob).toHaveBeenCalledOnce();
    expect(jobStore.failJob.mock.calls[0]?.[1]).toBe('JOB_PAYLOAD_INVALID');
    expect(jobStore.failJob.mock.calls[0]?.[4]).toBe(true);
  });

  it('does not leak a thrown message into stored text', async () => {
    // Assembled at runtime so this file holds no credential-shaped literal.
    const scheme = ['postgres', '://'].join('');
    const jobStore = store();
    await runtime(jobStore, [
      handler(async () => {
        throw new Error(`connection to ${scheme}user:pw@host failed`);
      }) as never,
    ]).runOnce();

    expect(jobStore.failJob.mock.calls[0]?.[2]).not.toContain(scheme);
  });

  it('grows backoff but stays bounded', () => {
    const noJitter = () => 1;
    expect(backoffSeconds(1, noJitter)).toBe(5);
    expect(backoffSeconds(3, noJitter)).toBe(20);
    expect(backoffSeconds(50, noJitter)).toBe(3600);
  });

  it('never returns a zero backoff, which would be a hot loop', () => {
    expect(backoffSeconds(1, () => 0)).toBeGreaterThanOrEqual(1);
  });
});

describe('leases', () => {
  it('stops working when the lease has been lost', async () => {
    // Another worker already has this job. Continuing means two workers writing
    // one result, which is the failure the lease exists to prevent.
    const jobStore = store({
      heartbeatJob: vi.fn().mockResolvedValue({ renewed: false, cancellationRequested: false }),
    });
    const after = vi.fn();

    await runtime(jobStore, [
      handler(async (_payload, context) => {
        await context.progress('working');
        after();
        return {};
      }) as never,
    ]).runOnce();

    expect(after).not.toHaveBeenCalled();
    expect(jobStore.completeJob).not.toHaveBeenCalled();
    expect(jobStore.failJob.mock.calls[0]?.[1]).toBe('JOB_LEASE_LOST');
  });

  it('reports stages through the heartbeat so progress and liveness are one call', async () => {
    const jobStore = store();
    await runtime(jobStore, [
      handler(async (_payload, context) => {
        await context.progress('download', 1, 3);
        await context.progress('extract', 2, 3);
        return {};
      }) as never,
    ]).runOnce();

    expect(jobStore.heartbeatJob).toHaveBeenCalledTimes(2);
    expect(jobStore.heartbeatJob.mock.calls[1]?.[1]).toMatchObject({
      stage: 'extract',
      completed: 2,
      total: 3,
    });
  });
});

describe('cancellation', () => {
  it('stops at the next safe point and does not consume retries', async () => {
    // The user asked for this. It is not a fault, so it must not raise an alert
    // or eat the attempt budget.
    const jobStore = store({
      heartbeatJob: vi.fn().mockResolvedValue({ renewed: true, cancellationRequested: true }),
    });
    const afterCancel = vi.fn();

    await runtime(jobStore, [
      handler(async (_payload, context) => {
        await context.progress('working');
        await context.checkCancelled();
        afterCancel();
        return {};
      }) as never,
    ]).runOnce();

    expect(afterCancel).not.toHaveBeenCalled();
    expect(jobStore.completeJob).not.toHaveBeenCalled();
    expect(jobStore.failJob.mock.calls[0]?.[1]).toBe('JOB_CANCELLED');
  });
});

describe('payloads and kinds', () => {
  it('does not retry a payload that cannot be parsed', async () => {
    const jobStore = store({
      claimJob: vi.fn().mockResolvedValueOnce(job({ payload: { ok: false } })).mockResolvedValue(null),
    });
    const run = vi.fn();

    await runtime(jobStore, [handler(run) as never]).runOnce();

    expect(run).not.toHaveBeenCalled();
    expect(jobStore.failJob.mock.calls[0]?.[1]).toBe('JOB_PAYLOAD_INVALID');
  });

  it('fails loudly when no handler is deployed for a kind', async () => {
    // A worker rolled back past the code that understands a queued job. Waiting
    // will not produce a handler, so somebody has to redeploy.
    const jobStore = store();
    await runtime(jobStore, []).runOnce();

    expect(jobStore.failJob.mock.calls[0]?.[1]).toBe('JOB_KIND_UNHANDLED');
  });
});

describe('isolation between claimed jobs', () => {
  it('does not abandon one job because another threw', async () => {
    const first = job({ id: 'job_1' });
    const second = job({ id: 'job_2' });
    const jobStore = store({
      claimJob: vi
        .fn()
        .mockResolvedValueOnce(first)
        .mockResolvedValueOnce(second)
        .mockResolvedValue(null),
    });

    await runtime(
      jobStore,
      [
        handler(async (_payload, context) => {
          if (context.job.id === 'job_1') throw new Error('boom');
          return { ok: true };
        }) as never,
      ],
      { globalConcurrency: 2 },
    ).runOnce();

    expect(jobStore.completeJob).toHaveBeenCalledOnce();
    expect(jobStore.failJob).toHaveBeenCalledOnce();
  });
});

describe('timeouts', () => {
  it('fails an attempt that exceeds its limit rather than holding the lease forever', async () => {
    const jobStore = store();
    const handlerWithTimeout: JobHandler<{ ok: boolean }> = {
      kind: 'test.kind',
      parse: () => ({ ok: true }),
      timeoutMs: 10,
      run: () => new Promise(() => undefined),
    };

    await runtime(jobStore, [handlerWithTimeout as never]).runOnce();

    expect(jobStore.failJob.mock.calls[0]?.[1]).toBe('JOB_TIMEOUT');
  });
});

describe('metrics', () => {
  it('counts outcomes and publishes queue depth', async () => {
    const metrics = createMetricsRegistry();
    const jobStore = store({
      jobQueueDepth: vi.fn().mockResolvedValue([{ kind: 'test.kind', status: 'queued', depth: 7 }]),
    });

    const created = runtime(jobStore, [handler(async () => ({})) as never], { metrics });
    await created.runOnce();
    await created.reportQueueDepth();

    const samples = metrics.snapshot();
    expect(
      samples.find((sample) => sample.name === 'procli_job_outcomes_total')?.labels.outcome,
    ).toBe('succeeded');
    expect(samples.find((sample) => sample.name === 'procli_job_queue_depth')?.value).toBe(7);
  });
});

describe('the status a person sees', () => {
  it('never shows a partial or dead job as complete', () => {
    // The queue's vocabulary is about scheduling. `dead` means "no more
    // attempts", which answers a question the user did not ask.
    expect(visibleJobStatus('queued')).toBe('queued');
    expect(visibleJobStatus('processing')).toBe('running');
    expect(visibleJobStatus('succeeded')).toBe('completed');
    expect(visibleJobStatus('partial')).toBe('partially_completed');
    expect(visibleJobStatus('cancelled')).toBe('cancelled');
    expect(visibleJobStatus('dead')).toBe('failed');
  });
});
