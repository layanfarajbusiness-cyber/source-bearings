/**
 * Serialised renderings of the Journeys destination.
 *
 * Not a substitute for the assertions in the other files — a snapshot-only
 * suite proves that output did not change, not that it was ever right — so
 * every case asserts something load-bearing as well. What the serialised file
 * adds is the thing assertions are bad at: a diff a reviewer can read when a
 * change to one connector, badge or card quietly alters every journey.
 *
 * The six cases are the six shapes a reader actually meets: the page with
 * nothing open, a straight path, a branching one, one that stops where the
 * evidence ran out, a step's evidence, and a path search.
 */
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeAll, describe, expect, test, vi } from 'vitest';

import { buildBuilderOnlyExperience } from '@procli/domain/application-knowledge';
import { buildJourneyIndex, discoverJourneys } from '@procli/analysis/builder-only/journeys';
import type { PageModelView } from '@procli/contracts';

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
const JOURNEYS = discoverJourneys(buildJourneyIndex(MODEL)).journeys;

/**
 * Pages served the way the real endpoint serves them.
 *
 * Excerpts are empty because this suite is about layout, and an excerpt is
 * source text whose own rendering is asserted where it belongs.
 */
const PAGES = new Map<string, PageModelView>(
  [...CORPUS.pages.entries()].map(([routeSubjectId, model]) => [
    routeSubjectId,
    {
      routeSubjectId,
      snapshotId: 'snp_journeys_1',
      model,
      excerpts: [],
      extractorId: 'builder-only-page-model',
      extractorVersion: '1.0.0',
      extractedAt: '2026-09-01T10:00:00.000Z',
    },
  ]),
);

beforeAll(() => {
  apiGet.mockImplementation(async (path: string) => {
    if (String(path).includes('/builder-only/experience')) return { status: 'OK', data: MODEL };

    const pageMatch = /\/page-model\/([^?]+)/.exec(String(path));
    if (pageMatch) {
      const page = PAGES.get(decodeURIComponent(pageMatch[1]!));
      return page
        ? { status: 'OK', data: page }
        : { status: 'UNAVAILABLE', code: 'RESOURCE_NOT_FOUND', message: 'No page.' };
    }

    // The storyboard reads the reconstruction endpoint: the page with its
    // stored outcome, or the reason there is none.
    const reconstructionMatch = /\/page-reconstruction\/([^?]+)/.exec(String(path));
    if (reconstructionMatch) {
      const routeSubjectId = decodeURIComponent(reconstructionMatch[1]!);
      const page = PAGES.get(routeSubjectId);
      return {
        status: 'OK',
        data: {
          routeSubjectId,
          snapshotId: 'snp_journeys_1',
          status: page ? 'RECONSTRUCTED' : 'UNAVAILABLE',
          reason: page ? 'COMPLETE' : 'PAGE_FILE_MISSING',
          limitationCodes: [],
          retryable: false,
          page: page ?? null,
        },
      };
    }

    return {
      status: 'OK',
      data: {
        modelState: 'READY',
        modelStateExplanation: '',
        commitSha: 'c0ffee1234567890',
        repository: 'storefront/web',
      },
    };
  });
});

/** One element per line, so a diff points at the element that changed. */
function readable(html: string): string {
  return `${html.replace(/></g, '>\n<')}\n`;
}

async function render(
  query: Record<string, string | string[] | undefined>,
): Promise<string> {
  return renderToStaticMarkup(await JourneysScreen({ projectId: 'p1', query }));
}

/**
 * The three storyboards, chosen by shape rather than by position.
 *
 * Picking by index would make the fixtures follow whatever discovery happened
 * to return first, and a change in ordering would rewrite every snapshot for
 * no reason a reviewer could read.
 */
function pick(predicate: (journey: (typeof JOURNEYS)[number]) => boolean, why: string) {
  const found = JOURNEYS.filter(predicate).sort((left, right) =>
    left.id < right.id ? -1 : left.id > right.id ? 1 : 0,
  )[0];
  if (!found) throw new Error(`the corpus produced no ${why}`);
  return found;
}

/** The fewest branches of any multi-step path: the plainest storyboard. */
const LINEAR = JOURNEYS.filter((journey) => journey.stepCount > 1).sort(
  (left, right) =>
    left.branchCount - right.branchCount ||
    (left.id < right.id ? -1 : left.id > right.id ? 1 : 0),
)[0]!;
const BRANCHING = pick(
  (journey) => journey.ending === 'OUTCOME_REACHED' && journey.branchCount > 1,
  'branching path that reaches an outcome',
);
const STOPPED = pick(
  (journey) => journey.ending === 'UNRESOLVED_DESTINATION',
  'path that stops at an unresolved destination',
);
const HOME = MODEL.screens.find((screen) => screen.routePattern === '/')!;
const CHECKOUT = MODEL.screens.find((screen) => screen.routePattern === '/checkout')!;

const CASES = [
  {
    name: 'overview-and-catalogue',
    query: {} as Record<string, string | string[] | undefined>,
    assert: (html: string) => {
      expect(html).toContain('pc-journey-figures');
      expect(html).toContain('pc-journey-row');
    },
  },
  {
    name: 'storyboard-linear',
    query: { journey: LINEAR.id },
    assert: (html: string) => {
      expect(html).toContain('pc-storyboard__card');
      expect(html).toContain('Journey in plain English');
      expect(html).toContain('View as list');
    },
  },
  {
    name: 'storyboard-branching',
    query: { journey: BRANCHING.id },
    assert: (html: string) => {
      expect(html).toContain('pc-storyboard__branch');
      expect(html).toMatch(/aria-label="Alternatives at step \d+"/);
    },
  },
  {
    name: 'storyboard-unresolved',
    query: { journey: STOPPED.id },
    assert: (html: string) => {
      expect(html).toContain('pc-storyboard__ending');
      expect(html).toContain('could not be resolved');
    },
  },
  {
    name: 'step-inspector',
    query: { journey: BRANCHING.id, step: '5' },
    assert: (html: string) => {
      expect(html).toContain('pc-step-inspector');
      expect(html).toContain('What proves this step');
    },
  },
  {
    name: 'path-explorer',
    query: { from: HOME.id, to: CHECKOUT.id },
    assert: (html: string) => {
      expect(html).toContain('pc-path-explorer__answer');
      expect(html).toContain('evidenced');
    },
  },
] as const;

describe('visual regression fixtures', () => {
  test.each(CASES.map((testCase) => [testCase.name, testCase] as const))(
    '%s renders the same markup it did before',
    async (name, testCase) => {
      const html = await render(testCase.query);
      testCase.assert(html);
      await expect(readable(html)).toMatchFileSnapshot(`./visual/${name}.html`);
    },
  );

  test('the same query rendered twice produces identical markup', async () => {
    for (const testCase of CASES) {
      expect(await render(testCase.query)).toEqual(await render(testCase.query));
    }
  });
});
