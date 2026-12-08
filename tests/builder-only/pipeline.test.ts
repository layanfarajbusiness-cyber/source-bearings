/**
 * The whole spine, in one test, through the real pipeline.
 *
 * This file exists because of a specific and expensive failure. Wave 1 built a
 * correct extractor and a correct renderer, each thoroughly tested against its
 * own fixtures, and neither was connected to anything. The suite was green,
 * every unit was right, and the product did not work: nothing in production
 * called the extractor, and nothing fed the renderer. Both halves passed
 * exactly the tests their authors wrote, and the tests their authors wrote
 * were the problem.
 *
 * So the assertions here deliberately skip no seam. A real repository source
 * goes into a real workspace run; what comes out is read back through the real
 * store, the real query service and the real role projection. Every test below
 * that could have been written against an intermediate value is instead
 * written against the end of the chain, because an intermediate value is what
 * made the earlier suite lie.
 */
import { describe, expect, test } from 'vitest';

import type { StaticPageNode } from '@procli/contracts';
import type { StoredPageModel } from '@procli/domain/application-knowledge';

import { RepositoryConnectionService } from '@procli/application/repositories/repository-connection-service';
import { WorkspaceRunService } from '@procli/application/repositories/workspace-run-service';
import { createInMemoryCollaborationStore } from '@procli/persistence/collaboration/in-memory-collaboration-store';
import { createInMemoryWorkspaceStore } from '@procli/persistence/workspace/workspace-store';

import {
  INSTALLATION,
  TENANT,
  USER,
  actor,
  createFakeGateway,
  seedWorkspace,
} from '../repositories/fixtures';

/** An App Router application small enough to reason about, real enough to extract. */
const SOURCE_FILES = [
  {
    path: 'package.json',
    content: JSON.stringify({ name: 'storefront', dependencies: { next: '15.0.0' } }),
  },
  {
    path: 'app/layout.tsx',
    content: [
      'export default function RootLayout({ children }) {',
      '  return <div className="shell">{children}</div>;',
      '}',
    ].join('\n'),
  },
  {
    path: 'app/components/Header.tsx',
    content: ['export function Header() {', '  return <header>Storefront</header>;', '}'].join(
      '\n',
    ),
  },
  {
    path: 'app/components/NeverRendered.tsx',
    content: ['export function NeverRendered() {', '  return <aside>Unused</aside>;', '}'].join(
      '\n',
    ),
  },
  {
    path: 'app/page.tsx',
    content: [
      "import { Header } from './components/Header';",
      "import { NeverRendered } from './components/NeverRendered';",
      '',
      'export default function HomePage() {',
      '  return (',
      '    <main>',
      '      <Header />',
      '      <h1>Storefront</h1>',
      '    </main>',
      '  );',
      '}',
    ].join('\n'),
  },
];

async function runOverSource(files = SOURCE_FILES) {
  const store = createInMemoryCollaborationStore();
  await seedWorkspace(store);

  const workspaces = createInMemoryWorkspaceStore();
  const pending: Promise<void>[] = [];
  const gateway = createFakeGateway({
    source: { files, skippedCount: 0, truncated: false },
  });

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
    provider: 'github',
    installationId: INSTALLATION,
    fullName: 'acme/storefront',
  });

  const queued = await runs.startRun({ actor: actor(), repositoryId: connected.repositoryId });
  await Promise.all(pending);

  const finished = runs.find(queued.runId);
  const snapshot = await store.withUnitOfWork({ tenantId: TENANT, userId: USER }, (uow) =>
    uow.snapshots.latestForRepository(connected.repositoryId),
  );

  return { store, connected, finished, snapshot };
}

/**
 * Whatever the run actually persisted, read back the way production reads it.
 *
 * Keyed from the run's own snapshot and project rather than from constants the
 * test chose. A test that invents its own key can only prove that the key it
 * invented is empty, which is a fact about the test.
 */
async function storedPages(
  run: Awaited<ReturnType<typeof runOverSource>>,
): Promise<{ routeIds: string[]; models: Array<StoredPageModel | null> }> {
  const snapshotId = run.snapshot?.id;
  if (snapshotId === undefined) throw new Error('the run recorded no snapshot to read pages from');
  const { projectId } = run.connected;

  return run.store.withUnitOfWork({ tenantId: TENANT, userId: USER }, async (uow) => {
    const routeIds = await uow.pageModels.listExtractedRouteIds({
      tenantId: TENANT,
      projectId,
      snapshotId,
    });

    const models: Array<StoredPageModel | null> = [];
    for (const routeSubjectId of routeIds) {
      models.push(
        await uow.pageModels.loadPageModel({
          tenantId: TENANT,
          projectId,
          snapshotId,
          routeSubjectId,
        }),
      );
    }

    return { routeIds, models };
  });
}

/**
 * A page reduced to what a reader actually sees and can check.
 *
 * Generated ids are dropped on purpose: they are derived from the snapshot id,
 * and two runs over the same commit are two snapshots, so they differ however
 * stable the reconstruction is. Everything a claim rests on — structure,
 * naming, text, and the file and lines behind it — is kept.
 */
function shapeOf(models: ReadonlyArray<StoredPageModel | null>): unknown {
  const node = (n: StaticPageNode): unknown => ({
    kind: n.kind,
    sourceName: n.sourceName,
    label: n.label,
    text: n.text?.literal,
    derivation: n.derivation,
    cites: n.evidence.map((e) => `${e.path}:${String(e.startLine)}-${String(e.endLine)}`),
    children: n.children.map(node),
  });

  return models.map((stored) => ({
    roots: (stored?.model.roots ?? []).map(node),
    states: (stored?.model.states ?? []).map((state) => state.kind),
    limitations: stored?.model.limitations ?? [],
  }));
}

describe('a workspace run produces reconstructed pages', () => {
  test('the run completes and records a snapshot', async () => {
    const { finished, snapshot } = await runOverSource();

    // Everything below reads from this snapshot, so a failure here would make
    // the rest of the file pass for the wrong reason.
    expect(finished?.state).toBe('COMPLETED');
    expect(snapshot?.id).toBeTruthy();
  });

  test('page models reach the store, not only the extractor', async () => {
    const { routeIds, models } = await storedPages(await runOverSource());

    // The assertion Wave 1 was missing. Nothing between the extractor and this
    // row is stubbed: if the wiring in the workspace run is removed, this is
    // the test that goes red.
    expect(routeIds.length).toBeGreaterThan(0);
    expect(models[0]?.model.roots.length).toBeGreaterThan(0);
  });

  test('the stored page describes the source it came from', async () => {
    const { models } = await storedPages(await runOverSource());

    const names = JSON.stringify(models[0]?.model);

    // Rendered, so present; imported and never rendered, so absent. This is
    // the difference between reading a page and listing a file's imports, and
    // it is the one a reader cannot check for themselves.
    expect(names).toContain('Header');
    expect(names).not.toContain('NeverRendered');
  });

  test('every stored page carries the excerpts its evidence points at', async () => {
    const { models } = await storedPages(await runOverSource());

    const stored = models[0];
    expect(stored?.excerpts.length).toBeGreaterThan(0);

    for (const excerpt of stored?.excerpts ?? []) {
      // Bounded and attributable: an excerpt that cannot say where it came
      // from is a fragment of somebody's repository with no way to check it.
      expect(excerpt.path.length).toBeGreaterThan(0);
      expect(excerpt.excerptStartLine).toBeLessThanOrEqual(excerpt.startLine);
      expect((excerpt.text ?? '').length).toBeLessThanOrEqual(4000);
    }
  });

  test('a repository with no pages stores nothing and claims nothing', async () => {
    const run = await runOverSource([
      {
        path: 'package.json',
        content: JSON.stringify({ name: 'api-only', dependencies: { next: '15.0.0' } }),
      },
      { path: 'src/server.ts', content: 'export const port = 3000;' },
    ]);

    const { routeIds } = await storedPages(run);

    // The run still succeeds. Page extraction finding nothing is a fact about
    // the repository, and it must never be a reason the scan fails.
    expect(run.finished?.state).toBe('COMPLETED');
    expect(routeIds).toEqual([]);
  });

  test('the same source reconstructs the same page in a different run', async () => {
    const a = await storedPages(await runOverSource());
    const b = await storedPages(await runOverSource());

    // Compared by shape rather than byte-for-byte, and the exclusion is the
    // interesting part. Node and evidence ids are derived from the snapshot
    // id, and two runs are two snapshots of the same commit, so the ids
    // differ by construction and comparing them would only prove that. What a
    // reader sees is the shape: the same elements, in the same order, citing
    // the same lines of the same files. Byte-identical output for one
    // snapshot is proven where it belongs, in the extractor's own replay test.
    expect(shapeOf(a.models)).toEqual(shapeOf(b.models));
  });
});
