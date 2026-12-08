/**
 * The job substrate.
 *
 * One runner, one claim loop, one set of lifecycle rules, and a registry of
 * typed handlers keyed by job kind. Phase 3 asks for this explicitly — no
 * separate incompatible queue per feature — and the reason is not symmetry. The
 * rules below are the ones that are easy to get subtly wrong, and getting them
 * wrong is invisible until production: leases that never renew, retries that
 * hammer a dead dependency, a job that fails after doing half its work and
 * reports success, a cancelled job that keeps writing.
 *
 * Written once, they are wrong or right in one place.
 *
 * What a handler is responsible for is narrow: do the work, report stages, ask
 * whether it has been cancelled at safe points, and classify its own failures.
 * Everything else — claiming, leasing, heartbeats, backoff, the dead letter,
 * metrics, correlation — is here.
 */
import {
  childCorrelationId,
  type Logger,
  type MetricsRegistry,
} from '@procli/observability';
import type { SaasStore, TenantJob } from '@procli/persistence/saas/saas-store';

/**
 * Why a job failed, which decides what happens next.
 *
 * The distinction is the whole point of classifying. A malformed payload will
 * be just as malformed on the fifth attempt, so retrying it burns the attempt
 * budget and delays the dead letter that tells someone. A timeout against a
 * rate-limited API is the opposite: the same request later is likely to work.
 */
export type FailureClass = 'retryable' | 'terminal';

export class JobFailure extends Error {
  constructor(
    public readonly code: string,
    /** Safe for storage and display: no payload contents, no credentials. */
    public readonly safeMessage: string,
    public readonly failureClass: FailureClass = 'retryable',
  ) {
    super(safeMessage);
    this.name = 'JobFailure';
  }
}

/** Raised by `checkCancelled` so a handler unwinds through its own cleanup. */
export class JobCancelled extends Error {
  constructor() {
    super('The job was cancelled.');
    this.name = 'JobCancelled';
  }
}

/**
 * What a partially completed job returns.
 *
 * Returning this rather than throwing is deliberate: the work that succeeded is
 * kept, the job is not retried, and the surface reading it can say which parts
 * are missing. Phase 3's rule that a failed or partial scan must never appear
 * clean depends on there being a way to say "partial" at all.
 */
export interface PartialResult {
  readonly partial: true;
  readonly code: string;
  readonly safeMessage: string;
  readonly result: unknown;
}

export function partial(code: string, safeMessage: string, result: unknown): PartialResult {
  return { partial: true, code, safeMessage, result };
}

function isPartial(value: unknown): value is PartialResult {
  return typeof value === 'object' && value !== null && (value as PartialResult).partial === true;
}

/** What a handler is given. */
export interface JobContext {
  readonly job: TenantJob;
  readonly tenantId: string;
  readonly correlationId: string;
  readonly logger: Logger;
  /**
   * Reports a stage, renews the lease and returns whether cancellation is
   * pending. A long handler should call this often enough that its lease never
   * lapses — the runner does not renew on the handler's behalf, because only
   * the handler knows when it is at a safe point.
   */
  progress(stage: string, completed?: number, total?: number): Promise<void>;
  /** Throws `JobCancelled` when cancellation has been requested. */
  checkCancelled(): Promise<void>;
}

export interface JobHandler<Payload = Record<string, unknown>> {
  readonly kind: string;
  /**
   * Validates and narrows the raw payload.
   *
   * Returning null classifies the job terminal rather than retryable: a payload
   * that does not parse will not parse on the next attempt either.
   */
  parse(payload: Record<string, unknown>): Payload | null;
  run(payload: Payload, context: JobContext): Promise<unknown>;
  /** Seconds of lease per heartbeat. Defaults to the runner's setting. */
  readonly leaseSeconds?: number;
  /** Hard ceiling on one attempt, after which the attempt is failed. */
  readonly timeoutMs?: number;
}

/**
 * Bounded exponential backoff with jitter.
 *
 * The jitter matters more than the growth. Without it, a hundred jobs failing
 * against one downed dependency retry in lockstep forever, arriving as a
 * thundering herd exactly when the dependency is trying to recover.
 */
export function backoffSeconds(attempts: number, random: () => number = Math.random): number {
  const base = Math.min(3600, 5 * 2 ** Math.max(0, attempts - 1));
  return Math.max(1, Math.round(base * (0.5 + random() * 0.5)));
}

type JobStore = Pick<
  SaasStore,
  'claimJob' | 'completeJob' | 'failJob' | 'heartbeatJob' | 'partialJob' | 'jobQueueDepth'
>;

export interface JobRuntimeInput {
  readonly store: JobStore;
  readonly handlers: readonly JobHandler<never>[];
  readonly logger: Logger;
  readonly metrics?: MetricsRegistry;
  readonly workerId: string;
  readonly globalConcurrency?: number;
  readonly perTenantConcurrency?: number;
  readonly leaseSeconds?: number;
  readonly defaultTimeoutMs?: number;
  readonly random?: () => number;
}

export interface JobRuntime {
  /** Claims up to the concurrency limit and runs them. Returns how many ran. */
  runOnce(): Promise<number>;
  /** Publishes queue depth. Separate so it can run on a slower cadence. */
  reportQueueDepth(): Promise<void>;
  readonly kinds: readonly string[];
}

/**
 * Races the handler against a deadline.
 *
 * The timer is unreferenced so a finished pass does not hold the event loop
 * open, and the loser of the race is abandoned rather than cancelled — Node has
 * no way to interrupt a promise, so the honest thing is to stop *waiting* and
 * let the lease expire, which is what makes the job reclaimable.
 */
async function withTimeout<T>(work: Promise<T>, timeoutMs: number): Promise<T> {
  let timer: NodeJS.Timeout | undefined;

  try {
    return await Promise.race([
      work,
      new Promise<never>((_resolve, reject) => {
        timer = setTimeout(
          () => reject(new JobFailure('JOB_TIMEOUT', 'The job exceeded its time limit.', 'retryable')),
          timeoutMs,
        );
        timer.unref?.();
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

export function createJobRuntime(input: JobRuntimeInput): JobRuntime {
  const {
    store,
    logger,
    metrics,
    workerId,
    globalConcurrency = 4,
    perTenantConcurrency = 2,
    leaseSeconds = 60,
    defaultTimeoutMs = 10 * 60_000,
    random = Math.random,
  } = input;

  const handlers = new Map<string, JobHandler<never>>(
    input.handlers.map((handler) => [handler.kind, handler]),
  );
  const kinds = [...handlers.keys()];

  async function runJob(job: TenantJob): Promise<void> {
    const handler = handlers.get(job.kind);
    const startedAt = Date.now();

    // The correlation id comes from the payload when the enqueuing request put
    // one there, so a job and the request that caused it are one search.
    const rootCorrelation =
      typeof job.payload.correlationId === 'string' ? job.payload.correlationId : `job-${job.id}`;
    const correlationId = childCorrelationId(rootCorrelation, job.kind);
    const jobLogger = logger.child({ correlationId, tenantId: job.tenantId, jobId: job.id, kind: job.kind });

    function record(outcome: string): void {
      metrics?.counter('procli_job_outcomes_total', { kind: job.kind, outcome });
      metrics?.observe('procli_job_duration_seconds', (Date.now() - startedAt) / 1000, {
        kind: job.kind,
        outcome,
      });
    }

    if (!handler) {
      // A kind with no handler is a deployment mistake — a worker rolled back
      // past the code that understands a queued job. Terminal, because waiting
      // will not produce a handler, and loud, because someone must redeploy.
      jobLogger.error('job_kind_unhandled');
      // Deliberately not terminal: a redeploy of the worker that understands
      // this kind is exactly what would let the job run, so the attempts are
      // worth keeping.
      await store.failJob(job, 'JOB_KIND_UNHANDLED', 'No handler is deployed for this job kind.', 3600);
      record('unhandled');
      return;
    }

    const payload = handler.parse(job.payload);
    if (payload === null) {
      jobLogger.error('job_payload_invalid');
      // Dead-lettered outright: a payload that does not parse now will not
      // parse later, and the useful outcome is the dead letter. This used to
      // spend the attempt budget one failed call at a time to reach the same
      // place — the same answer, several writes and a lost lease later.
      await store.failJob(job, 'JOB_PAYLOAD_INVALID', 'The job payload was not valid.', 1, true);
      record('invalid');
      return;
    }

    let cancelled = false;

    const context: JobContext = {
      job,
      tenantId: job.tenantId,
      correlationId,
      logger: jobLogger,

      async progress(stage, completed, total) {
        const beat = await store.heartbeatJob(job, {
          leaseSeconds: handler.leaseSeconds ?? leaseSeconds,
          stage,
          ...(completed === undefined ? {} : { completed }),
          ...(total === undefined ? {} : { total }),
        });

        cancelled = beat.cancellationRequested;

        // A lost lease means another worker already has this job. Stopping is
        // not optional: two workers writing one result is the failure the lease
        // exists to prevent.
        if (!beat.renewed) {
          jobLogger.warn('job_lease_lost', { stage });
          throw new JobFailure('JOB_LEASE_LOST', 'The job lease was lost.', 'terminal');
        }

        jobLogger.info('job_stage', { stage, completed, total });
      },

      async checkCancelled() {
        if (cancelled) throw new JobCancelled();
      },
    };

    try {
      const result = await withTimeout(
        handler.run(payload as never, context),
        handler.timeoutMs ?? defaultTimeoutMs,
      );

      if (isPartial(result)) {
        // Kept rather than retried: retrying would redo the parts that worked.
        await store.partialJob(job, result.result, result.code, result.safeMessage);
        jobLogger.warn('job_partial', { code: result.code });
        record('partial');
        return;
      }

      // Idempotent by the lease token: a second completion matches no row and
      // returns false, so a duplicated call is a no-op rather than a rewrite.
      await store.completeJob(job, result);
      jobLogger.info('job_completed');
      record('succeeded');
    } catch (error: unknown) {
      if (error instanceof JobCancelled) {
        // Terminal with no backoff. The user asked for this; it is not a fault
        // and must not consume retries or raise an alert.
        await store.failJob(job, 'JOB_CANCELLED', 'The job was cancelled.', 1);
        jobLogger.info('job_cancelled');
        record('cancelled');
        return;
      }

      const failure =
        error instanceof JobFailure
          ? error
          : new JobFailure('JOB_FAILED', 'The job failed and may be retried.', 'retryable');

      const terminal = failure.failureClass === 'terminal';
      const backoff = terminal ? 3600 : backoffSeconds(job.attempts, random);
      // The classification reaches the row rather than only the backoff. A
      // terminal failure re-queued for an hour is a failure nobody is told
      // about for an hour, and repeating it four more times does not make it
      // any more true.
      const status = await store.failJob(job, failure.code, failure.safeMessage, backoff, terminal);

      // `dead` is the queue's terminal failure state — the dead letter. It is
      // logged at error because nothing will retry it and somebody has to look.
      if (status === 'dead') {
        jobLogger.error('job_dead_lettered', { code: failure.code, attempts: job.attempts });
        record('dead');
      } else {
        jobLogger.warn('job_failed', { code: failure.code, attempts: job.attempts, backoff });
        record('failed');
      }
    }
  }

  return {
    kinds,

    async runOnce() {
      const claimed: TenantJob[] = [];

      for (let index = 0; index < globalConcurrency; index += 1) {
        const job = await store.claimJob({
          workerId,
          kinds,
          leaseSeconds,
          globalLimit: globalConcurrency,
          perTenantLimit: perTenantConcurrency,
        });
        if (!job) break;

        if (job.createdAt) {
          metrics?.observe(
            'procli_job_wait_seconds',
            Math.max(0, Date.now() - new Date(job.createdAt).getTime()) / 1000,
            { kind: job.kind },
          );
        }

        claimed.push(job);
      }

      // Settled rather than all: one handler throwing past its own catch must
      // not abandon the leases of the jobs beside it.
      await Promise.allSettled(claimed.map((job) => runJob(job)));
      return claimed.length;
    },

    async reportQueueDepth() {
      if (!metrics) return;

      for (const row of await store.jobQueueDepth()) {
        metrics.gauge('procli_job_queue_depth', row.depth, { kind: row.kind, status: row.status });
      }
    },
  };
}

/**
 * The status a person sees.
 *
 * The queue's own vocabulary is about scheduling — `dead` means "no more
 * attempts" — and showing that to a user answers a question they did not ask.
 * This maps it to the six states Phase 3 requires, and the mapping is where the
 * rule that a partial scan never appears clean is actually enforced.
 */
export type VisibleJobStatus =
  | 'queued'
  | 'running'
  | 'partially_completed'
  | 'failed'
  | 'cancelled'
  | 'completed';

export function visibleJobStatus(status: TenantJob['status'] | 'partial'): VisibleJobStatus {
  switch (status) {
    case 'queued':
      return 'queued';
    case 'processing':
      return 'running';
    case 'succeeded':
      return 'completed';
    case 'partial':
      return 'partially_completed';
    case 'cancelled':
      return 'cancelled';
    case 'dead':
    default:
      return 'failed';
  }
}
