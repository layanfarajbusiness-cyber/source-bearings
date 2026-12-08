/**
 * The extraction pipeline, run against a small but real Next.js application.
 *
 * These are the assertions that matter most for this workspace, because they
 * are the ones a plausible-looking wrong model would fail: that an import does
 * not become a render, that an unresolved target stays unresolved, that a
 * manifest range is never reported as an installed version, that a provider SDK
 * does not become a used integration, and that an extractor failing produces a
 * stated gap rather than a confident zero.
 */
import { describe, expect, test } from 'vitest';

import type { SourceFile } from '../../packages/analysis/src/workspace/extract/shared';
import { buildSystemModel } from '../../packages/analysis/src/system-model';

const SNAPSHOT_ID = 'snp_build_1';

function file(path: string, content: string): SourceFile {
  return { path, content };
}

/**
 * A minimal Next.js app: one page that navigates to a second page, one API
 * route, one service the route calls, one component imported but never
 * rendered, and a manifest with a lockfile that disagrees with its range.
 */
function nextApplication(): SourceFile[] {
  return [
    file(
      'package.json',
      JSON.stringify({
        name: 'northwind-storefront',
        version: '1.0.0',
        dependencies: {
          next: '^14.0.0',
          react: '^18.2.0',
          stripe: '^14.0.0',
        },
        devDependencies: { vitest: '^1.0.0' },
      }),
    ),
    file(
      'pnpm-lock.yaml',
      [
        'lockfileVersion: 9.0',
        'packages:',
        "  next@14.2.3:",
        '    resolution: {integrity: sha512-aaa}',
        "  react@18.3.1:",
        '    resolution: {integrity: sha512-bbb}',
        "  stripe@14.25.0:",
        '    resolution: {integrity: sha512-ccc}',
      ].join('\n'),
    ),
    file(
      'app/orders/page.tsx',
      [
        "import Link from 'next/link';",
        // Imported and never used in the returned tree. The model must record
        // an import and must not record a render.
        "import { OrderDetailModal } from '../../components/OrderDetailModal';",
        '',
        'export default function OrdersPage() {',
        '  return (',
        '    <main>',
        '      <h1>Orders</h1>',
        '      <Link href="/orders/new">New order</Link>',
        '    </main>',
        '  );',
        '}',
      ].join('\n'),
    ),
    file(
      'app/orders/new/page.tsx',
      [
        "'use client';",
        '',
        'export default function NewOrderPage() {',
        '  async function submit() {',
        "    await fetch('/api/orders', { method: 'POST' });",
        '  }',
        '  return <button onClick={submit}>Create order</button>;',
        '}',
      ].join('\n'),
    ),
    file(
      'app/api/orders/route.ts',
      [
        "import { createOrder } from '../../../lib/order-service';",
        '',
        'export async function POST(request: Request) {',
        '  const body = await request.json();',
        '  const order = await createOrder(body);',
        '  return Response.json(order);',
        '}',
      ].join('\n'),
    ),
    file(
      'lib/order-service.ts',
      [
        "import { prisma } from './prisma';",
        '',
        'export async function createOrder(input: unknown) {',
        '  return prisma.order.create({ data: input as never });',
        '}',
      ].join('\n'),
    ),
    file('lib/prisma.ts', "export const prisma = {} as never;"),
    file(
      'components/OrderDetailModal.tsx',
      'export function OrderDetailModal() { return <div>Detail</div>; }',
    ),
  ];
}

function build(files: SourceFile[]) {
  return buildSystemModel({
    tenantId: 'ten_1',
    projectId: 'prj_1',
    snapshotId: SNAPSHOT_ID,
    files,
    repositoryName: 'northwind/storefront',
    branch: 'main',
    commitSha: 'abc1234def5678',
    now: () => new Date('2026-08-01T09:00:00.000Z'),
  });
}

describe('buildSystemModel', () => {
  const model = build(nextApplication());

  test('binds every subject to the snapshot it was extracted from', () => {
    expect(model.subjects.length).toBeGreaterThan(0);

    for (const subject of model.subjects) {
      expect(subject.snapshotId).toBe(SNAPSHOT_ID);
    }
  });

  test('every repository-derived subject carries evidence', () => {
    const repositoryDerived = model.subjects.filter(
      (subject) => subject.origin === 'REPOSITORY' && subject.subjectType !== 'APPLICATION',
    );

    expect(repositoryDerived.length).toBeGreaterThan(0);

    for (const subject of repositoryDerived) {
      expect(subject.evidence.length).toBeGreaterThan(0);
      for (const evidence of subject.evidence) {
        expect(evidence.extractorId).toBeTruthy();
        expect(evidence.snapshotId).toBe(SNAPSHOT_ID);
      }
    }
  });

  test('finds the routes and the API endpoint', () => {
    const routes = model.subjects.filter((subject) => subject.subjectType === 'ROUTE');
    const endpoints = model.subjects.filter((subject) => subject.subjectType === 'API_ENDPOINT');

    expect(routes.map((route) => route.technicalName)).toEqual(
      expect.arrayContaining(['/orders', '/orders/new']),
    );
    expect(endpoints.length).toBeGreaterThan(0);
  });

  test('names a route in business language, keeping the path beside it', () => {
    const newOrder = model.subjects.find((subject) => subject.technicalName === '/orders/new');

    expect(newOrder?.humanName).toBe('Create order');
    expect(newOrder?.technicalName).toBe('/orders/new');
  });

  test('an import never becomes a render', () => {
    const modal = model.subjects.find((subject) => subject.humanName.includes('Order detail modal'));

    // Whether or not the component was picked up as a subject, nothing in the
    // model may claim the orders page renders it — the page imports it and
    // never mounts it.
    const rendersModal = model.relationships.filter(
      (relationship) =>
        relationship.relationshipType === 'RENDERS' && relationship.targetSubjectId === modal?.id,
    );

    expect(rendersModal).toEqual([]);
  });

  test('an unresolved relationship keeps the literal it could not resolve', () => {
    const unresolved = model.relationships.filter(
      (relationship) => !relationship.targetSubjectId,
    );

    for (const relationship of unresolved) {
      // Either the literal is carried, or the model says plainly that it was
      // not recorded. What it never does is silently drop the edge.
      const explained =
        Boolean(relationship.unresolvedTargetRef) ||
        relationship.limitationCodes.includes('TARGET_NOT_RECORDED');

      expect(explained).toBe(true);
    }
  });

  test('reports the resolved version, never the declared range', () => {
    const next = model.subjects.find(
      (subject) => subject.subjectType === 'DEPENDENCY' && subject.humanName === 'next',
    );

    expect(next).toBeDefined();
    expect(next?.detail?.declaredRange).toBe('^14.0.0');
    expect(next?.detail?.lockedVersion).toBe('14.2.3');
  });

  test('a dependency with no lockfile entry has a null version and says why', () => {
    const withoutLockfile = build(
      nextApplication().filter((source) => !source.path.endsWith('pnpm-lock.yaml')),
    );

    const next = withoutLockfile.subjects.find(
      (subject) => subject.subjectType === 'DEPENDENCY' && subject.humanName === 'next',
    );

    expect(next?.detail?.lockedVersion).toBeNull();
    expect(next?.limitationCodes).toContain('VERSION_UNRESOLVED');
    expect(withoutLockfile.build.limitationCodes).toContain('NO_LOCKFILE_FOUND');
  });

  test('an installed provider SDK is declared, not used', () => {
    const stripe = model.subjects.find(
      (subject) => subject.subjectType === 'EXTERNAL_INTEGRATION' && subject.humanName === 'Stripe',
    );

    expect(stripe).toBeDefined();
    expect(stripe?.detail?.integrationState).toBe('DECLARED');
    expect(stripe?.limitationCodes).toContain('SDK_PRESENCE_DOES_NOT_PROVE_USE');
    expect(stripe?.confidence).not.toBe('HIGH');
  });

  test('records what it does not know about the system purpose', () => {
    const system = model.subjects.find((subject) => subject.subjectType === 'SYSTEM');

    expect(system?.purpose).toBeUndefined();
    expect(system?.limitationCodes).toContain('PURPOSE_NOT_ESTABLISHED_FROM_SOURCE');
  });

  test('is deterministic: two builds of one snapshot are identical', () => {
    const first = build(nextApplication());
    const second = build(nextApplication());

    expect(second.subjects.map((subject) => subject.id)).toEqual(
      first.subjects.map((subject) => subject.id),
    );
    expect(second.relationships.map((relationship) => relationship.id)).toEqual(
      first.relationships.map((relationship) => relationship.id),
    );
    expect(second.build.modelVersion).toBe(first.build.modelVersion);
  });

  test('no relationship points at a subject that is not in the model', () => {
    const ids = new Set(model.subjects.map((subject) => subject.id));

    for (const relationship of model.relationships) {
      expect(ids.has(relationship.sourceSubjectId)).toBe(true);
      if (relationship.targetSubjectId) {
        expect(ids.has(relationship.targetSubjectId)).toBe(true);
      }
    }
  });

  test('every application and subject hangs off the system', () => {
    const system = model.subjects.find((subject) => subject.subjectType === 'SYSTEM');
    const applications = model.subjects.filter((subject) => subject.subjectType === 'APPLICATION');

    expect(system).toBeDefined();
    expect(applications.length).toBeGreaterThan(0);

    for (const application of applications) {
      const contained = model.relationships.some(
        (relationship) =>
          relationship.sourceSubjectId === system!.id &&
          relationship.targetSubjectId === application.id &&
          relationship.relationshipType === 'CONTAINS',
      );

      expect(contained).toBe(true);
    }
  });
});

describe('buildSystemModel with nothing to read', () => {
  const model = buildSystemModel({
    tenantId: 'ten_1',
    projectId: 'prj_1',
    snapshotId: 'snp_empty',
    files: [],
    now: () => new Date('2026-08-01T09:00:00.000Z'),
  });

  test('does not present an empty repository as a clean result', () => {
    // The counts may legitimately be zero. What must not happen is the model
    // claiming every domain is available, which would read as "we looked
    // everywhere and this system has nothing in it".
    expect(model.build.limitationCodes).toContain('NO_PACKAGE_MANIFEST_FOUND');
    expect(model.build.domains.FINDINGS.availability).toBe('UNAVAILABLE');
  });

  test('still records which extractors ran, so the gap is attributable', () => {
    expect(model.extractionRuns.length).toBeGreaterThan(0);
    for (const run of model.extractionRuns) {
      expect(run.extractorId).toBeTruthy();
      expect(run.extractorVersion).toBeTruthy();
    }
  });
});

describe('excerpt safety', () => {
  test('a credential in a quoted source range never reaches evidence', () => {
    const model = buildSystemModel({
      tenantId: 'ten_1',
      projectId: 'prj_1',
      snapshotId: 'snp_secret',
      files: [
        ...nextApplication(),
        {
          path: 'lib/payments.ts',
          content: [
            "const STRIPE_SECRET_KEY = 'sk_live_51H8xQ2KfakefakefakefakeXYZ0123456789';",
            "export const apiKey = 'super-secret-value-that-is-long';",
            'export function charge() { return STRIPE_SECRET_KEY; }',
          ].join('\n'),
        },
      ],
      now: () => new Date('2026-08-01T09:00:00.000Z'),
    });

    const excerpts = [
      ...model.subjects.flatMap((subject) => subject.evidence),
      ...model.relationships.flatMap((relationship) => relationship.evidence),
    ]
      .map((evidence) => evidence.excerptRedacted ?? '')
      .join('\n');

    expect(excerpts).not.toContain('sk_live_51H8xQ2Kfakefakefakefake');
    expect(excerpts).not.toContain('super-secret-value-that-is-long');
  });
});
