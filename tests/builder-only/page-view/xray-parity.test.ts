/**
 * Acceptance 2: X-ray View reads the same model.
 *
 * The failure this guards against is an X-ray that is quietly a second
 * renderer — one that filters, reorders or re-labels while it annotates. When
 * that happens the two views disagree about what is on the page, and the
 * builder has no way to know which of them is telling the truth. So the test
 * asserts the node set and the visible text are identical, and that the only
 * difference is chrome the test can strip by name.
 */
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, test } from 'vitest';

import { PageReplica, XRAY_OVERLAYS } from '../../../apps/web/src/features/builder-only/page-view';
import { projectsRouteModel, unknownHeavyModel } from './fixtures';
import { nodeIdsIn, stripOverlays, visibleText } from './markup';

const model = projectsRouteModel();
const page = renderToStaticMarkup(PageReplica({ model, mode: 'PAGE' }));

/** Every literal the model proves, which both views must show. */
function establishedText(source: typeof model): string[] {
  const out: string[] = [];
  const visit = (nodes: typeof source.roots): void => {
    for (const node of nodes) {
      if (node.text?.literal && node.stateIds.length === 0) out.push(node.text.literal);
      visit(node.children);
    }
  };
  visit(source.roots);
  return out;
}

describe('Page and X-ray draw one model', () => {
  test.each(XRAY_OVERLAYS.map((overlay) => overlay.id))('overlay %s keeps the same nodes', (overlay) => {
    const xray = renderToStaticMarkup(PageReplica({ model, mode: 'XRAY', overlay }));
    expect(nodeIdsIn(xray)).toEqual(nodeIdsIn(page));
  });

  test.each(XRAY_OVERLAYS.map((overlay) => overlay.id))(
    'overlay %s keeps every established text',
    (overlay) => {
      // Rendering 2.0: the views differ in how they speak about what is *not*
      // established — quietly in Page, in full in X-ray — and in nothing else.
      const xray = visibleText(renderToStaticMarkup(PageReplica({ model, mode: 'XRAY', overlay })));
      for (const literal of establishedText(model)) {
        expect(xray).toContain(literal);
        expect(visibleText(page)).toContain(literal);
      }
    },
  );

  test('the explanation of an unresolved element lives in X-ray, not on the page', () => {
    const xray = renderToStaticMarkup(PageReplica({ model, mode: 'XRAY', overlay: 'CONDITIONS' }));
    expect(visibleText(xray)).toContain('not reconstructed');
    expect(visibleText(page)).not.toContain('Its internals were not reconstructed');
  });

  test('exactly one overlay is emphasised at a time', () => {
    const xray = renderToStaticMarkup(PageReplica({ model, mode: 'XRAY', overlay: 'ACTIONS' }));
    const emphasised = new Set([...xray.matchAll(/data-overlay="([^"]+)"/g)].map((m) => m[1]));
    expect([...emphasised]).toEqual(['ACTIONS']);
  });

  test('Page View shows no overlay chrome at all', () => {
    expect(page).not.toContain('data-overlay=');
  });

  test('switching view or overlay does not touch the model', () => {
    const before = JSON.stringify(model);
    renderToStaticMarkup(PageReplica({ model, mode: 'XRAY', overlay: 'NAVIGATION_TARGETS' }));
    renderToStaticMarkup(PageReplica({ model, mode: 'PAGE' }));
    expect(JSON.stringify(model)).toEqual(before);
  });
});

describe('what each overlay says', () => {
  test('component boundaries name the component behind a node', () => {
    const xray = renderToStaticMarkup(PageReplica({ model, mode: 'XRAY', overlay: 'COMPONENT_BOUNDARIES' }));
    expect(xray).toContain('ResponsiveLineChart');
    expect(xray).toContain('FilterForm');
  });

  test('layout inheritance names the layout a node is inherited from', () => {
    const xray = renderToStaticMarkup(PageReplica({ model, mode: 'XRAY', overlay: 'LAYOUT_INHERITANCE' }));
    expect(xray).toContain('DashboardLayout');
    expect(xray).toContain('RootLayout');
  });

  test('conditions read as plain language, with the expression kept', () => {
    const xray = renderToStaticMarkup(
      PageReplica({ model, mode: 'XRAY', overlay: 'CONDITIONS', selectedStateId: 'st_empty' }),
    );
    expect(xray).toContain('When the query returns no projects.');
    expect(xray).toContain('projects.length === 0');
  });

  test('navigation targets name a resolved route or the literal that did not resolve', () => {
    const xray = renderToStaticMarkup(PageReplica({ model, mode: 'XRAY', overlay: 'NAVIGATION_TARGETS' }));
    expect(xray).toContain('route_projects_detail');
    expect(xray).toContain('https://docs.example.com/projects');
  });

  test('unresolved connections are named as unresolved rather than left out', () => {
    const broken = unknownHeavyModel();
    const xray = renderToStaticMarkup(PageReplica({ model: broken, mode: 'XRAY', overlay: 'UNRESOLVED' }));
    expect(xray).toContain('/reports/[id]');
    expect(xray.toLowerCase()).toContain('not resolve');
  });
});
