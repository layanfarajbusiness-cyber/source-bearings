/**
 * The map view, and the links that move a reader between the catalogue and a
 * route's page.
 *
 * The map is the one view that follows edges more than one step, which is
 * exactly how a view becomes unreadable on a real application. So these tests
 * hold it to its bounds — every level capped, every cap counted, cycles drawn
 * once — and hold the links to their one job: a route link keeps the reader in
 * the view they are in, and never carries the previous page's element along.
 */
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, test } from 'vitest';
import { buildRouteIndex } from '@procli/analysis/builder-only/routes';

import { RouteMapView } from '../../../apps/web/src/features/builder-only/routes/RouteMapView';
import {
  MAP_CHILD_LIMIT,
  buildRouteMap,
} from '../../../apps/web/src/features/builder-only/routes/route-map';
import {
  parseRouteCatalogueQuery,
  routePageHref,
  selectRouteHref,
} from '../../../apps/web/src/features/builder-only/routes/query';
import { graphOf, handBuiltGraph, relationshipOf, subjectOf } from './fixtures';

describe('the map of one route', () => {
  test('draws what contains it, what reaches it and what it sets in motion', () => {
    const map = buildRouteMap(buildRouteIndex(handBuiltGraph()), 'rt_3', 2);

    expect(map).toBeDefined();
    expect(map!.containers.map((node) => node.label)).toContain('Dashboard layout');
    expect(map!.inbound.map((branch) => branch.node.subjectId)).toContain('rt_2');
    expect(map!.outbound.map((branch) => branch.node.label)).toContain('Save project');
    expect(map!.outbound.find((branch) => branch.node.label === 'Save project')?.edge).toBe(
      'triggers',
    );
  });

  test('is not drawn for a subject that is not a route', () => {
    expect(buildRouteMap(buildRouteIndex(handBuiltGraph()), 'app_web', 2)).toBeUndefined();
  });

  test('caps every level and counts what it left out', () => {
    const fanOut = Array.from({ length: 20 }, (_, position) =>
      subjectOf({ id: `svc_${position}`, type: 'SERVICE', humanName: `Service ${position}` }),
    );
    const graph = graphOf(
      [
        subjectOf({
          id: 'rt_hub',
          type: 'ROUTE',
          humanName: 'Hub',
          technicalName: '/hub',
          evidence: [
            {
              id: 'ev_hub',
              origin: 'REPOSITORY',
              label: 'Route',
              path: 'apps/web/src/app/hub/page.tsx',
              startLine: 1,
              endLine: 2,
              confidence: 'HIGH',
            },
          ],
        }),
        ...fanOut,
      ],
      fanOut.map((service, position) =>
        relationshipOf({
          id: `rel_${String(position).padStart(2, '0')}`,
          type: 'CALLS',
          sourceId: 'rt_hub',
          targetId: service.id,
        }),
      ),
    );

    const map = buildRouteMap(buildRouteIndex(graph), 'rt_hub', 3)!;

    expect(map.outbound).toHaveLength(MAP_CHILD_LIMIT);
    expect(map.hiddenOutbound).toBe(20 - MAP_CHILD_LIMIT);
    expect(map.reached).toBeGreaterThan(map.shown);
  });

  test('draws a cycle once rather than following it until the depth runs out', () => {
    const graph = graphOf(
      [
        subjectOf({ id: 'rt_a', type: 'ROUTE', humanName: 'A', technicalName: '/a' }),
        subjectOf({ id: 'svc_b', type: 'SERVICE', humanName: 'B' }),
        subjectOf({ id: 'svc_c', type: 'SERVICE', humanName: 'C' }),
      ],
      [
        relationshipOf({ id: 'r1', type: 'CALLS', sourceId: 'rt_a', targetId: 'svc_b' }),
        relationshipOf({ id: 'r2', type: 'CALLS', sourceId: 'svc_b', targetId: 'svc_c' }),
        relationshipOf({ id: 'r3', type: 'CALLS', sourceId: 'svc_c', targetId: 'svc_b' }),
      ],
    );

    const map = buildRouteMap(buildRouteIndex(graph), 'rt_a', 3)!;
    const labels: string[] = [];
    const walk = (branches: typeof map.outbound): void => {
      for (const branch of branches) {
        labels.push(branch.node.label);
        walk(branch.children);
      }
    };
    walk(map.outbound);

    expect(labels).toEqual(['B', 'C']);
  });

  test('shows what the source reached for where nothing resolves it', () => {
    const map = buildRouteMap(buildRouteIndex(handBuiltGraph()), 'rt_5', 1)!;
    const unresolved = map.outbound.find((branch) => branch.node.unresolved);

    expect(unresolved?.node.label).toBe('./wherever');
    expect(unresolved?.node.subjectId).toBeUndefined();
  });

  test('renders its bounds, its legend and a way to recentre on a neighbour', () => {
    const map = buildRouteMap(buildRouteIndex(handBuiltGraph()), 'rt_3', 2)!;
    const html = renderToStaticMarkup(
      RouteMapView({
        map,
        ancestors: ['Web'],
        routeLabel: '/dashboard/projects/[projectId]',
        basePath: '/routes',
        parameters: { route: 'rt_3', view: 'map' },
      }),
    );

    expect(html).toContain('Where this route sits');
    expect(html).toContain('Reached from');
    expect(html).toContain(`Showing ${map.shown} of ${map.reached} subjects reached`);
    for (const word of ['Proven', 'Resolved', 'Inferred', 'Unknown', 'Broken']) {
      expect(html).toContain(word);
    }
    // The route that leads here is a link that keeps the reader on the map.
    expect(html).toMatch(/href="\/routes\?route=rt_2&amp;view=map"/);
  });
});

describe('moving between the catalogue and a page', () => {
  test('a route with no catalogue view named opens its page', () => {
    expect(parseRouteCatalogueQuery({ route: 'rt_1' }).pageOpen).toBe(true);
    expect(parseRouteCatalogueQuery({ route: 'rt_1', view: 'xray' }).pageOpen).toBe(true);
    expect(parseRouteCatalogueQuery({ route: 'rt_1', view: 'table' }).pageOpen).toBe(false);
    expect(parseRouteCatalogueQuery({ view: 'map' }).pageOpen).toBe(false);
  });

  test('reads the old local-context link as the map', () => {
    const parsed = parseRouteCatalogueQuery({ route: 'rt_1', view: 'context' });

    expect(parsed.view).toBe('map');
    expect(parsed.pageOpen).toBe(false);
  });

  test('keeps the map depth within its bounds', () => {
    expect(parseRouteCatalogueQuery({ depth: '3' }).mapDepth).toBe(3);
    expect(parseRouteCatalogueQuery({ depth: '40' }).mapDepth).toBe(2);
    expect(parseRouteCatalogueQuery({}).mapDepth).toBe(2);
  });

  test('selecting a route keeps the view and drops the previous page’s element', () => {
    const href = selectRouteHref(
      '/routes',
      { route: 'rt_1', view: 'table', q: 'projects', node: 'n_1', evidence: 'ev_1' },
      'rt_2',
      'table',
    );

    expect(href).toContain('route=rt_2');
    expect(href).toContain('view=table');
    expect(href).toContain('q=projects');
    expect(href).not.toContain('node=');
    expect(href).not.toContain('evidence=');
  });

  test('opens a route’s page or its x-ray from anywhere in the catalogue', () => {
    expect(routePageHref('/routes', { view: 'map', route: 'rt_1' }, 'rt_1')).toBe(
      '/routes?route=rt_1',
    );
    expect(routePageHref('/routes', { view: 'map' }, 'rt_1', 'xray')).toBe(
      '/routes?route=rt_1&view=xray',
    );
  });
});
