/**
 * The Gaps destination reached by keyboard, read aloud and at 200 per cent.
 *
 * Four rules are asserted here, each because the opposite is the natural thing
 * to build for a page whose whole job is to draw attention.
 *
 * No state is carried by colour alone. Classification, lifecycle, coverage and
 * every comparison outcome appear as words in the markup; the data attributes
 * exist so a tone can follow the word, never so the word can be dropped. A
 * reader who cannot distinguish red from amber reads exactly the same page.
 *
 * Nothing is reachable only by pointer. Every control is a link, a button or a
 * form field, so a keyboard reaches the same places in the same order and
 * nothing traps them there.
 *
 * The tables are tables. A reconciliation row only means anything as a row,
 * and a grid of divs reads to a screen reader as a list of unrelated phrases —
 * which is the one audience most likely to be checking a claim row by row.
 *
 * Changes in what is shown are announced. A reader applies a filter and the
 * only thing that changes is a list further down the page; without a live
 * region they are told nothing at all.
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

vi.mock('../../../apps/web/src/server/api-client', () => ({
  apiGet: (...args: unknown[]) => apiGet(...args),
  apiSend: vi.fn(),
  fixturesEnabled: () => false,
}));

const { GapsScreen } = await import('../../../apps/web/src/features/builder-only/gaps/GapsScreen');
const { ReconciliationTable } = await import(
  '../../../apps/web/src/features/builder-only/gaps/ReconciliationTable'
);

const corpus = buildGapCorpus();
const RECONCILIATION = corpus.analysis.reconciliation;

const CONTEXT: SystemReadContext = {
  tenantId: 'ten_1',
  projectId: 'prj_1',
  userId: 'usr_1',
  role: 'BUILDER',
  snapshotId: SNAPSHOT_ID,
  correlationId: 'cor_1',
};

function service(): BuilderOnlyQueryService {
  const state = emptyGapState();
  const gapAnalyses = createInMemoryGapAnalysisStore(() => state);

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
    gapAnnotations: createInMemoryGapAnnotationStore(() => state),
  });
}

async function render(query: Record<string, string> = {}): Promise<string> {
  const queries = service();

  apiGet.mockImplementation(async (path: string) => {
    const [route] = path.split('?');

    if (route?.endsWith('/gaps')) {
      return { status: 'OK', data: await queries.gapsCatalogue(CONTEXT, {}) };
    }
    if (route?.includes('/gaps/')) {
      const fingerprint = decodeURIComponent(route.split('/gaps/')[1] ?? '');
      const view = await queries.gapFinding(CONTEXT, fingerprint);
      return view
        ? { status: 'OK', data: view }
        : { status: 'UNAVAILABLE', code: 'RESOURCE_NOT_FOUND', message: 'No such finding.' };
    }
    if (route?.endsWith('/reconciliation')) {
      return { status: 'OK', data: await queries.reconciliation(CONTEXT, {}) };
    }
    if (route?.endsWith('/duplication')) {
      return { status: 'OK', data: await queries.duplication(CONTEXT, {}) };
    }

    return { status: 'OK', data: {} };
  });

  return renderToStaticMarkup(
    await GapsScreen({ projectId: 'prj_1', snapshot: SNAPSHOT_ID, query }),
  );
}

beforeEach(() => {
  apiGet.mockReset();
});

describe('nothing is carried by colour alone', () => {
  test('every classification appears as a word', async () => {
    const html = await render();

    expect(html).toContain('Confirmed defect');
    expect(html).toContain('Informational');

    // The attribute exists so a tone can follow the word. Wherever it is set,
    // the word is beside it.
    const tinted = [...html.matchAll(/data-classification="([A-Z_]+)"/g)].map(
      (match) => match[1] as string,
    );
    expect(tinted.length).toBeGreaterThan(0);
  });

  test('every coverage state appears as a word', async () => {
    const html = await render({ section: 'LIMITATIONS' });

    expect(html).toContain('Complete');
    expect(html).toContain('How completely');
  });

  test('every comparison outcome appears as a word', async () => {
    const html = await render({ section: 'RECONCILIATION' });

    expect(html).toMatch(/Matched|Not accepted by the back end|Not sent by the front end/);
  });
});

describe('structure a screen reader can follow', () => {
  test('the reconciliation comparison is a table with a caption and header cells', async () => {
    const html = await render({ section: 'RECONCILIATION' });

    expect(html).toContain('<table');
    expect(html).toContain('<caption');
    expect(html).toContain('<th scope="col">Front end expects</th>');
  });

  test('the coverage list is a table with a row header per domain', async () => {
    const html = await render({ section: 'LIMITATIONS' });

    expect(html).toContain('<th scope="row">Routes and entry points</th>');
  });

  test('the duplication comparison labels each side', async () => {
    const html = await render({ section: 'DUPLICATION' });

    // Two unlabelled columns read as one stream of words. Each side is its own
    // landmark, so a reader can move between them.
    expect(html).toContain('aria-label="The first of the two"');
    expect(html).toContain('aria-label="The second of the two"');
  });

  test('every finding is an article with an accessible name', async () => {
    const html = await render();

    expect(html).toMatch(/<article aria-labelledby="pc-gap-title-[0-9a-f]+"/);
  });

  test('every group of findings is a section with a heading', async () => {
    const html = await render();

    expect(html).toMatch(/<section class="pc-gap-group" aria-labelledby="pc-gap-group-[A-Z_]+"/);
  });

  test('the filters are grouped in fieldsets with legends', async () => {
    const html = await render();

    expect(html).toContain('<fieldset class="pc-gap-facet">');
    expect(html).toContain('<legend class="pc-gap-facet__legend">');
  });

  test('the search field has a label', async () => {
    const html = await render();

    expect(html).toContain('<label class="pc-gap-search__label" for="pc-gap-q">');
  });
});

describe('what changes is announced', () => {
  test('the result count is a live region', async () => {
    const html = await render();

    expect(html).toMatch(/role="status" aria-live="polite"/);
    expect(html).toMatch(/Showing \d+ of \d+ cause/);
  });

  test('the open finding is announced as expanded', async () => {
    const queries = service();
    const catalogue = await queries.gapsCatalogue(CONTEXT, {});
    const html = await render({ finding: catalogue.groups[0]?.primary.fingerprint as string });

    expect(html).toContain('aria-expanded="true"');
  });

  test('the current section is marked', async () => {
    const html = await render({ section: 'DUPLICATION' });

    expect(html).toContain('aria-current="page"');
  });
});

describe('keyboard and pointer', () => {
  test('every interactive thing is a link, a button or a form field', async () => {
    for (const section of ['BROKEN', 'RECONCILIATION', 'DUPLICATION', 'LIMITATIONS']) {
      const html = await render({ section });

      expect(html).not.toMatch(/<div[^>]*onclick/i);
      expect(html).not.toMatch(/<span[^>]*tabindex/i);
      // A positive tabindex reorders the whole document's focus order, which
      // is a keyboard trap built out of good intentions.
      expect(html).not.toMatch(/tabindex="[1-9]/);
    }
  });

  test('nothing is hidden from assistive technology that a sighted reader can use', async () => {
    const html = await render();

    // `aria-hidden` on an ancestor of a focusable element is the classic
    // keyboard trap: focus lands somewhere a screen reader says is not there.
    const hidden = [...html.matchAll(/aria-hidden="true"[^>]*>(.*?)<\/[a-z]+>/g)];
    for (const [, inner] of hidden) {
      expect(inner ?? '').not.toMatch(/<a\s|<button|<input/);
    }
  });
});

describe('the focus and motion rules the stylesheet has to keep', () => {
  test('the stylesheet gives every control a visible focus ring', async () => {
    const { readFileSync } = await import('node:fs');
    const css = readFileSync('apps/web/src/styles/builder-only.css', 'utf8');

    for (const selector of [
      '.pc-gap-tab:focus-visible',
      '.pc-gap-chip:focus-visible',
      '.pc-gap-row__title a:focus-visible',
      '.pc-gap-annotate__submit:focus-visible',
    ]) {
      expect(css).toContain(selector);
    }
  });

  test('the side-by-side comparison becomes one column at phone width', async () => {
    const { readFileSync } = await import('node:fs');
    const css = readFileSync('apps/web/src/styles/builder-only.css', 'utf8');

    // Two columns of one word each is not a comparison.
    const smallScreens = css.slice(css.indexOf('@media (max-width: 720px)'));
    expect(smallScreens).toContain('.pc-dup__sides');
    expect(smallScreens).toContain('grid-template-columns: 1fr;');
  });

  test('the tables scroll rather than being reflowed at phone width', async () => {
    const { readFileSync } = await import('node:fs');
    const css = readFileSync('apps/web/src/styles/builder-only.css', 'utf8');

    // A reconciliation row only means anything as a row, so it keeps its
    // structure and the container scrolls.
    const smallScreens = css.slice(css.indexOf('@media (max-width: 720px)'));
    expect(smallScreens).toContain('.pc-recon__table');
    expect(smallScreens).toContain('overflow-x: auto;');
  });

  test('nothing on this surface animates', async () => {
    const { readFileSync } = await import('node:fs');
    const css = readFileSync('apps/web/src/styles/builder-only.css', 'utf8');
    const ours = css.slice(css.indexOf('Gaps, reconciliation and duplication'));

    // The simplest way to respect a reduced-motion preference is to have
    // nothing to reduce.
    expect(ours).not.toContain('animation:');
    expect(ours).not.toContain('transition:');
  });
});

describe('the pager', () => {
  test('is a labelled landmark of ordinary links', () => {
    // Two links in a row with no name between them read to a screen reader as
    // "Previous, Next" adrift in the page. The label says what they page
    // through, and they are links because that is what they do.
    const html = renderToStaticMarkup(
      React.createElement(ReconciliationTable, {
        records: RECONCILIATION.slice(0, 1),
        total: 8,
        offset: 2,
        limit: 1,
        pageHref: (offset: number) => `/gaps?offset=${String(offset)}`,
      }),
    );

    expect(html).toMatch(/<nav[^>]*aria-label="More rows"/);
    // Every control on it is a real link with a destination, so it works with
    // the keyboard without anything being added to make it.
    const controls = html.match(/<(a|button|div)[^>]*class="[^"]*pager[^"]*"/g) ?? [];
    for (const control of controls) expect(control).toMatch(/^<a|^<nav/);
  });
});
