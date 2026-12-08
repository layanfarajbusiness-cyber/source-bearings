/**
 * Acceptance 5: every drawable node is reachable, named and reported.
 *
 * A page replica is the easiest place in this product to build something that
 * only works with a mouse, because the thing being imitated is a picture. So
 * the rules are checked over the real markup: everything selectable is in the
 * tab order, everything selectable has a name that says what it is, and the
 * selected node says it is selected in words and in ARIA rather than by
 * carrying a different colour.
 */
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, test } from 'vitest';

import {
  FidelityNotice,
  PageCanvas,
  PageReplica,
  PageToolbar,
  ReconstructionNotice,
  RouteWorkspace,
  pageFidelity,
  reconstructionStatus,
} from '../../../apps/web/src/features/builder-only/page-view';
import { everyNodeKindModel, projectsRouteModel } from './fixtures';
import { nodeIdsIn, nodeTags, openingTagOf, subtreeOf } from './markup';

const model = projectsRouteModel();
const html = renderToStaticMarkup(PageReplica({ model, mode: 'PAGE', selectedNodeId: 'n_heading' }));

describe('keyboard reach', () => {
  test('every drawable node is in the tab order', () => {
    const tags = nodeTags(html);
    expect(tags.length).toBeGreaterThan(10);
    for (const tag of tags) expect(tag).toContain('tabindex="0"');
  });

  test('every drawable node carries an accessible name that says what it is', () => {
    for (const tag of nodeTags(html)) {
      const name = /aria-label="([^"]*)"/.exec(tag)?.[1] ?? '';
      expect(name.length).toBeGreaterThan(2);
    }
  });

  test('the name names the kind in words a reader knows', () => {
    expect(openingTagOf(html, 'n_heading')).toContain('aria-label="Heading');
    expect(openingTagOf(html, 'n_unknown')).toContain('aria-label="Unknown region');
    expect(openingTagOf(html, 'n_chart')).toContain('aria-label="Bounded component');
  });

  test('every node kind is reachable, not only the ones with text', () => {
    const kinds = renderToStaticMarkup(PageReplica({ model: everyNodeKindModel(), mode: 'PAGE' }));
    expect(nodeIdsIn(kinds)).toHaveLength(16);
    for (const tag of nodeTags(kinds)) expect(tag).toContain('tabindex="0"');
  });
});

describe('selection is exposed, not implied', () => {
  test('the replica is a tree and every node is an item in it', () => {
    expect(html).toContain('role="tree"');
    for (const tag of nodeTags(html)) expect(tag).toContain('role="treeitem"');
  });

  test('exactly one node reports itself selected', () => {
    expect([...html.matchAll(/aria-selected="true"/g)]).toHaveLength(1);
    expect(openingTagOf(html, 'n_heading')).toContain('aria-selected="true"');
  });

  test('every node reports its selection state, selected or not', () => {
    for (const tag of nodeTags(html)) expect(tag).toMatch(/aria-selected="(true|false)"/);
  });

  test('selection is said in words as well, not carried by colour alone', () => {
    expect(subtreeOf(html, 'n_heading')).toContain('Selected');
    expect(subtreeOf(html, 'n_intro')).not.toContain('Selected');
  });

  test('nothing in the replica is a working control', () => {
    expect(html).not.toContain('<button');
    expect(html).not.toContain('<a ');
    expect(html).not.toContain('<input');
    expect(html).not.toContain('<form');
  });
});

describe('the workspace is operable without a mouse', () => {
  const workspace = renderToStaticMarkup(
    RouteWorkspace({
      routeLabel: '/projects',
      hierarchy: 'hierarchy slot',
      inspector: 'inspector slot',
      children: 'centre',
    }),
  );

  test('each collapsible region has a named toggle that reports its state', () => {
    const toggles = [...workspace.matchAll(/<button[^>]*>/g)].map((match) => match[0]);
    expect(toggles.length).toBeGreaterThanOrEqual(2);
    for (const toggle of toggles) {
      expect(toggle).toMatch(/aria-expanded="(true|false)"/);
      expect(toggle).toContain('type="button"');
      expect(toggle).toMatch(/aria-controls="[^"]+"/);
    }
  });

  test('each region is named for a screen reader', () => {
    expect(workspace).toContain('aria-label="Route hierarchy"');
    expect(workspace).toContain('aria-label="Inspector"');
    expect(workspace).toContain('aria-label="Page replica"');
  });

  test('a collapsed region keeps its toggle reachable and says it is collapsed', () => {
    const collapsed = renderToStaticMarkup(
      RouteWorkspace({
        routeLabel: '/projects',
        hierarchy: 'hierarchy slot',
        inspector: 'inspector slot',
        hierarchyCollapsed: true,
        children: 'centre',
      }),
    );
    expect(collapsed).toContain('aria-expanded="false"');
    expect(collapsed).not.toContain('hierarchy slot');
    expect(collapsed).toContain('data-hierarchy-collapsed="true"');
  });
});

/**
 * The controls Procli adds around the page.
 *
 * The replica is the part everyone remembers to test. The toolbar is the part
 * a reader has to operate before they can see the replica at all, and a page
 * whose contents are perfectly accessible behind a width selector nobody can
 * reach is not accessible.
 */
describe('the reconstruction controls', () => {
  const toolbar = renderToStaticMarkup(
    PageToolbar({
      model,
      mode: 'PAGE',
      canvasWidth: 1280,
      zoom: 1,
      showLayoutBoundaries: false,
      advancedOpen: false,
      onModeChange: () => {},
      onOverlayChange: () => {},
      onCanvasWidthChange: () => {},
      onZoomIn: () => {},
      onZoomOut: () => {},
      onFitToWidth: () => {},
      onActualSize: () => {},
      onReset: () => {},
      onThemeChange: () => {},
      onStateChange: () => {},
      onToggleLayoutBoundaries: () => {},
      onToggleAdvanced: () => {},
    }),
  );

  test('is a named toolbar rather than a row of unlabelled buttons', () => {
    expect(toolbar).toContain('role="toolbar"');
    expect(toolbar).toContain('aria-label="Page view controls"');
  });

  test('every select has a visible label associated with it', () => {
    const selects = toolbar.match(/<select[^>]*>/g) ?? [];
    expect(selects.length).toBeGreaterThan(0);
    // Each select is wrapped in its own <label>, which is what makes the
    // visible caption also the accessible name.
    expect((toolbar.match(/<label class="pc-pv-control">/g) ?? []).length).toBeGreaterThanOrEqual(
      selects.length,
    );
  });

  test('every button carries text rather than an icon alone', () => {
    for (const button of toolbar.match(/<button[^>]*>[^<]*/g) ?? []) {
      const label = button.slice(button.indexOf('>') + 1).trim();
      expect(label.length).toBeGreaterThan(2);
    }
  });

  test('toggles report their state rather than only looking different', () => {
    expect(toolbar).toContain('aria-pressed="false"');
    expect(toolbar).toContain('aria-expanded="false"');
    expect(toolbar).toContain('aria-controls="pc-pv-advanced"');
  });

  test('the zoom value is announced when it changes', () => {
    expect(toolbar).toContain('aria-live="polite"');
  });

  test('the canvas is a named region a keyboard can scroll', () => {
    const canvas = renderToStaticMarkup(
      PageCanvas({ width: 390, zoom: 1, label: 'Reconstruction of /projects', children: null }),
    );
    expect(canvas).toContain('role="region"');
    expect(canvas).toContain('aria-label="Reconstruction of /projects"');
    expect(canvas).toContain('tabindex="0"');
  });

  test('a layout boundary is labelled, not drawn as an outline alone', () => {
    const outlined = renderToStaticMarkup(
      PageReplica({ model, mode: 'PAGE', showLayoutBoundaries: true }),
    );
    expect(outlined).toContain('pc-pv-boundary');
    expect(outlined).toContain('Inherited from');
  });

  test('the fidelity notice says its tone in words as well as in colour', () => {
    const status = reconstructionStatus({ model });
    const notice = renderToStaticMarkup(
      FidelityNotice({ status, readings: pageFidelity(model) }),
    );
    expect(notice).toContain(status.title);
    expect(notice).toContain('pc-pv-fidelity__tag');
  });

  test('a missing page is announced rather than left as a silent blank', () => {
    const absent = renderToStaticMarkup(
      ReconstructionNotice({ status: reconstructionStatus({ hasPageFile: false }) }),
    );
    expect(absent).toContain('role="status"');
    expect(absent).toContain('aria-label="Why this page is not drawn"');
  });
});
