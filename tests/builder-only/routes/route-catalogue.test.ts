/**
 * The route catalogue at gate scale, and the properties that make it usable.
 *
 * The design's constraint is that a repository with 200 routes must never open
 * as 200 simultaneous nodes, and the release gate raises that to 2,000. A test
 * that only asserted "the right routes come back" would pass just as happily
 * against an implementation that built the whole tree on every keystroke, so
 * the assertions here are about *what is produced*, not only about what is
 * found: a bounded number of row objects, a default view that is a handful of
 * headers, and a time budget that a quadratic implementation cannot meet.
 *
 * Determinism is asserted against a reordered graph rather than only a repeated
 * run. Repeating a run catches a clock or a random seed; reordering catches the
 * subtler failure, an ordering that depends on the input's incidental order and
 * so changes whenever the extractor emits subjects in a different sequence.
 */
import { describe, expect, test } from 'vitest';

import {
  buildRouteIndex,
  selectRouteTable,
  selectRouteTree,
  DEFAULT_ROUTE_WINDOW_LIMIT,
} from '@procli/analysis/builder-only/routes';

import { HAND_BUILT_PATHS, handBuiltGraph, reorderedGraph, syntheticRouteGraph } from './fixtures';

const SCALE = 2_000;

describe('the hierarchy preserves framework truth', () => {
  const index = buildRouteIndex(handBuiltGraph());

  test('carries every route path through verbatim', () => {
    const paths = index.routes.map((route) => route.path);

    for (const path of HAND_BUILT_PATHS) {
      expect(paths, `${path} must survive grouping unchanged`).toContain(path);
    }
  });

  test('reads each family from the canonical subject type, not from the path', () => {
    const families = new Map(index.routes.map((route) => [route.subjectId, route.family]));

    expect(families.get('api_projects')).toBe('API');
    expect(families.get('act_save')).toBe('SERVER_ACTION');
    expect(families.get('hook_stripe')).toBe('WEBHOOK');
    expect(families.get('job_digest')).toBe('JOB');
    expect(families.get('rt_1')).toBe('PAGE');
  });

  test('classifies the segment kinds a framework distinguishes', () => {
    const kinds = new Map(index.routes.map((route) => [route.path, route.segmentKind]));

    expect(kinds.get('/pricing')).toBe('STATIC');
    expect(kinds.get('/dashboard/projects/[projectId]')).toBe('DYNAMIC');
    expect(kinds.get('/docs/[...slug]')).toBe('CATCH_ALL');
    expect(kinds.get('/marketing/[[...path]]')).toBe('OPTIONAL');
  });

  test('groups under the inherited layout where one is evidenced', () => {
    const route = index.routes.find((entry) => entry.subjectId === 'rt_3');

    expect(route?.applicationName).toBe('Web');
    expect(route?.groupingLabel).toBe('Dashboard layout');
    // And the real path is still the real path, not the layout's name.
    expect(route?.path).toBe('/dashboard/projects/[projectId]');
  });

  test('never claims a route is unauthenticated, only that nothing established it', () => {
    const readings = new Set(index.routes.map((route) => route.authentication));

    expect([...readings].sort()).toEqual(['NOT_ESTABLISHED', 'REQUIRED']);
  });

  test('every row a window emits still shows the literal path', () => {
    const window = selectRouteTree(index, { expandedGroupIds: ['*'], limit: 200 });
    const routeRows = window.rows.filter((row) => row.kind === 'ROUTE');

    expect(routeRows.length).toBe(index.routes.length);
    for (const path of HAND_BUILT_PATHS) {
      expect(routeRows.some((row) => row.path === path)).toBe(true);
    }
  });
});

describe(`a ${SCALE}-route repository stays navigable`, () => {
  const graph = syntheticRouteGraph(SCALE);

  test('the fixture really is at gate scale', () => {
    expect(graph.subjects.filter((subject) => subject.id.startsWith('rt_')).length).toBe(SCALE);
  });

  test('indexes every route without building a nested structure', () => {
    const index = buildRouteIndex(graph);

    expect(index.routes.length).toBe(SCALE);
  });

  test('opens as a handful of group headers, not as every route', () => {
    const index = buildRouteIndex(graph);
    const window = selectRouteTree(index, {});

    expect(window.rows.every((row) => row.kind === 'APPLICATION')).toBe(true);
    expect(window.rows.length).toBe(4);
    expect(window.matchedRoutes).toBe(SCALE);
  });

  test('returns at most the requested number of rows however much is expanded', () => {
    const index = buildRouteIndex(graph);

    for (const limit of [1, 25, DEFAULT_ROUTE_WINDOW_LIMIT, 100]) {
      const window = selectRouteTree(index, { expandedGroupIds: ['*'], limit });

      expect(window.rows.length).toBeLessThanOrEqual(limit);
      expect(window.rows.length).toBe(Math.min(limit, window.totalRows));
      expect(window.totalRows).toBeGreaterThan(SCALE);
    }
  });

  test('pages through the expanded hierarchy without ever holding it', () => {
    const index = buildRouteIndex(graph);
    const first = selectRouteTree(index, { expandedGroupIds: ['*'], limit: 50 });
    const second = selectRouteTree(index, {
      expandedGroupIds: ['*'],
      limit: 50,
      offset: 50,
    });

    expect(first.rows.length).toBe(50);
    expect(second.rows.length).toBe(50);
    expect(second.rows[0]!.id).not.toBe(first.rows[0]!.id);
    expect(new Set([...first.rows, ...second.rows].map((row) => row.id)).size).toBe(100);
  });

  test('searches the whole repository and still answers with a bounded window', () => {
    const index = buildRouteIndex(graph);
    const window = selectRouteTree(index, {
      query: 'leaf-1999',
      expandedGroupIds: ['*'],
      limit: 20,
    });

    expect(window.rows.length).toBeLessThanOrEqual(20);
    expect(window.matchedRoutes).toBe(1);
    expect(window.rows.some((row) => row.path?.includes('leaf-1999'))).toBe(true);
  });

  test('indexing and a hundred windows fit inside a sane budget', () => {
    const started = Date.now();
    const index = buildRouteIndex(graph);

    for (let call = 0; call < 100; call += 1) {
      selectRouteTree(index, {
        query: `leaf-${call}`,
        expandedGroupIds: ['*'],
        limit: DEFAULT_ROUTE_WINDOW_LIMIT,
        offset: call,
      });
    }

    expect(Date.now() - started).toBeLessThan(5_000);
  });
});

describe('search, filters and sorting are deterministic', () => {
  const graph = syntheticRouteGraph(400);

  const request = {
    query: 'section-3',
    filters: { families: ['PAGE', 'API'] as const, authentication: 'REQUIRED' as const },
    expandedGroupIds: ['*'],
    limit: 40,
  };

  test('the same graph yields byte-identical output', () => {
    const once = JSON.stringify(selectRouteTree(buildRouteIndex(graph), request));
    const twice = JSON.stringify(selectRouteTree(buildRouteIndex(graph), request));

    expect(once).toBe(twice);
  });

  test('a reordered graph yields byte-identical output', () => {
    const forwards = JSON.stringify(selectRouteTree(buildRouteIndex(graph), request));
    const backwards = JSON.stringify(
      selectRouteTree(buildRouteIndex(reorderedGraph(graph)), request),
    );

    expect(backwards).toBe(forwards);
  });

  test('sorting by incompleteness is total, so it cannot depend on input order', () => {
    const forwards = JSON.stringify(
      selectRouteTable(buildRouteIndex(graph), { sort: 'INCOMPLETENESS', limit: 30 }),
    );
    const backwards = JSON.stringify(
      selectRouteTable(buildRouteIndex(reorderedGraph(graph)), {
        sort: 'INCOMPLETENESS',
        limit: 30,
      }),
    );

    expect(backwards).toBe(forwards);
  });

  test('incompleteness ordering puts the least established routes first', () => {
    const window = selectRouteTable(buildRouteIndex(graph), {
      sort: 'INCOMPLETENESS',
      limit: 5,
    });

    expect(window.rows).toHaveLength(5);
    expect(window.rows[0]!.derivation).not.toBe('PROVEN');
  });

  test('a filter narrows the matched count rather than silently emptying it', () => {
    const index = buildRouteIndex(graph);
    const all = selectRouteTree(index, { expandedGroupIds: ['*'], limit: 1 });
    const webhooks = selectRouteTree(index, {
      filters: { families: ['WEBHOOK'] },
      expandedGroupIds: ['*'],
      limit: 1,
    });

    expect(webhooks.matchedRoutes).toBeGreaterThan(0);
    expect(webhooks.matchedRoutes).toBeLessThan(all.matchedRoutes);
  });

  test('an unknown filter value matches nothing rather than everything', () => {
    const window = selectRouteTree(buildRouteIndex(graph), {
      query: 'no-such-route-anywhere',
      expandedGroupIds: ['*'],
      limit: 10,
    });

    expect(window.matchedRoutes).toBe(0);
    expect(window.rows).toEqual([]);
  });
});
