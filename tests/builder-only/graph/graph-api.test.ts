/**
 * The bounded graph endpoints, through the real router.
 *
 * Two things are being held in place. The first is that a malformed parameter is
 * rejected rather than corrected: a filter the server quietly ignored produces a
 * screen showing more than the reader asked for, with the filter still shown as
 * applied, and they will read the extra rows as matches. That is a worse outcome
 * than an error, and it is the default behaviour of almost every query-string
 * parser ever written.
 *
 * The second is that the default response is bounded. The knowledge-graph endpoint
 * beside these returns the whole graph, which is the right shape for a projection
 * and the wrong one for a response — at scale it is one indivisible payload that
 * degrades to nothing rather than to less.
 */
import { describe, expect, test } from 'vitest';

import { routeBuilderOnly } from '../../../packages/application/src/builder-only/builder-only-router';
import type {
  BuilderOnlyQueries,
  BuilderOnlyRequest,
} from '../../../packages/application/src/builder-only/builder-only-router';
import {
  buildGraphIndex,
  projectGraphHeader,
  projectGraphHierarchy,
  projectGraphNeighbourhood,
  projectGraphTable,
} from '../../../packages/projections/src/builder-only';
import { buildLargeGraph } from './large-graph';

const graph = buildLargeGraph({
  routes: 40,
  componentsPerRoute: 2,
  applications: 2,
  unresolvedEvery: 7,
  brokenEvery: 11,
  orphanEvery: 13,
  cycleLength: 20,
});

const index = buildGraphIndex(graph);
const header = projectGraphHeader(index, { applicationName: 'Test repository' });

/**
 * The real projections behind a fake gateway.
 *
 * Faking the projections would leave the router tested against a contract nothing
 * fulfils, which is how the two halves of a feature end up each passing their own
 * tests while the product does not work.
 */
const queries: BuilderOnlyQueries = {
  knowledgeGraph: async () => graph,
  pageModel: async () => null,
  graphHierarchy: async (_context, request) =>
    projectGraphHierarchy(index, { header, ...request }),
  graphTable: async (_context, request) =>
    projectGraphTable(index, { header, includeSourcePaths: true, ...request }),
  graphNeighbourhood: async (_context, request) =>
    projectGraphNeighbourhood(index, { header, ...request }),
};

function request(
  segments: readonly string[],
  query: Record<string, string> = {},
  method = 'GET',
): BuilderOnlyRequest {
  return {
    method,
    segments,
    query,
    actor: {
      tenantId: 'ten_1',
      projectId: 'prj_1',
      userId: 'usr_1',
      role: 'BUILDER',
      snapshotId: 'snp_large',
      correlationId: 'cor_1',
    },
  };
}

function call(segments: readonly string[], query: Record<string, string> = {}, method = 'GET') {
  return routeBuilderOnly(request(segments, query, method), { queries });
}

describe('the hierarchy endpoint', () => {
  test('answers with rows and a bound', async () => {
    const response = await call(['graph', 'hierarchy']);

    expect(response.status).toBe(200);
    const body = response.body as { rows: unknown[]; bound: { eligibleCount: number } };
    expect(Array.isArray(body.rows)).toBe(true);
    expect(typeof body.bound.eligibleCount).toBe('number');
  });

  test('opens only the rows the request names', async () => {
    const closed = (await call(['graph', 'hierarchy'])).body as {
      rows: { id: string; kind: string }[];
    };
    const application = closed.rows.find((row) => row.kind === 'APPLICATION')!;

    const open = (
      await call(['graph', 'hierarchy'], { expanded: application.id, limit: '200' })
    ).body as { rows: { depth: number }[] };

    expect(open.rows.length).toBeGreaterThan(closed.rows.length);
  });

  test('rejects a limit that is not a number, rather than ignoring it', async () => {
    const response = await call(['graph', 'hierarchy'], { limit: 'lots' });

    expect(response.status).toBe(400);
    expect(JSON.stringify(response.body)).toContain('limit');
  });

  test('rejects a limit that is a number with something after it', async () => {
    // `parseInt('50; DROP')` is 50. A parser that accepted this would silently
    // act on half of what was sent.
    expect((await call(['graph', 'hierarchy'], { limit: '50abc' })).status).toBe(400);
  });
});

describe('the table endpoint', () => {
  test('answers with rows, a bound and the filters it applied', async () => {
    const response = await call(['graph', 'table'], { types: 'ROUTE', limit: '5' });

    expect(response.status).toBe(200);

    const body = response.body as {
      rows: unknown[];
      bound: { returnedCount: number; eligibleCount: number; truncated: boolean };
      applied: { subjectTypes?: string[] };
    };

    expect(body.rows).toHaveLength(5);
    expect(body.bound.truncated).toBe(true);
    expect(body.bound.eligibleCount).toBeGreaterThan(5);
    // Echoed, so the UI can prove its URL state matches what the server used.
    expect(body.applied.subjectTypes).toEqual(['ROUTE']);
  });

  test('rejects a subject type that does not exist', async () => {
    const response = await call(['graph', 'table'], { types: 'ROUTE,BANANA' });

    expect(response.status).toBe(400);
    // Named, so the caller can fix it rather than guess.
    expect(JSON.stringify(response.body)).toContain('BANANA');
  });

  test('rejects a derivation state that does not exist', async () => {
    expect((await call(['graph', 'table'], { derivation: 'MAYBE' })).status).toBe(400);
  });

  test('rejects a resolution filter that does not exist', async () => {
    expect((await call(['graph', 'table'], { resolution: 'SORT_OF' })).status).toBe(400);
  });

  test('rejects a sort that does not exist', async () => {
    expect((await call(['graph', 'table'], { sort: 'VIBES' })).status).toBe(400);
  });

  test('rejects two sorts, rather than silently picking one', async () => {
    expect((await call(['graph', 'table'], { sort: 'NAME,TYPE' })).status).toBe(400);
  });

  test('accepts every sort the contract declares', async () => {
    for (const sort of ['NAME', 'TYPE', 'RELATIONSHIPS', 'DERIVATION', 'INCOMPLETENESS']) {
      expect((await call(['graph', 'table'], { sort })).status).toBe(200);
    }
  });

  test('an empty query string is no filter, not a filter matching nothing', async () => {
    const withEmpty = (await call(['graph', 'table'], { q: '' })).body as {
      bound: { eligibleCount: number };
    };
    const without = (await call(['graph', 'table'])).body as {
      bound: { eligibleCount: number };
    };

    expect(withEmpty.bound.eligibleCount).toBe(without.bound.eligibleCount);
  });
});

describe('the neighbourhood endpoint', () => {
  const focusId = graph.subjects.find((subject) => subject.type === 'ROUTE')!.id;

  test('answers for a subject that exists', async () => {
    const response = await call(['graph', 'neighbourhood', focusId]);

    expect(response.status).toBe(200);

    const body = response.body as { focusSubjectId: string; nodes: unknown[] };
    expect(body.focusSubjectId).toBe(focusId);
    expect(body.nodes.length).toBeGreaterThan(0);
  });

  test('is 404 for a subject that does not exist, not an empty neighbourhood', async () => {
    // An empty neighbourhood renders as a subject nothing connects to, which is a
    // claim about the application rather than an admission there is no such thing.
    expect((await call(['graph', 'neighbourhood', 'sub_nope'])).status).toBe(404);
  });

  test('requires a subject, rather than picking one', async () => {
    expect((await call(['graph', 'neighbourhood'])).status).toBe(404);
  });

  test('accepts a url-encoded subject id', async () => {
    const response = await call(['graph', 'neighbourhood', encodeURIComponent(focusId)]);

    expect(response.status).toBe(200);
  });

  test('rejects a depth that is not a number', async () => {
    expect((await call(['graph', 'neighbourhood', focusId], { depth: 'deep' })).status).toBe(400);
  });

  test('clamps a depth that is too large instead of failing', async () => {
    // A caller asking for too much should get a lot rather than nothing, and the
    // response states the bound it applied.
    const response = await call(['graph', 'neighbourhood', focusId], {
      depth: '99',
      nodes: '999999',
    });

    expect(response.status).toBe(200);
    expect((response.body as { bound: { limit: number } }).bound.limit).toBeLessThanOrEqual(250);
  });
});

describe('what the endpoints refuse', () => {
  test('a view that does not exist is 404', async () => {
    expect((await call(['graph', 'hairball'])).status).toBe(404);
  });

  test('graph with no view is 404', async () => {
    expect((await call(['graph'])).status).toBe(404);
  });

  test('an extra segment on a list view is 404', async () => {
    expect((await call(['graph', 'table', 'extra'])).status).toBe(404);
  });

  test('every method other than GET is 404, not 405', async () => {
    // A 405 advertises that the path takes other verbs somewhere. There is
    // nothing here for a write to reach.
    for (const method of ['POST', 'PUT', 'PATCH', 'DELETE']) {
      expect((await call(['graph', 'table'], {}, method)).status).toBe(404);
    }
  });

  test('the snapshot on the query string reaches the read context', async () => {
    // A view that dropped it would answer from the latest analysis while the
    // header above it named another commit.
    let seen: string | undefined;

    await routeBuilderOnly(request(['graph', 'table'], { snapshot: 'snp_other' }), {
      queries: {
        ...queries,
        graphTable: async (context, requested) => {
          seen = context.snapshotId;
          return projectGraphTable(index, { header, includeSourcePaths: true, ...requested });
        },
      },
    });

    expect(seen).toBe('snp_other');
  });
});
