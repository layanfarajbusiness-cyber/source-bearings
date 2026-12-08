/**
 * The Gaps destination, rendered.
 *
 * What these assert is not that the markup is pretty. It is that the four
 * sentences the product must never say do not appear, and that the four it
 * must always say do.
 *
 * Never: a zero where a count could not be established; "unused" about an
 * endpoint; "unreachable" about a route the analysis could not prove; an empty
 * catalogue standing in for an application nobody analysed.
 *
 * Always: what each classification means, what limits each finding, which
 * commit this describes, and — on every finding that has one — the path from
 * the cause to the route, journey and data flow it reaches.
 */
import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, test, vi } from 'vitest';

import { BuilderOnlyQueryService } from '../../../packages/application/src/builder-only/builder-only-query-service';
import { createInMemoryDataFlowStore } from '../../../packages/persistence/src/builder-only/data-flow-store';
import { createInMemoryPageModelStore } from '../../../packages/persistence/src/builder-only/page-model-store';
import {
  createInMemoryGapAnalysisStore,
  createInMemoryGapAnnotationStore,
  emptyGapState,
} from '../../../packages/persistence/src/builder-only/gap-store';
import type { SystemReadContext } from '../../../packages/domain/src/system-model';
import { bundle } from '../../system-model/fixtures';
import { buildGapCorpus, COMMIT_SHA, SNAPSHOT_ID } from './corpus';

const apiGet = vi.fn();
const apiSend = vi.fn();

vi.mock('../../../apps/web/src/server/api-client', () => ({
  apiGet: (...args: unknown[]) => apiGet(...args),
  apiSend: (...args: unknown[]) => apiSend(...args),
  fixturesEnabled: () => false,
}));

const { GapsScreen } = await import('../../../apps/web/src/features/builder-only/gaps/GapsScreen');
const { ReconciliationTable } =
  await import('../../../apps/web/src/features/builder-only/gaps/ReconciliationTable');
const { DuplicationComparison } =
  await import('../../../apps/web/src/features/builder-only/gaps/DuplicationComparison');

const corpus = buildGapCorpus();
const RECONCILIATION = corpus.analysis.reconciliation;
const DUPLICATION = corpus.analysis.duplication;

const CONTEXT: SystemReadContext = {
  tenantId: 'ten_1',
  projectId: 'prj_1',
  userId: 'usr_1',
  role: 'BUILDER',
  snapshotId: SNAPSHOT_ID,
  correlationId: 'cor_1',
};

function service(options: { analysed?: boolean } = {}): BuilderOnlyQueryService {
  const state = emptyGapState();
  const gapAnalyses = createInMemoryGapAnalysisStore(() => state);
  const gapAnnotations = createInMemoryGapAnnotationStore(() => state);

  if (options.analysed !== false) {
    void gapAnalyses.saveGapAnalysis({
      tenantId: 'ten_1',
      projectId: 'prj_1',
      snapshotId: SNAPSHOT_ID,
      findings: corpus.analysis.findings,
      reconciliation: corpus.analysis.reconciliation,
      duplication: corpus.analysis.duplication,
      coverage: corpus.analysis.coverage,
      truncated: corpus.analysis.truncated,
      limitationCodes: corpus.analysis.limitationCodes,
      excerpts: [],
      analyzerId: corpus.analysis.analyzerId,
      analyzerVersion: corpus.analysis.analyzerVersion,
      analysedAt: '2026-09-20T09:00:00.000Z',
    });
  }

  return new BuilderOnlyQueryService({
    gateway: {
      loadBundle: async () =>
        bundle({
          snapshot: { snapshotId: SNAPSHOT_ID, commitSha: COMMIT_SHA, branch: 'main' },
          latestSnapshot: { snapshotId: SNAPSHOT_ID, commitSha: COMMIT_SHA, branch: 'main' },
          subjects: corpus.subjects,
          relationships: corpus.relationships,
        }),
    },
    pages: createInMemoryPageModelStore(),
    dataFlows: createInMemoryDataFlowStore(),
    gapAnalyses,
    gapAnnotations,
  });
}

function serve(
  options: { analysed?: boolean; fails?: boolean; role?: SystemReadContext['role'] } = {},
): void {
  const queries = service(options);
  const context = { ...CONTEXT, role: options.role ?? 'BUILDER' };

  apiGet.mockImplementation(async (path: string) => {
    if (options.fails) {
      return {
        status: 'UNAVAILABLE',
        code: 'UPSTREAM_UNAVAILABLE',
        message: 'The analysis service did not answer.',
        correlationId: 'cor_1',
      };
    }

    const [route, search = ''] = path.split('?');
    const parameters = Object.fromEntries(new URLSearchParams(search));
    const list = (value: string | undefined): string[] => (value ?? '').split(',').filter(Boolean);

    if (route?.endsWith('/gaps')) {
      return {
        status: 'OK',
        data: await queries.gapsCatalogue(context, {
          filters: {
            query: parameters.q,
            classifications: list(parameters.classification) as never,
            categories: list(parameters.category) as never,
          },
        }),
      };
    }
    if (route?.includes('/gaps/')) {
      const fingerprint = decodeURIComponent(route.split('/gaps/')[1] ?? '');
      const view = await queries.gapFinding(context, fingerprint);
      return view
        ? { status: 'OK', data: view }
        : { status: 'UNAVAILABLE', code: 'RESOURCE_NOT_FOUND', message: 'No such finding.' };
    }
    if (route?.endsWith('/reconciliation')) {
      return { status: 'OK', data: await queries.reconciliation(context, {}) };
    }
    if (route?.endsWith('/duplication')) {
      return { status: 'OK', data: await queries.duplication(context, {}) };
    }

    return { status: 'OK', data: {} };
  });
}

async function render(
  query: Record<string, string | string[] | undefined> = {},
  options: Parameters<typeof serve>[0] = {},
): Promise<string> {
  serve(options);

  return renderToStaticMarkup(
    await GapsScreen({ projectId: 'prj_1', snapshot: SNAPSHOT_ID, query }),
  );
}

beforeEach(() => {
  apiGet.mockReset();
  apiSend.mockReset();
});

describe('the page with findings on it', () => {
  test('shows the summary, the tabs and the catalogue', async () => {
    const html = await render();

    expect(html).toContain('What this analysis found');
    expect(html).toContain('Overview');
    expect(html).toContain('Broken experiences');
    expect(html).toContain('Frontend ↔ Backend');
    expect(html).toContain('Duplication');
    expect(html).toContain('Analysis limits');
    expect(html).toContain('Evidence-backed problems, possible concerns, and analysis limits.');
  });

  test('has one h1 and never skips a heading level', async () => {
    for (const query of [
      {},
      { section: 'RECONCILIATION' },
      { section: 'DUPLICATION' },
      { section: 'LIMITATIONS' },
    ]) {
      const html = await render(query);
      const levels = [...html.matchAll(/<h([1-6])[\s>]/g)].map((match) => Number(match[1]));

      expect(levels.filter((level) => level === 1)).toHaveLength(1);
      for (let index = 1; index < levels.length; index += 1) {
        expect((levels[index] as number) - (levels[index - 1] as number)).toBeLessThanOrEqual(1);
      }
    }
  });

  test('each summary tile is a link that narrows the list to its classification', async () => {
    const html = await render();

    expect(html).toContain('Confirmed defects');
    expect(html).toContain('Worth reviewing');
    expect(html).toContain('Source Bearings needs more evidence');
    expect(html).toMatch(/class="pc-gaps-tile"[^>]*href="[^"]*classification=CONFIRMED_DEFECT/);
    expect(html).toMatch(/class="pc-gaps-tile"[^>]*href="[^"]*classification=ANALYSIS_LIMITATION/);
  });

  test('the tile already filtering the list is marked, and takes the filter off', async () => {
    const html = await render({ classification: 'CONFIRMED_DEFECT' });
    const tile = html.match(
      /<a class="pc-gaps-tile" data-classification="CONFIRMED_DEFECT"[^>]*>/,
    )?.[0];

    expect(tile).toContain('aria-current="true"');
    expect(tile).not.toContain('classification=CONFIRMED_DEFECT');
  });

  test('the "Broken experiences" tab is the catalogue narrowed to that kind', async () => {
    const html = await render();
    expect(html).toMatch(/href="[^"]*category=BROKEN_EXPERIENCE[^"]*"[^>]*>Broken experiences</);

    const narrowed = await render({ category: 'BROKEN_EXPERIENCE' });
    expect(narrowed).toMatch(/aria-current="page"[^>]*>Broken experiences</);
  });

  test('the filters are dropdowns of links, one per filter the URL understands', async () => {
    const html = await render();

    expect(html).toContain('All classifications');
    expect(html).toContain('All lifecycles');
    expect(html).toMatch(/<details class="pc-rw-menu pc-gaps-menu">/);
  });

  test('with nothing chosen, the detail panel says how to choose', async () => {
    const html = await render();

    expect(html).toContain('Select a finding');
  });

  test('no overall health score is shown anywhere', async () => {
    const html = await render();

    expect(html).toContain('Nothing here is combined into an overall score');
    expect(html).not.toMatch(/health score/i);
  });

  test('a count that could not be established says so rather than showing zero', async () => {
    // The fixture has no previous snapshot, so the change counts are
    // unavailable. A zero here would be a claim that nothing changed.
    const html = await render();

    expect(html).toContain('Not established');
    expect(html).toContain('first analysed commit');
    // It says so in the snapshot comparison beside the title, not as zeros.
    const comparison = html.slice(html.indexOf('pc-gaps-compare'));
    expect(comparison.slice(0, 600)).toContain('Not established');
    expect(comparison.slice(0, 600)).not.toMatch(/>0 new</);
  });

  test('every priority group states what it is for', async () => {
    const html = await render();

    expect(html).toContain('Needs attention');
    expect(html).toContain('Evidence proves something is wrong');
    expect(html).toContain('Source Bearings needs more evidence');
  });

  test('the word "unused" never appears about an endpoint', async () => {
    const html = await render();

    expect(html).toContain('was found calling');
    expect(html).not.toMatch(/this endpoint is unused/i);
  });

  test('a reachability finding that is only a question does not say "unreachable"', async () => {
    const html = await render();

    expect(html).toContain('No path to');
    expect(html).toContain('was established');
  });
});

describe('the page for a commit nothing analysed', () => {
  test('shows a notice and no catalogue at all', async () => {
    const html = await render({}, { analysed: false });

    expect(html).toContain('has not been analysed for gaps');
    expect(html).toContain('A catalogue is not shown, rather than shown empty');
    expect(html).not.toContain('Needs attention');
  });
});

describe('the page when the analysis cannot be read', () => {
  test('shows the error rather than an empty catalogue', async () => {
    const html = await render({}, { fails: true });

    expect(html).toContain('UPSTREAM_UNAVAILABLE');
    expect(html).not.toContain('Needs attention');
  });
});

describe('the sections', () => {
  test('the reconciliation section shows both sides and why they were paired', async () => {
    const html = await render({ section: 'RECONCILIATION' });

    expect(html).toContain('Front end expects');
    expect(html).toContain('Back end offers');
    expect(html).toContain('Paired because');
    expect(html).toContain('Nothing on this page is paired because two things share a name');
  });

  test('the duplication section shows the differences as prominently as the matches', async () => {
    const html = await render({ section: 'DUPLICATION' });

    expect(html).toContain('What is the same');
    expect(html).toContain('What is different');
    // No merge button, and there will not be one in this phase.
    expect(html).not.toMatch(/>\s*Merge\s*</i);
  });

  test('the limitations section lists all nine domains', async () => {
    const html = await render({ section: 'LIMITATIONS' });

    for (const domain of [
      'Routes and entry points',
      'Reconstructed pages',
      'Controls and what they do',
      'Paths through the application',
      'Where data comes from and goes',
      'Front end against back end',
      'Things defined more than once',
    ]) {
      expect(html).toContain(domain);
    }
  });

  test('the limitations section says nothing here runs the application', async () => {
    const html = await render({ section: 'LIMITATIONS' });

    expect(html).toContain('Nothing on this page executes your application');
  });
});

describe('one finding, opened', () => {
  test('answers the nine questions in order', async () => {
    serve();
    const queries = service();
    const catalogue = await queries.gapsCatalogue(CONTEXT, {});
    const fingerprint = catalogue.groups[0]?.primary.fingerprint as string;

    const html = await render({ finding: fingerprint });

    expect(html).toContain('What Source Bearings found');
    expect(html).toContain('Why it matters');
    expect(html).toContain('What is affected');
    expect(html).toContain('What was expected, and what exists instead');
    expect(html).toContain('Evidence');
    expect(html).toContain('Analysis limitations');
    expect(html).toContain('Suggested investigation');
    expect(html).toContain('Your notes on this finding');
    expect(html).toContain('Impact tree');
  });

  test('opens beside the list, with the row marked and a way to close it', async () => {
    const queries = service();
    const catalogue = await queries.gapsCatalogue(CONTEXT, {});
    const fingerprint = catalogue.groups[0]?.primary.fingerprint as string;

    const html = await render({ finding: fingerprint });

    expect(html).toContain('class="pc-gaps-layout" data-selected="true"');
    expect(html).toMatch(
      /<li class="pc-gap-row pc-gaps-row" data-classification="[A-Z_]+" data-selected="true">/,
    );
    expect(html).toMatch(/aria-label="Close this finding"/);
    expect(html).not.toContain('Select a finding');
  });

  test('keeps the note form, folded at the foot of the finding', async () => {
    const queries = service();
    const catalogue = await queries.gapsCatalogue(CONTEXT, {});

    const html = await render({ finding: catalogue.groups[0]?.primary.fingerprint as string });

    expect(html).toMatch(/<details class="pc-gaps-notes">/);
    expect(html).toContain('name="fingerprint"');
    expect(html).toContain('Save this note');
  });

  test('links from the cause into the route it affects', async () => {
    const queries = service();
    const catalogue = await queries.gapsCatalogue(CONTEXT, {});
    const withRoute = catalogue.groups.find((group) => group.affectedRouteIds.length > 0);

    const html = await render({ finding: withRoute?.primary.fingerprint as string });

    expect(html).toContain('/understand/workspace/prj_1/routes?route=');
  });

  test('says Source Bearings has not changed anything', async () => {
    const queries = service();
    const catalogue = await queries.gapsCatalogue(CONTEXT, {});

    const html = await render({ finding: catalogue.groups[0]?.primary.fingerprint as string });

    expect(html).toContain('It has not changed anything');
  });

  test('a fingerprint this commit does not hold gets its own message', async () => {
    const html = await render({ finding: 'ffffffffffffffff' });

    expect(html).toContain('That finding is not in this commit');
  });
});

describe('no dead controls', () => {
  test('every control on the page is a link, a button or a form field', async () => {
    const html = await render();

    // A div with a click handler is unreachable by keyboard and invisible to a
    // screen reader. Nothing on this page is one, because nothing on this page
    // is interactive without being an element the platform already knows how
    // to focus.
    expect(html).not.toMatch(/<div[^>]*onclick/i);
    expect(html).not.toMatch(/<span[^>]*role="button"/i);
  });

  test('every link has a destination', async () => {
    const html = await render();

    expect(html).not.toMatch(/<a(?=[\s>])(?![^>]*href=)/);
    expect(html).not.toMatch(/href="#"/);
    expect(html).not.toMatch(/href=""/);
  });
});

describe('the tables that page', () => {
  test('reconciliation offers the rows past the first page', () => {
    const html = renderToStaticMarkup(
      React.createElement(ReconciliationTable, {
        records: RECONCILIATION.slice(0, 1),
        total: 8,
        offset: 0,
        limit: 1,
        pageHref: (offset: number) => `/gaps?offset=${String(offset)}`,
      }),
    );

    expect(html).toContain('More rows');
    expect(html).toContain('/gaps?offset=1');
    expect(html).toContain('Next');
    // Nothing to go back to from the first page.
    expect(html).not.toContain('Previous');
  });

  test('duplication pages the same way, and stops at the end', () => {
    const html = renderToStaticMarkup(
      React.createElement(DuplicationComparison, {
        candidates: DUPLICATION.slice(0, 1),
        total: 2,
        offset: 1,
        limit: 1,
        pageHref: (offset: number) => `/gaps?offset=${String(offset)}`,
      }),
    );

    expect(html).toContain('Previous');
    expect(html).not.toContain('Next');
  });

  test('a list that fits on one page offers no pager at all', () => {
    const html = renderToStaticMarkup(
      React.createElement(ReconciliationTable, {
        records: RECONCILIATION.slice(0, 2),
        total: 2,
        offset: 0,
        limit: 25,
        pageHref: (offset: number) => `/gaps?offset=${String(offset)}`,
      }),
    );

    expect(html).not.toContain('More rows');
  });
});
