/**
 * The first thing a builder sees, and the easiest place to lie.
 *
 * Overview answers "what am I looking at?" for somebody who does not know
 * their own application — which makes it almost entirely counts, and a count
 * is the single most dangerous thing this product renders. `0 redirects` and
 * `nothing here reads redirects` are the same pixels and opposite meanings,
 * and the reader most likely to be misled is the one who came here precisely
 * because they cannot tell the difference.
 *
 * So one rule runs through every assertion: a number appears only when the
 * domain that produced it says it may, and where it may not, the screen says
 * why in words. The second rule is newer and just as load-bearing: a number a
 * reader cannot act on is a fact withheld, so every count that is shown opens
 * the routes behind it.
 */
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, test, vi } from 'vitest';

const apiGet = vi.fn();

vi.mock('../../apps/web/src/server/api-client', () => ({
  apiGet: (...args: unknown[]) => apiGet(...args),
  apiSend: vi.fn(),
  fixturesEnabled: () => false,
}));

import { OverviewScreen } from '../../apps/web/src/features/builder-only/overview';
import type {
  ApplicationKnowledgeGraphDto,
  KnowledgeDomain,
  KnowledgeDomainCoverage,
} from '../../packages/contracts/src';
import { KNOWLEDGE_DOMAINS } from '../../packages/contracts/src';
import { appRouterGraph } from './routes/fixtures';

function coverage(
  overrides: Partial<Record<KnowledgeDomain, KnowledgeDomainCoverage['state']>> = {},
): KnowledgeDomainCoverage[] {
  return KNOWLEDGE_DOMAINS.map((domain) => ({
    domain,
    state: overrides[domain] ?? 'UNAVAILABLE',
    limitationCodes: (overrides[domain] ?? 'UNAVAILABLE') === 'AVAILABLE' ? [] : ['NOT_COVERED'],
  }));
}

const READABLE = coverage({ ROUTES: 'AVAILABLE', ACTIONS: 'AVAILABLE' });

const CONTEXT = {
  projectId: 'prj_1',
  repository: 'acme/shop',
  branch: 'main',
  commitSha: 'c0ffee1',
  snapshotId: 'snp_2',
  modelState: 'CURRENT',
  modelStateExplanation: 'Read.',
  extractionCompleteness: 1,
  unresolvedCount: 1,
  roleProjection: 'BUILDER',
  lastExtractedAt: '2026-09-19T09:00:00.000Z',
};

interface Responses {
  readonly graph?: unknown;
  readonly context?: unknown;
  readonly snapshots?: unknown;
  readonly previousGraph?: unknown;
}

function respond(responses: Responses = {}): void {
  apiGet.mockImplementation(async (path: string) => {
    if (path.includes('/snapshots')) {
      return responses.snapshots ?? { status: 'OK', data: { snapshots: [] } };
    }
    if (path.includes('/system/')) {
      return responses.context ?? { status: 'OK', data: { context: CONTEXT } };
    }
    if (path.includes('snapshot=snp_1')) {
      return responses.previousGraph ?? { status: 'OK', data: appRouterGraph(READABLE) };
    }
    return responses.graph ?? { status: 'OK', data: appRouterGraph(READABLE) };
  });
}

async function render(
  responses: Responses = {},
  options: { application?: string } = {},
): Promise<string> {
  respond(responses);
  return renderToStaticMarkup(
    await OverviewScreen({ projectId: 'prj_1', application: options.application }),
  );
}

beforeEach(() => {
  apiGet.mockReset();
});

describe('what was analysed', () => {
  test('names the repository, branch, commit and snapshot before saying anything about them', async () => {
    const html = await render();

    expect(html).toContain('acme/shop');
    expect(html).toContain('main');
    expect(html).toContain('c0ffee1');
    expect(html).toContain('snp_2');
  });

  test('says a fact is not recorded rather than filling in a plausible one', async () => {
    const html = await render({
      context: { status: 'UNAVAILABLE', code: 'UPSTREAM_UNAVAILABLE', message: 'No context.' },
    });

    expect(html).toContain('Not recorded');
    expect(html).toContain('Snapshot details unavailable');
  });
});

describe('the plain-language summary', () => {
  test('describes the repository in sentences built from the counts below', async () => {
    const html = await render();

    expect(html).toContain('This repository contains two applications');
    expect(html).toContain('Next.js App Router');
    expect(html).toContain('page routes');
  });

  test('says what it could not establish instead of leaving the sentence out', async () => {
    const html = await render({ graph: { status: 'OK', data: appRouterGraph(coverage()) } });

    expect(html).toContain('Route extraction did not cover this commit');
    expect(html).not.toMatch(/\d+ page routes/);
  });
});

describe('applications', () => {
  test('lists each application with its framework, root and route count', async () => {
    const html = await render();

    expect(html).toContain('Applications in this repository');
    expect(html).toContain('apps/web');
    expect(html).toContain('apps/admin');
    expect(html).toContain('All applications');
  });

  test('counts only the selected application once one is chosen', async () => {
    const html = await render({}, { application: 'app_admin' });

    expect(html).toContain('Admin has 2 page routes');
    expect(html).toContain('aria-current="true"');
  });

  test('keeps the selected application in every link it offers', async () => {
    const html = await render({}, { application: 'app_admin' });

    expect(html).toContain('app=app_admin');
  });
});

describe('what this application contains', () => {
  test('counts every route kind the framework distinguishes', async () => {
    const html = await render();

    for (const label of [
      'Page routes',
      'API routes',
      'Redirects',
      'Layouts',
      'Route groups',
      'Dynamic routes',
      'Catch-all routes',
      'Parallel routes',
      'Intercepting routes',
    ]) {
      expect(html).toContain(label);
    }
  });

  test('makes every shown count open the routes behind it', async () => {
    const html = await render();

    expect(html).toContain('kind=REDIRECT');
    expect(html).toContain('segment=CATCH_ALL');
    expect(html).toContain('reach=NO_INBOUND_EVIDENCE');
    expect(html).toContain('show these routes');
  });

  test('shows the reason instead of a number where the domain did not run', async () => {
    const html = await render({
      graph: { status: 'OK', data: appRouterGraph(coverage({ ROUTES: 'AVAILABLE' })) },
    });

    // Relationship extraction did not run, so gates and inbound paths are not
    // counted — and are not rendered as zero.
    expect(html).toContain('Unavailable');
    expect(html).toContain('NOT_COVERED');
  });

  test('never renders a zero for an application Procli could not read', async () => {
    const html = await render({
      graph: {
        status: 'OK',
        data: { ...appRouterGraph(coverage()), subjects: [], relationships: [] },
      },
    });

    expect(html).not.toMatch(/>\s*0\s*</);
  });
});

describe('how the application is organised', () => {
  test('previews the top of the structure and offers the whole of it', async () => {
    const html = await render();

    expect(html).toContain('How this application is organised');
    expect(html).toContain('(marketing)');
    expect(html).toContain('not in the URL');
    expect(html).toContain('Explore all routes');
  });

  test('is a preview, not the tree', async () => {
    const html = await render();
    const rows = html.split('pc-bo-tree__row').length - 1;

    // The preview is capped; the deepest branches are not in it.
    expect(rows).toBeGreaterThan(0);
    expect(rows).toBeLessThanOrEqual(14);
  });

  test('opens the deeper structure on request, and says which view is shown', async () => {
    respond();
    const skeleton = renderToStaticMarkup(await OverviewScreen({ projectId: 'prj_1' }));
    respond();
    const structure = renderToStaticMarkup(
      await OverviewScreen({ projectId: 'prj_1', tree: 'structure' }),
    );

    const rows = (html: string): number => html.split('pc-bo-tree__row').length - 1;
    expect(rows(structure)).toBeGreaterThan(rows(skeleton));
    expect(structure).toMatch(/aria-current="true"[^>]*>Show structure/);
    expect(skeleton).toMatch(/aria-current="true"[^>]*>Show skeleton/);
    // The switch is a link, so the choice is a URL like every other one here.
    expect(skeleton).toContain('tree=structure');
  });
});

describe('the scan header', () => {
  const CONNECTED = {
    status: 'OK',
    data: {
      connected: [
        {
          repositoryId: 'repo_7',
          projectId: 'prj_1',
          fullName: 'acme/shop',
          defaultBranch: 'main',
          latestRun: { state: 'COMPLETED' },
        },
      ],
    },
  };

  function respondWithConnections(connections: unknown): void {
    respond();
    const fallback = apiGet.getMockImplementation()!;
    apiGet.mockImplementation(async (path: string) =>
      path === '/api/repositories/connected' ? connections : fallback(path),
    );
  }

  test('names the repository and when it was scanned, in words', async () => {
    const html = await render();

    expect(html).toContain('acme/shop');
    expect(html).toContain('Scanned at');
    // "Sep" or "Sept", depending on the ICU data the runtime ships with.
    expect(html).toMatch(/19 Sept? 2026, 09:00 UTC/);
  });

  test('offers a rerun of this project’s repository when it is connected', async () => {
    respondWithConnections(CONNECTED);
    const html = renderToStaticMarkup(await OverviewScreen({ projectId: 'prj_1' }));

    expect(html).toContain('Rerun the scan');
    expect(html).toContain('name="repositoryId" value="repo_7"');
    expect(html).toContain('Change the repo');
  });

  test('does not offer a second run while one is in flight', async () => {
    respondWithConnections({
      ...CONNECTED,
      data: { connected: [{ ...CONNECTED.data.connected[0], latestRun: { state: 'EXTRACTING' } }] },
    });
    const html = renderToStaticMarkup(await OverviewScreen({ projectId: 'prj_1' }));

    expect(html).toContain('Scan running');
    expect(html).toMatch(/<button[^>]*disabled/);
  });

  test('sends the reader to connect the repository when there is nothing to rerun', async () => {
    respondWithConnections({ status: 'UNAVAILABLE', code: 'HTTP_503', message: 'Down.' });
    const html = renderToStaticMarkup(await OverviewScreen({ projectId: 'prj_1' }));

    expect(html).toContain('Rerun the scan');
    expect(html).not.toContain('name="repositoryId"');
    expect(html).toContain('href="/understand/repositories"');
  });

  test('says a refused rerun was refused, with the server’s code', async () => {
    respond();
    const html = renderToStaticMarkup(
      await OverviewScreen({ projectId: 'prj_1', scanError: 'RATE_LIMITED' }),
    );

    expect(html).toContain('The scan could not be started');
    expect(html).toContain('RATE_LIMITED');
  });
});

describe('where to start', () => {
  test('gives every suggestion a structural reason', async () => {
    const html = await render();

    expect(html).toContain('The home entry');
    expect(html).toContain('Most linked-to routes');
    expect(html).toContain('leading here');
    expect(html).toContain('route=rt_web_home');
  });

  test('says it cannot suggest anything rather than showing an empty list', async () => {
    const html = await render({ graph: { status: 'OK', data: appRouterGraph(coverage()) } });

    expect(html).toContain('cannot suggest a starting point');
  });
});

describe('how complete the reading is', () => {
  test('reports all nine domains separately, in words, with what each one covers', async () => {
    const html = await render();

    for (const domain of [
      'Routes',
      'Page structure',
      'Styling',
      'Actions and links',
      'States',
      'Journeys',
      'Data flow',
      'Reconciliation',
      'Duplication',
    ]) {
      expect(html).toContain(domain);
    }

    expect(html).toContain('Not analysed');
    expect(html).toContain('NOT_COVERED');
    expect(html).toContain('Which addresses exist and how they are organised.');
  });

  test('distinguishes partial coverage from complete coverage', async () => {
    const html = await render({
      graph: {
        status: 'OK',
        data: appRouterGraph(coverage({ ROUTES: 'AVAILABLE', PAGE_STRUCTURE: 'PARTIAL' })),
      },
    });

    expect(html).toContain('Partial');
  });
});

describe('what changed', () => {
  test('says there is nothing comparable rather than inventing a diff', async () => {
    // This snapshot is listed, and it is the only analysed one: the absence of
    // a comparison belongs to the project rather than to Procli.
    const html = await render({
      snapshots: {
        status: 'OK',
        data: {
          snapshots: [
            { snapshotId: 'snp_2', capturedAt: '2026-09-19T09:00:00.000Z', analysed: true },
          ],
        },
      },
    });

    expect(html).toContain('no earlier analysed snapshot');
  });

  test('compares against the previous analysed snapshot when there is one', async () => {
    const html = await render({
      snapshots: {
        status: 'OK',
        data: {
          snapshots: [
            { snapshotId: 'snp_2', capturedAt: '2026-09-19T09:00:00.000Z', analysed: true },
            { snapshotId: 'snp_1', capturedAt: '2026-09-18T09:00:00.000Z', analysed: true },
          ],
        },
      },
      previousGraph: {
        status: 'OK',
        data: {
          ...appRouterGraph(READABLE),
          subjects: appRouterGraph(READABLE).subjects.filter(
            (subject) => subject.id !== 'rt_web_pricing',
          ),
        },
      },
    });

    expect(html).toContain('Compared against snp_1');
    expect(html).toContain('Routes added');
  });

  test('says so when this snapshot is not in the list at all', async () => {
    const html = await render({
      snapshots: {
        status: 'OK',
        data: {
          snapshots: [
            { snapshotId: 'snp_other', capturedAt: '2026-09-18T09:00:00.000Z', analysed: true },
          ],
        },
      },
    });

    expect(html).toContain('not in this project’s list of analysed snapshots');
    expect(html).not.toContain('no earlier analysed snapshot');
  });

  test('says the list could not be read rather than that nothing changed', async () => {
    const html = await render({
      snapshots: { status: 'UNAVAILABLE', code: 'UPSTREAM_UNAVAILABLE', message: 'No list.' },
    });

    // The page survives — a change summary is the least important thing here.
    expect(html).toContain('What this application contains');
    // And the two blank spaces stay different facts.
    expect(html).toContain('could not be read');
    expect(html).toContain('not the same as nothing having changed');
    expect(html).not.toContain('no earlier analysed snapshot');
  });
});

describe('what to look at next', () => {
  test('names the number behind every suggestion, and links to it', async () => {
    const html = await render();

    expect(html).toContain('What to look at next');
    expect(html).toContain('unresolved destination');
    expect(html).toContain('unresolved=1');
  });

  test('says an unread area is unread rather than counting it as clean', async () => {
    const html = await render();

    expect(html).toMatch(/\d of 9 areas were not fully read/);
  });
});

describe('a failed read', () => {
  test('reports the code rather than an empty application', async () => {
    apiGet.mockResolvedValue({
      status: 'UNAVAILABLE',
      code: 'SNAPSHOT_NOT_FOUND',
      message: 'No snapshot has been captured for this project.',
      correlationId: 'cor_9',
    });

    const html = renderToStaticMarkup(await OverviewScreen({ projectId: 'prj_1' }));

    expect(html).toContain('SNAPSHOT_NOT_FOUND');
    expect(html).not.toMatch(/>\s*0\s*</);
  });
});
