/**
 * The worker process.
 *
 * Claims queued repository analysis runs and executes them. Everything it
 * writes is derived from a repository snapshot, so a restart mid-run costs
 * work and never correctness: the job is leased, and an expired lease is
 * claimed again.
 */
import { shouldUsePostgresStore } from "@procli/persistence/database/database-url";
import { latestMigrationFilename } from "@procli/persistence/database/latest-migration";
import { createCollaborationStore } from "@procli/persistence/collaboration/create-collaboration-store";
import { createSaasStore, type SaasStore } from "@procli/persistence/saas/saas-store";
import { createWorkspaceStore } from '@procli/persistence/workspace/create-workspace-store';
import { GitHubRepositoryGateway } from '@procli/github';
import { WorkspaceRunService } from '@procli/application/repositories/workspace-run-service';

import { startScheduler, type RunningScheduler, type SchedulerPass } from "./scheduler";
import { collectWorkerConfigProblems, readWorkerRuntimeConfig } from './runtime-config';
import { assertDurableComposition } from '@procli/persistence/durability';
import {
  createLogger,
  createMetricsRegistry,
  startStartupDiagnosticServer,
  type Logger,
  type MetricsRegistry,
} from '@procli/observability';

import { createAnalysisJobHandler, createPageContinuationJobHandler } from './analysis-jobs';
import { createJobRuntime, type JobHandler } from './jobs/runtime';
import { startWorkerHealthServer } from './health-server';

export interface WorkerDeps {
  readonly jobs?: Pick<
    SaasStore,
    'claimJob' | 'completeJob' | 'failJob' | 'heartbeatJob' | 'partialJob' | 'jobQueueDepth'
  >;
  readonly logger?: Logger;
  readonly metrics?: MetricsRegistry;
  readonly queueDepthIntervalMs?: number;
  readonly workspaceRuns?: WorkspaceRunService;
  readonly workerId?: string;
  readonly globalConcurrency?: number;
  readonly perTenantConcurrency?: number;
  readonly leaseSeconds?: number;
  readonly jobIntervalMs?: number;
}

/**
 * Builds the passes and starts them.
 *
 * Exported separately from `main` so a test can drive `runOnce()` instead of
 * waiting on timers.
 */
export function startWorker(deps: WorkerDeps): RunningScheduler {
  const logger = deps.logger ?? createLogger({ context: { service: 'procli-worker' } });
  const jobRuntime =
    deps.jobs && deps.workspaceRuns
      ? createJobRuntime({
          store: deps.jobs,
          handlers: [
            createAnalysisJobHandler({ runs: deps.workspaceRuns }),
            createPageContinuationJobHandler({ runs: deps.workspaceRuns }),
          ] as JobHandler<never>[],
          logger,
          ...(deps.metrics ? { metrics: deps.metrics } : {}),
          workerId: deps.workerId ?? 'procli-worker',
          globalConcurrency: deps.globalConcurrency ?? 1,
          perTenantConcurrency: deps.perTenantConcurrency ?? 1,
          leaseSeconds: deps.leaseSeconds ?? 300,
        })
      : null;

  const passes: SchedulerPass[] = [
    // Tenant jobs, on the shared substrate.
    //
    // This was a hand-written claim loop with its own backoff arithmetic and no
    // heartbeat, cancellation, stages or dead letter. It also had a bug the
    // substrate makes structurally impossible: a run that came back FAILED but
    // *not* retryable fell past the throw and was handed to `completeJob`, so a
    // failed analysis was recorded as a success — exactly the clean-looking
    // failed scan Phase 3 forbids.
    ...(jobRuntime
      ? [
          {
            name: 'tenant-jobs',
            intervalMs: deps.jobIntervalMs ?? 2_000,
            async run() {
              await jobRuntime.runOnce();
            },
          } satisfies SchedulerPass,
          {
            name: 'job-queue-depth',
            intervalMs: deps.queueDepthIntervalMs ?? 30_000,
            async run() {
              await jobRuntime.reportQueueDepth();
            },
          } satisfies SchedulerPass,
        ]
      : []),
  ];

  return startScheduler(passes);
}

async function main(): Promise<void> {
  const config = readWorkerRuntimeConfig();
  const isProduction = process.env.NODE_ENV === "production";
  const metrics = createMetricsRegistry();
  const workerLogger = createLogger({
    context: { service: "procli-worker", workerId: config.workerId },
    minimumLevel: isProduction ? "info" : "debug",
  });

  if (isProduction && !shouldUsePostgresStore()) {
    throw new Error(
      "Refusing to start the Procli worker in production without PROCLI_STORE_MODE=postgres.",
    );
  }

  const store = await createCollaborationStore({ isProduction });
  const saas: SaasStore = createSaasStore({ connectionString: config.databaseUrl, maxConnections: config.maxConnections });
  if (isProduction) {
    const posture = await saas.readiness(latestMigrationFilename());
    if (!posture.ok) {
      throw new Error(`Unsafe production database posture: ${posture.issues.join('; ')}`);
    }
  }
  // The env check above says which store *was asked for*; this says which one
  // was actually composed. They come apart when the fallback in
  // `createCollaborationStore` fires for some reason other than the mode flag,
  // and the runs this worker executes would then be written to a heap that
  // dies with the process.
  if (isProduction) {
    assertDurableComposition({ collaborationStore: store, saasStore: saas });
  }

  const workspaces = await createWorkspaceStore();
  const repositoryGateway = new GitHubRepositoryGateway();
  const workspaceRuns = new WorkspaceRunService({ store, workspaces, gateway: repositoryGateway });

  const scheduler = startWorker({
    logger: workerLogger,
    metrics,
    jobs: saas,
    workspaceRuns,
    workerId: config.workerId,
    globalConcurrency: config.globalConcurrency,
    perTenantConcurrency: config.perTenantConcurrency,
    leaseSeconds: config.leaseSeconds,
    jobIntervalMs: config.pollIntervalMs,
  });

  // Bound before anything long-running, so a platform routing to this service
  // gets an answer immediately rather than a gateway error while the first
  // pass runs. The worker does no HTTP work of its own; this exists only so a
  // process that is working is visible as working.
  const health = startWorkerHealthServer({
    port: Number(process.env.PORT ?? 8080),
    logger: workerLogger,
    checkReady: async () => {
      const posture = await saas.readiness(latestMigrationFilename());
      return { ok: posture.ok, issues: posture.issues };
    },
  });

  const shutdown = async (): Promise<void> => {
    health.close();
    await scheduler.stop();
    await Promise.allSettled([store.close(), saas.close()]);
    process.exitCode = 0;
  };

  process.on("SIGINT", () => void shutdown());
  process.on("SIGTERM", () => void shutdown());

  console.log(JSON.stringify({ level: 'info', service: 'procli-worker', event: 'started', workerId: config.workerId }));
}

// Only when run directly, so importing this module in a test starts nothing.
if (require.main === module) {
  void main().catch((error: unknown) => {
    const message = error instanceof Error ? error.message : 'unknown error';
    console.error(JSON.stringify({ level: 'fatal', service: 'procli-worker', event: 'startup_failed', message }));

    // Same reasoning as the API's. The worker's health listener binds only
    // after configuration has been read, so a configuration failure leaves the
    // platform with no upstream at all and the operator with a bare gateway
    // error. Every response here is 503; the reason is simply readable.
    const problems = collectWorkerConfigProblems(process.env);
    startStartupDiagnosticServer({
      service: 'procli-worker',
      port: Number(process.env.PORT ?? 8080),
      problems: problems.length > 0 ? problems : [message],
      documentation: 'docs/deployment.md',
    });
  });
}
