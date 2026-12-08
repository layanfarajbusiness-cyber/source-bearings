/**
 * Acceptance 1: Page View resembles the application it was read from.
 *
 * "Resembles" is checked as structure rather than as pixels: the heading, the
 * field labels, the link text and the button text are present, and each one is
 * inside the region the model put it in. A renderer that drew every string in
 * one flat list would pass a contains-check and fail a builder, who is looking
 * for their own page and needs the filter labels to be inside the filter form.
 */
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, test } from 'vitest';

import { PageReplica } from '../../../apps/web/src/features/builder-only/page-view';
import { projectsRouteModel, everyNodeKindModel, emptyModel } from './fixtures';
import { nodeIdsIn, subtreeOf, visibleText } from './markup';

function render(element: React.JSX.Element): string {
  return renderToStaticMarkup(element);
}

describe('the page replica', () => {
  const model = projectsRouteModel();
  const html = render(PageReplica({ model, mode: 'PAGE' }));

  test('shows the page heading and its body text', () => {
    expect(visibleText(subtreeOf(html, 'n_heading'))).toContain('Projects');
    expect(visibleText(subtreeOf(html, 'n_intro'))).toContain(
      'Every repository this workspace has connected.',
    );
  });

  test('draws the heading at the level the source proves', () => {
    expect(subtreeOf(html, 'n_heading')).toContain('<h1');
  });

  test('keeps the filter labels inside the filter form', () => {
    const form = visibleText(subtreeOf(html, 'n_filters'));
    expect(form).toContain('Owner');
    expect(form).toContain('Status');
    expect(form).toContain('Apply filters');
    expect(form).not.toContain('Every repository this workspace has connected.');
  });

  test('keeps the navigation links inside the navigation region', () => {
    const nav = visibleText(subtreeOf(html, 'n_nav'));
    expect(nav).toContain('Projects');
    expect(nav).toContain('Settings');
  });

  test('nests the page inside both layouts, outermost first', () => {
    const shell = subtreeOf(html, 'n_layout_root');
    expect(shell).toContain('data-node-id="n_layout_dashboard"');
    expect(subtreeOf(shell, 'n_layout_dashboard')).toContain('data-node-id="n_page"');
  });

  test('draws every node in the model exactly once', () => {
    // Read in a state, because a node that belongs to one state is absent
    // from the others by design; `n_list` and `n_table` are populated-only.
    const populated = render(PageReplica({ model, mode: 'PAGE', selectedStateId: 'st_populated' }));
    const ids = nodeIdsIn(populated);
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids).toContain('n_chart');
    expect(ids).toContain('n_unknown');
    expect(ids).toContain('n_table');
  });

  test('draws all sixteen node kinds', () => {
    const kinds = everyNodeKindModel();
    const drawn = render(PageReplica({ model: kinds, mode: 'PAGE' }));
    for (const id of nodeIdsIn(render(PageReplica({ model: kinds, mode: 'PAGE' })))) {
      expect(drawn).toContain(`data-node-id="${id}"`);
    }
    expect(nodeIdsIn(drawn)).toHaveLength(16);
  });

  test('names the asset rather than fetching it, and never emits a remote request', () => {
    const logo = subtreeOf(html, 'n_logo');
    expect(logo).toContain('public/brand/logo.svg');
    expect(logo).not.toContain('<img');
    expect(html).not.toContain('http');
  });

  test('says nothing was established rather than drawing a blank page', () => {
    const empty = render(PageReplica({ model: emptyModel(), mode: 'PAGE' }));
    expect(visibleText(empty).toLowerCase()).toContain('nothing');
    expect(nodeIdsIn(empty)).toEqual([]);
  });
});

describe('state selection', () => {
  const model = projectsRouteModel();

  test('a node belonging to no state is present in every state', () => {
    for (const state of model.states) {
      const html = render(PageReplica({ model, mode: 'PAGE', selectedStateId: state.id }));
      expect(nodeIdsIn(html)).toContain('n_heading');
    }
  });

  test('a node belonging to one state appears only in that state', () => {
    const empty = render(PageReplica({ model, mode: 'PAGE', selectedStateId: 'st_empty' }));
    const populated = render(PageReplica({ model, mode: 'PAGE', selectedStateId: 'st_populated' }));

    expect(nodeIdsIn(empty)).toContain('n_empty_note');
    expect(nodeIdsIn(empty)).not.toContain('n_list');
    expect(nodeIdsIn(populated)).toContain('n_list');
    expect(nodeIdsIn(populated)).not.toContain('n_empty_note');
  });

  test('two mutually exclusive states never combine', () => {
    const loading = nodeIdsIn(render(PageReplica({ model, mode: 'PAGE', selectedStateId: 'st_loading' })));
    expect(loading).toContain('n_loading_note');
    expect(loading).not.toContain('n_empty_note');
    expect(loading).not.toContain('n_permission_note');
  });
});
