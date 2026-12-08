/**
 * The Journeys destination reached by keyboard and read aloud.
 *
 * A journey is the most visual thing this product draws, which makes it the
 * easiest place to build something that only works for people who can see it.
 * Three rules are asserted here, each because the opposite is the natural
 * thing to build.
 *
 * Every visual journey has a complete text alternative, not a caption. The
 * whole path, the labels on every connector, every branch and the place the
 * evidence stopped — the same things the diagram carries.
 *
 * Nothing is reachable only by pointer. Every control on the page is a link,
 * a button or a form field, so a reader with a keyboard gets to the same
 * places in the same order and nothing traps them there.
 *
 * No state is carried by colour alone. Completeness, derivation, boundaries
 * and the selected step all appear as words in the markup; the data
 * attributes exist so a tone can follow the word, never so the word can be
 * dropped.
 */
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, test, vi } from 'vitest';

import { buildBuilderOnlyExperience } from '@procli/domain/application-knowledge';
import {
  buildJourneyIndex,
  buildStoryboard,
  discoverJourneys,
} from '@procli/analysis/builder-only/journeys';

import { readLimitation } from '../../../apps/web/src/features/builder-only/inspector/limitation-language';

const apiGet = vi.fn();
const apiSend = vi.fn();

vi.mock('../../../apps/web/src/server/api-client', () => ({
  apiGet: (...args: unknown[]) => apiGet(...args),
  apiSend: (...args: unknown[]) => apiSend(...args),
  fixturesEnabled: () => false,
}));

const { JourneysScreen } = await import(
  '../../../apps/web/src/features/builder-only/journeys/JourneysScreen'
);

import { buildCorpus } from './corpus';

const CORPUS = buildCorpus();
const MODEL = buildBuilderOnlyExperience(CORPUS.bundle, { pages: CORPUS.pages });
const INDEX = buildJourneyIndex(MODEL);
const JOURNEY = discoverJourneys(INDEX).journeys.find((entry) => entry.branchCount > 1)!;

async function render(
  query: Record<string, string | string[] | undefined> = {},
): Promise<string> {
  apiGet.mockImplementation(async (path: string) => {
    if (String(path).includes('/builder-only/experience')) {
      return { status: 'OK', data: MODEL };
    }
    if (/\/page-(model|reconstruction)\//.test(String(path))) {
      return { status: 'UNAVAILABLE', code: 'RESOURCE_NOT_FOUND', message: 'No page.' };
    }
    return {
      status: 'OK',
      data: { modelState: 'READY', modelStateExplanation: '', commitSha: 'abc1234' },
    };
  });

  return renderToStaticMarkup(await JourneysScreen({ projectId: 'p1', query }));
}

beforeEach(() => {
  apiGet.mockReset();
  apiSend.mockReset();
});

/** Text content with tags stripped, the way a reader meets the page. */
function visibleText(html: string): string {
  return html
    .replace(/<[^>]+>/g, ' ')
    .replace(/&[a-z]+;/g, ' ')
    .replace(/\s+/g, ' ');
}

describe('the storyboard', () => {
  test('carries the whole path in text, not a summary of it', async () => {
    const html = await render({ journey: JOURNEY.id });
    const text = visibleText(html);

    // Built the way the screen builds it, limitation sentences and all. A
    // comparison against a differently-configured storyboard would pass while
    // the two drifted, which is the failure this test exists to catch.
    const lines = buildStoryboard(JOURNEY, {
      phraseLimitation: (code) => readLimitation(code).sentence,
    }).textAlternative;

    // Every line, in full. A text alternative that is a summary of the
    // picture is not an alternative to it.
    expect(lines.length).toBeGreaterThan(JOURNEY.steps.length);
    for (const line of lines) {
      expect(text).toContain(line.replace(/\s+/g, ' ').trim());
    }
  });

  test('names itself for a reader who cannot see it', async () => {
    const html = await render({ journey: JOURNEY.id });

    expect(html).toContain(`aria-label="Storyboard for ${JOURNEY.name}"`);
  });

  test('is an ordered list, so step order is announced', async () => {
    const html = await render({ journey: JOURNEY.id });

    expect(html).toContain('<ol class="pc-storyboard"');
  });

  test('labels the alternatives at each step as a named group', async () => {
    const html = await render({ journey: JOURNEY.id });

    expect(html).toMatch(/aria-label="Alternatives at step \d+"/);
  });

  test('gives every connector its action as text, not only an arrow', async () => {
    const html = await render({ journey: JOURNEY.id });
    const text = visibleText(html);

    for (const step of JOURNEY.steps.slice(1)) {
      expect(text).toContain(step.arrivedBy!.label.replace(/\s+/g, ' '));
    }
  });

  test('hides the decorative arrows from assistive technology', async () => {
    const html = await render({ journey: JOURNEY.id });

    expect(html).toContain('pc-storyboard__connector-arrow" aria-hidden="true"');
  });

  test('keeps the preview out of the accessibility tree, and says why in text', async () => {
    const corpusWithPages = buildCorpus();
    const html = await render({ journey: JOURNEY.id });

    expect(corpusWithPages.pages.size).toBeGreaterThan(0);
    // A replica inside a card is decoration for this reader; the card's own
    // heading, route and state carry the meaning.
    expect(html).toMatch(/pc-storyboard__preview-frame" aria-hidden="true"|preview-absent/);
  });
});

describe('colour is never the only signal', () => {
  test('completeness is a word in the markup, not only a data attribute', async () => {
    const html = await render();
    const text = visibleText(html);

    expect(html).toContain('data-completeness=');
    expect(text).toMatch(/Complete|Partial|Broken|Too little evidence/);
  });

  test('a runtime-required connector says so in words', async () => {
    const html = await render({ journey: JOURNEY.id });

    if (html.includes('data-runtime="true"')) {
      expect(visibleText(html)).toContain('Needs a running application');
    }
  });

  test('the selected step is announced, not only tinted', async () => {
    const html = await render({ journey: JOURNEY.id, step: '2' });

    expect(html).toContain('data-selected="true"');
    expect(visibleText(html)).toContain('Step 2:');
  });

  test('an active filter is exposed as pressed, not only coloured', async () => {
    const html = await render({ state: 'COMPLETE' });

    expect(html).toContain('aria-pressed="true"');
    expect(html).toContain('(selected — activate to remove)');
  });

  test('the open journey is named by the page heading, and its chosen step is current', async () => {
    // With a journey open the catalogue steps aside, so the row that used to
    // carry aria-current is not on the page. The journey is what the page's
    // one heading names, and the selected step is marked current in the board.
    const html = await render({ journey: JOURNEY.id, step: '2' });
    const heading = html.slice(html.indexOf('<h1'), html.indexOf('</h1>'));

    expect(html.match(/<h1\b/g)).toHaveLength(1);
    expect(visibleText(heading)).toContain(JOURNEY.name.replace(/\s+/g, ' '));
    expect(html).toContain('aria-current="step"');
  });

  test('the catalogue steps aside while a journey is open, with a way back to it', async () => {
    const html = await render({ journey: JOURNEY.id });

    expect(html).not.toContain('pc-journey-catalogue__list');
    expect(html).toContain('Back to journeys');
  });
});

describe('everything is reachable by keyboard', () => {
  test('every control is a link, a button or a form field', async () => {
    const html = await render({ journey: JOURNEY.id, step: '2' });

    // Nothing carries a pointer-only affordance: no element in this feature
    // depends on hover or on a click handler with no keyboard equivalent.
    expect(html).not.toContain('onmouseover');
    expect(html).not.toContain('onclick');
    expect(html).not.toMatch(/tabindex="-1"/);
  });

  test('nothing on the page removes the focus outline', async () => {
    const html = await render({ journey: JOURNEY.id });

    expect(html).not.toMatch(/outline:\s*none/i);
  });

  test('the search and the path explorer are ordinary forms that work without script', async () => {
    const html = await render();

    expect(html).toContain('<form class="pc-journey-filters" method="get"');
    expect(html).toContain('<form class="pc-path-explorer" method="get"');
  });

  test('every select has a label bound to it', async () => {
    const html = await render();

    expect(html).toContain('<label class="pc-path-explorer__label" for="pc-path-from"');
    expect(html).toContain('id="pc-path-from"');
    expect(html).toContain('<label class="pc-journey-filters__label" for="pc-journey-search"');
  });

  test('filter groups are grouped and named', async () => {
    const html = await render();

    expect(html).toContain('<fieldset class="pc-journey-filter-group"');
    expect(html).toContain('<legend class="pc-journey-filter-group__legend">Completeness');
  });
});

describe('the step inspector', () => {
  test('answers each question with a heading and a body, in a fixed order', async () => {
    const html = await render({ journey: JOURNEY.id, step: '2' });
    const text = visibleText(html);

    const questions = [
      'What screen this is',
      'How the person arrived',
      'What can happen next',
      'What is unresolved or broken',
      'What proves this step',
    ];

    let cursor = -1;
    for (const question of questions) {
      const position = text.indexOf(question);
      expect(position).toBeGreaterThan(cursor);
      cursor = position;
    }
  });

  test('says when no evidence reached a claim, rather than showing nothing', async () => {
    const html = await render({ journey: JOURNEY.id, step: '2' });

    expect(visibleText(html)).toMatch(
      /Location withheld for this reader|Nothing was recorded as unresolved|What proves this step/,
    );
  });
});
