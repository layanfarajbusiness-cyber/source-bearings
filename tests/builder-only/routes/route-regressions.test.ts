/**
 * The bugs review found, each pinned so it cannot come back.
 *
 * Every case here passed the feature tests and was wrong anyway, which is the
 * useful thing about them: they are the shapes that look right from inside the
 * code and only fail against a real file tree. A layout beside its page, a
 * folder called `app` inside the router, a filter that clears everything
 * except the one narrowing the results most.
 */
import { describe, expect, test } from 'vitest';

import {
  buildRouteIndex,
  filterRoutes,
  parseRouteSource,
  publicUrlOf,
  selectRouteTable,
} from '../../../packages/analysis/src/builder-only/routes';
import {
  clearFiltersHref,
  parseRouteCatalogueQuery,
  toggleBranchHref,
  toggleSingleValueHref,
} from '../../../apps/web/src/features/builder-only/routes/query';
import { projectRelationships } from '../../../packages/domain/src/system-model';

import { appRouterGraph, coverageOf, graphOf, relationshipOf, subjectOf } from './fixtures';

const index = buildRouteIndex(appRouterGraph());

describe('layout inheritance', () => {
  test('inherits the layout sitting in the route’s own folder', () => {
    // `apps/admin/src/app/layout.tsx` is beside `page.tsx`. It is the closest
    // boundary around that page and the one a reader is looking for.
    expect(index.bySubjectId.get('rt_admin_home')?.inheritedLayoutIds).toEqual([
      'rt_admin_layout',
    ]);

    expect(index.bySubjectId.get('rt_web_home')?.inheritedLayoutIds).toEqual([
      'rt_web_root_layout',
      'rt_web_marketing_layout',
    ]);
  });

  test('never has a layout inherit itself', () => {
    for (const route of index.routes) {
      expect(route.inheritedLayoutIds).not.toContain(route.subjectId);
    }
  });

  test('inherits nothing from a sibling branch', () => {
    expect(index.bySubjectId.get('rt_web_project')?.inheritedLayoutIds).not.toContain(
      'rt_web_marketing_layout',
    );
  });
});

describe('where the routing tree starts', () => {
  test('reads a folder called app inside the router as a URL segment', () => {
    const source = parseRouteSource('apps/web/src/app/app/page.tsx');

    expect(publicUrlOf(source)).toBe('/app');
  });

  test('reads a folder called pages inside the router as a URL segment', () => {
    const source = parseRouteSource('apps/web/src/app/pages/page.tsx');

    expect(publicUrlOf(source)).toBe('/pages');
    expect(source.routerConvention).toBe('APP');
  });

  test('does not claim to recognise a Pages Router file it cannot read', () => {
    // `pages/about.tsx` names its segment in the filename rather than by
    // convention. Procli does not read that, and saying the convention was
    // recognised would be a claim it cannot support.
    expect(parseRouteSource('apps/web/src/pages/about.tsx').recognised).toBe(false);
  });
});

describe('the router root is the router, not a folder that shares its name', () => {
  test('is not a package directory above the real router', () => {
    expect(publicUrlOf(parseRouteSource('apps/app/src/app/page.tsx'))).toBe('/');
    expect(publicUrlOf(parseRouteSource('apps/app/src/app/pricing/page.tsx'))).toBe('/pricing');
  });

  test('is not a route segment beneath the real router', () => {
    expect(publicUrlOf(parseRouteSource('apps/web/src/app/app/page.tsx'))).toBe('/app');
  });

  test('handles a router at the top of the repository', () => {
    expect(publicUrlOf(parseRouteSource('app/page.tsx'))).toBe('/');
    expect(publicUrlOf(parseRouteSource('app/app/page.tsx'))).toBe('/app');
  });

  test('handles a monorepo with no src directory', () => {
    // `apps/web/app/...` is as common as the `src` layout.
    expect(publicUrlOf(parseRouteSource('apps/web/app/page.tsx'))).toBe('/');
    expect(publicUrlOf(parseRouteSource('apps/web/app/pricing/page.tsx'))).toBe('/pricing');
  });

  test('never puts two different files at the same address', () => {
    // The point of preferring the first `app`: `X/app/app/page.tsx` is
    // ambiguous — a package called `app` holding a router, or a router holding
    // a segment called `app` — and whichever reading is right, two files must
    // not resolve to one URL. A collision reads as a duplicate in the
    // application rather than as a limit of the reading.
    // One package at a time: two applications may both answer at `/`, and
    // that is not a collision. Two files inside one router is.
    for (const router of [
      'apps/app/app',
      'examples/app/app',
      'whatever/app/app',
      'apps/web/app',
      'apps/web/src/app',
      'app',
    ]) {
      const urls = [
        `${router}/page.tsx`,
        `${router}/app/page.tsx`,
        `${router}/app/nested/page.tsx`,
      ].map((path) => publicUrlOf(parseRouteSource(path)));

      expect(new Set(urls).size, `${router}: ${urls.join(', ')}`).toBe(urls.length);
    }
  });
});

describe('the structural counts open something', () => {
  test('route groups, parallel slots and intercepting routes each filter', () => {
    for (const [structure, expected] of [
      ['ROUTE_GROUP', 11],
      ['PARALLEL', 1],
      ['INTERCEPTING', 1],
    ] as const) {
      const matched = filterRoutes(index, { filters: { structures: [structure] } });

      expect(matched.length, structure).toBe(expected);
      expect(matched.length).toBeLessThan(index.routes.length);
    }
  });

  test('the URL carries the structural filter through', () => {
    expect(
      parseRouteCatalogueQuery({ structure: 'INTERCEPTING' }).request.filters?.structures,
    ).toEqual(['INTERCEPTING']);

    expect(parseRouteCatalogueQuery({ structure: 'NOT_A_STRUCTURE' }).request.filters?.structures)
      .toEqual([]);
  });
});

describe('filters say what they are doing', () => {
  test('clearing every filter clears the application too', () => {
    const href = clearFiltersHref('/routes', { app: 'app_web', view: 'table' });

    expect(href).not.toContain('app=');
    expect(href).toContain('view=table');
  });

  test('a two-valued reading holds one value, not both', () => {
    // Clicking the opposite option replaces the first rather than stacking
    // behind it, where the parser would keep one and the screen would draw two.
    const first = toggleSingleValueHref('/routes', {}, 'auth', 'REQUIRED');
    const second = toggleSingleValueHref('/routes', { auth: 'REQUIRED' }, 'auth', 'NOT_ESTABLISHED');

    expect(first).toContain('auth=REQUIRED');
    expect(second).toContain('auth=NOT_ESTABLISHED');
    expect(second).not.toContain('auth=REQUIRED');

    expect(toggleSingleValueHref('/routes', { auth: 'REQUIRED' }, 'auth', 'REQUIRED')).not.toContain(
      'auth=',
    );
  });

  test('an application filter appears in the summary it can be cleared from', () => {
    const parsed = parseRouteCatalogueQuery({ app: 'app_web' });

    expect(parsed.activeFilters.map((filter) => filter.parameter)).toContain('app');
  });
});

describe('expansion stays honest at the cap', () => {
  test('expanding a level opens the next one down, not everything below it', async () => {
    const { buildRouteIndex: build, expandOneLevel } = await import(
      '../../../packages/analysis/src/builder-only/routes'
    );
    const tree = build(appRouterGraph());

    const first = expandOneLevel(tree, {});
    expect(first).toEqual(['app_admin', 'app_web']);

    const second = expandOneLevel(tree, { expandedGroupIds: first });
    expect(second).toContain('app_web/(marketing)');
    expect(second).not.toContain('app_web/(marketing)/pricing');
  });

  test('at the cap it opens nothing rather than closing what is open', async () => {
    const { buildRouteIndex: build, expandOneLevel } = await import(
      '../../../packages/analysis/src/builder-only/routes'
    );
    const tree = build(appRouterGraph());

    const saturated = Array.from({ length: 120 }, (_value, position) => `open-${position}`);
    const next = expandOneLevel(tree, { expandedGroupIds: saturated });

    // Evicting the oldest would drop the ancestors a new level hangs from,
    // closing the branch it lives in — the action would shrink the tree while
    // claiming to expand it. A reader who wants everything has one token for it.
    expect(next).toEqual(saturated);
  });

  test('the branch a reader just opened is always the one that arrives', () => {
    const open = Array.from({ length: 120 }, (_value, index) => `zzz-${index}`);
    const href = toggleBranchHref('/routes', { open }, 'aaa-new');

    expect(href).toContain('open=aaa-new');
  });

  test('closing a branch closes that branch', () => {
    const href = toggleBranchHref('/routes', { open: ['a', 'b'] }, 'a');

    expect(href).toContain('open=b');
    expect(href).not.toContain('open=a&');
  });
});

describe('an observer never receives a path through a relationship', () => {
  test('relationship detail goes through the same allow-list a subject’s does', () => {
    const [projected] = projectRelationships(
      [
        {
          id: 'rel_1',
          sourceSubjectId: 'sub_a',
          targetSubjectId: 'sub_b',
          relationshipType: 'REDIRECTS',
          origin: 'REPOSITORY',
          confidence: 'HIGH',
          evidence: [],
          direction: 'DIRECTED',
          runtimeObserved: false,
          inferred: false,
          limitationCodes: [],
          detail: { navigationKind: 'REDIRECT', sourcePath: 'apps/web/src/app/secret/page.tsx' },
        },
      ],
      new Set(['sub_a', 'sub_b']),
      'OBSERVER',
    );

    expect(projected?.detail?.sourcePath).toBeUndefined();
    // The safe half survives: an observer may know a page sends them elsewhere.
    expect(projected?.detail?.navigationKind).toBe('REDIRECT');
  });
});

describe('the repository framework label', () => {
  test('names the convention when every application matched one', async () => {
    const { RepositoryContext } = await import(
      '../../../apps/web/src/features/builder-only/routes/RepositoryContext'
    );
    const { renderToStaticMarkup } = await import('react-dom/server');

    const html = renderToStaticMarkup(
      RepositoryContext({
        context: undefined,
        applications: index.applications,
        refreshHref: '/routes',
      }),
    );

    expect(html).toContain('Next.js App Router');
    expect(html).not.toContain('not established for every application');
  });

  test('does not report a mixed repository as uniform', async () => {
    const { RepositoryContext } = await import(
      '../../../apps/web/src/features/builder-only/routes/RepositoryContext'
    );
    const { renderToStaticMarkup } = await import('react-dom/server');

    const html = renderToStaticMarkup(
      RepositoryContext({
        context: undefined,
        applications: [
          { name: 'Web', framework: 'Next.js App Router', routeCount: 4 },
          { name: 'Legacy', routeCount: 2 },
        ],
        refreshHref: '/routes',
      }),
    );

    expect(html).toContain('not established for every application');
  });
});

describe('an application with no readable structure says so', () => {
  test('routes read without a recognised file tree keep their paths', () => {
    // No evidence path at all: the route is real, its structure is not read.
    const graph = graphOf(
      [
        subjectOf({ id: 'app_1', type: 'APPLICATION', humanName: 'Web' }),
        subjectOf({
          id: 'rt_1',
          type: 'ROUTE',
          humanName: 'Pricing',
          technicalName: '/pricing',
        }),
      ],
      [relationshipOf({ id: 'rel_1', type: 'CONTAINS', sourceId: 'app_1', targetId: 'rt_1' })],
      coverageOf('AVAILABLE'),
    );

    const unread = buildRouteIndex(graph);
    const route = unread.bySubjectId.get('rt_1')!;

    expect(route.source.recognised).toBe(false);
    expect(route.urlPath).toBeUndefined();
    expect(route.path).toBe('/pricing');
    // And it still appears, because the route itself was read.
    expect(selectRouteTable(unread, {}).rows).toHaveLength(1);
  });
});
