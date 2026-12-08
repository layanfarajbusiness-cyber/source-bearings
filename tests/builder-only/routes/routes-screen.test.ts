/**
 * The Routes destination as a reader actually receives it.
 *
 * The analysis tests prove the catalogue is bounded and honest. This one
 * proves the screen does not undo either property on the way to the browser —
 * which is the realistic regression, because both are easy to lose in a
 * component: a `.map` over every route instead of over the window, or a
 * `{count}` that renders `0` when the count is unknown.
 *
 * The screen is an async server component, so it is exercised the way Next
 * exercises it: await the function, render what it returns. These assertions
 * follow the catalogue into the route workspace that replaced the
 * catalogue-only screen — the behaviours are the screen's, not that file's. The API reader is
 * replaced, because what is under test is how the screen behaves for each
 * shape the server can return — a readable graph, a partial one, one whose
 * route extraction never ran, and a failed read.
 */
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, test, vi } from 'vitest';

const apiGet = vi.fn();
const apiSend = vi.fn();

vi.mock('../../../apps/web/src/server/api-client', () => ({
  apiGet: (...args: unknown[]) => apiGet(...args),
  apiSend: (...args: unknown[]) => apiSend(...args),
  fixturesEnabled: () => false,
}));

const { RouteWorkspaceScreen } = await import(
  '../../../apps/web/src/features/builder-only/routes/RouteWorkspaceScreen'
);
const { parseRouteCatalogueQuery } = await import(
  '../../../apps/web/src/features/builder-only/routes/query'
);

import { appRouterGraph, coverageOf, handBuiltGraph, syntheticRouteGraph } from './fixtures';

/** Every tree row carries this marker, branch or route alike. */
const ROW_MARKER = 'data-tree-row';

function rowCount(html: string): number {
  return html.split(ROW_MARKER).length - 1;
}

async function render(
  graph: unknown,
  query: Record<string, string | string[] | undefined> = {},
): Promise<string> {
  apiGet.mockImplementation(async (path: string) =>
    // These assertions are about the catalogue and the focus panel. A page
    // read is answered as absent so the screen takes its honest
    // not-reconstructed path rather than depending on a page fixture.
    /\/page-(model|reconstruction)\//.test(String(path))
      ? { status: 'UNAVAILABLE', code: 'RESOURCE_NOT_FOUND', message: 'No page.' }
      : { status: 'OK', data: graph },
  );
  return renderToStaticMarkup(await RouteWorkspaceScreen({ projectId: 'p1', query }));
}

beforeEach(() => {
  apiGet.mockReset();
  apiSend.mockReset();
});

describe('a repository whose route extraction is unavailable', () => {
  test('says so, and states no number of routes', async () => {
    const html = await render(
      syntheticRouteGraph(0, { coverage: coverageOf('UNAVAILABLE', ['ROUTES_NOT_COVERED']) }),
    );

    expect(html.toLowerCase()).toContain('unavailable');
    expect(html).not.toMatch(/\b0 routes\b/i);
    expect(html).not.toMatch(/\bno routes found\b/i);
    expect(html).not.toMatch(/>\s*0\s*</);
  });

  test('names the limitation instead of rendering an empty catalogue', async () => {
    const html = await render(
      syntheticRouteGraph(0, { coverage: coverageOf('UNAVAILABLE', ['ROUTES_NOT_COVERED']) }),
    );

    expect(html).toContain('ROUTES_NOT_COVERED');
    expect(rowCount(html)).toBe(0);
  });

  test('a repository with routes but no coverage still shows no count', async () => {
    // The worst case: subjects exist, so a naive count would be confident and
    // wrong. Coverage says the extraction did not finish, so no number is shown.
    const html = await render(
      syntheticRouteGraph(30, { coverage: coverageOf('UNAVAILABLE', ['SCAN_INCOMPLETE']) }),
    );

    expect(html).not.toMatch(/\b30 routes\b/);
    expect(html).not.toMatch(/\b0 routes\b/i);
    expect(html.toLowerCase()).toContain('unavailable');
  });
});

describe('a partially scanned repository', () => {
  test('shows its count and says the count is partial', async () => {
    const html = await render(
      syntheticRouteGraph(12, { coverage: coverageOf('PARTIAL', ['SCAN_BUDGET_EXCEEDED']) }),
    );

    expect(html).toContain('Partial');
    expect(html).toContain('SCAN_BUDGET_EXCEEDED');
    expect(html).not.toMatch(/\b0 routes\b/i);
  });
});

describe('a failed read', () => {
  test('shows its code rather than an empty application', async () => {
    apiGet.mockResolvedValue({
      status: 'UNAVAILABLE',
      code: 'SNAPSHOT_NOT_FOUND',
      message: 'No snapshot has been captured for this project.',
      correlationId: 'cor_9',
    });

    const html = renderToStaticMarkup(await RouteWorkspaceScreen({ projectId: 'p1', query: {} }));

    expect(html).toContain('SNAPSHOT_NOT_FOUND');
    expect(html).not.toMatch(/\b0 routes\b/i);
    expect(rowCount(html)).toBe(0);
  });
});

describe('a readable repository', () => {
  test('shows the real framework paths, not a rewritten label', async () => {
    const html = await render(handBuiltGraph(), { expand: 'all', limit: '200' });

    expect(html).toContain('/dashboard/projects/[projectId]');
    expect(html).toContain('/docs/[...slug]');
    expect(html).toContain('/marketing/[[...path]]');
  });

  test('renders a bounded window over a 2,000-route repository', async () => {
    const html = await render(syntheticRouteGraph(2_000), { expand: 'all', limit: '25' });

    expect(rowCount(html)).toBeLessThanOrEqual(25);
    expect(rowCount(html)).toBeGreaterThan(0);
    // The total is still reported, so the reader knows what they are paging.
    expect(html).toContain('2,000');
  });

  test('opens collapsed, so a large repository is a short page', async () => {
    const html = await render(syntheticRouteGraph(2_000));

    expect(rowCount(html)).toBeLessThanOrEqual(10);
  });

  test('a search narrows to the matching route and says how many matched', async () => {
    const html = await render(syntheticRouteGraph(2_000), { q: 'leaf-1999' });

    expect(html).toContain('leaf-1999');
    expect(rowCount(html)).toBeLessThanOrEqual(10);
  });

  test('renders the same markup twice for the same input', async () => {
    const graph = syntheticRouteGraph(300);
    const query = { q: 'section-3', expand: 'all', limit: '40' };

    expect(await render(graph, query)).toBe(await render(graph, query));
  });
});

describe('a selected route opens its neighbourhood, not the graph', () => {
  test('shows the route, its layout, what reaches it and what it triggers', async () => {
    const html = await render(handBuiltGraph(), { route: 'rt_3' });

    expect(html).toContain('/dashboard/projects/[projectId]');
    expect(html).toContain('Dashboard layout');
    expect(html).toContain('Save project');
  });

  test('says a subject that is not a route is not in this snapshot', async () => {
    const html = await render(handBuiltGraph(), { route: 'app_web' });

    expect(html.toLowerCase()).toContain('not in this snapshot');
    expect(html).not.toMatch(/\b0 routes\b/i);
  });
});

describe('the application map explains the selected route beneath it', () => {
  const mapQuery = { view: 'map', route: 'rt_web_project' };

  test('lays the route out as identity, connections and preview', async () => {
    const html = await render(appRouterGraph(coverageOf('AVAILABLE')), mapQuery);

    expect(html).toContain('Application map');
    expect(html).toContain('pc-bo-detail');
    expect(html).toContain('Where it belongs');
    expect(html).toContain('What is this page');
    expect(html).toContain('Connected to');
    // The map's own panel replaces the side inspector rather than repeating it.
    expect(html).not.toContain('pc-route-inspector-panel');
  });

  test('links the source at the analysed commit when the snapshot is known', async () => {
    const graph = appRouterGraph(coverageOf('AVAILABLE'));
    apiGet.mockImplementation(async (path: string) => {
      if (String(path).includes('/system/')) {
        return {
          status: 'OK',
          data: {
            context: {
              projectId: 'p1',
              repository: 'acme/shop',
              commitSha: 'c0ffee1',
              modelState: 'CURRENT',
              modelStateExplanation: 'Read.',
              extractionCompleteness: 1,
              unresolvedCount: 0,
              roleProjection: 'BUILDER',
            },
          },
        };
      }
      return /\/page-(model|reconstruction)\//.test(String(path))
        ? { status: 'UNAVAILABLE', code: 'RESOURCE_NOT_FOUND', message: 'No page.' }
        : { status: 'OK', data: graph };
    });
    const html = renderToStaticMarkup(await RouteWorkspaceScreen({ projectId: 'p1', query: mapQuery }));

    expect(html).toContain('Open source');
    expect(html).toContain('https://github.com/acme/shop/blob/c0ffee1/');
  });

  test('names the file but does not invent a link when the commit is unknown', async () => {
    const html = await render(appRouterGraph(coverageOf('AVAILABLE')), mapQuery);

    expect(html).not.toContain('Open source');
    expect(html).not.toContain('github.com');
    expect(html).toContain('Not linked: which repository and commit this analysis read is not recorded.');
  });

  test('says there is no preview rather than drawing an empty page', async () => {
    const html = await render(appRouterGraph(coverageOf('AVAILABLE')), mapQuery);

    expect(html).toContain('no reconstruction of this page to preview');
    expect(html).not.toContain('pc-bo-preview__frame');
  });

  test('offers the focused route’s code and a pin beside it on the map', async () => {
    const html = await render(appRouterGraph(coverageOf('AVAILABLE')), mapQuery);

    expect(html).toContain('pc-bo-nodeactions');
    expect(html).toContain('Pin to the overview for attention');
  });

  test('keeps the side inspector in the other views', async () => {
    const html = await render(appRouterGraph(coverageOf('AVAILABLE')), {
      route: 'rt_web_project',
    });

    expect(html).toContain('pc-route-inspector-panel');
    expect(html).not.toContain('pc-bo-detail');
  });
});

describe('the catalogue query is read deterministically', () => {
  test('drops values it does not recognise rather than carrying them through', () => {
    const parsed = parseRouteCatalogueQuery({
      family: ['PAGE', 'NOT_A_FAMILY'],
      auth: 'MAYBE',
      sort: 'whatever',
      limit: 'lots',
      offset: '-4',
    });

    expect(parsed.request.filters?.families).toEqual(['PAGE']);
    expect(parsed.request.filters?.authentication).toBeUndefined();
    expect(parsed.request.sort).toBe('HIERARCHY');
    expect(parsed.request.offset).toBe(0);
  });

  test('caps the window a URL can ask for', () => {
    expect(parseRouteCatalogueQuery({ limit: '100000' }).request.limit).toBeLessThanOrEqual(200);
  });

  test('the same parameters parse to byte-identical requests', () => {
    const parameters = { q: 'x', family: ['API'], sort: 'incompleteness', expand: 'all' };

    expect(JSON.stringify(parseRouteCatalogueQuery(parameters))).toBe(
      JSON.stringify(parseRouteCatalogueQuery(parameters)),
    );
  });

  test('a search opens the hierarchy, because a collapsed result hides its own matches', () => {
    expect(parseRouteCatalogueQuery({ q: 'checkout' }).request.expandedGroupIds).toContain('*');
  });
});
