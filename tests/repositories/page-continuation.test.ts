/**
 * A run whose page budget ran out finishes its pages without a rescan.
 *
 * The earlier behaviour named the deferred routes and stopped: a large
 * repository kept its later-sorting routes pending until somebody rescanned.
 * Now the run queues a continuation over the same commit, which appends the
 * missing pages without erasing the ones already stored, settles their
 * outcomes, re-derives flows and gaps from the full page set, and clears the
 * snapshot's "incomplete" statement once every route is reached.
 */
import { describe, expect, test } from 'vitest';

import { RepositoryConnectionService } from '@procli/application/repositories/repository-connection-service';
import { WorkspaceRunService } from '@procli/application/repositories/workspace-run-service';
import { createInMemoryCollaborationStore } from '@procli/persistence/collaboration/in-memory-collaboration-store';
import { createInMemoryWorkspaceStore } from '@procli/persistence/workspace/workspace-store';

import { INSTALLATION, TENANT, USER, actor, createFakeGateway, seedWorkspace } from './fixtures';

const PAGE = (title: string) => `export default function Page() { return <main><h1>${title}</h1></main>; }`;

async function workspace(pageRouteBudget: number, options: { holdContinuations?: boolean } = {}) {
  const store = createInMemoryCollaborationStore();
  await seedWorkspace(store);
  const gateway = createFakeGateway({
    source: {
      files: [
        { path: 'app/layout.tsx', content: 'export default function Root({ children }) { return <body>{children}</body>; }' },
        { path: 'app/page.tsx', content: PAGE('Home') },
        { path: 'app/about/page.tsx', content: PAGE('About') },
        { path: 'app/pricing/page.tsx', content: PAGE('Pricing') },
      ],
      skippedCount: 0,
      truncated: false,
    },
  });
  const pending: Promise<void>[] = [];
  const runs = new WorkspaceRunService({
    store,
    workspaces: createInMemoryWorkspaceStore(),
    gateway,
    pageRouteBudget,
    schedule: (work) => {
      // The first scheduled work is the run; with `holdContinuations`, the
      // continuation it queues is captured rather than started.
      if (options.holdContinuations && pending.length > 0) return;
      pending.push(work());
    },
  });
  const connections = new RepositoryConnectionService({ store, gateway, runs });
  await connections.linkInstallation(actor(), INSTALLATION);
  const connected = await connections.connectRepository(actor(), {
    provider: 'github',
    installationId: INSTALLATION,
    fullName: 'acme/storefront',
  });

  return {
    store,
    runs,
    connected,
    // Continuations queue further work while they run, so settle until the
    // queue stops growing.
    settle: async () => {
      let seen = -1;
      while (seen !== pending.length) {
        seen = pending.length;
        await Promise.all(pending);
      }
    },
  };
}

async function snapshotState(store: ReturnType<typeof createInMemoryCollaborationStore>, repositoryId: string) {
  return store.withUnitOfWork({ tenantId: TENANT, userId: USER }, async (uow) => {
    const snapshot = await uow.snapshots.latestForRepository(repositoryId);
    const key = { tenantId: TENANT, projectId: snapshot!.projectId, snapshotId: snapshot!.id };
    return {
      snapshot: snapshot!,
      pages: await uow.pageModels.listExtractedRouteIds(key),
      outcomes: await uow.pageReconstructions.listPageReconstructions(key),
      model: await uow.systemModel.loadModel({ projectId: snapshot!.projectId, snapshotId: snapshot!.id }),
    };
  });
}

describe('page extraction continuation', () => {
  test('finishes every page across passes without a rescan', async () => {
    const { runs, connected, settle, store } = await workspace(1);

    await runs.startRun({ actor: actor(), repositoryId: connected.repositoryId });
    await settle();

    const { pages, outcomes, snapshot, model } = await snapshotState(store, connected.repositoryId);
    const eligible = (model?.subjects ?? []).filter(
      (subject) => subject.subjectType === 'ROUTE' && ['PAGE', 'DYNAMIC'].includes(String(subject.detail?.routeKind)),
    );

    expect(eligible.length).toBeGreaterThanOrEqual(3);
    expect(pages).toHaveLength(eligible.length);
    expect(outcomes.every((outcome) => !outcome.deferred)).toBe(true);
    expect(outcomes.filter((outcome) => outcome.status !== 'UNAVAILABLE')).toHaveLength(eligible.length);
    expect(snapshot.analysisCoverage.limitations.some((line) => line.startsWith('Page reconstruction did not reach'))).toBe(false);
  });

  test('a continuation appends pages and never erases the ones an earlier pass stored', async () => {
    const { runs, connected, store, settle } = await workspace(1, { holdContinuations: true });

    await runs.startRun({ actor: actor(), repositoryId: connected.repositoryId });
    await settle();
    const first = await snapshotState(store, connected.repositoryId);

    expect(first.outcomes.some((outcome) => outcome.reason === 'EXTRACTION_DEFERRED')).toBe(true);
    const before = new Set(first.pages);
    expect(before.size).toBe(1);

    const summary = await runs.continuePageExtraction({
      actor: { tenantId: TENANT, userId: USER, correlationId: 'test' },
      repositoryId: connected.repositoryId,
      snapshotId: first.snapshot.id,
      pass: 99,
    });
    expect(summary.extracted).toBe(1);
    expect(summary.state).toBe('PARTIAL');

    const after = await snapshotState(store, connected.repositoryId);
    for (const id of before) expect(after.pages).toContain(id);
    expect(after.pages.length).toBe(before.size + 1);
  });
});
