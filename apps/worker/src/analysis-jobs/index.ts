/**
 * Repository analysis, as a handler on the shared job substrate.
 *
 * This module was an empty file, and the work it names was being done by a
 * bespoke pass hand-written inside `main.ts`: its own claim loop, its own
 * backoff arithmetic, and no heartbeat, cancellation, stage reporting or
 * dead-letter handling. That pass *was* the "separate incompatible queue per
 * feature" Phase 3 warns against — it just happened to live in the scheduler
 * rather than in its own file.
 *
 * Moving it here changes no analysis behaviour. What it gains is everything the
 * substrate already does correctly: a lease that renews so a long clone does
 * not lapse and get double-claimed, a cancellation a user can actually trigger,
 * stages a status page can read, jittered backoff, and a dead letter when the
 * attempts run out.
 *
 * The one thing this handler must get right itself is failure classification,
 * because only it knows the difference. `RepositoryConnectionError` already
 * carries `retryable`, and honouring it is what stops a disconnected repository
 * from being retried five times before anyone is told.
 */
import type { WorkspaceRunService } from '@procli/application/repositories/workspace-run-service';

import { JobFailure, partial, type JobHandler } from '../jobs/runtime';

/** The kind the API enqueues when a run is requested. */
export const ANALYSIS_JOB_KIND = 'workspace.run';

export interface AnalysisJobPayload {
  readonly repositoryId: string;
  readonly branch?: string;
}

/**
 * Reads `retryable` off whatever the service threw.
 *
 * Structural rather than an `instanceof` check: the error classes live in the
 * application package and are thrown from several layers, and a worker that
 * silently reclassified a terminal failure as retryable would turn "this
 * repository is disconnected" into five slow retries and a dead letter an hour
 * later.
 */
function classify(error: unknown): JobFailure {
  const candidate = error as { code?: unknown; message?: unknown; retryable?: unknown };
  const code = typeof candidate?.code === 'string' ? candidate.code : 'ANALYSIS_FAILED';
  const retryable = candidate?.retryable !== false;

  return new JobFailure(
    code,
    // Deliberately not the thrown message: it can quote a repository path or a
    // provider response, and this string is stored and shown.
    'The repository run failed.',
    retryable ? 'retryable' : 'terminal',
  );
}

export function createAnalysisJobHandler(deps: {
  readonly runs: WorkspaceRunService;
}): JobHandler<AnalysisJobPayload> {
  return {
    kind: ANALYSIS_JOB_KIND,
    // Generous: a large repository spends most of this cloning. The lease is
    // far shorter and renewed by the stages below, so a worker that dies is
    // still reclaimed in seconds rather than at this bound.
    timeoutMs: 30 * 60_000,

    parse(payload) {
      const repositoryId = typeof payload.repositoryId === 'string' ? payload.repositoryId : '';
      if (!repositoryId) return null;

      return {
        repositoryId,
        ...(typeof payload.branch === 'string' ? { branch: payload.branch } : {}),
      };
    },

    async run(payload, context) {
      // Named for the run state it means, not for the job runtime: the API maps
      // this stage straight onto what the connect page shows.
      await context.progress('QUEUED');
      await context.checkCancelled();

      try {
        // Stages are published as the run reaches them rather than only at the
        // end. The job row is the only copy of "what is happening now" that the
        // API can read, and a run whose stage never moves is indistinguishable
        // on screen from one no worker ever claimed.
        const summary = await deps.runs.executeJob(context.job, {
          onStage: (stage) => {
            void context.progress(stage);
          },
        });

        if (summary.state === 'FAILED') {
          const failure = summary.failure;
          throw new JobFailure(
            failure?.code ?? 'ANALYSIS_FAILED',
            'The repository run failed.',
            failure?.retryable ? 'retryable' : 'terminal',
          );
        }

        await context.progress('finished');

        // A run that produced a snapshot but could not cover everything is
        // partial, not clean. Reporting it as success is precisely the lie
        // Phase 3 forbids, and the coverage figure is how the surface says
        // which parts are missing rather than implying none are.
        const coverage = summary.coverage;
        if (coverage && (coverage.extractionCoverage < 1 || coverage.limitations.length > 0)) {
          return partial(
            'ANALYSIS_INCOMPLETE',
            'The run completed with stated limitations or partial extraction coverage.',
            summary,
          );
        }

        return summary;
      } catch (error: unknown) {
        if (error instanceof JobFailure) throw error;
        throw classify(error);
      }
    },
  };
}

/** The kind the run service queues when a run's page budget ran out. */
export const PAGE_CONTINUATION_JOB_KIND = 'workspace.pages.continue';

export interface PageContinuationJobPayload {
  readonly repositoryId: string;
  readonly snapshotId: string;
}

/**
 * Finishes a snapshot's page reconstruction without a rescan.
 *
 * Partial while routes remain — the service queues the next pass itself — and
 * succeeded once every eligible route has an outcome.
 */
export function createPageContinuationJobHandler(deps: {
  readonly runs: WorkspaceRunService;
}): JobHandler<PageContinuationJobPayload> {
  return {
    kind: PAGE_CONTINUATION_JOB_KIND,
    timeoutMs: 15 * 60_000,

    parse(payload) {
      const repositoryId = typeof payload.repositoryId === 'string' ? payload.repositoryId : '';
      const snapshotId = typeof payload.snapshotId === 'string' ? payload.snapshotId : '';
      if (!repositoryId || !snapshotId) return null;
      return { repositoryId, snapshotId };
    },

    async run(_payload, context) {
      await context.progress('FINISHING_PAGES');
      await context.checkCancelled();

      try {
        const summary = await deps.runs.executePageContinuationJob(context.job);
        if (summary.state === 'PARTIAL') {
          return partial(
            'PAGE_RECONSTRUCTION_CONTINUING',
            'More routes remain; the next pass has been queued.',
            summary,
          );
        }
        return summary;
      } catch (error: unknown) {
        if (error instanceof JobFailure) throw error;
        throw classify(error);
      }
    },
  };
}
