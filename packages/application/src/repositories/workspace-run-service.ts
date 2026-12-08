/**
 * Running the workspace over a connected repository.
 *
 * A run is: resolve the branch to a commit, record that commit as a snapshot,
 * read the source at it, extract the assurance graph, and link the resulting
 * analysis back to the snapshot. The snapshot is written *before* the analysis
 * rather than after, because the fact worth keeping is "this commit was taken
 * for analysis at this time" — a run that dies halfway leaves a snapshot with
 * no analysis attached, which is exactly what happened and is readable as such.
 *
 * Progress is process-local and durable state is not. In-flight state (`QUEUED`,
 * `EXTRACTING`) lives in memory: losing it to a restart costs a re-run, never a
 * fact, and every fact a run establishes — the snapshot, the graph, the coverage
 * it achieved — is committed to the store as it is produced.
 *
 * Nothing here reports a run as clean that was not. A truncated archive, files
 * the reader skipped, an extractor that mapped a third of the tree: each is
 * carried into the snapshot's coverage and into the run summary, because a
 * workspace built from part of a repository is a different claim from one built
 * from all of it.
 */
import { createHash, randomUUID } from "node:crypto";

import {
  extractWorkspaceInput,
  runWorkspacePipeline,
  type SourceFile,
} from "@procli/analysis/workspace";
import { buildSystemModel } from "@procli/analysis/system-model";
import { extractPageModelsForSnapshot } from "@procli/analysis/builder-only/page-model";
import { extractDataFlowsForSnapshot } from "@procli/analysis/builder-only/data-flow";
import { analyseGapsForSnapshot } from "@procli/analysis/builder-only/gaps";
import {
  buildBuilderOnlyExperience,
  countPageRoutes,
  projectDomainCoverage,
  type StoredPageModel,
} from "@procli/domain/application-knowledge";

/**
 * Said when a pass ran out of wall clock before reaching every route.
 *
 * Named rather than left silent, because the alternative is a reader opening
 * one of the deferred routes, being told its page was not reconstructed, and
 * having nothing anywhere distinguish that from a route this analysis looked
 * at and could not read. The routes themselves are named in the extraction
 * outcomes; this is the run-level statement that some exist.
 */
const PAGE_EXTRACTION_INCOMPLETE_LIMITATION =
  "Page reconstruction did not reach every route within this run's time budget. The routes it did not reach are listed as pending rather than as pages with nothing on them.";

/**
 * Said when data-flow tracing ran out of wall clock before reaching every
 * starting point.
 *
 * Same shape and same reason as the page one above. Without it, a reader who
 * searches the flow catalogue for the form they came to look at is told
 * nothing traces it, with nothing anywhere distinguishing that from a form
 * this analysis looked at and could not follow.
 */
const DATA_FLOW_EXTRACTION_INCOMPLETE_LIMITATION =
  "Data-flow tracing did not reach every starting point within this run's time budget. The ones it did not reach are listed as pending rather than as flows with no steps in them.";
import {
  EMPTY_ANALYSIS_COVERAGE,
  installationIdFromReference,
  type AnalysisCoverage,
  type RepositoryRef,
  type RepositorySnapshot,
} from "@procli/domain/collaboration";
import type {
  RepositoryConnectionErrorCode,
  WorkspaceRunState,
  WorkspaceRunSummary,
} from "@procli/contracts";
import type { CollaborationStore } from "@procli/persistence/collaboration/collaboration-store";
import type { WorkspaceStore } from "@procli/persistence/workspace/workspace-store";
import type { SaasStore, TenantJob } from "@procli/persistence/saas/saas-store";

import {
  RepositoryConnectionError,
  toRepositoryConnectionError,
  type RepositoryActor,
  type RepositoryProviderGateway,
} from "./repository-ports";

/** The read half, so the connection service can report each repository's last run. */
export interface WorkspaceRunReader {
  latestRunFor(input: {
    actor: RepositoryActor;
    repository: RepositoryRef;
  }): Promise<WorkspaceRunSummary | null>;
  find(runId: string): WorkspaceRunSummary | null;
  find(runId: string, actor: RepositoryActor): Promise<WorkspaceRunSummary | null>;
}

export interface WorkspaceRunServiceDeps {
  readonly store: CollaborationStore;
  readonly workspaces: WorkspaceStore;
  readonly gateway: RepositoryProviderGateway;
  readonly now?: () => Date;
  /**
   * Runs the pipeline in the background by default. Tests pass a runner that
   * awaits, so a test asserts on a finished run instead of on a timer.
   */
  readonly schedule?: (work: () => Promise<void>) => void;
  readonly jobs?: Pick<SaasStore, "enqueueJob" | "findJob" | "latestJobForKey">;
  /**
   * How long a job may sit queued before the page says so.
   *
   * Not a timeout: nothing is cancelled and a worker that arrives late still
   * runs the job. It is the point past which "queued" stops being an
   * explanation the reader can wait out.
   */
  readonly stalledAfterMs?: number;
  /**
   * A cap on pages per extraction pass, on top of the time budget. Production
   * leaves it unset; tests use it to exercise continuation deterministically.
   */
  readonly pageRouteBudget?: number;
}

/** The job kind the worker claims. Shared with `apps/worker`'s handler. */
const WORKSPACE_RUN_JOB_KIND = "workspace.run";

/** Finishes a snapshot's page reconstruction after a run's time budget ran out. */
export const PAGE_CONTINUATION_JOB_KIND = "workspace.pages.continue";

/** How many continuation passes one snapshot may take before it stops queueing. */
const MAX_PAGE_CONTINUATION_PASSES = 20;

export interface PageContinuationSummary {
  readonly state: "COMPLETE" | "PARTIAL" | "SKIPPED";
  readonly reason?: string;
  /** Pages this pass added. */
  readonly extracted: number;
  /** Eligible routes still without a page after this pass. */
  readonly remaining: number;
}

/**
 * How long a run may stay queued before the page reports it as stalled.
 *
 * Ninety seconds is well past a healthy queue — the worker polls every two —
 * and well short of the time it takes someone to conclude the button is broken.
 */
const DEFAULT_STALLED_AFTER_MS = 90_000;

/**
 * The durable handle on "the run for this repository".
 *
 * Deliberately excludes the branch. Two runs of the same repository on
 * different branches are still one repository's worth of work, and keying on
 * the branch too would let a second click on a different branch queue a
 * duplicate — and would leave the overview unable to find the run it should be
 * reporting, because it knows the repository and not which branch was asked
 * for.
 */
function runDeduplicationKey(projectId: string, repositoryId: string): string {
  return `${projectId}:${repositoryId}`;
}

/** Content hash of the snapshot's files, which is the analysis cache key. */
function hashSource(files: readonly SourceFile[]): string {
  const digest = createHash("sha256");

  for (const file of [...files].sort((left, right) => left.path.localeCompare(right.path))) {
    digest.update(file.path);
    digest.update("\\0");
    digest.update(file.content);
    digest.update("\\0");
  }

  return digest.digest("hex");
}

export class WorkspaceRunService implements WorkspaceRunReader {
  private readonly store: CollaborationStore;
  private readonly workspaces: WorkspaceStore;
  private readonly gateway: RepositoryProviderGateway;
  private readonly now: () => Date;
  private readonly schedule: (work: () => Promise<void>) => void;
  private readonly jobs?: Pick<SaasStore, "enqueueJob" | "findJob" | "latestJobForKey">;
  private readonly pageRouteBudget?: number;
  private readonly stalledAfterMs: number;

  /** In-flight and recently finished runs, by run id. */
  private readonly runs = new Map<string, WorkspaceRunSummary>();
  /** The newest run per repository, so the overview does not scan the map. */
  private readonly latestByRepository = new Map<string, string>();
  /**
   * Where to publish a run's stage while it executes, by run id.
   *
   * The worker supplies one so a stage reaches the job row, which is the only
   * copy of it another process can read. Without it a run in flight looks
   * identical to a run nobody has started, and the page has to choose one of
   * those to claim.
   */
  private readonly stageListeners = new Map<string, (state: WorkspaceRunState) => void>();

  constructor(deps: WorkspaceRunServiceDeps) {
    this.store = deps.store;
    this.workspaces = deps.workspaces;
    this.gateway = deps.gateway;
    this.now = deps.now ?? (() => new Date());
    this.schedule =
      deps.schedule ??
      ((work) => {
        void work().catch((error: unknown) => {
          // The run's own failure handling has already recorded the outcome; a
          // throw escaping to here is a defect in that handling, not a run
          // result, so it is logged rather than swallowed.
          console.error(JSON.stringify({
            level: "error",
            service: "procli-worker",
            event: "workspace_scheduler_failed",
            errorType: error instanceof Error ? error.name : "UnknownError",
          }));
        });
      });
    this.jobs = deps.jobs;
    this.pageRouteBudget = deps.pageRouteBudget;
    this.stalledAfterMs = deps.stalledAfterMs ?? DEFAULT_STALLED_AFTER_MS;
  }

  find(runId: string): WorkspaceRunSummary | null;
  find(runId: string, actor: RepositoryActor): Promise<WorkspaceRunSummary | null>;
  find(runId: string, actor?: RepositoryActor): WorkspaceRunSummary | null | Promise<WorkspaceRunSummary | null> {
    const local = this.runs.get(runId) ?? null;
    if (!actor || !this.jobs) return local;

    // The job row wins over this process's memory when both exist. In a
    // deployment that queues runs, the run executes in the worker and this
    // process's copy stops at the moment it accepted the request — answering
    // from it would report a finished run as still queued, forever.
    return this.jobs
      .findJob(actor.tenantId, runId)
      .then((job) => (job ? this.summaryFromJob(job) : local));
  }

  /**
   * A queued, running or finished job, read as a run.
   *
   * Every branch here exists because the states are not interchangeable. A job
   * that died carries the code the worker recorded, so the page can say
   * "the branch does not exist" instead of "the run failed"; a job still
   * queued is reported as queued rather than as nothing, which is what made a
   * clicked button look ignored; and a job whose result is stored is that
   * result, because the worker already answered the question this is asking.
   */
  private summaryFromJob(job: TenantJob): WorkspaceRunSummary {
    if (
      (job.status === "succeeded" || job.status === "partial") &&
      job.result &&
      typeof job.result === "object"
    ) {
      return job.result as WorkspaceRunSummary;
    }

    const payload = job.payload;
    const startedAt = String(payload.startedAt ?? job.createdAt ?? new Date(0).toISOString());
    const base = {
      runId: job.id,
      repositoryId: String(payload.repositoryId ?? ""),
      projectId: String(payload.projectId ?? ""),
      fullName: String(payload.fullName ?? ""),
      branch: String(payload.branch ?? "main"),
      commitSha: null,
      commitMessage: null,
      startedAt,
      snapshotId: null,
      scanId: null,
      coverage: null,
    } satisfies Omit<WorkspaceRunSummary, "state" | "finishedAt" | "failure">;

    if (job.status === "succeeded" || job.status === "partial") {
      // Terminal, and yet nothing was recorded about what it produced. Calling
      // it completed would offer a workspace to open with no analysis behind
      // it; calling it queued would leave the page waiting for a job that has
      // already finished.
      return {
        ...base,
        state: "FAILED",
        finishedAt: job.updatedAt ?? this.now().toISOString(),
        failure: {
          code: "CONNECTION_FAILED",
          message:
            "This run finished without recording what it built, so there is no workspace to open. " +
            "Run the workspace again.",
          retryable: true,
        },
      };
    }

    if (job.status === "dead" || job.status === "cancelled") {
      const cancelled = job.status === "cancelled";

      return {
        ...base,
        state: "FAILED",
        finishedAt: job.updatedAt ?? this.now().toISOString(),
        failure: {
          // The worker records why it gave up. Replacing that with a generic
          // code would throw away the one thing that says what to do next.
          code: isConnectionErrorCode(job.lastErrorCode)
            ? job.lastErrorCode
            : "CONNECTION_FAILED",
          message: cancelled
            ? "This run was cancelled before it produced a workspace."
            : job.lastErrorMessage ??
              "The queued workspace run exhausted its retry policy without building a workspace.",
          retryable: !cancelled,
        },
      };
    }

    if (job.status === "processing") {
      return {
        ...base,
        state: stateForStage(job.stage),
        finishedAt: null,
        failure: null,
      };
    }

    // Queued. A queue nobody drains is the failure mode this reports: the run
    // is still a run, and the wait is stated rather than left to be guessed at.
    const waitedMs = Date.now() - Date.parse(startedAt);

    return {
      ...base,
      state: "QUEUED",
      finishedAt: null,
      failure: null,
      ...(Number.isFinite(waitedMs) && waitedMs > this.stalledAfterMs ? { stalled: true } : {}),
    };
  }

  /** The durable job for a repository's run, when this deployment queues them. */
  private async jobRunFor(input: {
    actor: RepositoryActor;
    repository: RepositoryRef;
  }): Promise<WorkspaceRunSummary | null> {
    if (!this.jobs) return null;

    const job = await this.jobs.latestJobForKey(
      input.actor.tenantId,
      WORKSPACE_RUN_JOB_KIND,
      runDeduplicationKey(input.repository.projectId, input.repository.id),
    );

    return job ? this.summaryFromJob(job) : null;
  }

  /**
   * The last run for a repository, from whichever record is newest.
   *
   * Three places can know about a run and none of them knows about all of them:
   * this process's memory (only for runs it started itself and only until it
   * restarts), the job queue (every run in a deployment that queues them, wherever
   * it is executed), and the snapshot table (only runs that got as far as
   * capturing a commit). Reading one and stopping is what made a queued run —
   * and a run that died before it captured anything — render as "not run yet",
   * which reads as a button that did nothing.
   *
   * So all three are read and the most recent wins. "Most recent" is by when
   * the run started, because that is the only instant all three record.
   */
  async latestRunFor(input: {
    actor: RepositoryActor;
    repository: RepositoryRef;
  }): Promise<WorkspaceRunSummary | null> {
    const inProcessId = this.latestByRepository.get(input.repository.id);
    const inProcess = inProcessId ? this.runs.get(inProcessId) ?? null : null;

    const [queued, snapshotRun] = await Promise.all([
      this.jobRunFor(input),
      this.snapshotRunFor(input),
    ]);

    // The job row supersedes this process's memory whenever there is one: the
    // memory copy is frozen at the moment the request was accepted, and the run
    // itself happens in the worker. Memory is the answer only for a deployment
    // that runs them here, or for a run queued before this one was.
    return newestRun(queued ?? inProcess, snapshotRun);
  }

  /** The last run that left a snapshot behind, as the store remembers it. */
  private async snapshotRunFor(input: {
    actor: RepositoryActor;
    repository: RepositoryRef;
  }): Promise<WorkspaceRunSummary | null> {
    const snapshot = await this.store.withUnitOfWork(
      { tenantId: input.actor.tenantId, userId: input.actor.userId },
      (uow) => uow.snapshots.latestForRepository(input.repository.id),
    );

    if (!snapshot) return null;

    return {
      runId: `snapshot:${snapshot.id}`,
      repositoryId: input.repository.id,
      projectId: snapshot.projectId,
      fullName: fullNameOf(input.repository),
      branch: snapshot.branchName,
      // A snapshot with no analysis linked is a capture that never produced a
      // workspace. Reporting it as completed would claim a build that is not
      // there to open.
      state: snapshot.manifestScanId ? "COMPLETED" : "FAILED",
      commitSha: snapshot.commitSha,
      commitMessage: null,
      startedAt: snapshot.capturedAt,
      finishedAt: snapshot.capturedAt,
      snapshotId: snapshot.id,
      scanId: snapshot.manifestScanId,
      coverage: snapshot.manifestScanId
        ? {
            extractionCoverage: snapshot.analysisCoverage.extractionCoverage,
            filesRead: 0,
            limitations: [...snapshot.analysisCoverage.limitations],
          }
        : null,
      failure: snapshot.manifestScanId
        ? null
        : {
            code: "CONNECTION_FAILED",
            message:
              "This commit was captured but no workspace was built from it. Run the workspace again.",
            retryable: true,
          },
    };
  }

  /**
   * Starts a run and returns immediately.
   *
   * The response is the queued run, not the finished one. Building a workspace
   * takes as long as the repository is large, and holding an HTTP request open
   * for it would turn a slow repository into a failed request with no record of
   * what happened.
   */
  async startRun(input: {
    actor: RepositoryActor;
    repositoryId: string;
    branch?: string;
  }): Promise<WorkspaceRunSummary> {
    const { actor } = input;

    const repository = await this.store.withUnitOfWork(
      { tenantId: actor.tenantId, userId: actor.userId },
      (uow) => uow.repositories.find(input.repositoryId),
    );

    if (!repository || repository.connectionStatus !== "connected") {
      throw new RepositoryConnectionError({
        code: "REPOSITORY_NOT_CONNECTED",
        message: "That repository is not connected to this workspace.",
        retryable: false,
      });
    }

    const installationId = installationIdFromReference(repository.credentialReference);

    if (!installationId) {
      throw new RepositoryConnectionError({
        code: "INSTALLATION_NOT_LINKED",
        message:
          "This repository has no GitHub installation recorded against it, so its source cannot be read. " +
          "Reconnect it from GitHub.",
        retryable: false,
      });
    }

    const branch = input.branch?.trim() || repository.defaultBranch || "main";
    const runId = `run-${randomUUID()}`;

    const queued: WorkspaceRunSummary = {
      runId,
      repositoryId: repository.id,
      projectId: repository.projectId,
      fullName: fullNameOf(repository),
      branch,
      state: "QUEUED",
      commitSha: null,
      commitMessage: null,
      startedAt: this.now().toISOString(),
      finishedAt: null,
      snapshotId: null,
      scanId: null,
      coverage: null,
      failure: null,
    };

    if (this.jobs) {
      const job = await this.jobs.enqueueJob({
        tenantId: actor.tenantId,
        userId: null,
        kind: "workspace.run",
        deduplicationKey: runDeduplicationKey(repository.projectId, repository.id),
        payload: {
          actor: { tenantId: actor.tenantId, userId: actor.userId, correlationId: actor.correlationId },
          repositoryId: repository.id,
          projectId: repository.projectId,
          fullName: fullNameOf(repository),
          branch,
          startedAt: queued.startedAt,
        },
        maxAttempts: 5,
        priority: 50,
      });

      // Recorded here as well as enqueued. The response the browser gets back
      // is a run id, and the page it returns to immediately asks this process
      // what the latest run is — without this, that read answers "never run"
      // for a run it has just accepted.
      const accepted = this.summaryFromJob(job);
      this.record(accepted);

      return accepted;
    }

    this.record(queued);
    this.schedule(async () => { await this.execute({ actor, repository, installationId, branch, runId }); });

    return queued;
  }

  private record(run: WorkspaceRunSummary): void {
    this.runs.set(run.runId, run);
    this.latestByRepository.set(run.repositoryId, run.runId);
  }

  private advance(runId: string, state: WorkspaceRunState, patch: Partial<WorkspaceRunSummary> = {}): void {
    const run = this.runs.get(runId);
    if (!run) return;

    this.record({ ...run, ...patch, state });
    this.stageListeners.get(runId)?.(state);
  }

  async executeJob(
    job: TenantJob,
    hooks?: { readonly onStage?: (state: WorkspaceRunState) => void },
  ): Promise<WorkspaceRunSummary> {
    if (job.kind !== "workspace.run") throw new Error(`Unsupported job kind: ${job.kind}`);
    const payload = job.payload;
    const rawActor = payload.actor;
    if (!rawActor || typeof rawActor !== "object") throw new Error("Workspace job has no actor context.");
    const actorRecord = rawActor as Record<string, unknown>;
    const actor: RepositoryActor = {
      tenantId: String(actorRecord.tenantId ?? ""),
      userId: String(actorRecord.userId ?? ""),
      correlationId: String(actorRecord.correlationId ?? `job-${job.id}`),
    };
    if (!actor.tenantId || actor.tenantId !== job.tenantId || !actor.userId) {
      throw new Error("Workspace job tenant context is invalid.");
    }
    const repositoryId = String(payload.repositoryId ?? "");
    const repository = await this.store.withUnitOfWork(
      { tenantId: actor.tenantId, userId: actor.userId },
      (unitOfWork) => unitOfWork.repositories.find(repositoryId),
    );
    if (!repository || repository.connectionStatus !== "connected") {
      throw new RepositoryConnectionError({ code: "REPOSITORY_NOT_CONNECTED", message: "Repository is not connected.", retryable: false });
    }
    const installationId = installationIdFromReference(repository.credentialReference);
    if (!installationId) throw new RepositoryConnectionError({ code: "INSTALLATION_NOT_LINKED", message: "GitHub installation is not linked.", retryable: false });
    const branch = String(payload.branch ?? repository.defaultBranch ?? "main");
    this.record({
      runId: job.id,
      repositoryId: repository.id,
      projectId: repository.projectId,
      fullName: fullNameOf(repository),
      branch,
      state: "QUEUED",
      commitSha: null,
      commitMessage: null,
      startedAt: String(payload.startedAt ?? this.now().toISOString()),
      finishedAt: null,
      snapshotId: null,
      scanId: null,
      coverage: null,
      failure: null,
    });
    if (hooks?.onStage) this.stageListeners.set(job.id, hooks.onStage);

    try {
      return await this.execute({ actor, repository, installationId, branch, runId: job.id });
    } finally {
      this.stageListeners.delete(job.id);
    }
  }

  private async execute(input: {
    actor: RepositoryActor;
    repository: RepositoryRef;
    installationId: string;
    branch: string;
    runId: string;
  }): Promise<WorkspaceRunSummary> {
    const { actor, repository, installationId, branch, runId } = input;

    try {
      this.advance(runId, "CAPTURING_SNAPSHOT");

      const commit = await this.gateway.resolveCommit({
        installationId,
        owner: repository.ownerName ?? "",
        repo: repository.repositoryName,
        ref: branch,
      });

      const capturedAt = this.now().toISOString();
      const snapshotId = `snapshot-${commit.sha.slice(0, 12)}-${randomUUID()}`;

      this.advance(runId, "EXTRACTING", {
        commitSha: commit.sha,
        commitMessage: commit.message,
        snapshotId,
      });

      const source = await this.gateway.readSource({
        installationId,
        owner: repository.ownerName ?? "",
        repo: repository.repositoryName,
        commitSha: commit.sha,
      });

      const files: SourceFile[] = source.files.map((file) => ({
        path: file.path,
        content: file.content,
      }));

      // A repository whose readable source is empty is not an analysis failure —
      // it is a repository with nothing this extractor understands, and saying
      // so is more useful than a graph with no nodes and no explanation.
      if (files.length === 0) {
        throw new RepositoryConnectionError({
          code: "CONNECTION_FAILED",
          message:
            "No readable source files were found at this commit, so there was nothing to analyse. " +
            "Check the branch is the one you meant.",
          retryable: false,
        });
      }

      const limitations = describeLimitations(source);

      await this.store.withUnitOfWork(
        { tenantId: actor.tenantId, userId: actor.userId },
        async (uow) => {
          const snapshot: RepositorySnapshot = {
            id: snapshotId,
            tenantId: actor.tenantId,
            projectId: repository.projectId,
            repositoryId: repository.id,
            branchName: branch,
            commitSha: commit.sha,
            treeSha: null,
            capturedAt,
            manifestScanId: null,
            analysisCoverage: EMPTY_ANALYSIS_COVERAGE,
          };

          await uow.snapshots.create(snapshot);
          await this.moveProjectStatus(uow, repository.projectId, "analysis_in_progress");
        },
      );

      this.advance(runId, "BUILDING_WORKSPACE");

      const { input: workspaceInput } = extractWorkspaceInput({
        scan: {
          id: snapshotId,
          repo: fullNameOf(repository),
          branch,
          commit: commit.sha,
          repoHash: hashSource(files),
          stack: "unknown",
          coverage: 0,
        },
        files,
      });

      const result = runWorkspacePipeline(workspaceInput);
      await this.workspaces.saveScan(result, { tenantId: actor.tenantId, userId: actor.userId });


      // The system model is built from the same files in the same run. It is a
      // second, differently-shaped answer to "what is in this repository", and
      // deriving it from a later re-read would let the two describe different
      // commits.
      const systemModel = buildSystemModel({
        tenantId: actor.tenantId,
        projectId: repository.projectId,
        snapshotId,
        files,
        repositoryId: repository.id,
        repositoryName: fullNameOf(repository),
        branch,
        commitSha: commit.sha,
        now: this.now,
      });

      // Pages are rebuilt here because here is the only place the repository
      // archive exists. The provider reads whole archives and has no
      // single-file read, so a page reconstructed later would mean downloading
      // the repository again; reconstructed now it costs one more parse of
      // files already in memory.
      //
      // Bounded and non-fatal by construction: the pass is bounded by wall
      // clock rather than by a route count, every route it did not reach is
      // named, and a page that throws costs its own route rather than the
      // scan. A scan that was useful without pages stays useful.
      //
      // No route count is passed. The old ceiling of two hundred and fifty was
      // standing in for a quadratic parse that no longer happens, and a count
      // decides in advance that a repository's later-sorting routes are the
      // ones nobody may ever see.
      const pages = extractPageModelsForSnapshot({
        tenantId: actor.tenantId,
        projectId: repository.projectId,
        snapshotId,
        commitSha: commit.sha,
        subjects: systemModel.subjects,
        files,
        routeBudget: this.pageRouteBudget,
        now: () => this.now(),
      });

      const { dataFlows, gaps } = this.deriveFromPages({
        actor,
        projectId: repository.projectId,
        snapshotId,
        commitSha: commit.sha,
        branch,
        systemModel,
        files,
        pages: pages.models,
      });

      // A truncated pass is stated as a limitation rather than left to be
      // inferred from a page that is simply not there.
      const coverage: AnalysisCoverage = {
        ...EMPTY_ANALYSIS_COVERAGE,
        extractionCoverage: result.graph.scan.coverage,
        routeExtractionRan: true,
        limitations: [
          ...limitations,
          ...(pages.budgetExhausted ? [PAGE_EXTRACTION_INCOMPLETE_LIMITATION] : []),
          ...(dataFlows.budgetExhausted ? [DATA_FLOW_EXTRACTION_INCOMPLETE_LIMITATION] : []),
        ],
      };

      await this.store.withUnitOfWork(
        { tenantId: actor.tenantId, userId: actor.userId },
        async (uow) => {
          await uow.snapshots.linkAnalysis({
            snapshotId,
            manifestScanId: result.graph.scan.id,
            analysisCoverage: coverage,
          });
          // Written in the same transaction as the link that makes it findable.
          // Splitting them would leave a model nothing points at when a run
          // dies between the two writes.
          await uow.systemModel.saveModel(systemModel);
          // Same transaction, same reason: a page set that landed on its own
          // could outlive a failed run and describe a commit whose model was
          // never stored.
          await uow.pageModels.savePageModels(pages.models);
          // Every eligible route's outcome, including the ones with no page,
          // so a failed or deferred route is a stored fact rather than a 404
          // the interface has to interpret.
          await uow.pageReconstructions.savePageReconstructions(pages.reconstructions);
          // Same transaction, same reason: a flow set that landed on its own
          // could outlive a failed run and describe a commit whose model and
          // pages were never stored.
          await uow.dataFlows.saveDataFlows(dataFlows.flows);
          // Same transaction, same reason: a gap analysis that landed on its
          // own could outlive a failed run and describe a commit whose model,
          // pages and flows were never stored — and a reader comparing it with
          // the previous snapshot would be told a problem appeared in a commit
          // that does not exist.
          await uow.gapAnalyses.saveGapAnalysis({
            tenantId: actor.tenantId,
            projectId: repository.projectId,
            snapshotId,
            findings: gaps.findings,
            reconciliation: gaps.reconciliation,
            duplication: gaps.duplication,
            coverage: gaps.coverage,
            truncated: gaps.truncated,
            limitationCodes: gaps.limitationCodes,
            // The excerpts a finding's evidence points at are already stored by
            // the page and flow passes, which read the same ranges. Storing a
            // third copy would put the same window of source in three tables
            // and give a future redaction change three places to be applied.
            excerpts: [],
            analyzerId: gaps.analyzerId,
            analyzerVersion: gaps.analyzerVersion,
            analysedAt: this.now().toISOString(),
          });
          await this.moveProjectStatus(uow, repository.projectId, "analysed");
        },
      );

      // Routes the time budget did not reach are finished by a continuation
      // over the same commit, rather than waiting for somebody to rescan.
      if (pages.budgetExhausted) {
        await this.queuePageContinuation({ actor, repository, snapshotId, pass: 1 });
      }

      this.advance(runId, "COMPLETED", {
        finishedAt: this.now().toISOString(),
        scanId: result.graph.scan.id,
        coverage: {
          extractionCoverage: result.graph.scan.coverage,
          filesRead: files.length,
          // The snapshot's list, not the pre-page one. A run that deferred
          // routes recorded that on the snapshot and then reported a clean
          // summary, so the reader who watched the scan finish was the one
          // person never told.
          limitations: [...coverage.limitations],
        },
      });
    } catch (error) {
      const failure = toRepositoryConnectionError(error);

      // The code alone is not enough to answer "why did this repository fail?"
      // once the code is CONNECTION_FAILED, which is precisely the case where
      // someone will be asked. The technical detail is logged — never rendered,
      // because it can name repositories and orgs — so that the one failure the
      // page cannot explain is still explainable from the server side.
      console.error(JSON.stringify({
        level: "error",
        service: "procli-worker",
        event: "workspace_run_failed",
        runId,
        repositoryId: repository.id,
        code: failure.code,
        errorType: error instanceof Error ? error.name : "UnknownError",
        detail: failure.technicalMessage ?? failure.message,
      }));

      this.advance(runId, "FAILED", {
        finishedAt: this.now().toISOString(),
        failure: failure.toUnavailability(actor.correlationId),
      });
    }
    const completed = this.runs.get(runId);
    if (!completed) throw new Error("Workspace run completed without a durable summary.");
    return completed;
  }

  /**
   * Data flows and gaps, derived from the pages a snapshot has.
   *
   * Shared by the first run and by a page continuation: flows name a form's
   * controls from its page and gaps read every page, so when a continuation
   * adds pages both have to be derived again from the full set, or they would
   * describe a commit with fewer pages than it now has.
   */
  private deriveFromPages(input: {
    actor: RepositoryActor;
    projectId: string;
    snapshotId: string;
    commitSha: string;
    branch: string;
    systemModel: Pick<ReturnType<typeof buildSystemModel>, "subjects" | "relationships" | "build">;
    files: readonly SourceFile[];
    pages: readonly StoredPageModel[];
  }) {
    const { actor, projectId, snapshotId, commitSha, branch, systemModel, files } = input;
    const pageInputs = input.pages.map((model) => ({
      routeSubjectId: model.routeSubjectId,
      model: model.model,
    }));

    // Flows are traced here for the same reason pages are: this is the only
    // point the repository archive exists, and the pages the tracer needs in
    // order to name a form's controls have just been built from it. Bounded
    // and non-fatal by the same construction — a flow that throws costs its
    // own starting point rather than the scan.
    const dataFlows = extractDataFlowsForSnapshot({
      tenantId: actor.tenantId,
      projectId,
      snapshotId,
      commitSha,
      subjects: systemModel.subjects,
      relationships: systemModel.relationships,
      files,
      pages: pageInputs,
      now: () => this.now(),
    });

    // Gaps run last because they read everything above: the canonical graph,
    // the reconstructed pages, the journeys those two produce, and the traced
    // flows. Running them here rather than on read is what makes the Gaps
    // page a bounded projection of a stored answer instead of six analyzers
    // firing on every request — and it is the only point at which all four
    // inputs describe the same commit by construction.
    const gapBundle = {
      tenantId: actor.tenantId,
      projectId,
      snapshot: { snapshotId, commitSha, branch },
      subjects: systemModel.subjects,
      relationships: systemModel.relationships,
      declarations: [],
      extractors: [],
      findings: [],
      domains: systemModel.build.domains,
      calculatedAt: this.now().toISOString(),
    };

    const experience = buildBuilderOnlyExperience(gapBundle, {
      pages: new Map(input.pages.map((model) => [model.routeSubjectId, model.model])),
    });

    const gaps = analyseGapsForSnapshot({
      tenantId: actor.tenantId,
      projectId,
      snapshotId,
      commitSha,
      subjects: systemModel.subjects,
      relationships: systemModel.relationships,
      experience,
      dataFlows: dataFlows.flows.map((record) => record.flow),
      pages: pageInputs,
      // The seven domains that are already settled. Reconciliation and
      // duplication are the analysis's own output and are resolved from its
      // tallies inside it.
      baseCoverage: projectDomainCoverage(gapBundle, {
        // The same denominator the query service reads. A tally derived from
        // what the run produced would make every run look complete, which is
        // exactly the number coverage exists to stop.
        pageExtraction: {
          eligible: countPageRoutes(systemModel.subjects),
          extracted: input.pages.length,
        },
        dataFlowExtraction: {
          eligible: dataFlows.flows[0]?.snapshotEligibleEntryCount ?? dataFlows.flows.length,
          extracted: dataFlows.flows.length,
        },
      }),
      now: () => this.now(),
    });

    return { dataFlows, gaps };
  }

  /**
   * Queue the rest of a snapshot's page reconstruction.
   *
   * Keyed by snapshot, so one snapshot never has two continuations in flight.
   * Without a job store (tests, local runs) it runs in the background instead.
   */
  private async queuePageContinuation(input: {
    actor: RepositoryActor;
    repository: RepositoryRef;
    snapshotId: string;
    pass: number;
  }): Promise<void> {
    const payload = {
      actor: {
        tenantId: input.actor.tenantId,
        userId: input.actor.userId,
        correlationId: input.actor.correlationId,
      },
      repositoryId: input.repository.id,
      projectId: input.repository.projectId,
      snapshotId: input.snapshotId,
      pass: input.pass,
    };

    if (this.jobs) {
      await this.jobs.enqueueJob({
        tenantId: input.actor.tenantId,
        userId: null,
        kind: PAGE_CONTINUATION_JOB_KIND,
        deduplicationKey: `${input.repository.projectId}:${input.snapshotId}`,
        payload,
        maxAttempts: 3,
        priority: 40,
      });
      return;
    }

    this.schedule(async () => {
      await this.continuePageExtraction(payload).catch(() => undefined);
    });
  }

  /** The worker's entry point for a continuation job. */
  async executePageContinuationJob(job: TenantJob): Promise<PageContinuationSummary> {
    if (job.kind !== PAGE_CONTINUATION_JOB_KIND) throw new Error(`Unsupported job kind: ${job.kind}`);
    const actorRecord = (job.payload.actor ?? {}) as Record<string, unknown>;
    if (String(actorRecord.tenantId ?? "") !== job.tenantId) {
      throw new Error("Page continuation job tenant context is invalid.");
    }
    return this.continuePageExtraction(job.payload);
  }

  /**
   * Reconstruct the pages a snapshot's earlier passes did not reach.
   *
   * Reads the same commit again — the provider has no single-file read — and
   * extracts only the routes with no stored page. New pages are appended, never
   * replacing the ones earlier passes stored; every route this pass decides
   * about gets its outcome upserted; and flows and gaps are derived again from
   * the full page set, in the same transaction. A pass that still runs out of
   * time queues the next one, as long as it made progress.
   */
  async continuePageExtraction(payload: Record<string, unknown>): Promise<PageContinuationSummary> {
    const actorRecord = (payload.actor ?? {}) as Record<string, unknown>;
    const actor: RepositoryActor = {
      tenantId: String(actorRecord.tenantId ?? ""),
      userId: String(actorRecord.userId ?? ""),
      correlationId: String(actorRecord.correlationId ?? "page-continuation"),
    };
    const repositoryId = String(payload.repositoryId ?? "");
    const snapshotId = String(payload.snapshotId ?? "");
    const pass = Number(payload.pass ?? 1);
    if (!actor.tenantId || !actor.userId || !repositoryId || !snapshotId) {
      throw new Error("Page continuation job is missing its context.");
    }

    const context = { tenantId: actor.tenantId, userId: actor.userId };
    const loaded = await this.store.withUnitOfWork(context, async (uow) => {
      const repository = await uow.repositories.find(repositoryId);
      const snapshot = await uow.snapshots.find(snapshotId);
      if (!repository || !snapshot) return null;
      const model = await uow.systemModel.loadModel({ projectId: repository.projectId, snapshotId });
      const extracted = await uow.pageModels.listExtractedRouteIds({
        tenantId: actor.tenantId,
        projectId: repository.projectId,
        snapshotId,
      });
      return { repository, snapshot, model, extracted };
    });

    if (!loaded?.model) return { state: "SKIPPED", reason: "SNAPSHOT_OR_MODEL_MISSING", extracted: 0, remaining: 0 };
    const { repository, snapshot, model, extracted } = loaded;

    const installationId = installationIdFromReference(repository.credentialReference);
    if (!installationId || repository.connectionStatus !== "connected") {
      return { state: "SKIPPED", reason: "REPOSITORY_NOT_CONNECTED", extracted: 0, remaining: 0 };
    }

    const source = await this.gateway.readSource({
      installationId,
      owner: repository.ownerName ?? "",
      repo: repository.repositoryName,
      commitSha: snapshot.commitSha,
    });
    const files: SourceFile[] = source.files.map((file) => ({ path: file.path, content: file.content }));

    const pages = extractPageModelsForSnapshot({
      tenantId: actor.tenantId,
      projectId: repository.projectId,
      snapshotId,
      commitSha: snapshot.commitSha,
      subjects: model.subjects,
      files,
      alreadyExtractedRouteIds: extracted,
      routeBudget: this.pageRouteBudget,
      now: () => this.now(),
    });

    await this.store.withUnitOfWork(context, async (uow) => {
      await uow.pageModels.appendPageModels(pages.models);
      await uow.pageReconstructions.savePageReconstructions(pages.reconstructions);

      const allPages = await uow.pageModels.listPageModels({
        tenantId: actor.tenantId,
        projectId: repository.projectId,
        snapshotId,
      });
      const { dataFlows, gaps } = this.deriveFromPages({
        actor,
        projectId: repository.projectId,
        snapshotId,
        commitSha: snapshot.commitSha,
        branch: snapshot.branchName,
        systemModel: model,
        files,
        pages: allPages,
      });
      await uow.dataFlows.saveDataFlows(dataFlows.flows);
      await uow.gapAnalyses.saveGapAnalysis({
        tenantId: actor.tenantId,
        projectId: repository.projectId,
        snapshotId,
        findings: gaps.findings,
        reconciliation: gaps.reconciliation,
        duplication: gaps.duplication,
        coverage: gaps.coverage,
        truncated: gaps.truncated,
        limitationCodes: gaps.limitationCodes,
        excerpts: [],
        analyzerId: gaps.analyzerId,
        analyzerVersion: gaps.analyzerVersion,
        analysedAt: this.now().toISOString(),
      });

      // Once every route is reached, the snapshot stops saying it is not.
      if (!pages.budgetExhausted && snapshot.manifestScanId) {
        await uow.snapshots.linkAnalysis({
          snapshotId,
          manifestScanId: snapshot.manifestScanId,
          analysisCoverage: {
            ...snapshot.analysisCoverage,
            limitations: snapshot.analysisCoverage.limitations.filter(
              (limitation) => limitation !== PAGE_EXTRACTION_INCOMPLETE_LIMITATION,
            ),
          },
        });
      }
    });

    const remaining = pages.deferredRouteIds.length;
    // Only while progress is being made, and within a bound: a pass that
    // reached nothing new would queue itself forever.
    if (remaining > 0 && pages.models.length > 0 && pass < MAX_PAGE_CONTINUATION_PASSES) {
      await this.queuePageContinuation({ actor, repository, snapshotId, pass: pass + 1 });
    }

    return {
      state: remaining > 0 ? "PARTIAL" : "COMPLETE",
      extracted: pages.models.length,
      remaining,
    };
  }

  /**
   * Moves the project's status, and does not treat losing the race as an error.
   *
   * `updateStatus` is optimistic: a concurrent write wins and this one affects
   * no rows. That is the correct outcome — the analysis result is already
   * committed, and a status label that lost a race is not worth failing a run
   * that otherwise succeeded.
   */
  private async moveProjectStatus(
    uow: Parameters<Parameters<CollaborationStore["withUnitOfWork"]>[1]>[0],
    projectId: string,
    status: "analysis_in_progress" | "analysed",
  ): Promise<void> {
    const project = await uow.projects.find(projectId);
    if (!project || project.status === status) return;

    const version = (project as { version?: number }).version ?? 1;
    await uow.projects.updateStatus(projectId, status, version);
  }
}

/**
 * The most recently started of several partial records of the same repository.
 *
 * A finished run always beats an unfinished one that started earlier, and the
 * comparison is on `startedAt` because it is the one instant every record has.
 * An unparseable timestamp sorts oldest rather than throwing: a malformed date
 * should cost a stale-looking card, never the whole overview.
 */
function newestRun(
  ...candidates: ReadonlyArray<WorkspaceRunSummary | null>
): WorkspaceRunSummary | null {
  let best: WorkspaceRunSummary | null = null;
  let bestAt = Number.NEGATIVE_INFINITY;

  for (const candidate of candidates) {
    if (!candidate) continue;

    const startedAt = Date.parse(candidate.startedAt);
    const at = Number.isFinite(startedAt) ? startedAt : Number.NEGATIVE_INFINITY;

    if (!best || at >= bestAt) {
      best = candidate;
      bestAt = at;
    }
  }

  return best;
}

/** The connection error codes a stored job error is allowed to be reported as. */
const CONNECTION_ERROR_CODES = new Set<string>([
  "PROVIDER_RATE_LIMITED",
  "PROVIDER_FORBIDDEN",
  "INSTALLATION_MISSING_ON_PROVIDER",
  "REPOSITORY_MISSING_ON_PROVIDER",
  "PROVIDER_TIMEOUT",
  "PROVIDER_UNREACHABLE",
  "PROVIDER_NOT_CONFIGURED",
  "PROVIDER_CREDENTIALS_INVALID",
  "INSTALLATION_NOT_LINKED",
  "INSTALLATION_OWNED_BY_ANOTHER_TENANT",
  "INSTALL_HANDSHAKE_INVALID",
  "INSTALL_STATE_MISSING",
  "SERVICE_NOT_CONFIGURED",
  "REPOSITORY_NOT_CONNECTED",
  "REPOSITORY_TOO_LARGE",
  "BRANCH_NOT_FOUND",
  "ACTOR_NOT_PROVISIONED",
  "CONNECTION_FAILED",
]);

/**
 * Whether a code stored on a job row is one the page knows how to advise on.
 *
 * A worker can record any code it likes — its own `ANALYSIS_FAILED` among them.
 * Passing an unknown one through would put a code on screen that the advice
 * table cannot answer, so an unrecognised code becomes the honest
 * "could not determine why" rather than a label with no next step.
 */
function isConnectionErrorCode(code: string | undefined): code is RepositoryConnectionErrorCode {
  return typeof code === "string" && CONNECTION_ERROR_CODES.has(code);
}

/** Which run state a worker-reported stage corresponds to. */
function stateForStage(stage: string | undefined): WorkspaceRunState {
  switch (stage) {
    case "CAPTURING_SNAPSHOT":
    case "EXTRACTING":
    case "BUILDING_WORKSPACE":
      return stage;
    default:
      // A claimed job with no stage yet is running, and saying "queued" for it
      // would report work in progress as work not started.
      return "CAPTURING_SNAPSHOT";
  }
}

function fullNameOf(repository: RepositoryRef): string {
  return repository.ownerName
    ? `${repository.ownerName}/${repository.repositoryName}`
    : repository.repositoryName;
}

/**
 * States what the read did not cover, in the words a reader can act on.
 *
 * Deliberately produced even when a run completes. "Completed" answers whether
 * the pipeline finished; it does not answer whether it saw the whole
 * repository, and only one of those questions is about trust.
 */
function describeLimitations(source: {
  skippedCount: number;
  truncated: boolean;
}): string[] {
  const limitations: string[] = [];

  if (source.truncated) {
    limitations.push(
      "The repository was larger than this deployment reads in one snapshot, so part of it was not analysed.",
    );
  }

  if (source.skippedCount > 0) {
    limitations.push(
      `${source.skippedCount} file${source.skippedCount === 1 ? "" : "s"} were not read ` +
        "(binaries, generated output, or files past the size limit).",
    );
  }

  return limitations;
}
