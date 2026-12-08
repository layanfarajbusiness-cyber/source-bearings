/**
 * Subject detail, comparison, and the declaration write.
 *
 * The detail payload is where the workspace's promise is delivered: a reader
 * who doubts a row opens it and reaches the evidence. The writes are where the
 * workspace could stop being trustworthy — a declaration that overwrote an
 * extraction would turn the model from a record into an opinion.
 */
import { describe, expect, test } from 'vitest';

import { buildSystemModel } from '../../packages/analysis/src/system-model';
import type { SourceFile } from '../../packages/analysis/src/workspace/extract/shared';
import { SystemCommandService } from '../../packages/application/src/system/system-command-service';
import { SystemQueryService } from '../../packages/application/src/system/system-query-service';
import { routeSystem } from '../../packages/application/src/system/system-router';
import type { SystemSubjectDetailResponse } from '../../packages/contracts/src/system';
import type { SystemReadContext } from '../../packages/domain/src/system-model';
import { createInMemoryCollaborationStore } from '../../packages/persistence/src/collaboration/in-memory-collaboration-store';
import { createCollaborationSystemGateway } from '../../packages/persistence/src/system/collaboration-system-gateway';

const TENANT = 'ten_d';
const PROJECT = 'prj_d';
const USER = 'usr_d';

function sourceFiles(extra: SourceFile[] = []): SourceFile[] {
  return [
    {
      path: 'package.json',
      content: JSON.stringify({ name: 'northwind', dependencies: { next: '^14.0.0' } }),
    },
    {
      path: 'app/orders/page.tsx',
      content: [
        "import Link from 'next/link';",
        'export default function OrdersPage() {',
        '  return <Link href="/orders/new">New</Link>;',
        '}',
      ].join('\n'),
    },
    {
      path: 'app/orders/new/page.tsx',
      content: 'export default function New() { return <form />; }',
    },
    ...extra,
  ];
}

async function seed(snapshots: { id: string; commit: string; files: SourceFile[] }[]) {
  const store = createInMemoryCollaborationStore();

  await store.withUnitOfWork({ tenantId: TENANT, userId: USER }, async (uow) => {
    await uow.projects.create({
      id: PROJECT,
      tenantId: TENANT,
      builderOrganizationId: 'org_1',
      name: 'Northwind',
      description: null,
      status: 'analysed',
      createdBy: USER,
      createdAt: '2026-08-01T00:00:00.000Z',
    });

    for (const [index, snapshot] of snapshots.entries()) {
      await uow.snapshots.create({
        id: snapshot.id,
        tenantId: TENANT,
        projectId: PROJECT,
        repositoryId: 'repo_1',
        branchName: 'main',
        commitSha: snapshot.commit,
        treeSha: null,
        capturedAt: `2026-08-0${index + 1}T00:00:00.000Z`,
        manifestScanId: 'scan_1',
        analysisCoverage: { extractionCoverage: 1, routeExtractionRan: true, limitations: [] },
      } as never);

      await uow.systemModel.saveModel(
        buildSystemModel({
          tenantId: TENANT,
          projectId: PROJECT,
          snapshotId: snapshot.id,
          files: snapshot.files,
          repositoryName: 'northwind/app',
          branch: 'main',
          commitSha: snapshot.commit,
          now: () => new Date('2026-08-01T00:02:00.000Z'),
        }),
      );
    }
  });

  return store;
}

type Store = ReturnType<typeof createInMemoryCollaborationStore>;

function queriesFor(store: Store): SystemQueryService {
  return new SystemQueryService({
    gateway: createCollaborationSystemGateway({ store }),
    now: () => new Date('2026-08-02T00:00:00.000Z'),
  });
}

function commandsFor(store: Store): SystemCommandService {
  return new SystemCommandService({
    withStore: (actor, work) =>
      store.withUnitOfWork({ tenantId: actor.tenantId, userId: actor.userId }, (uow) =>
        work(uow.systemModel),
      ),
    now: () => new Date('2026-08-02T00:00:00.000Z'),
  });
}

const CONTEXT: SystemReadContext = {
  tenantId: TENANT,
  projectId: PROJECT,
  userId: USER,
  role: 'BUILDER',
  correlationId: 'corr_d',
};

const ACTOR = { ...CONTEXT, role: 'BUILDER' as const };

async function firstRouteSubject(
  queries: SystemQueryService,
): Promise<SystemSubjectDetailResponse> {
  const routes = await queries.route(CONTEXT, 'routes');
  const row = routes.sections.flatMap((section) => section.rows)[0];
  expect(row).toBeDefined();

  const detail = await queries.subject(CONTEXT, row!.id);
  expect(detail).toBeDefined();
  return detail!;
}

describe('subject detail', () => {
  test('reaches the source evidence behind the claim', async () => {
    const queries = queriesFor(await seed([{ id: 'snp_1', commit: 'aaa', files: sourceFiles() }]));
    const detail = await firstRouteSubject(queries);

    expect(detail.evidence.length).toBeGreaterThan(0);
    const evidence = detail.evidence[0]!;
    expect(evidence.path).toBeTruthy();
    expect(evidence.extractorId).toBeTruthy();
    expect(evidence.snapshotId).toBe('snp_1');
  });

  test('shows relationships in both directions', async () => {
    const queries = queriesFor(await seed([{ id: 'snp_1', commit: 'aaa', files: sourceFiles() }]));
    const detail = await firstRouteSubject(queries);

    // Every route is contained by an application, so at minimum an incoming
    // CONTAINS is present. A panel that only showed outgoing edges would make
    // a reader open the parent to discover the parent.
    expect(detail.relationships.some((row) => row.direction === 'INCOMING')).toBe(true);
  });

  test('separates what a change reaches from what cannot be established', async () => {
    const queries = queriesFor(await seed([{ id: 'snp_1', commit: 'aaa', files: sourceFiles() }]));
    const detail = await firstRouteSubject(queries);

    expect(Array.isArray(detail.impact.affected)).toBe(true);
    expect(Array.isArray(detail.impact.reviewRequired)).toBe(true);
    for (const item of detail.impact.reviewRequired) {
      expect(item.reason).toContain('could not be resolved');
    }
  });

  test('an observer opens any subject, without its technical identity', async () => {
    const store = await seed([{ id: 'snp_1', commit: 'aaa', files: sourceFiles() }]);
    const queries = queriesFor(store);

    const dependencies = await queries.route(CONTEXT, 'dependencies');
    const dependency = dependencies.sections.flatMap((section) => section.rows)[0];
    expect(dependency).toBeDefined();

    const response = await routeSystem(
      {
        method: 'GET',
        segments: ['subjects', dependency!.id],
        query: {},
        actor: { ...ACTOR, role: 'OBSERVER', correlationId: 'corr_d' },
      },
      { queries },
    );

    expect(response.status).toBe(200);
    const body = response.body as SystemSubjectDetailResponse;
    expect(body.subject.technicalName).toBeUndefined();
    for (const item of body.evidence) {
      expect(item.path).toBeUndefined();
      expect(item.startLine).toBeUndefined();
    }
  });

  test('a subject that does not exist reads as absent', async () => {
    const store = await seed([{ id: 'snp_1', commit: 'aaa', files: sourceFiles() }]);

    const response = await routeSystem(
      {
        method: 'GET',
        segments: ['subjects', 'sub_does_not_exist'],
        query: {},
        actor: { ...ACTOR, role: 'OBSERVER', correlationId: 'corr_d' },
      },
      { queries: queriesFor(store) },
    );

    expect(response.status).toBe(404);
  });
});

describe('snapshot comparison', () => {
  test('reports an added route as a change', async () => {
    const store = await seed([
      { id: 'snp_1', commit: 'aaa', files: sourceFiles() },
      {
        id: 'snp_2',
        commit: 'bbb',
        files: sourceFiles([
          {
            path: 'app/orders/archive/page.tsx',
            content: 'export default function A() { return <div />; }',
          },
        ]),
      },
    ]);

    const comparison = await queriesFor(store).compare({ ...CONTEXT, snapshotId: 'snp_1' }, 'snp_2');

    expect(comparison.changes.some((change) => change.kind === 'ADDED')).toBe(true);
    expect(comparison.summary.added).toBeGreaterThan(0);
  });

  test('a removed route is reported so dependents can be reviewed', async () => {
    const store = await seed([
      { id: 'snp_1', commit: 'aaa', files: sourceFiles() },
      {
        id: 'snp_2',
        commit: 'bbb',
        files: sourceFiles().filter((file) => file.path !== 'app/orders/new/page.tsx'),
      },
    ]);

    const comparison = await queriesFor(store).compare({ ...CONTEXT, snapshotId: 'snp_1' }, 'snp_2');

    expect(comparison.changes.some((change) => change.kind === 'REMOVED')).toBe(true);
  });

  test('unchanged subjects stay out of the list but stay in the count', async () => {
    const store = await seed([
      { id: 'snp_1', commit: 'aaa', files: sourceFiles() },
      { id: 'snp_2', commit: 'bbb', files: sourceFiles() },
    ]);

    const comparison = await queriesFor(store).compare({ ...CONTEXT, snapshotId: 'snp_1' }, 'snp_2');

    expect(comparison.changes.every((change) => change.kind !== 'UNCHANGED')).toBe(true);
    expect(comparison.summary.unchanged).toBeGreaterThan(0);
  });
});

describe('declarations', () => {
  test('a builder statement is added beside the extraction, never over it', async () => {
    const store = await seed([{ id: 'snp_1', commit: 'aaa', files: sourceFiles() }]);
    const queries = queriesFor(store);
    const detail = await firstRouteSubject(queries);

    const before = detail.claim.origin;

    await commandsFor(store).declare(
      ACTOR,
      { subjectId: detail.subject.id, field: 'PURPOSE', statement: 'This lists open orders.' },
      'idem-1',
    );

    const after = await queries.subject(CONTEXT, detail.subject.id);

    // The declaration appears in history; the claim's origin is untouched.
    expect(after?.history.some((entry) => entry.kind === 'DECLARATION')).toBe(true);
    expect(after?.claim.origin).toBe(before);
    expect(after?.evidence[0]?.origin).toBe('REPOSITORY');
  });

  test('a repeated request with the same key does not say it twice', async () => {
    const store = await seed([{ id: 'snp_1', commit: 'aaa', files: sourceFiles() }]);
    const commands = commandsFor(store);

    const first = await commands.declare(
      ACTOR,
      { field: 'PURPOSE', statement: 'Same words.' },
      'idem-2',
    );
    const second = await commands.declare(
      ACTOR,
      { field: 'PURPOSE', statement: 'Same words.' },
      'idem-2',
    );

    expect(second.id).toBe(first.id);
    expect(second.revision).toBe(first.revision);
  });

  test('an observer cannot declare', async () => {
    const store = await seed([{ id: 'snp_1', commit: 'aaa', files: sourceFiles() }]);

    await expect(
      commandsFor(store).declare(
        { ...ACTOR, role: 'OBSERVER' },
        { field: 'PURPOSE', statement: 'x y z' },
        'i5',
      ),
    ).rejects.toThrow();
  });

  test('markup in a statement is neutralised before it is stored', async () => {
    const store = await seed([{ id: 'snp_1', commit: 'aaa', files: sourceFiles() }]);

    const declaration = await commandsFor(store).declare(
      ACTOR,
      { field: 'PURPOSE', statement: 'Orders <img src=x onerror=alert(1)> page' },
      'idem-7',
    );

    expect(declaration.statement).not.toContain('<');
    expect(declaration.statement).not.toContain('>');
  });

  test('an empty or oversized statement is refused', async () => {
    const store = await seed([{ id: 'snp_1', commit: 'aaa', files: sourceFiles() }]);
    const commands = commandsFor(store);

    await expect(
      commands.declare(ACTOR, { field: 'PURPOSE', statement: '  ' }, 'i8'),
    ).rejects.toThrow();

    await expect(
      commands.declare(ACTOR, { field: 'PURPOSE', statement: 'x'.repeat(5000) }, 'i9'),
    ).rejects.toThrow();
  });

  test('a field name that is prose rather than an identifier is refused', async () => {
    const store = await seed([{ id: 'snp_1', commit: 'aaa', files: sourceFiles() }]);

    await expect(
      commandsFor(store).declare(ACTOR, { field: 'some free text field', statement: 'ok' }, 'i10'),
    ).rejects.toThrow();
  });
});

describe('the write routes', () => {
  test('refuse a write with no idempotency key', async () => {
    const store = await seed([{ id: 'snp_1', commit: 'aaa', files: sourceFiles() }]);

    const response = await routeSystem(
      {
        method: 'POST',
        segments: ['declarations'],
        query: {},
        body: { field: 'PURPOSE', statement: 'Something' },
        actor: { ...ACTOR, correlationId: 'corr_d' },
      },
      { queries: queriesFor(store), commands: commandsFor(store) },
    );

    expect(response.status).toBe(422);
  });

  test('answer 404 in a deployment with no command service', async () => {
    const store = await seed([{ id: 'snp_1', commit: 'aaa', files: sourceFiles() }]);

    const response = await routeSystem(
      {
        method: 'POST',
        segments: ['declarations'],
        query: {},
        body: { field: 'PURPOSE', statement: 'Something' },
        idempotencyKey: 'k',
        actor: { ...ACTOR, correlationId: 'corr_d' },
      },
      { queries: queriesFor(store) },
    );

    expect(response.status).toBe(404);
  });

  test('accept a declaration and return it', async () => {
    const store = await seed([{ id: 'snp_1', commit: 'aaa', files: sourceFiles() }]);

    const response = await routeSystem(
      {
        method: 'POST',
        segments: ['declarations'],
        query: {},
        body: { field: 'PURPOSE', statement: 'Lists open orders.' },
        idempotencyKey: 'k1',
        actor: { ...ACTOR, correlationId: 'corr_d' },
      },
      { queries: queriesFor(store), commands: commandsFor(store) },
    );

    expect(response.status).toBe(201);
  });

  test('a role without authority gets 403, not a silent success', async () => {
    const store = await seed([{ id: 'snp_1', commit: 'aaa', files: sourceFiles() }]);

    const response = await routeSystem(
      {
        method: 'POST',
        segments: ['declarations'],
        query: {},
        body: { field: 'PURPOSE', statement: 'Not mine to say.' },
        idempotencyKey: 'k2',
        actor: { ...ACTOR, role: 'OBSERVER', correlationId: 'corr_d' },
      },
      { queries: queriesFor(store), commands: commandsFor(store) },
    );

    expect(response.status).toBe(403);
  });
});
