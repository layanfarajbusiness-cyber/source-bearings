/**
 * The Journeys destination as a reader actually receives it.
 *
 * The analysis tests prove the journeys are bounded and honest. This one
 * proves the screen does not undo either property on the way to the browser —
 * which is the realistic regression, because both are easy to lose in a
 * component: a `.map` over every journey instead of over the window, or a
 * `{count}` that renders `0` when the count is unknown.
 *
 * The screen is an async server component, so it is exercised the way Next
 * exercises it: await the function, render what it returns. The API reader is
 * replaced, because what is under test is how the screen behaves for each
 * shape the server can return — a readable model, one whose journey analysis
 * never ran, one with screens and no interactions, and a failed read.
 */
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, test, vi } from 'vitest';

import { buildBuilderOnlyExperience } from '@procli/domain/application-knowledge';
import type { ExperienceModelDto, KnowledgeDomain } from '@procli/contracts';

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

function model(): ExperienceModelDto {
  const corpus = buildCorpus();
  return buildBuilderOnlyExperience(corpus.bundle, { pages: corpus.pages });
}

function withCoverage(
  built: ExperienceModelDto,
  domain: KnowledgeDomain,
  state: 'AVAILABLE' | 'PARTIAL' | 'UNAVAILABLE',
): ExperienceModelDto {
  return {
    ...built,
    coverage: built.coverage.map((entry) =>
      entry.domain === domain ? { ...entry, state, limitationCodes: ['FORCED_FOR_TEST'] } : entry,
    ),
  };
}

async function render(
  built: ExperienceModelDto | undefined,
  query: Record<string, string | string[] | undefined> = {},
  options: { experienceFails?: boolean } = {},
): Promise<string> {
  apiGet.mockImplementation(async (path: string) => {
    if (String(path).includes('/builder-only/experience')) {
      return options.experienceFails
        ? { status: 'UNAVAILABLE', code: 'UPSTREAM_UNAVAILABLE', message: 'No analysis.' }
        : { status: 'OK', data: built };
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

const MODEL = model();

describe('a project whose journey analysis is unavailable', () => {
  test('says so, and states no number of paths', async () => {
    const html = await render(withCoverage(MODEL, 'JOURNEYS', 'UNAVAILABLE'));

    expect(html.toLowerCase()).toContain('unavailable');
    expect(html).not.toMatch(/\b0 paths\b/i);
    expect(html).not.toMatch(/\bno journeys found\b/i);
  });

  test('shows no catalogue at all rather than an empty one', async () => {
    const html = await render(withCoverage(MODEL, 'JOURNEYS', 'UNAVAILABLE'));

    expect(html).not.toContain('pc-journey-row');
    expect(html).toContain('rather than shown empty');
  });
});

describe('a project with screens and no evidenced interactions', () => {
  test('says which of the two it is, rather than showing an empty list', async () => {
    const empty: ExperienceModelDto = withCoverage(
      { ...MODEL, interactions: [], transitions: [] },
      'JOURNEYS',
      'UNAVAILABLE',
    );

    const html = await render(empty);

    expect(html).toContain('no interaction on any of them was evidenced');
  });
});

describe('a read that failed', () => {
  test('shows the error rather than an empty journeys page', async () => {
    const html = await render(undefined, {}, { experienceFails: true });

    expect(html).toContain('UPSTREAM_UNAVAILABLE');
    expect(html).not.toContain('pc-journey-row');
  });
});

describe('a readable project', () => {
  test('lists journeys and says how many matched', async () => {
    const html = await render(MODEL);

    expect(html).toContain('pc-journey-row');
    expect(html).toMatch(/Showing \d+ of \d+/);
  });

  test('windows the catalogue rather than rendering every journey', async () => {
    const html = await render(MODEL, { limit: '2' });

    expect(html.split('pc-journey-row"').length - 1).toBeLessThanOrEqual(3);
  });

  test('renders the path explorer with the screens as options', async () => {
    const html = await render(MODEL);

    expect(html).toContain('pc-path-explorer');
    expect(html).toContain('Starting screen');
    expect(html).toContain('/checkout');
  });

  test('offers the evidenced entry points as places to start', async () => {
    const html = await render(MODEL);

    expect(html).toContain('Evidenced places to start');
  });
});

describe('a journey opened from the URL', () => {
  const corpus = buildCorpus();
  const built = buildBuilderOnlyExperience(corpus.bundle, { pages: corpus.pages });

  test('draws its storyboard and its text alternative', async () => {
    const { buildJourneyIndex, discoverJourneys } = await import(
      '@procli/analysis/builder-only/journeys'
    );
    const journey = discoverJourneys(buildJourneyIndex(built)).journeys[0]!;

    const html = await render(built, { journey: journey.id });

    expect(html).toContain('pc-storyboard');
    expect(html).toContain('Journey in plain English');
    expect(html).toContain('View as list');
    for (const step of journey.steps) {
      expect(html).toContain(`Step ${step.order}`);
    }
  });

  test('says a step card has no reconstruction rather than drawing an empty frame', async () => {
    const { buildJourneyIndex, discoverJourneys } = await import(
      '@procli/analysis/builder-only/journeys'
    );
    const journey = discoverJourneys(buildJourneyIndex(built)).journeys[0]!;

    // The page reader is stubbed to refuse, so no step has a preview — and a
    // refused read is said to be unavailable, not claimed as an empty screen.
    const html = await render(built, { journey: journey.id });

    expect(html).toContain('Preview unavailable');
    expect(html).toContain('data-preview="FAILED"');
    expect(html).not.toContain('data-preview="AVAILABLE"');
  });

  test('says a preview is pending when the stored outcome says the pass has not reached it', async () => {
    const { buildJourneyIndex, discoverJourneys } = await import(
      '@procli/analysis/builder-only/journeys'
    );
    const journey = discoverJourneys(buildJourneyIndex(built)).journeys[0]!;

    apiGet.mockImplementation(async (path: string) => {
      if (String(path).includes('/builder-only/experience')) return { status: 'OK', data: built };
      if (String(path).includes('/page-reconstruction/')) {
        return {
          status: 'OK',
          data: {
            routeSubjectId: 'r',
            snapshotId: 's',
            status: 'UNAVAILABLE',
            reason: 'EXTRACTION_DEFERRED',
            limitationCodes: [],
            retryable: true,
            page: null,
          },
        };
      }
      return { status: 'OK', data: { modelState: 'READY', modelStateExplanation: '', commitSha: 'abc1234' } };
    });
    const html = renderToStaticMarkup(await JourneysScreen({ projectId: 'p1', query: { journey: journey.id } }));

    expect(html).toContain('Preview pending');
    expect(html).toContain('data-preview="PENDING"');
  });

  test('opens the step inspector when a step is chosen', async () => {
    const { buildJourneyIndex, discoverJourneys } = await import(
      '@procli/analysis/builder-only/journeys'
    );
    const journey = discoverJourneys(buildJourneyIndex(built)).journeys[0]!;

    const html = await render(built, { journey: journey.id, step: '2' });

    expect(html).toContain('pc-step-inspector');
    expect(html).toContain('How the person arrived');
    expect(html).toContain('What proves this step');
  });
});

describe('a link that no longer resolves', () => {
  test('says the journey is not in this snapshot rather than rendering nothing', async () => {
    const html = await render(MODEL, { journey: 'journey:gone:1' });

    expect(html).toContain('not in this snapshot');
    expect(html).toContain('pc-journey-row');
  });

  test('says the step is not in this journey any more', async () => {
    const { buildJourneyIndex, discoverJourneys } = await import(
      '@procli/analysis/builder-only/journeys'
    );
    const journey = discoverJourneys(buildJourneyIndex(MODEL)).journeys[0]!;

    const html = await render(MODEL, { journey: journey.id, step: '99' });

    expect(html).toContain('not in this journey any more');
  });
});

describe('a path search from the URL', () => {
  test('answers a search that finds nothing with the right sentence', async () => {
    const account = MODEL.screens.find((screen) => screen.routePattern === '/account')!;
    const checkout = MODEL.screens.find((screen) => screen.routePattern === '/checkout')!;

    const html = await render(MODEL, { from: account.id, to: checkout.id });

    expect(html).toContain('No path exists between these screens');
  });

  test('distinguishes a bounded search from an exhausted one', async () => {
    const home = MODEL.screens.find((screen) => screen.routePattern === '/')!;
    const account = MODEL.screens.find((screen) => screen.routePattern === '/account')!;

    const html = await render(MODEL, { from: home.id, to: account.id });

    expect(html).toContain('could not establish a path');
    expect(html).toContain('not the same as saying');
  });

  test('offers a way to reverse and to reset the search', async () => {
    const home = MODEL.screens.find((screen) => screen.routePattern === '/')!;
    const cart = MODEL.screens.find((screen) => screen.routePattern === '/cart')!;

    const html = await render(MODEL, { from: home.id, to: cart.id });

    expect(html).toContain('Search the other way round');
    expect(html).toContain('Reset');
  });
});

describe('no declared journeys', () => {
  test('says nothing states what any path was meant to achieve', async () => {
    const html = await render(MODEL);

    expect(html).toContain('No journey has been declared for this project');
  });
});
