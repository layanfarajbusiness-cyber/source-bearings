/**
 * The path explorer as a reader meets it.
 *
 * Two things this half proves that the analysis tests cannot. The first is
 * that the controls the phase promises exist at all: the starting and
 * destination *states* were parsed from the URL and honoured by the search
 * from the beginning, and there was no way to choose one — a feature that is
 * implemented, tested and unreachable is a feature that is not there.
 *
 * The second is that the pickers are usable on an application the size this
 * phase is measured against. A `<select>` with one option per screen is two
 * thousand options in the markup and a control nobody can find anything in,
 * so the suggestions are bounded and the box says so — and anything left out
 * can still be typed, which is the part that makes bounding it honest.
 */
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, test, vi } from 'vitest';

import { buildBuilderOnlyExperience } from '@procli/domain/application-knowledge';
import {
  DEFAULT_SCREEN_SUGGESTIONS,
  buildJourneyIndex,
  screenStateOptions,
} from '@procli/analysis/builder-only/journeys';
import type { ExperienceModelDto } from '@procli/contracts';

const apiGet = vi.fn();

vi.mock('../../../apps/web/src/server/api-client', () => ({
  apiGet: (...args: unknown[]) => apiGet(...args),
  apiSend: vi.fn(),
  fixturesEnabled: () => false,
}));

const { JourneysScreen } = await import(
  '../../../apps/web/src/features/builder-only/journeys/JourneysScreen'
);

import { buildCorpus } from './corpus';

const CORPUS = buildCorpus();
const MODEL = buildBuilderOnlyExperience(CORPUS.bundle, { pages: CORPUS.pages });
const INDEX = buildJourneyIndex(MODEL);

const HOME = MODEL.screens.find((screen) => screen.routePattern === '/')!;
const CHECKOUT = MODEL.screens.find((screen) => screen.routePattern === '/checkout')!;

beforeEach(() => {
  apiGet.mockReset();
});

async function render(
  query: Record<string, string | undefined> = {},
  model: ExperienceModelDto = MODEL,
): Promise<string> {
  apiGet.mockImplementation(async (path: string) => {
    if (String(path).includes('/builder-only/experience')) return { status: 'OK', data: model };
    if (/\/page-(model|reconstruction)\//.test(String(path))) {
      return { status: 'UNAVAILABLE', code: 'RESOURCE_NOT_FOUND', message: 'No page.' };
    }
    return { status: 'OK', data: { modelState: 'CURRENT', commitSha: 'c0ffee1' } };
  });

  return renderToStaticMarkup(await JourneysScreen({ projectId: 'p1', query }));
}

function visibleText(html: string): string {
  return html
    .replace(/<[^>]+>/g, ' ')
    .replace(/&#x27;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&[a-z]+;/g, ' ')
    .replace(/\s+/g, ' ');
}

describe('choosing the endpoints', () => {
  test('both screens are typed, with type-ahead, not picked from every screen', async () => {
    const html = await render();

    expect(html).toContain('id="pc-path-from"');
    expect(html).toContain('list="pc-path-screens"');
    expect(html).toContain('id="pc-path-to"');
    expect(html).toContain('<datalist id="pc-path-screens">');
  });

  test('a state can be chosen for each end', async () => {
    const html = await render({ from: HOME.id, to: CHECKOUT.id });

    expect(html).toContain('id="pc-path-from-state"');
    expect(html).toContain('name="fromstate"');
    expect(html).toContain('id="pc-path-to-state"');
    expect(html).toContain('name="tostate"');
  });

  test('the states offered are that screen’s own, once it resolves', async () => {
    const html = await render({ to: CHECKOUT.id });
    const states = screenStateOptions(INDEX, CHECKOUT.id);

    expect(states.length).toBeGreaterThan(1);
    for (const state of states) {
      expect(html).toContain(`value="${state.stateId}"`);
    }
  });

  test('before a screen is chosen the state control says so rather than standing empty', async () => {
    const text = visibleText(await render());

    expect(text).toContain('Choose a screen first');
  });

  test('a chosen state survives the round trip and is what the search used', async () => {
    const success = MODEL.states.find(
      (state) => state.screenId === CHECKOUT.id && state.kind === 'SUCCESS',
    )!;

    const html = await render({ from: HOME.id, to: CHECKOUT.id, tostate: success.id });

    expect(html).toContain(`<option value="${success.id}" selected`);
    expect(visibleText(html)).toMatch(/evidenced path/);
  });

  test('every control still has a label bound to it', async () => {
    const html = await render();

    for (const id of ['pc-path-from', 'pc-path-from-state', 'pc-path-to', 'pc-path-to-state']) {
      expect(html).toContain(`for="${id}"`);
      expect(html).toContain(`id="${id}"`);
    }
  });
});

describe('what a reader may type', () => {
  test('a URL finds the screen at it', async () => {
    const text = visibleText(await render({ from: '/', to: '/checkout' }));

    expect(text).toMatch(/evidenced path/);
  });

  test('a name finds the screen without the URL', async () => {
    const text = visibleText(await render({ from: 'Home', to: 'Checkout' }));

    expect(text).toMatch(/evidenced path/);
  });

  test('text nothing matches says so, and claims nothing about paths', async () => {
    const text = visibleText(await render({ from: '/', to: 'the invoicing area' }));

    expect(text).toContain('No screen in this commit matches');
    expect(text).not.toContain('No path exists');
  });

  test('text several screens match offers them rather than choosing one', async () => {
    const html = await render({ from: '/', to: 'products' });
    const text = visibleText(html);

    expect(text).toContain('More than one screen matches');
    expect(text).not.toContain('No path exists');
    // Each candidate is a link that settles the ambiguity in one click.
    expect(html).toMatch(/to=exp_screen(%3A|:)/);
  });

  test('what was typed is still in the box after the answer', async () => {
    const html = await render({ from: '/', to: 'the invoicing area' });

    expect(html).toContain('value="the invoicing area"');
  });
});

describe('the suggestion list', () => {
  test('is bounded, and says how many screens it left out', async () => {
    // One screen per route, well past the cap, so the hint has to appear.
    const many: ExperienceModelDto = {
      ...MODEL,
      screens: Array.from({ length: DEFAULT_SCREEN_SUGGESTIONS + 20 }, (_unused, position) => ({
        ...MODEL.screens[0]!,
        id: `exp_screen:synthetic-${position}`,
        humanName: `Synthetic ${position}`,
        routePattern: `/synthetic-${position}`,
      })),
    };

    const html = await render({}, many);
    const text = visibleText(html);

    expect(html.split('<option value="Synthetic').length - 1).toBeLessThanOrEqual(
      DEFAULT_SCREEN_SUGGESTIONS,
    );
    expect(text).toContain(`of ${DEFAULT_SCREEN_SUGGESTIONS + 20} screens are suggested`);
    expect(text).toContain('can still be typed');
  });

  test('a small application offers all of its screens and says that instead', async () => {
    const text = visibleText(await render());

    expect(text).toContain('Every screen in this application is suggested');
  });
});

describe('reversing the search', () => {
  test('swaps the states along with the screens', async () => {
    const success = MODEL.states.find(
      (state) => state.screenId === CHECKOUT.id && state.kind === 'SUCCESS',
    )!;
    const html = await render({ from: HOME.id, to: CHECKOUT.id, tostate: success.id });

    const reverse = /href="([^"]*)"[^>]*class="pc-path-explorer__reverse"|class="pc-path-explorer__reverse" href="([^"]*)"/.exec(
      html,
    );
    const href = decodeURIComponent((reverse?.[1] ?? reverse?.[2] ?? '').replace(/&amp;/g, '&'));

    expect(href).toContain(`from=${CHECKOUT.id}`);
    expect(href).toContain(`to=${HOME.id}`);
    expect(href).toContain(`fromstate=${success.id}`);
  });
});
