/**
 * The three views a reader actually receives.
 *
 * The analysis tests prove the tree, the table and the inspector are bounded
 * and honest. These prove the screen does not undo either property on the way
 * to the browser, which is the realistic regression: a `.map` over the index
 * instead of over the window, a filter that quietly disappears from the
 * summary, a selection that does not survive a search.
 *
 * The accessibility assertions are here rather than in a suite of their own
 * because they are properties of this markup. A tree that announces no levels,
 * a table with no header cells and a status that never says it changed are all
 * the same failure — the screen tells a sighted mouse user something it does
 * not tell anybody else.
 */
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, test, vi } from 'vitest';

const apiGet = vi.fn();

vi.mock('../../../apps/web/src/server/api-client', () => ({
  apiGet: (...args: unknown[]) => apiGet(...args),
  apiSend: vi.fn(),
  fixturesEnabled: () => false,
}));

const { RouteWorkspaceScreen } = await import(
  '../../../apps/web/src/features/builder-only/routes/RouteWorkspaceScreen'
);
const {
  clearFiltersHref,
  parseRouteCatalogueQuery,
  routesHref,
  toggleBranchHref,
  toggleValueHref,
} = await import('../../../apps/web/src/features/builder-only/routes/query');

import { appRouterGraph, coverageOf, syntheticRouteGraph } from './fixtures';

async function render(
  graph: unknown,
  query: Record<string, string | string[] | undefined> = {},
): Promise<string> {
  apiGet.mockImplementation(async (path: string) => {
    if (/\/page-(model|reconstruction)\//.test(path)) {
      return { status: 'UNAVAILABLE', code: 'RESOURCE_NOT_FOUND', message: 'No page.' };
    }
    if (path.includes('/system/')) {
      return {
        status: 'OK',
        data: {
          context: {
            projectId: 'p1',
            repository: 'acme/shop',
            branch: 'main',
            commitSha: 'c0ffee1',
            snapshotId: 'snp_1',
            modelState: 'CURRENT',
            modelStateExplanation: 'Read.',
            extractionCompleteness: 1,
            unresolvedCount: 1,
            roleProjection: 'BUILDER',
            lastExtractedAt: '2026-09-19T09:00:00.000Z',
          },
        },
      };
    }
    return { status: 'OK', data: graph };
  });

  return renderToStaticMarkup(await RouteWorkspaceScreen({ projectId: 'p1', query }));
}

beforeEach(() => {
  apiGet.mockReset();
});

describe('the repository context bar', () => {
  test('says which repository, branch, commit and snapshot this describes', async () => {
    const html = await render(appRouterGraph());

    expect(html).toContain('acme/shop');
    expect(html).toContain('main');
    expect(html).toContain('c0ffee1');
    expect(html).toContain('snp_1');
    expect(html).toContain('Next.js App Router');
  });

  test('says a missing fact is missing rather than filling in a plausible one', async () => {
    apiGet.mockImplementation(async (path: string) =>
      path.includes('/system/')
        ? { status: 'UNAVAILABLE', code: 'UPSTREAM_UNAVAILABLE', message: 'No context.' }
        : { status: 'OK', data: appRouterGraph() },
    );

    const html = renderToStaticMarkup(await RouteWorkspaceScreen({ projectId: 'p1', query: {} }));

    expect(html).toContain('Not recorded');
    expect(html).not.toContain('>main<');
  });
});

describe('the hierarchy view', () => {
  test('announces itself as a tree, with a level on every row', async () => {
    const html = await render(appRouterGraph(), { expand: 'all', limit: '200' });

    expect(html).toContain('role="tree"');
    expect(html).toContain('role="treeitem"');
    expect(html).toContain('aria-level="1"');
    expect(html).toContain('aria-level="2"');
    expect(html).toContain('aria-expanded="true"');
  });

  test('marks a route group as absent from the URL in words', async () => {
    const html = await render(appRouterGraph(), { expand: 'all', limit: '200' });

    expect(html).toContain('(marketing)');
    expect(html).toContain('not in the URL');
  });

  test('offers one more level only while there is one', async () => {
    // Collapsed: there is a level below, so the control is there.
    expect(await render(appRouterGraph())).toContain('Expand one more level');

    // Fully expanded, and fully expanded by a search: nothing more to open, so
    // the control is absent rather than present and inert.
    expect(await render(appRouterGraph(), { expand: 'all', limit: '200' })).not.toContain(
      'Expand one more level',
    );
    expect(await render(appRouterGraph(), { q: 'pricing' })).not.toContain(
      'Expand one more level',
    );
  });

  test('never writes the expand-everything token into the branch list', async () => {
    const html = await render(appRouterGraph(), { q: 'pricing' });

    // `open=*` cannot be undone by a branch arrow, which can only remove its
    // own id — the tree would be stuck open for the rest of the session.
    expect(html).not.toContain('open=%2A');
    expect(html).not.toContain('open=*');
  });

  test('says a collapsed branch is not drawn rather than leaving it blank', async () => {
    const html = await render(appRouterGraph());

    expect(html).toContain('not drawn');
    expect(html).toContain('routes ·');
  });

  test('renders only the window over a 2,000-route repository', async () => {
    const html = await render(syntheticRouteGraph(2_000), { expand: 'all', limit: '25' });

    expect(html.split('data-tree-row').length - 1).toBeLessThanOrEqual(25);
    expect(html).toContain('2,000 routes match');
  });
});

describe('the table view', () => {
  test('is a real table, with header cells and a caption', async () => {
    const html = await render(appRouterGraph(), { view: 'table' });

    expect(html).toContain('<table');
    expect(html).toContain('<caption');
    expect(html).toContain('scope="col"');
    expect(html).toContain('scope="row"');
  });

  test('carries the column name on every cell, so the phone layout can label it', async () => {
    const html = await render(appRouterGraph(), { view: 'table' });

    expect(html).toContain('data-column="Path"');
    expect(html).toContain('data-column="Authentication"');
    expect(html).toContain('data-column="Source file"');
  });

  test('says where a search matched rather than leaving the reader to guess', async () => {
    const html = await render(appRouterGraph(), { view: 'table', q: 'pricing' });

    expect(html).toContain('Matched on');
    expect(html).toContain('URL');
  });

  test('never turns an absent gate into an open route', async () => {
    const html = await render(appRouterGraph(), { view: 'table' });

    expect(html).toContain('No gate found');
    expect(html).not.toContain('Unauthenticated');
    expect(html).toContain('No inbound path found');
    expect(html).not.toContain('Unreachable');
  });
});

describe('filters and the URL', () => {
  test('lists every filter in force and offers to clear them', async () => {
    const html = await render(appRouterGraph(), { view: 'table', q: 'pricing', kind: 'PAGE' });

    expect(html).toContain('Narrowed by:');
    expect(html).toContain('Search: pricing');
    // The reader's words, not the enum's.
    expect(html).toContain('Type: Page');
    expect(html).toContain('Clear all filters');
  });

  test('says plainly when nothing is narrowing the results', async () => {
    const html = await render(appRouterGraph());

    expect(html).toContain('No filters. Every route Source Bearings read is included.');
  });

  test('keeps the selection, the view and the search across a filter click', () => {
    const parameters = { view: 'table', q: 'pricing', route: 'rt_web_pricing' };
    const href = toggleValueHref('/routes', parameters, 'kind', 'PAGE');

    expect(href).toContain('view=table');
    expect(href).toContain('q=pricing');
    expect(href).toContain('route=rt_web_pricing');
    expect(href).toContain('kind=PAGE');
  });

  test('clicking the same filter again removes it', () => {
    const href = toggleValueHref('/routes', { kind: ['PAGE', 'API'] }, 'kind', 'PAGE');

    expect(href).toContain('kind=API');
    expect(href).not.toContain('kind=PAGE');
  });

  test('clearing filters keeps the reader where they are', () => {
    const href = clearFiltersHref('/routes', {
      view: 'table',
      route: 'rt_web_pricing',
      q: 'pricing',
      kind: 'PAGE',
    });

    expect(href).toContain('view=table');
    expect(href).toContain('route=rt_web_pricing');
    expect(href).not.toContain('q=');
    expect(href).not.toContain('kind=');
  });

  test('a new filter resets the page position, and paging does not', () => {
    expect(toggleValueHref('/routes', { offset: '120' }, 'kind', 'PAGE')).not.toContain('offset');
    expect(
      routesHref('/routes', { kind: 'PAGE' }, { offset: '60' }, { resetOffset: false }),
    ).toContain('offset=60');
  });

  test('opening a branch leaves every other branch open', () => {
    const href = toggleBranchHref('/routes', { open: ['app_web'] }, 'app_web/(marketing)');

    expect(href).toContain('open=app_web');
    // Encoded by URLSearchParams, parentheses and all — a branch id that
    // reached the query unescaped would open a different branch.
    expect(href).toContain('open=app_web%2F%28marketing%29');
  });

  test('caps how much expansion a URL may carry', () => {
    const open = Array.from({ length: 400 }, (_value, index) => `branch-${index}`);
    const parsed = parseRouteCatalogueQuery({ open });

    expect(parsed.request.expandedGroupIds?.length).toBeLessThanOrEqual(120);
  });

  test('a search opens the tree, because a collapsed tree hides its own matches', () => {
    expect(parseRouteCatalogueQuery({ q: 'pricing' }).request.expandedGroupIds).toEqual(['*']);
  });
});

describe('the map view', () => {
  test('is always offered, and asks for a route before it draws anything', async () => {
    const idle = await render(appRouterGraph(), { view: 'map' });

    expect(idle).toContain('>Map<');
    expect(idle).toContain('Pick a route to map it');
    expect(idle).not.toContain('Where this route sits');
  });

  test('still opens from a link to the old local-context view', async () => {
    const html = await render(appRouterGraph(), { view: 'context', route: 'rt_web_project' });

    expect(html).toContain('Where this route sits');
    expect(html).toContain('aria-current="page">Map<');
  });

  test('shows the ancestor path and one step outwards, not the whole application', async () => {
    const html = await render(appRouterGraph(), { view: 'context', route: 'rt_web_project' });

    expect(html).toContain('Where this route sits');
    expect(html).toContain('(dashboard)');
    expect(html).toContain('aria-label="Position in the hierarchy"');
    expect(html).toContain('Reached from');
  });
});

describe('the shared inspector', () => {
  test('explains the selected route in plain words before any file path', async () => {
    const html = await render(appRouterGraph(), { route: 'rt_web_pricing' });

    const explanation = html.indexOf('This is a page visitors can open at /pricing.');
    const file = html.indexOf('apps/web/src/app/(marketing)/pricing/page.tsx:1-12');

    expect(explanation).toBeGreaterThan(-1);
    expect(file).toBeGreaterThan(explanation);
    expect(html).toContain('Technical detail');
  });

  test('puts a definition next to every term of art it uses', async () => {
    const html = await render(appRouterGraph(), { route: 'rt_web_pricing' });

    expect(html).toContain('class="pc-term"');
    expect(html).toContain('organises the source files and does not appear in the address');
  });
});

describe('the states that are not a list of routes', () => {
  test('tells an unanalysed domain from an application with no routes', async () => {
    const unavailable = await render(appRouterGraph(coverageOf('UNAVAILABLE', ['NOT_RUN'])));
    const empty = await render({
      ...appRouterGraph(),
      subjects: [],
      relationships: [],
    });

    expect(unavailable).toContain('Route extraction is unavailable for this commit');
    expect(unavailable).not.toMatch(/\b0 routes\b/i);

    expect(empty).toContain('No routing convention Source Bearings reads was found');
    expect(empty).not.toContain('Route extraction is unavailable for this commit');
  });

  test('an empty filter result says it is about the filters', async () => {
    const html = await render(appRouterGraph(), { q: 'no-such-route-anywhere' });

    expect(html).toContain('Nothing matches that search');
    expect(html).toContain('not about the application');
  });

  test('a failed read shows its code and offers a retry', async () => {
    apiGet.mockResolvedValue({
      status: 'UNAVAILABLE',
      code: 'UPSTREAM_UNAVAILABLE',
      message: 'The analysis service did not respond.',
      correlationId: 'cor_1',
    });

    const html = renderToStaticMarkup(await RouteWorkspaceScreen({ projectId: 'p1', query: {} }));

    expect(html).toContain('UPSTREAM_UNAVAILABLE');
    expect(html).toContain('Try again');
  });
});

describe('accessibility properties of the markup', () => {
  test('announces a changed result count', async () => {
    const html = await render(appRouterGraph());

    expect(html).toContain('aria-live="polite"');
    expect(html).toContain('role="status"');
  });

  test('marks the current view and the current route without relying on colour', async () => {
    const html = await render(appRouterGraph(), { view: 'table', route: 'rt_web_pricing' });

    expect(html).toContain('aria-current="page"');
    expect(html).toContain('aria-current="true"');
  });

  test('labels every disclosure and toggle in words', async () => {
    const html = await render(appRouterGraph());

    expect(html).toContain('expand this branch');
    expect(html).toContain('what this means');
  });

  test('keeps headings in order beneath the page title', async () => {
    const html = await render(appRouterGraph(), { route: 'rt_web_pricing' });

    const levels = [...html.matchAll(/<h([1-6])[^>]*>/g)].map((match) => Number(match[1]));

    expect(levels[0]).toBe(1);
    for (const [position, level] of levels.entries()) {
      if (position === 0) continue;
      expect(level - levels[position - 1]!).toBeLessThanOrEqual(1);
    }
  });
});
