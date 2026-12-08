/**
 * Overview to a filtered list to one route to the lines it was read from.
 *
 * Every other test in this area checks one screen. This one checks that the
 * screens are connected, by following the links a reader would actually click
 * rather than by calling the functions behind them — the href Overview prints
 * is parsed back into a query, and the query is handed to the Routes screen.
 *
 * That is the failure this repository has paid for before: two halves that are
 * each correct, a suite that is green, and no path through the product that
 * reaches both. A count on Overview whose link lands on an empty list is
 * exactly that failure in miniature, and nothing else here would catch it.
 */
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, test, vi } from 'vitest';

const apiGet = vi.fn();

vi.mock('../../../apps/web/src/server/api-client', () => ({
  apiGet: (...args: unknown[]) => apiGet(...args),
  apiSend: vi.fn(),
  fixturesEnabled: () => false,
}));

const { OverviewScreen } = await import(
  '../../../apps/web/src/features/builder-only/overview/OverviewScreen'
);
const { RouteWorkspaceScreen } = await import(
  '../../../apps/web/src/features/builder-only/routes/RouteWorkspaceScreen'
);

import { appRouterGraph, coverageOf } from './fixtures';

const READABLE = coverageOf('AVAILABLE').map((entry) =>
  entry.domain === 'ACTIONS'
    ? { ...entry, state: 'AVAILABLE' as const, limitationCodes: [] }
    : entry,
);

const CONTEXT = {
  projectId: 'prj_1',
  repository: 'acme/shop',
  branch: 'main',
  commitSha: 'c0ffee1',
  snapshotId: 'snp_1',
  modelState: 'CURRENT',
  modelStateExplanation: 'Read.',
  extractionCompleteness: 1,
  unresolvedCount: 1,
  roleProjection: 'BUILDER',
};

beforeEach(() => {
  apiGet.mockReset();
  apiGet.mockImplementation(async (path: string) => {
    if (path.includes('/snapshots')) return { status: 'OK', data: { snapshots: [] } };
    if (path.includes('/system/')) return { status: 'OK', data: { context: CONTEXT } };
    if (path.includes('/page-model/')) {
      return { status: 'UNAVAILABLE', code: 'RESOURCE_NOT_FOUND', message: 'No page.' };
    }
    return { status: 'OK', data: appRouterGraph(READABLE) };
  });
});

/** Every href on a rendered screen, decoded as a browser would read it. */
function hrefs(html: string): string[] {
  return [...html.matchAll(/href="([^"]+)"/g)].map((match) =>
    match[1]!.replaceAll('&amp;', '&'),
  );
}

/** A URL's query, in the shape a Next.js page hands to a screen. */
function queryOf(href: string): Record<string, string | string[]> {
  const search = new URLSearchParams(href.split('?')[1] ?? '');
  const query: Record<string, string | string[]> = {};

  for (const key of new Set(search.keys())) {
    const values = search.getAll(key);
    query[key] = values.length > 1 ? values : values[0]!;
  }

  return query;
}

describe('Overview to the routes behind a number', () => {
  test('a count on Overview opens a list that contains exactly what it counted', async () => {
    const overview = renderToStaticMarkup(await OverviewScreen({ projectId: 'prj_1' }));

    // Overview says there is one redirect. The link under that number is what
    // a reader clicks to find out which one.
    const redirects = hrefs(overview).find((href) => href.includes('kind=REDIRECT'));
    expect(redirects).toBeDefined();

    const routes = renderToStaticMarkup(
      await RouteWorkspaceScreen({ projectId: 'prj_1', query: queryOf(redirects!) }),
    );

    expect(routes).toContain('1 routes match');
    expect(routes).toContain('/about');
    // And the filter it arrived with is visible rather than silently applied.
    expect(routes).toContain('Type: Redirect');
    expect(routes).toContain('Clear all filters');
  });

  test('a starting point on Overview opens that route, explained', async () => {
    const overview = renderToStaticMarkup(await OverviewScreen({ projectId: 'prj_1' }));

    const project = hrefs(overview).find((href) => href.includes('route=rt_web_projects'));
    expect(project).toBeDefined();

    const routes = renderToStaticMarkup(
      await RouteWorkspaceScreen({ projectId: 'prj_1', query: queryOf(project!) }),
    );

    expect(routes).toContain('This is a page visitors can open at /projects.');
    expect(routes).toContain('Procli found a sign-in or permission check');
  });

  test('a selected route can be followed to the lines it was read from', async () => {
    const routes = renderToStaticMarkup(
      await RouteWorkspaceScreen({
        projectId: 'prj_1',
        query: { route: 'rt_web_project' },
      }),
    );

    // The explanation first, then — behind a disclosure — where it came from.
    expect(routes).toContain('What this route is');
    expect(routes).toContain('Technical detail');
    expect(routes).toContain('apps/web/src/app/(dashboard)/projects/[projectId]/page.tsx:1-12');
    expect(routes).toContain('c0ffee1');
    expect(routes).toContain('next-app-router');
  });

  test('the selection survives switching view, searching and filtering', async () => {
    const opened = renderToStaticMarkup(
      await RouteWorkspaceScreen({ projectId: 'prj_1', query: { route: 'rt_web_project' } }),
    );

    // Every link the screen offers from here keeps the route selected: the
    // way back to the catalogue, and from there every catalogue view.
    const back = hrefs(opened).find((href) => href.includes('view=hierarchy'));
    expect(back).toContain('route=rt_web_project');

    const catalogue = renderToStaticMarkup(
      await RouteWorkspaceScreen({ projectId: 'prj_1', query: queryOf(back!) }),
    );
    const tableTab = hrefs(catalogue).find((href) => href.includes('view=table'));
    expect(tableTab).toContain('route=rt_web_project');

    const inTable = renderToStaticMarkup(
      await RouteWorkspaceScreen({ projectId: 'prj_1', query: queryOf(tableTab!) }),
    );

    expect(inTable).toContain('Project detail');
    expect(inTable).toContain('pc-route-table__row--selected');

    const filtered = renderToStaticMarkup(
      await RouteWorkspaceScreen({
        projectId: 'prj_1',
        query: { route: 'rt_web_project', q: 'projects', view: 'table' },
      }),
    );

    expect(filtered).toContain('What this route is');
    expect(filtered).toContain('Search: projects');
  });

  test('a route reached from a link still reveals itself in the hierarchy', async () => {
    const routes = renderToStaticMarkup(
      await RouteWorkspaceScreen({ projectId: 'prj_1', query: { route: 'rt_web_project' } }),
    );

    // Its ancestors are open even though nothing was expanded by hand, and it
    // is marked as the current row rather than merely present.
    expect(routes).toContain('(dashboard)');
    expect(routes).toContain('pc-route-row--selected');
    expect(routes).toContain('aria-selected="true"');
  });
});
