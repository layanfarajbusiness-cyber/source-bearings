/**
 * The route workspace: three regions that stay where they are.
 *
 * The spec's layout is worth testing structurally because its value is that it
 * does not move. A builder learns one arrangement — hierarchy on the left, the
 * page in the middle, detail on the right — and every route they open after
 * that is read with the same eyes. The side regions belong to other
 * workstreams, so they arrive here as slots; what this workstream owns is that
 * the three regions exist, collapse, and leave the replica dominant.
 */
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, test } from 'vitest';

import {
  PageReplica,
  PageViewModeSwitch,
  RouteWorkspace,
  PAGE_VIEW_MODES,
  XRAY_OVERLAYS,
} from '../../../apps/web/src/features/builder-only/page-view';
import { projectsRouteModel } from './fixtures';

const workspace = renderToStaticMarkup(
  RouteWorkspace({
    routeLabel: '/projects',
    hierarchy: 'hierarchy slot',
    inspector: 'inspector slot',
    children: 'centre slot',
  }),
);

describe('the three-region workspace', () => {
  test('draws all three regions, in the order the spec fixes', () => {
    const order = ['Route hierarchy', 'Page replica', 'Inspector'].map((label) =>
      workspace.indexOf(`aria-label="${label}"`),
    );
    expect(order.every((index) => index >= 0)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
  });

  test('fills the side regions from slots it does not build', () => {
    expect(workspace).toContain('hierarchy slot');
    expect(workspace).toContain('inspector slot');
    expect(workspace).toContain('centre slot');
  });

  test('renders without either side region, because both can be absent', () => {
    const bare = renderToStaticMarkup(RouteWorkspace({ routeLabel: '/projects', children: 'centre slot' }));
    expect(bare).toContain('centre slot');
    expect(bare).toContain('aria-label="Page replica"');
  });

  test('reports which regions are collapsed so the layout can respond', () => {
    const collapsed = renderToStaticMarkup(
      RouteWorkspace({
        routeLabel: '/projects',
        hierarchy: 'hierarchy slot',
        inspector: 'inspector slot',
        hierarchyCollapsed: true,
        inspectorCollapsed: true,
        children: 'centre slot',
      }),
    );
    expect(collapsed).toContain('data-hierarchy-collapsed="true"');
    expect(collapsed).toContain('data-inspector-collapsed="true"');
    expect(collapsed).not.toContain('inspector slot');
  });

  test('names the route it is showing', () => {
    expect(workspace).toContain('/projects');
  });

  test('contains and scrolls the replica rather than letting it widen the page', () => {
    expect(workspace).toContain('pc-pv-surface');
  });
});

describe('the Page / X-ray switch', () => {
  test('offers exactly the two views', () => {
    expect(PAGE_VIEW_MODES.map((mode) => mode.id)).toEqual(['PAGE', 'XRAY']);
    expect(PAGE_VIEW_MODES.map((mode) => mode.label)).toEqual(['Page View', 'X-ray View']);
  });

  test('says which view is current, in ARIA rather than by styling alone', () => {
    const switchHtml = renderToStaticMarkup(PageViewModeSwitch({ mode: 'XRAY', overlay: 'ACTIONS' }));
    expect(switchHtml).toContain('aria-pressed="true"');
    expect([...switchHtml.matchAll(/aria-pressed="true"/g)]).toHaveLength(1);
    expect(switchHtml).toContain('X-ray View');
  });

  test('offers the overlays only in X-ray, one choice at a time', () => {
    const pageMode = renderToStaticMarkup(PageViewModeSwitch({ mode: 'PAGE' }));
    const xrayMode = renderToStaticMarkup(PageViewModeSwitch({ mode: 'XRAY', overlay: 'CONDITIONS' }));

    expect(pageMode).not.toContain('name="pc-pv-overlay"');
    for (const overlay of XRAY_OVERLAYS) expect(xrayMode).toContain(overlay.label);
    expect([...xrayMode.matchAll(/checked=""/g)].length).toBeLessThanOrEqual(1);
  });

  test('every overlay has a label a non-coder can read', () => {
    for (const overlay of XRAY_OVERLAYS) {
      expect(overlay.label).toMatch(/^[A-Z][a-z]/);
      expect(overlay.description.length).toBeGreaterThan(20);
    }
  });
});

describe('the replica surface', () => {
  test('is a contained, scrollable region with its own name', () => {
    const html = renderToStaticMarkup(PageReplica({ model: projectsRouteModel(), mode: 'PAGE' }));
    expect(html).toContain('pc-pv-replica');
    expect(html).toContain('role="tree"');
  });
});
