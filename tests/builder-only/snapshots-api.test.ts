/**
 * The snapshot history a workspace reads, through the real router and service.
 *
 * Overview uses it to find the analysis before the one on screen, and the
 * settings page lists it as the repository's scan history. Both depend on it
 * being newest first and on "analysed" meaning a run actually linked one.
 */
import { describe, expect, test } from 'vitest';

import { routeBuilderOnly } from '../../packages/application/src/builder-only/builder-only-router';
import type { BuilderOnlyQueries } from '../../packages/application/src/builder-only/builder-only-router';
import { BuilderOnlyQueryService } from '../../packages/application/src/builder-only/builder-only-query-service';

const unused = async (): Promise<never> => {
  throw new Error('not used by the snapshot history');
};

function service(
  listSnapshots?: ConstructorParameters<typeof BuilderOnlyQueryService>[0]['listSnapshots'],
): BuilderOnlyQueries {
  return new BuilderOnlyQueryService({
    gateway: { loadBundle: unused } as never,
    pages: {} as never,
    dataFlows: {} as never,
    gapAnalyses: {} as never,
    gapAnnotations: {} as never,
    ...(listSnapshots ? { listSnapshots } : {}),
  }) as unknown as BuilderOnlyQueries;
}

function call(queries: BuilderOnlyQueries, segments: string[], method = 'GET') {
  return routeBuilderOnly(
    {
      method,
      segments,
      query: {},
      actor: {
        tenantId: 'ten_1',
        projectId: 'prj_1',
        userId: 'usr_1',
        role: 'BUILDER',
        correlationId: 'cor_1',
      },
    },
    { queries },
  );
}

describe('the snapshot history', () => {
  test('lists the snapshots newest first, whatever order the store returns them in', async () => {
    const queries = service(async (context) => {
      expect(context.projectId).toBe('prj_1');
      return [
        { snapshotId: 'snp_a', branchName: 'main', commitSha: 'aaa', capturedAt: '2026-01-01T00:00:00.000Z', analysed: true },
        { snapshotId: 'snp_c', branchName: 'main', commitSha: 'ccc', capturedAt: '2026-03-01T00:00:00.000Z', analysed: false },
        { snapshotId: 'snp_b', branchName: 'dev', commitSha: 'bbb', capturedAt: '2026-02-01T00:00:00.000Z', analysed: true },
      ];
    });

    const response = await call(queries, ['snapshots']);

    expect(response.status).toBe(200);
    const body = response.body as { snapshots: { snapshotId: string; analysed: boolean }[] };
    expect(body.snapshots.map((snapshot) => snapshot.snapshotId)).toEqual(['snp_c', 'snp_b', 'snp_a']);
    expect(body.snapshots[0]?.analysed).toBe(false);
  });

  test('answers an empty history, never a failure, when no snapshot store is composed', async () => {
    const response = await call(service(), ['snapshots']);

    expect(response).toEqual({ status: 200, body: { snapshots: [] } });
  });

  test('takes no deeper path and no other verb', async () => {
    const queries = service(async () => []);

    expect((await call(queries, ['snapshots', 'snp_a'])).status).toBe(404);
    expect((await call(queries, ['snapshots'], 'POST')).status).toBe(404);
  });
});
