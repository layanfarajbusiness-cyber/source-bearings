/**
 * Acceptance 6: what could not be established says so, in words.
 *
 * The temptation in a page replica is to leave out what the extractor could
 * not read, because a page with holes in it looks broken and a page without
 * them looks finished. That is exactly backwards: the finished-looking page is
 * the one making a claim it cannot support, and it is least trustworthy
 * precisely where it looks most complete.
 *
 * The same rule covers dynamic content. A list whose rows come from a query at
 * runtime is drawn as a placeholder carrying what the query is, never as three
 * plausible-looking rows.
 */
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, test } from 'vitest';

import { PageReplica } from '../../../apps/web/src/features/builder-only/page-view';
import { projectsRouteModel, unknownHeavyModel } from './fixtures';
import { subtreeOf, visibleText } from './markup';

const model = projectsRouteModel();
// Page View draws the unresolved parts quietly; X-ray carries the explanation.
// The explanation assertions therefore read X-ray, and the "never dropped"
// assertions read both.
const html = renderToStaticMarkup(
  PageReplica({ model, mode: 'XRAY', overlay: 'UNRESOLVED', selectedStateId: 'st_populated' }),
);
const page = renderToStaticMarkup(PageReplica({ model, mode: 'PAGE', selectedStateId: 'st_populated' }));

describe('Page View', () => {
  test('still draws every unresolved region, as a quiet placeholder', () => {
    expect(subtreeOf(page, 'n_unknown')).toContain('pc-pv-unknown--quiet');
    expect(subtreeOf(page, 'n_chart')).toContain('data-kind="COMPONENT"');
  });

  test('carries no diagnostic paragraphs', () => {
    expect(visibleText(page)).not.toContain('Its internals were not reconstructed');
    expect(visibleText(page)).not.toContain('chosen at runtime by a function call');
  });

  test('keeps dynamic values as marked placeholders, never sample data', () => {
    const rows = subtreeOf(page, 'n_list_rows');
    expect(rows).toContain('pc-pv-placeholder');
    expect(visibleText(rows)).toContain('Project rows from the `projects` query');
  });
});

describe('an unknown region', () => {
  const region = subtreeOf(html, 'n_unknown');

  test('is drawn rather than omitted', () => {
    expect(region.length).toBeGreaterThan(0);
  });

  test('says it is unknown in words', () => {
    expect(visibleText(region)).toContain('Unknown region');
  });

  test('says why, using the reason the model carries', () => {
    expect(visibleText(region)).toContain('chosen at runtime by a function call');
  });

  test('is distinguishable from proven content by more than a colour', () => {
    expect(region).toContain('data-derivation="UNKNOWN"');
    expect(region).toContain('pc-pv-unknown');
    expect(visibleText(subtreeOf(html, 'n_heading'))).not.toContain('Unknown region');
  });

  test('a mostly unresolved page still shows every region it could not read', () => {
    const heavy = renderToStaticMarkup(
      PageReplica({ model: unknownHeavyModel(), mode: 'XRAY', overlay: 'UNRESOLVED' }),
    );
    expect(heavy).toContain('data-node-id="n_unknown_body"');
    expect(heavy).toContain('data-node-id="n_unknown_aside"');
    expect(visibleText(heavy)).toContain('registry keyed by a runtime value');
  });
});

describe('a bounded third-party component', () => {
  const chart = subtreeOf(html, 'n_chart');

  test('keeps its known label and name rather than being faked or dropped', () => {
    expect(visibleText(chart)).toContain('ResponsiveLineChart');
    expect(visibleText(chart)).toContain('Scan volume over time');
  });

  test('says its internals were not reconstructed', () => {
    expect(visibleText(chart)).toContain('Bounded component');
    expect(visibleText(chart)).toContain('not reconstructed');
  });

  test('shows the properties the source does establish', () => {
    expect(visibleText(chart)).toContain('dataKey');
  });
});

describe('dynamic content', () => {
  const rows = subtreeOf(html, 'n_list_rows');

  test('is a labelled placeholder, not sample data', () => {
    expect(visibleText(rows)).toContain('Project rows from the `projects` query');
    expect(visibleText(rows)).toContain('Dynamic content');
  });

  test('invents no plausible-looking values', () => {
    const text = visibleText(rows);
    expect(text).not.toMatch(/\bAcme\b|\bExample Corp\b|\b\d{4}-\d{2}-\d{2}\b/);
  });

  test('a field whose value is dynamic shows the description, not a value', () => {
    expect(visibleText(subtreeOf(html, 'n_field_owner'))).toContain(
      'The owner filter currently in the URL',
    );
  });
});

describe('page-level limitations', () => {
  test('the replica names what could not be established for the page as a whole', () => {
    expect(visibleText(html)).toContain('THIRD_PARTY_COMPONENT');
  });
});
