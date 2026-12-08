import { describe, expect, test } from "vitest";

import { RepositoryConnectionService } from "@procli/application/repositories/repository-connection-service";
import { RepositoryConnectionError } from "@procli/application/repositories/repository-ports";
import { WorkspaceRunService } from "@procli/application/repositories/workspace-run-service";
import { createInMemoryCollaborationStore } from "@procli/persistence/collaboration/in-memory-collaboration-store";
import { createInMemoryWorkspaceStore } from "@procli/persistence/workspace/workspace-store";

import {
  INSTALLATION,
  TENANT,
  USER,
  actor,
  createFakeGateway,
  seedWorkspace,
  type FakeGatewayScript,
} from "./fixtures";

/**
 * Runs are scheduled awaiting-ly here, so each test asserts on a finished run
 * rather than on a timer. The production scheduler is fire-and-forget; the
 * behaviour under test is what a run *does*, not when it is picked up.
 */
async function connectedWorkspace(script: FakeGatewayScript = {}) {
  const store = createInMemoryCollaborationStore();
  await seedWorkspace(store);

  const workspaces = createInMemoryWorkspaceStore();
  const gateway = createFakeGateway(script);
  const pending: Promise<void>[] = [];

  const runs = new WorkspaceRunService({
    store,
    workspaces,
    gateway,
    schedule: (work) => {
      pending.push(work());
    },
  });

  const connections = new RepositoryConnectionService({ store, gateway, runs });
  await connections.linkInstallation(actor(), INSTALLATION);
  const connected = await connections.connectRepository(actor(), {
    provider: "github",
    installationId: INSTALLATION,
    fullName: "acme/storefront",
  });

  return {
    store,
    workspaces,
    runs,
    connections,
    connected,
    settle: async () => {
      await Promise.all(pending);
    },
  };
}

describe("workspace runs", () => {
  test("a run captures the commit, builds the workspace, and links the two", async () => {
    const { runs, connected, settle, store, workspaces } = await connectedWorkspace();

    const queued = await runs.startRun({ actor: actor(), repositoryId: connected.repositoryId });
    expect(queued.state).toBe("QUEUED");

    await settle();

    const finished = runs.find(queued.runId);
    expect(finished?.state).toBe("COMPLETED");
    expect(finished?.commitSha).toBe("c0ffee1234567890");
    expect(finished?.scanId).toBeTruthy();

    // The snapshot is the durable record, and it points at the analysis.
    const snapshot = await store.withUnitOfWork({ tenantId: TENANT, userId: USER }, (uow) =>
      uow.snapshots.latestForRepository(connected.repositoryId),
    );
    expect(snapshot?.commitSha).toBe("c0ffee1234567890");
    expect(snapshot?.manifestScanId).toBe(finished?.scanId);

    expect(await workspaces.getScan(String(finished?.scanId))).toBeDefined();
  });

  test("a completed run states what it did not cover", async () => {
    const { runs, connected, settle, store } = await connectedWorkspace({
      source: {
        files: [{ path: "app/page.tsx", content: "export default function Page() { return null; }" }],
        skippedCount: 3,
        truncated: true,
      },
    });

    const queued = await runs.startRun({ actor: actor(), repositoryId: connected.repositoryId });
    await settle();

    const finished = runs.find(queued.runId);
    expect(finished?.state).toBe("COMPLETED");
    // "Completed" answers whether the pipeline finished, not whether it saw the
    // whole repository. Both facts travel together.
    expect(finished?.coverage?.limitations).toHaveLength(2);
    expect(finished?.coverage?.limitations.join(" ")).toContain("not analysed");
    expect(finished?.coverage?.filesRead).toBe(1);

    const snapshot = await store.withUnitOfWork({ tenantId: TENANT, userId: USER }, (uow) =>
      uow.snapshots.latestForRepository(connected.repositoryId),
    );
    expect(snapshot?.analysisCoverage.limitations).toHaveLength(2);

    // The run summary and the snapshot say the same thing. They used to
    // diverge the moment page reconstruction added a limitation of its own:
    // the snapshot recorded it and the summary reported the pre-page list, so
    // the one person who watched the scan finish was the one never told.
    expect(finished?.coverage?.limitations).toEqual(snapshot?.analysisCoverage.limitations);
  });

  test("a missing branch is reported as a missing branch", async () => {
    const { runs, connected, settle } = await connectedWorkspace({
      failResolveCommit: new RepositoryConnectionError({
        code: "BRANCH_NOT_FOUND",
        message: 'The branch "release" does not exist in this repository.',
        retryable: false,
      }),
    });

    const queued = await runs.startRun({
      actor: actor(),
      repositoryId: connected.repositoryId,
      branch: "release",
    });
    await settle();

    const finished = runs.find(queued.runId);
    expect(finished?.state).toBe("FAILED");
    expect(finished?.failure?.code).toBe("BRANCH_NOT_FOUND");
    expect(finished?.failure?.retryable).toBe(false);
  });

  test("a commit with no readable source fails rather than reporting an empty workspace", async () => {
    const { runs, connected, settle } = await connectedWorkspace({
      source: { files: [], skippedCount: 12, truncated: false },
    });

    const queued = await runs.startRun({ actor: actor(), repositoryId: connected.repositoryId });
    await settle();

    const finished = runs.find(queued.runId);
    expect(finished?.state).toBe("FAILED");
    expect(finished?.failure?.message).toContain("nothing to analyse");
  });

  test("a disconnected repository cannot be run", async () => {
    const { runs, connections, connected } = await connectedWorkspace();

    await connections.disconnectRepository(actor(), connected.repositoryId);

    await expect(
      runs.startRun({ actor: actor(), repositoryId: connected.repositoryId }),
    ).rejects.toMatchObject({ code: "REPOSITORY_NOT_CONNECTED" });
  });

  test("a completed run makes the workspace openable, and the overview says so", async () => {
    const { runs, connections, connected, settle } = await connectedWorkspace();

    const queued = await runs.startRun({ actor: actor(), repositoryId: connected.repositoryId });
    await settle();
    expect(runs.find(queued.runId)?.state).toBe("COMPLETED");

    const overview = await connections.readOverview(actor());
    const summary = overview.connected[0];

    expect(summary.latestRun?.state).toBe("COMPLETED");
    expect(summary.workspaceHref).toBe(
      `/understand/workspace/${encodeURIComponent(connected.projectId)}`,
    );
  });

  test("a run recovered from the store after a restart is not invented", async () => {
    const { store, workspaces, connected, runs, settle } = await connectedWorkspace();

    const queued = await runs.startRun({ actor: actor(), repositoryId: connected.repositoryId });
    await settle();
    const original = runs.find(queued.runId);

    // A fresh service, as after a restart: no in-process run state at all.
    const restarted = new WorkspaceRunService({ store, workspaces, gateway: createFakeGateway() });

    const recovered = await restarted.latestRunFor({
      actor: actor(),
      repository: (await store.withUnitOfWork({ tenantId: TENANT, userId: USER }, (uow) =>
        uow.repositories.find(connected.repositoryId),
      ))!,
    });

    expect(recovered?.state).toBe("COMPLETED");
    expect(recovered?.scanId).toBe(original?.scanId);
  });

  test("production runs enqueue one stable deduplicated job instead of analysing in the request", async () => {
    const { store, workspaces, connected } = await connectedWorkspace();
    const calls: Array<{ deduplicationKey: string; tenantId: string }> = [];
    const jobs = {
      async enqueueJob(input: { deduplicationKey: string; tenantId: string }) {
        calls.push(input);
        return { id: 'job-stable', tenantId: input.tenantId, kind: 'workspace.run', payload: {}, status: 'queued' as const, attempts: 0, maxAttempts: 5 };
      },
      async findJob() { return null; },
      async latestJobForKey() { return null; },
    };
    const gateway = createFakeGateway();
    const runs = new WorkspaceRunService({ store, workspaces, gateway, jobs });
    const first = await runs.startRun({ actor: actor(), repositoryId: connected.repositoryId });
    const duplicate = await runs.startRun({ actor: actor(), repositoryId: connected.repositoryId });
    expect(first.runId).toBe('job-stable'); expect(duplicate.runId).toBe('job-stable');
    expect(calls).toHaveLength(2); expect(new Set(calls.map((call) => call.deduplicationKey)).size).toBe(1);
    expect(gateway.calls).toEqual([]);
  });
});

/**
 * A queued run is a run.
 *
 * These cover the deployment the runbook describes, where the API queues and a
 * worker executes. The API process that accepted the click never sees the run
 * happen, so every one of these facts has to come off the job row — and when it
 * did not, a repository with a queued, a running, or a dead run all rendered
 * identically as "Not run yet". That is a button that appears to do nothing.
 */
describe("runs executed elsewhere", () => {
  /** A job table, small enough to assert against. */
  function createFakeJobs(seed: FakeJob[] = []) {
    const rows: FakeJob[] = [...seed];

    return {
      rows,
      async enqueueJob(input: {
        tenantId: string;
        kind: string;
        deduplicationKey: string;
        payload: Record<string, unknown>;
      }): Promise<FakeJob> {
        const active = rows.find(
          (row) =>
            row.deduplicationKey === input.deduplicationKey &&
            (row.status === "queued" || row.status === "processing"),
        );
        if (active) return active;

        const job: FakeJob = {
          id: `job-${rows.length + 1}`,
          tenantId: input.tenantId,
          kind: input.kind,
          deduplicationKey: input.deduplicationKey,
          payload: input.payload,
          status: "queued",
          attempts: 0,
          maxAttempts: 5,
          createdAt: new Date().toISOString(),
        };
        rows.push(job);
        return job;
      },
      async findJob(tenantId: string, jobId: string): Promise<FakeJob | null> {
        return rows.find((row) => row.tenantId === tenantId && row.id === jobId) ?? null;
      },
      async latestJobForKey(
        tenantId: string,
        kind: string,
        deduplicationKey: string,
      ): Promise<FakeJob | null> {
        const matching = rows.filter(
          (row) =>
            row.tenantId === tenantId &&
            row.kind === kind &&
            row.deduplicationKey === deduplicationKey,
        );
        return matching[matching.length - 1] ?? null;
      },
    };
  }

  async function queuedDeployment(seed: FakeJob[] = [], stalledAfterMs?: number) {
    const { store, workspaces, connected } = await connectedWorkspace();
    const jobs = createFakeJobs(seed);
    const runs = new WorkspaceRunService({
      store,
      workspaces,
      gateway: createFakeGateway(),
      jobs,
      ...(stalledAfterMs === undefined ? {} : { stalledAfterMs }),
    });

    const repository = (await store.withUnitOfWork({ tenantId: TENANT, userId: USER }, (uow) =>
      uow.repositories.find(connected.repositoryId),
    ))!;

    return { runs, jobs, repository, connected };
  }

  test("a queued run is reported as queued rather than as never run", async () => {
    const { runs, repository } = await queuedDeployment();

    await runs.startRun({ actor: actor(), repositoryId: repository.id });

    const latest = await runs.latestRunFor({ actor: actor(), repository });

    expect(latest?.state).toBe("QUEUED");
    expect(latest?.stalled).toBeUndefined();
  });

  test("a run nobody has started says so instead of waiting silently", async () => {
    const { runs, repository, jobs } = await queuedDeployment([], 1_000);

    await runs.startRun({ actor: actor(), repositoryId: repository.id });
    // Queued two minutes ago, still untouched: waiting is no longer the
    // explanation, and the page has to be able to say which case this is.
    jobs.rows[0].payload.startedAt = new Date(Date.now() - 120_000).toISOString();

    const latest = await runs.latestRunFor({ actor: actor(), repository });

    expect(latest?.state).toBe("QUEUED");
    expect(latest?.stalled).toBe(true);
  });

  test("a run being executed elsewhere reports the stage the worker recorded", async () => {
    const { runs, repository, jobs } = await queuedDeployment();

    await runs.startRun({ actor: actor(), repositoryId: repository.id });
    jobs.rows[0].status = "processing";
    jobs.rows[0].stage = "BUILDING_WORKSPACE";

    expect((await runs.latestRunFor({ actor: actor(), repository }))?.state).toBe(
      "BUILDING_WORKSPACE",
    );
  });

  test("a dead job carries the reason the worker recorded, not a shrug", async () => {
    const { runs, repository, jobs } = await queuedDeployment();

    await runs.startRun({ actor: actor(), repositoryId: repository.id });
    jobs.rows[0].status = "dead";
    jobs.rows[0].lastErrorCode = "BRANCH_NOT_FOUND";
    jobs.rows[0].lastErrorMessage = "The repository run failed.";

    const latest = await runs.latestRunFor({ actor: actor(), repository });

    expect(latest?.state).toBe("FAILED");
    expect(latest?.failure?.code).toBe("BRANCH_NOT_FOUND");
  });

  test("a code the advice table cannot answer is not passed off as one it can", async () => {
    const { runs, repository, jobs } = await queuedDeployment();

    await runs.startRun({ actor: actor(), repositoryId: repository.id });
    jobs.rows[0].status = "dead";
    jobs.rows[0].lastErrorCode = "ANALYSIS_FAILED";

    expect((await runs.latestRunFor({ actor: actor(), repository }))?.failure?.code).toBe(
      "CONNECTION_FAILED",
    );
  });

  test("a run refused for size says so, rather than asking for a retry that cannot work", async () => {
    const { runs, repository, jobs } = await queuedDeployment();

    await runs.startRun({ actor: actor(), repositoryId: repository.id });
    jobs.rows[0].status = "dead";
    jobs.rows[0].lastErrorCode = "REPOSITORY_TOO_LARGE";
    jobs.rows[0].lastErrorMessage =
      "The repository archive is 400 MB, and Procli downloads at most 250 MB in one snapshot.";

    const latest = await runs.latestRunFor({ actor: actor(), repository });

    expect(latest?.failure?.code).toBe("REPOSITORY_TOO_LARGE");
    // The measurement survives the trip through the job row: it is the only
    // part of the failure that is about this repository rather than about
    // repositories in general.
    expect(latest?.failure?.message).toContain("400 MB");
  });

  test("a finished job is reported from the result the worker stored", async () => {
    const { runs, repository, jobs } = await queuedDeployment();

    const queued = await runs.startRun({ actor: actor(), repositoryId: repository.id });
    jobs.rows[0].status = "succeeded";
    jobs.rows[0].result = {
      ...queued,
      state: "COMPLETED",
      scanId: "scan-from-the-worker",
      finishedAt: new Date().toISOString(),
    };

    const latest = await runs.latestRunFor({ actor: actor(), repository });

    expect(latest?.state).toBe("COMPLETED");
    expect(latest?.scanId).toBe("scan-from-the-worker");
    // The same answer through the polling route, which the page uses while a
    // run is in flight and which used to prefer this process's stale copy.
    expect((await runs.find(queued.runId, actor()))?.state).toBe("COMPLETED");
  });
});

interface FakeJob {
  id: string;
  tenantId: string;
  kind: string;
  deduplicationKey: string;
  payload: Record<string, unknown>;
  status: "queued" | "processing" | "succeeded" | "partial" | "dead" | "cancelled";
  attempts: number;
  maxAttempts: number;
  createdAt?: string;
  updatedAt?: string;
  stage?: string;
  result?: unknown;
  lastErrorCode?: string;
  lastErrorMessage?: string;
}
