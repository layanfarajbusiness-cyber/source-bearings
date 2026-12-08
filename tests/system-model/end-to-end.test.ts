/**
 * Repository in, thirteen route payloads out.
 *
 * The pieces are unit-tested separately; this asserts they are actually
 * connected. The failure this catches is the one that is invisible in every
 * other suite: a model that builds correctly, stores correctly and projects
 * correctly, while the workspace still serves an empty bundle because nothing
 * joins them up.
 *
 * It also pins the three kinds of nothing apart. No snapshot, a snapshot with
 * no model, and a built model are three different answers, and a reader has to
 * be able to tell which one they are looking at.
 */
import { describe, expect, test } from 'vitest';

import { buildSystemModel } from '../../packages/analysis/src/system-model';
import type { SourceFile } from '../../packages/analysis/src/workspace/extract/shared';
import { SystemQueryService } from '../../packages/application/src/system/system-query-service';
import { routeSystem } from '../../packages/application/src/system/system-router';
import type { SystemOverviewResponse, SystemRouteResponse } from '../../packages/contracts/src/system';
import type { SystemReadContext } from '../../packages/domain/src/system-model';
import { createInMemoryCollaborationStore } from '../../packages/persistence/src/collaboration/in-memory-collaboration-store';
import { createCollaborationSystemGateway } from '../../packages/persistence/src/system/collaboration-system-gateway';

const TENANT = 'ten_e2e';
const PROJECT = 'prj_e2e';
const USER = 'usr_e2e';
const SNAPSHOT = 'snp_e2e';

function files(): SourceFile[] {
  return [
    {
      path: 'package.json',
      content: JSON.stringify({
        name: 'northwind',
        dependencies: { next: '^14.0.0', stripe: '^14.0.0' },
      }),
    },
    {
      path: 'app/orders/page.tsx',
      content: [
        "import Link from 'next/link';",
        'export default function OrdersPage() {',
        '  return <Link href="/orders/new">New order</Link>;',
        '}',
      ].join('\n'),
    },
    {
      path: 'app/orders/new/page.tsx',
      content: 'export default function NewOrderPage() { return <form />; }',
    },
    {
      path: 'app/api/orders/route.ts',
      content: [
        'export async function POST(request: Request) {',
        '  return Response.json({ ok: true });',
        '}',
      ].join('\n'),
    },
  ];
}

async function seed(options: { withSnapshot: boolean; withModel: boolean }) {
  const store = createInMemoryCollaborationStore();

  await store.withUnitOfWork({ tenantId: TENANT, userId: USER }, async (uow) => {
    await uow.projects.create({
      id: PROJECT,
      tenantId: TENANT,
      builderOrganizationId: 'org_1',
      name: 'Northwind',
      description: null,
      status: 'analysis_in_progress',
      createdBy: USER,
      createdAt: '2026-08-01T00:00:00.000Z',
    });

    if (!options.withSnapshot) return;

    await uow.snapshots.create({
      id: SNAPSHOT,
      tenantId: TENANT,
      projectId: PROJECT,
      repositoryId: 'repo_1',
      branchName: 'main',
      commitSha: 'abc1234def',
      treeSha: null,
      capturedAt: '2026-08-01T00:01:00.000Z',
      manifestScanId: null,
      analysisCoverage: { extractionCoverage: 0, routeExtractionRan: false, limitations: [] },
    } as never);

    if (!options.withModel) return;

    await uow.systemModel.saveModel(
      buildSystemModel({
        tenantId: TENANT,
        projectId: PROJECT,
        snapshotId: SNAPSHOT,
        files: files(),
        repositoryName: 'northwind/app',
        branch: 'main',
        commitSha: 'abc1234def',
        now: () => new Date('2026-08-01T00:02:00.000Z'),
      }),
    );
  });

  return store;
}

function contextFor(store: ReturnType<typeof createInMemoryCollaborationStore>) {
  return new SystemQueryService({
    gateway: createCollaborationSystemGateway({ store }),
    now: () => new Date('2026-08-01T00:03:00.000Z'),
  });
}

const READ_CONTEXT: SystemReadContext = {
  tenantId: TENANT,
  projectId: PROJECT,
  userId: USER,
  role: 'BUILDER',
  correlationId: 'corr_e2e',
};

describe('a project with a built model', () => {
  test('serves the routes the repository actually contains', async () => {
    const queries = contextFor(await seed({ withSnapshot: true, withModel: true }));
    const payload = await queries.route(READ_CONTEXT, 'routes');

    const names = payload.sections.flatMap((section) =>
      section.rows.map((row) => row.technicalName),
    );

    expect(names).toEqual(expect.arrayContaining(['/orders', '/orders/new']));
  });

  test('states the snapshot on every page', async () => {
    const queries = contextFor(await seed({ withSnapshot: true, withModel: true }));

    for (const route of ['routes', 'architecture', 'dependencies', 'evidence'] as const) {
      const payload = await queries.route(READ_CONTEXT, route);
      expect(payload.context.snapshotId).toBe(SNAPSHOT);
      expect(payload.context.commitSha).toBe('abc1234def');
    }
  });

  test('the overview inventory counts what was extracted', async () => {
    const queries = contextFor(await seed({ withSnapshot: true, withModel: true }));
    const overview = await queries.overview(READ_CONTEXT);

    const routes = overview.inventory.find((item) => item.key === 'routes');
    expect(routes?.countState).toBe('KNOWN');
    expect(routes?.count).toBeGreaterThan(0);

    const dependencies = overview.inventory.find((item) => item.key === 'dependencies');
    expect(dependencies?.count).toBeGreaterThan(0);
  });

  test('an observer never receives repository paths or source excerpts', async () => {
    const queries = contextFor(await seed({ withSnapshot: true, withModel: true }));
    const payload = await queries.route({ ...READ_CONTEXT, role: 'OBSERVER' }, 'routes');

    const serialized = JSON.stringify(payload);

    // Server-side projection, not client-side hiding: the payload itself must
    // not contain the technical identity.
    expect(serialized).not.toContain('app/orders/page.tsx');
    expect(serialized).not.toContain('import Link');
  });

  test('a builder does receive the source evidence behind a claim', async () => {
    const queries = contextFor(await seed({ withSnapshot: true, withModel: true }));
    const payload = await queries.route(READ_CONTEXT, 'evidence');

    expect(JSON.stringify(payload)).toContain('app/orders/page.tsx');
  });
});

describe('the three kinds of nothing', () => {
  test('no snapshot says nobody has analysed this repository', async () => {
    const queries = contextFor(await seed({ withSnapshot: false, withModel: false }));
    const overview = await queries.overview(READ_CONTEXT);

    expect(overview.context.snapshotId).toBeUndefined();
    expect(overview.context.modelState).toBe('UNAVAILABLE');
    for (const item of overview.inventory) {
      // Never zero. Zero is a claim that we looked.
      expect(item.count).toBeNull();
    }
  });

  test('a snapshot with no model says the model was never built', async () => {
    const queries = contextFor(await seed({ withSnapshot: true, withModel: false }));
    const overview = await queries.overview(READ_CONTEXT);

    expect(overview.context.snapshotId).toBe(SNAPSHOT);
    expect(overview.context.modelStateExplanation).toBeTruthy();
    for (const item of overview.inventory) {
      expect(item.count).toBeNull();
    }
  });

  test('a built model reports counts, including genuine zeroes', async () => {
    const queries = contextFor(await seed({ withSnapshot: true, withModel: true }));
    const overview = await queries.overview(READ_CONTEXT);

    const dataStores = overview.inventory.find((item) => item.key === 'data-stores');

    // This repository genuinely has no data store, and the model says zero
    // rather than unknown, because the extractor ran and looked.
    expect(dataStores?.countState).toBe('KNOWN');
    expect(dataStores?.count).toBe(0);
  });
});

describe('the HTTP router over a built model', () => {
  test('answers every one of the thirteen routes', async () => {
    const store = await seed({ withSnapshot: true, withModel: true });
    const deps = { queries: contextFor(store) };

    const segments = [
      'overview',
      'architecture',
      'journeys',
      'routes',
      'services',
      'server-entry-points',
      'data-stores',
      'integrations',
      'access',
      'shared-components',
      'dependencies',
      'async-work',
      'evidence',
    ];

    for (const segment of segments) {
      const response = await routeSystem(
        {
          method: 'GET',
          segments: [segment],
          query: {},
          actor: { ...READ_CONTEXT, role: 'BUILDER', correlationId: 'corr_e2e' },
        },
        deps,
      );

      expect(response.status).toBe(200);

      const body = response.body as SystemOverviewResponse | SystemRouteResponse;
      expect(body.context.projectId).toBe(PROJECT);
    }
  });

  test('refuses a write, because these pages only describe', async () => {
    const store = await seed({ withSnapshot: true, withModel: true });

    const response = await routeSystem(
      {
        method: 'POST',
        segments: ['routes'],
        query: {},
        actor: { ...READ_CONTEXT, role: 'BUILDER', correlationId: 'corr_e2e' },
      },
      { queries: contextFor(store) },
    );

    expect(response.status).toBe(404);
  });
});
