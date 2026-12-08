/**
 * The focused route projection, and why it is capped rather than complete.
 *
 * Selecting a route in a 2,000-route application must not hand the reader the
 * application's graph. The design fixes the default scope — the route, its
 * containing layouts, immediate inbound paths, immediate actions and immediate
 * downstream — and this test holds that scope to a number, because "immediate"
 * is not a bound: a route that fifteen hundred other routes link to has an
 * immediate inbound band that is still fifteen hundred nodes.
 *
 * So each band is capped and a capped band says so. A silently truncated band
 * is worse than a large one: the reader would believe they had seen all of it.
 */
import { describe, expect, test } from 'vitest';

import {
  DEFAULT_FOCUS_BAND_LIMIT,
  buildRouteIndex,
  projectFocusedRoute,
} from '@procli/analysis/builder-only/routes';

import { graphOf, handBuiltGraph, relationshipOf, subjectOf } from './fixtures';

describe('a focused route is a bounded neighbourhood', () => {
  const index = buildRouteIndex(handBuiltGraph());

  test('names the route, its layout, its inbound path and its action', () => {
    const focus = projectFocusedRoute(index, 'rt_3');

    expect(focus?.route.path).toBe('/dashboard/projects/[projectId]');

    const bands = new Map(focus!.bands.map((band) => [band.key, band]));
    expect(bands.get('LAYOUTS')!.items.map((item) => item.label)).toContain('Dashboard layout');
    expect(bands.get('INBOUND')!.items.map((item) => item.subjectId)).toContain('rt_2');
    expect(bands.get('ACTIONS')!.items.map((item) => item.subjectId)).toContain('act_save');
  });

  test('carries an unresolved reference through as unresolved, not as absent', () => {
    const focus = projectFocusedRoute(index, 'rt_5');
    const downstream = focus!.bands.find((band) => band.key === 'DOWNSTREAM')!;

    expect(downstream.items.some((item) => item.unresolvedTarget === './wherever')).toBe(true);
    expect(downstream.items.every((item) => item.derivation !== undefined)).toBe(true);
  });

  test('returns nothing for a subject that is not a route', () => {
    expect(projectFocusedRoute(index, 'app_web')).toBeUndefined();
    expect(projectFocusedRoute(index, 'no_such_subject')).toBeUndefined();
  });
});

describe('a hub route does not open as its whole neighbourhood', () => {
  /** One route that 1,500 others link to and that reaches 1,500 more. */
  function hubGraph() {
    const subjects = [
      subjectOf({ id: 'app', type: 'APPLICATION', humanName: 'App' }),
      subjectOf({ id: 'hub', type: 'ROUTE', humanName: 'Hub', technicalName: '/hub' }),
    ];
    const relationships = [
      relationshipOf({ id: 'rel_app', type: 'CONTAINS', sourceId: 'app', targetId: 'hub' }),
    ];

    for (let position = 0; position < 1_500; position += 1) {
      subjects.push(
        subjectOf({
          id: `in_${position}`,
          type: 'ROUTE',
          humanName: `In ${position}`,
          technicalName: `/in-${position}`,
        }),
        subjectOf({ id: `out_${position}`, type: 'SERVICE', humanName: `Service ${position}` }),
      );
      relationships.push(
        relationshipOf({
          id: `rel_in_${position}`,
          type: 'NAVIGATES',
          sourceId: `in_${position}`,
          targetId: 'hub',
        }),
        relationshipOf({
          id: `rel_out_${position}`,
          type: 'READS',
          sourceId: 'hub',
          targetId: `out_${position}`,
        }),
      );
    }

    return graphOf(subjects, relationships);
  }

  const focus = projectFocusedRoute(buildRouteIndex(hubGraph()), 'hub');

  test('caps every band at the declared limit', () => {
    for (const band of focus!.bands) {
      expect(band.items.length).toBeLessThanOrEqual(DEFAULT_FOCUS_BAND_LIMIT);
    }
  });

  test('says which bands were truncated, and how many it did not show', () => {
    const inbound = focus!.bands.find((band) => band.key === 'INBOUND')!;

    expect(inbound.truncated).toBe(true);
    expect(inbound.total).toBe(1_500);
    expect(inbound.items.length).toBe(DEFAULT_FOCUS_BAND_LIMIT);
  });

  test('the whole projection stays smaller than the graph by orders of magnitude', () => {
    expect(focus!.nodeCount).toBeLessThanOrEqual(DEFAULT_FOCUS_BAND_LIMIT * 4 + 1);
  });

  test('is deterministic across repeated projection', () => {
    const index = buildRouteIndex(hubGraph());

    expect(JSON.stringify(projectFocusedRoute(index, 'hub'))).toBe(
      JSON.stringify(projectFocusedRoute(index, 'hub')),
    );
  });
});
