/**
 * A reader's own words, and the wall between them and the analysis.
 *
 * The phase lets somebody title a calculated path and write notes on it. The
 * risk is not that the feature fails; it is that it succeeds too well. A
 * journey's name is either neutral because Source Bearings traced it — "Path from
 * Home to Checkout", claiming nothing about intent — or a business name
 * because somebody declared it in the source. A reader's browser note is a
 * third thing, and the moment it lands in the same field as either of the
 * first two, the distinction this whole destination is built on is gone and
 * nothing on the page can tell it back apart.
 *
 * So the assertions here are mostly negative: the note does not rename the
 * journey, does not reach the catalogue, does not change what was traced, and
 * is labelled as the reader's wherever it does appear.
 */
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, test, vi } from 'vitest';

import { buildBuilderOnlyExperience } from '@procli/domain/application-knowledge';
import { buildJourneyIndex, discoverJourneys } from '@procli/analysis/builder-only/journeys';

const apiGet = vi.fn();

vi.mock('../../../apps/web/src/server/api-client', () => ({
  apiGet: (...args: unknown[]) => apiGet(...args),
  apiSend: vi.fn(),
  fixturesEnabled: () => false,
}));

const { JourneysScreen } = await import(
  '../../../apps/web/src/features/builder-only/journeys/JourneysScreen'
);
const { MAX_SAVED_NOTE_LENGTH, MAX_SAVED_TITLE_LENGTH, parseJourneyQuery } = await import(
  '../../../apps/web/src/features/builder-only/journeys/query'
);

import { buildCorpus } from './corpus';

const CORPUS = buildCorpus();
const MODEL = buildBuilderOnlyExperience(CORPUS.bundle, { pages: CORPUS.pages });
const JOURNEY = discoverJourneys(buildJourneyIndex(MODEL)).journeys[0]!;
const HOME = MODEL.screens.find((screen) => screen.routePattern === '/')!;
const CHECKOUT = MODEL.screens.find((screen) => screen.routePattern === '/checkout')!;

beforeEach(() => {
  apiGet.mockReset();
});

async function render(query: Record<string, string | undefined>): Promise<string> {
  apiGet.mockImplementation(async (path: string) => {
    if (String(path).includes('/builder-only/experience')) return { status: 'OK', data: MODEL };
    if (/\/page-(model|reconstruction)\//.test(String(path))) {
      return { status: 'UNAVAILABLE', code: 'RESOURCE_NOT_FOUND', message: 'No page.' };
    }
    return {
      status: 'OK',
      data: {
        context: {
          projectId: 'p1',
          modelState: 'CURRENT',
          modelStateExplanation: '',
          extractionCompleteness: 1,
          unresolvedCount: 0,
          roleProjection: 'BUILDER',
        },
      },
    };
  });

  return renderToStaticMarkup(await JourneysScreen({ projectId: 'p1', query }));
}

function visibleText(html: string): string {
  return html
    .replace(/<[^>]+>/g, ' ')
    .replace(/&#x27;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&[a-z]+;/g, ' ')
    .replace(/\s+/g, ' ');
}

describe('saving a view', () => {
  test('is offered once a path is on screen', async () => {
    const html = await render({ journey: JOURNEY.id });

    expect(html).toContain('id="pc-saved-title"');
    expect(html).toContain('id="pc-saved-note"');
    expect(html).toContain('for="pc-saved-title"');
    expect(html).toContain('for="pc-saved-note"');
  });

  test('is offered for a calculated path too', async () => {
    const html = await render({ from: HOME.id, to: CHECKOUT.id });

    expect(html).toContain('pc-saved-view__form');
  });

  test('is not offered when there is no path to save', async () => {
    const html = await render({});

    expect(html).not.toContain('pc-saved-view__form');
  });

  test('carries the rest of the view with it, so saving does not reset the page', async () => {
    const html = await render({ journey: JOURNEY.id, step: '2', layout: 'horizontal' });
    const form = html.slice(html.indexOf('pc-saved-view__form'));

    expect(form).toContain(`value="${JOURNEY.id}"`);
    expect(form).toContain('value="horizontal"');
  });

  test('says where the words are kept, rather than implying a store', async () => {
    const text = visibleText(await render({ journey: JOURNEY.id }));

    expect(text).toMatch(/address|link/i);
    expect(text).toContain('Nothing is stored against the project');
  });
});

describe('what a saved view may not do', () => {
  test('does not rename the journey it describes', async () => {
    const html = await render({ journey: JOURNEY.id, title: 'Our conversion funnel' });
    const board = html.slice(
      html.indexOf('<ol class="pc-storyboard"'),
      html.indexOf('</ol>', html.indexOf('<ol class="pc-storyboard"')),
    );

    // The traced name is what the source supports, and it is what the board
    // is announced as.
    expect(html).toContain(`aria-label="Storyboard for ${JOURNEY.name}"`);
    expect(board).not.toContain('Our conversion funnel');
  });

  test('says the traced name beside the reader’s, so the two never merge', async () => {
    const text = visibleText(await render({ journey: JOURNEY.id, title: 'Our conversion funnel' }));

    expect(text).toContain('Our conversion funnel');
    expect(text).toContain(`Source Bearings traced this path as “${JOURNEY.name}”`);
  });

  test('is marked as the reader’s words wherever it appears', async () => {
    const text = visibleText(
      await render({ journey: JOURNEY.id, note: 'Ask Priya about the retry branch.' }),
    );

    expect(text).toContain('Written by you — not part of the analysis');
    expect(text).toContain('Ask Priya about the retry branch.');
  });

  test('does not reach the catalogue', async () => {
    const html = await render({ journey: JOURNEY.id, title: 'Our conversion funnel' });
    const catalogue = html.slice(html.indexOf('pc-journey-catalogue__list'));

    expect(catalogue).not.toContain('Our conversion funnel');
  });

  test('does not change which journeys were traced, or how many', async () => {
    const without = visibleText(await render({}));
    const withNotes = visibleText(
      await render({ title: 'Our conversion funnel', note: 'anything at all' }),
    );

    const count = /Showing (\d+) of (\d+)/;
    expect(count.exec(withNotes)?.slice(1)).toEqual(count.exec(without)?.slice(1));
  });
});

describe('the words themselves', () => {
  test('are bounded, so a link stays a link', () => {
    const parsed = parseJourneyQuery({
      title: 'x'.repeat(MAX_SAVED_TITLE_LENGTH + 50),
      note: 'y'.repeat(MAX_SAVED_NOTE_LENGTH + 500),
    });

    expect(parsed.saved.title).toHaveLength(MAX_SAVED_TITLE_LENGTH);
    expect(parsed.saved.note).toHaveLength(MAX_SAVED_NOTE_LENGTH);
  });

  test('empty is absent, not an empty heading', () => {
    const parsed = parseJourneyQuery({ title: '   ', note: '' });

    expect(parsed.saved.title).toBeUndefined();
    expect(parsed.saved.note).toBeUndefined();
  });

  test('are escaped, never rendered as markup', async () => {
    const html = await render({
      journey: JOURNEY.id,
      note: '<img src=x onerror="alert(1)">',
    });

    expect(html).not.toContain('<img src=x');
    expect(html).toContain('&lt;img src=x');
  });

  test('can be cleared without losing the path', async () => {
    const html = await render({ journey: JOURNEY.id, title: 'Our conversion funnel' });
    const clear = /class="pc-saved-view__clear" href="([^"]*)"/.exec(html);

    const href = decodeURIComponent((clear?.[1] ?? '').replace(/&amp;/g, '&'));
    expect(href).toContain(`journey=${JOURNEY.id}`);
    expect(href).not.toContain('title=');
  });
});
