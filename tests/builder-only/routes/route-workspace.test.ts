/**
 * The workspace where the product's promise is finally kept.
 *
 * Until this screen existed, Source Bearings could reconstruct a page and Source Bearings could
 * draw a page, and no path through the application did both. The extractor was
 * reachable from its tests and the renderer from its fixtures, which is why
 * everything passed while nothing worked.
 *
 * So these tests are deliberately about the seam rather than about either
 * half. They assert that opening a route reaches a real reconstructed page,
 * that the catalogue survives inside the workspace instead of being replaced
 * by it, and — the part most likely to rot — that a route with no
 * reconstructed page says so rather than drawing an empty replica. An empty
 * replica is the most convincing lie this product can tell: it looks exactly
 * like a page that genuinely contains nothing.
 */
import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, test, vi } from 'vitest';

const apiGet = vi.fn();

vi.mock('../../../apps/web/src/server/api-client', () => ({
  apiGet: (...args: unknown[]) => apiGet(...args),
  apiSend: vi.fn(),
  fixturesEnabled: () => false,
}));

// The replica is a client component holding selection state. What is under
// test here is the server screen that feeds it, so it is replaced by a marker
// that echoes the props the seam is responsible for passing.
vi.mock('../../../apps/web/src/features/builder-only/routes/RouteWorkspaceClient', () => ({
  RouteWorkspaceClient: ({
    model,
    routeLabel,
    hierarchy,
  }: {
    model: { routeSubjectId: string; roots: unknown[] };
    routeLabel: string;
    hierarchy?: React.ReactNode;
  }) =>
    React.createElement(
      'div',
      {
        'data-page-view': 'true',
        'data-route-subject': model.routeSubjectId,
        'data-root-count': String(model.roots.length),
        'data-route-label': routeLabel,
      },
      hierarchy ?? null,
    ),
}));

import { RouteWorkspaceScreen } from '../../../apps/web/src/features/builder-only/routes/RouteWorkspaceScreen';
import type {
  ApplicationKnowledgeGraphDto,
  PageModelView,
  PageReconstructionResult,
} from '../../../packages/contracts/src';

const EVIDENCE = {
  id: 'ev_1',
  origin: 'REPOSITORY' as const,
  label: 'Route',
  path: 'app/dashboard/page.tsx',
  startLine: 1,
  endLine: 3,
  confidence: 'HIGH' as const,
};

function graph(): ApplicationKnowledgeGraphDto {
  return {
    version: '1.0.0',
    projectId: 'prj_1',
    snapshotId: 'snp_1',
    subjects: [
      {
        id: 'route:dashboard',
        type: 'ROUTE',
        humanName: 'Dashboard',
        technicalName: '/dashboard',
        derivation: 'PROVEN',
        evidence: [EVIDENCE],
        limitationCodes: [],
      },
    ],
    relationships: [],
    coverage: [
      { domain: 'ROUTES', state: 'AVAILABLE', limitationCodes: [] },
      { domain: 'PAGE_STRUCTURE', state: 'AVAILABLE', limitationCodes: [] },
      { domain: 'STYLES', state: 'AVAILABLE', limitationCodes: [] },
      { domain: 'ACTIONS', state: 'AVAILABLE', limitationCodes: [] },
      { domain: 'STATES', state: 'UNAVAILABLE', limitationCodes: ['NOT_IMPLEMENTED'] },
      { domain: 'JOURNEYS', state: 'UNAVAILABLE', limitationCodes: ['NOT_IMPLEMENTED'] },
      { domain: 'DATA_FLOW', state: 'UNAVAILABLE', limitationCodes: ['NOT_IMPLEMENTED'] },
      { domain: 'RECONCILIATION', state: 'UNAVAILABLE', limitationCodes: ['NOT_IMPLEMENTED'] },
      { domain: 'DUPLICATION', state: 'UNAVAILABLE', limitationCodes: ['NOT_IMPLEMENTED'] },
    ],
  };
}

function page(): PageModelView {
  return {
    routeSubjectId: 'route:dashboard',
    snapshotId: 'snp_1',
    model: {
      version: '1.0.0',
      routeSubjectId: 'route:dashboard',
      snapshotId: 'snp_1',
      derivation: 'PROVEN',
      roots: [
        {
          id: 'n1',
          kind: 'PAGE',
          label: 'Dashboard',
          styles: [],
          actionIds: [],
          stateIds: [],
          children: [],
          derivation: 'PROVEN',
          evidence: [EVIDENCE],
          limitationCodes: [],
        },
      ],
      states: [],
      limitations: [],
    },
    excerpts: [],
    extractorId: 'builder-only/static-page-model',
    extractorVersion: '1.0.0',
    extractedAt: '2026-09-19T10:00:00.000Z',
  };
}

function reconstruction(overrides: Partial<PageReconstructionResult> = {}): PageReconstructionResult {
  return {
    routeSubjectId: 'route:dashboard',
    snapshotId: 'snp_1',
    status: 'RECONSTRUCTED',
    reason: 'COMPLETE',
    limitationCodes: [],
    retryable: false,
    extractorVersion: '2.0.0',
    legacyExtractor: false,
    page: page(),
    ...overrides,
  };
}

function respond(handlers: { graph?: unknown; page?: unknown }): void {
  apiGet.mockImplementation(async (path: string) => {
    if (path.includes('/page-reconstruction/')) {
      return handlers.page ?? { status: 'OK', data: reconstruction() };
    }
    return handlers.graph ?? { status: 'OK', data: graph() };
  });
}

beforeEach(() => {
  apiGet.mockReset();
});

describe('opening a route', () => {
  test('reaches a real reconstructed page rather than a fixture', async () => {
    respond({});

    const html = renderToStaticMarkup(
      await RouteWorkspaceScreen({ projectId: 'prj_1', query: { route: 'route:dashboard' } }),
    );

    expect(html).toContain('data-page-view="true"');
    expect(html).toContain('data-route-subject="route:dashboard"');
    // The page that arrived is the one the extractor built, not an empty shell.
    expect(html).toContain('data-root-count="1"');
  });

  test('names the route by its own path, not by its subject id', async () => {
    respond({});

    const html = renderToStaticMarkup(
      await RouteWorkspaceScreen({ projectId: 'prj_1', query: { route: 'route:dashboard' } }),
    );

    expect(html).toContain('data-route-label="/dashboard"');
  });

  test('keeps the catalogue inside the workspace rather than replacing it', async () => {
    respond({});

    const html = renderToStaticMarkup(
      await RouteWorkspaceScreen({ projectId: 'prj_1', query: { route: 'route:dashboard' } }),
    );

    // The hierarchy region is how somebody moves to the next route without
    // going back. A workspace that swallowed the catalogue would make every
    // route change a round trip through the list.
    expect(html).toContain('Application navigator');
    expect(html).toContain('pc-route-row');
  });

  test('asks for the page of the route that was opened, with its id encoded', async () => {
    const awkward = graph();
    respond({
      graph: {
        status: 'OK',
        data: {
          ...awkward,
          subjects: awkward.subjects.map((subject) => ({ ...subject, id: 'a/b?c' })),
        },
      },
    });

    await RouteWorkspaceScreen({ projectId: 'prj_1', query: { route: 'a/b?c' } });

    const requested = apiGet.mock.calls.map((call) => String(call[0]));
    // Encoded: a route id carrying URL syntax that reached the path unescaped
    // would ask for a different route and quietly answer about it.
    expect(requested.some((path) => path.includes('page-reconstruction/a%2Fb%3Fc'))).toBe(true);
  });

  test('says a route is not in this snapshot rather than asking for its page', async () => {
    respond({});

    const html = renderToStaticMarkup(
      await RouteWorkspaceScreen({ projectId: 'prj_1', query: { route: 'route:gone' } }),
    );

    expect(html).toContain('not in this snapshot');
    expect(html).not.toContain('data-page-view="true"');
    // Nothing is fetched for a route this analysis does not contain.
    const requested = apiGet.mock.calls.map((call) => String(call[0]));
    expect(requested.some((path) => path.includes('/page-reconstruction/'))).toBe(false);
  });

  test('forwards the selected snapshot to the page read', async () => {
    respond({});

    await RouteWorkspaceScreen({
      projectId: 'prj_1',
      snapshot: 'snp_other',
      query: { route: 'route:dashboard' },
    });

    const requested = apiGet.mock.calls.map((call) => String(call[0]));
    expect(requested.every((path) => path.includes('snapshot=snp_other'))).toBe(true);
  });
});

describe('a route with no reconstructed page', () => {
  test('explains the stored reason rather than interpreting a status code', async () => {
    respond({
      page: {
        status: 'OK',
        data: reconstruction({
          status: 'UNAVAILABLE',
          reason: 'EXTRACTION_FAILED',
          limitationCodes: ['PAGE_MODEL_EXTRACTION_FAILED'],
          page: null,
        }),
      },
    });

    const html = renderToStaticMarkup(
      await RouteWorkspaceScreen({ projectId: 'prj_1', query: { route: 'route:dashboard' } }),
    );

    expect(html).not.toContain('data-page-view="true"');
    expect(html).toContain('Source Bearings could not reconstruct this page');
    expect(html).not.toContain('RESOURCE_NOT_FOUND');
  });

  test('says a deferred route is pending, not unreadable', async () => {
    respond({
      page: {
        status: 'OK',
        data: reconstruction({
          status: 'UNAVAILABLE',
          reason: 'EXTRACTION_DEFERRED',
          retryable: true,
          page: null,
        }),
      },
    });

    const html = renderToStaticMarkup(
      await RouteWorkspaceScreen({ projectId: 'prj_1', query: { route: 'route:dashboard' } }),
    );

    expect(html).toContain('not reached before the analysis budget ran out');
  });

  test('says so, and draws no replica at all', async () => {
    respond({
      page: {
        status: 'UNAVAILABLE',
        code: 'RESOURCE_NOT_FOUND',
        message: 'No page was reconstructed for this route.',
        correlationId: 'cor_1',
      },
    });

    const html = renderToStaticMarkup(
      await RouteWorkspaceScreen({ projectId: 'prj_1', query: { route: 'route:dashboard' } }),
    );

    // No replica: an empty page replica is indistinguishable from a page that
    // genuinely contains nothing, and only one of those is true here.
    expect(html).not.toContain('data-page-view="true"');
    expect(html.toLowerCase()).toContain('not reconstructed');
    expect(html).toContain('RESOURCE_NOT_FOUND');
  });

  test('still lets the reader move on to another route', async () => {
    respond({
      page: {
        status: 'UNAVAILABLE',
        code: 'RESOURCE_NOT_FOUND',
        message: 'No page was reconstructed for this route.',
      },
    });

    const html = renderToStaticMarkup(
      await RouteWorkspaceScreen({ projectId: 'prj_1', query: { route: 'route:dashboard' } }),
    );

    expect(html).toContain('Application navigator');
  });
});

describe('with no route opened', () => {
  test('shows the hierarchy and no workspace', async () => {
    respond({});

    const html = renderToStaticMarkup(await RouteWorkspaceScreen({ projectId: 'prj_1', query: {} }));

    expect(html).not.toContain('data-page-view="true"');
    expect(html).toContain('Application navigator');
    // And it does not pay for a page nobody asked for.
    const requested = apiGet.mock.calls.map((call) => String(call[0]));
    expect(requested.some((path) => path.includes('/page-reconstruction/'))).toBe(false);
  });

  test('reports an unreadable graph rather than an empty application', async () => {
    respond({
      graph: {
        status: 'UNAVAILABLE',
        code: 'UPSTREAM_UNAVAILABLE',
        message: 'The analysis service did not respond.',
        correlationId: 'cor_2',
      },
    });

    const html = renderToStaticMarkup(await RouteWorkspaceScreen({ projectId: 'prj_1', query: {} }));

    expect(html).toContain('UPSTREAM_UNAVAILABLE');
    expect(html).not.toContain('data-page-view="true"');
  });
});
