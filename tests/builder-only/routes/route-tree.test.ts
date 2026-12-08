/**
 * The hierarchy as the application actually declares it.
 *
 * Phase one's grouping sorted a flat list into buckets. Everything asserted
 * here is about the difference between that and a structure: a route group
 * that exists in the source and not in any URL, a layout that frames
 * everything beneath it, a dynamic segment written the way the repository
 * writes it, and a branch that says whether its children are on screen.
 *
 * Two of these tests are about what the tree must *not* say. A route group
 * inside a URL would send a reader to an address that does not exist, and a
 * collapsed branch that reads as childless would tell them a part of their
 * application is empty.
 */
import { describe, expect, test } from 'vitest';

import {
  buildRouteIndex,
  expandOneLevel,
  selectRouteTree,
} from '../../../packages/analysis/src/builder-only/routes';
import type { RouteTreeRow } from '../../../packages/analysis/src/builder-only/routes';

import { appRouterGraph, reorderedGraph, syntheticRouteGraph } from './fixtures';

const index = buildRouteIndex(appRouterGraph());

function rowsFor(options: Parameters<typeof selectRouteTree>[1] = {}): RouteTreeRow[] {
  return [...selectRouteTree(index, { limit: 500, ...options }).rows];
}

function everyRow(): RouteTreeRow[] {
  return rowsFor({ expandedGroupIds: ['*'] });
}

function rowById(id: string): RouteTreeRow {
  const row = everyRow().find((candidate) => candidate.id === id);
  if (!row) throw new Error(`no row ${id}; rows are ${everyRow().map((r) => r.id).join(', ')}`);
  return row;
}

describe('the route tree', () => {
  test('opens as one row per application and nothing beneath', () => {
    const view = selectRouteTree(index, {});

    expect(view.rows.map((row) => row.kind)).toEqual(['APPLICATION', 'APPLICATION']);
    expect(view.rows.map((row) => row.label)).toEqual(['Admin', 'Web']);
    // The count beneath a collapsed branch is real; the rows under it are not
    // drawn. Both halves matter.
    expect(view.rows[1]?.routeCount).toBe(16);
    expect(view.rows[1]?.childrenLoaded).toBe(false);
  });

  test('never merges two applications into one tree', () => {
    const web = everyRow().filter((row) => row.ancestorLabels[0] === 'Web');
    const admin = everyRow().filter((row) => row.ancestorLabels[0] === 'Admin');

    // Both applications have a route at `/`. They stay in separate branches.
    expect(web.some((row) => row.subjectId === 'rt_web_home')).toBe(true);
    expect(admin.some((row) => row.subjectId === 'rt_admin_home')).toBe(true);
    expect(admin.some((row) => row.subjectId === 'rt_web_home')).toBe(false);
  });

  test('shows route groups in the tree and keeps them out of every URL', () => {
    const group = everyRow().find((row) => row.label === '(marketing)');

    expect(group?.kind).toBe('ROUTE_GROUP');
    expect(group?.inUrl).toBe(false);

    const pricing = rowById('rt_web_pricing');
    expect(pricing.urlPath).toBe('/pricing');
    expect(pricing.ancestorLabels).toContain('(marketing)');

    for (const row of everyRow()) {
      expect(row.urlPath ?? '').not.toContain('(marketing)');
      expect(row.urlPath ?? '').not.toContain('(dashboard)');
    }
  });

  test('marks a parallel slot as a slot, and keeps it out of the URL too', () => {
    const slot = everyRow().find((row) => row.label === '@modal');

    expect(slot?.kind).toBe('PARALLEL_SLOT');
    expect(slot?.inUrl).toBe(false);
    expect(rowById('rt_web_project_modal').urlPath).toBe('/projects/[projectId]');
  });

  test('keeps dynamic segments in the form the repository writes them', () => {
    expect(rowById('rt_web_project').urlPath).toBe('/projects/[projectId]');
    expect(rowById('rt_web_docs').urlPath).toBe('/docs/[[...slug]]');
    expect(rowById('rt_web_files').urlPath).toBe('/files/[...path]');

    expect(rowById('rt_web_docs').segmentKind).toBe('OPTIONAL');
    expect(rowById('rt_web_files').segmentKind).toBe('CATCH_ALL');
    expect(rowById('rt_web_project').segmentKind).toBe('DYNAMIC');
  });

  test('reports the layout every route beneath a branch inherits', () => {
    const group = everyRow().find((row) => row.label === '(dashboard)');
    expect(group?.layoutIds).toEqual(['rt_web_dashboard_layout']);

    const project = index.bySubjectId.get('rt_web_project');
    // Outermost first: the application shell, then the group's own layout.
    expect(project?.inheritedLayoutIds).toEqual([
      'rt_web_root_layout',
      'rt_web_dashboard_layout',
    ]);
    // A layout in the sibling group frames nothing here.
    expect(project?.inheritedLayoutIds).not.toContain('rt_web_marketing_layout');
  });

  test('tells a branch with no children from a branch whose children are not drawn', () => {
    const collapsed = selectRouteTree(index, {}).rows[1]!;
    expect(collapsed.childrenLoaded).toBe(false);
    expect(collapsed.childCount).toBeGreaterThan(0);

    const expanded = rowsFor({ expandedGroupIds: ['app_web'] }).find(
      (row) => row.id === 'app_web',
    );
    expect(expanded?.childrenLoaded).toBe(true);

    // A route is a leaf: its children are loaded because it has none to load.
    expect(rowById('rt_web_pricing').childrenLoaded).toBe(true);
  });

  test('opens the ancestors of a revealed route without opening the rest', () => {
    const view = selectRouteTree(index, { revealSubjectId: 'rt_web_project', limit: 500 });

    expect(view.rows.some((row) => row.subjectId === 'rt_web_project')).toBe(true);
    expect(view.rows.find((row) => row.subjectId === 'rt_web_project')?.selected).toBe(true);
    // The marketing branch was not on the way, so it stays shut.
    expect(view.rows.some((row) => row.subjectId === 'rt_web_pricing')).toBe(false);
  });

  test('expands exactly one level at a time, and stays bounded', () => {
    const first = expandOneLevel(index, {});
    expect(first).toEqual(['app_admin', 'app_web']);

    const second = expandOneLevel(index, { expandedGroupIds: first });
    expect(second).toContain('app_web/(marketing)');
    // One level, not all of them: the group's own children stay closed.
    expect(second).not.toContain('app_web/(marketing)/pricing');
    expect(second.length).toBeLessThanOrEqual(120);
  });

  test('windows the rows without losing the total', () => {
    const all = selectRouteTree(index, { expandedGroupIds: ['*'], limit: 500 });
    const window = selectRouteTree(index, { expandedGroupIds: ['*'], limit: 5, offset: 2 });

    expect(window.rows).toHaveLength(5);
    expect(window.totalRows).toBe(all.totalRows);
    expect(window.truncated).toBe(true);
    expect(window.rows).toEqual(all.rows.slice(2, 7));
  });

  test('filters narrow the tree without breaking its shape', () => {
    const view = selectRouteTree(index, {
      expandedGroupIds: ['*'],
      filters: { kinds: ['API'] },
      limit: 500,
    });

    expect(view.matchedRoutes).toBe(1);
    expect(view.rows.filter((row) => row.kind === 'ROUTE')).toHaveLength(1);
    expect(view.rows.some((row) => row.label === 'Web')).toBe(true);
  });

  test('produces the same tree from a graph in a different order', () => {
    const shuffled = buildRouteIndex(reorderedGraph(appRouterGraph()));

    expect(JSON.stringify(selectRouteTree(shuffled, { expandedGroupIds: ['*'], limit: 500 }))).toBe(
      JSON.stringify(selectRouteTree(index, { expandedGroupIds: ['*'], limit: 500 })),
    );
  });

  test('stays bounded on a 2,000-route repository', () => {
    const large = buildRouteIndex(syntheticRouteGraph(2000));

    const collapsed = selectRouteTree(large, {});
    expect(collapsed.rows.length).toBeLessThanOrEqual(60);

    const started = Date.now();
    const opened = selectRouteTree(large, { expandedGroupIds: ['*'], limit: 60 });
    const elapsed = Date.now() - started;

    expect(opened.rows).toHaveLength(60);
    expect(opened.matchedRoutes).toBe(2000);
    // The total counts every row the expansion would show; the rows retained
    // are the window. The gap between them is the property under test.
    expect(opened.totalRows).toBeGreaterThan(2000);
    expect(elapsed).toBeLessThan(2000);
  });
});
