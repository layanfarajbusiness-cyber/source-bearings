/**
 * Which commit, and whether its analysis has finished.
 *
 * The Journeys destination had careful words for an analysis that never ran
 * and none at all for one that is still running, or for a snapshot the
 * repository has moved past. Both of those render as a finished, current
 * answer: an application with fewer paths than it has, and an application
 * that still works the way it did last week. Neither is distinguishable from
 * a true answer on screen, which is exactly the shape of failure the rest of
 * this destination is built to avoid.
 *
 * So the band is asserted on every route through the page, including the two
 * where the page gives up — an unavailable model and a failed read are the
 * moments a reader most needs to know whether the analysis is simply not
 * finished yet.
 */
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, test, vi } from 'vitest';

import { buildBuilderOnlyExperience } from '@procli/domain/application-knowledge';
import type { ExperienceModelDto, ModelState, SystemContext } from '@procli/contracts';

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

function context(overrides: Partial<SystemContext> = {}): SystemContext {
  return {
    projectId: 'p1',
    repository: 'storefront/web',
    branch: 'main',
    commitSha: 'c0ffee1234567890',
    snapshotId: 'snp_journeys_1',
    lastExtractedAt: '2026-09-01T10:00:00.000Z',
    modelState: 'CURRENT',
    modelStateExplanation: '',
    extractionCompleteness: 1,
    unresolvedCount: 0,
    roleProjection: 'BUILDER',
    ...overrides,
  };
}

beforeEach(() => {
  apiGet.mockReset();
});

async function render(options: {
  context?: SystemContext;
  contextFails?: boolean;
  model?: ExperienceModelDto;
  experienceFails?: boolean;
  query?: Record<string, string | undefined>;
  snapshot?: string;
} = {}): Promise<string> {
  apiGet.mockImplementation(async (path: string) => {
    if (String(path).includes('/builder-only/experience')) {
      return options.experienceFails
        ? { status: 'UNAVAILABLE', code: 'UPSTREAM_UNAVAILABLE', message: 'No analysis.' }
        : { status: 'OK', data: options.model ?? MODEL };
    }
    if (/\/page-(model|reconstruction)\//.test(String(path))) {
      return { status: 'UNAVAILABLE', code: 'RESOURCE_NOT_FOUND', message: 'No page.' };
    }
    if (options.contextFails) {
      return { status: 'UNAVAILABLE', code: 'UPSTREAM_UNAVAILABLE', message: 'No overview.' };
    }
    return { status: 'OK', data: { context: options.context ?? context() } };
  });

  return renderToStaticMarkup(
    await JourneysScreen({ projectId: 'p1', snapshot: options.snapshot, query: options.query }),
  );
}

function visibleText(html: string): string {
  return html
    .replace(/<[^>]+>/g, ' ')
    .replace(/&#x27;/g, "'")
    .replace(/&[a-z]+;/g, ' ')
    .replace(/\s+/g, ' ');
}

describe('what was analysed', () => {
  test('the commit, the branch and the snapshot are named', async () => {
    const text = visibleText(await render());

    expect(text).toContain('storefront/web');
    expect(text).toContain('c0ffee1234567890');
    expect(text).toContain('snp_journeys_1');
  });

  test('a fact Procli does not have is recorded as absent, never filled in', async () => {
    const text = visibleText(await render({ context: context({ branch: undefined }) }));

    expect(text).toContain('Branch Not recorded');
  });
});

describe('an analysis that is still running', () => {
  const stillRunning: readonly ModelState[] = ['BUILDING', 'PARTIAL'];

  test.each(stillRunning)('%s says so rather than showing a finished answer', async (state) => {
    const text = visibleText(await render({ context: context({ modelState: state }) }));

    expect(text).toContain('Journey analysis is still running');
    expect(text).toMatch(/still being built, not absent/);
  });

  test('is said even when the model itself could not be read', async () => {
    const text = visibleText(
      await render({ context: context({ modelState: 'BUILDING' }), experienceFails: true }),
    );

    expect(text).toContain('Journey analysis is still running');
    expect(text).toContain('UPSTREAM_UNAVAILABLE');
  });

  test('is said even when the journey domain reports itself unavailable', async () => {
    const unavailable: ExperienceModelDto = {
      ...MODEL,
      coverage: MODEL.coverage.map((entry) =>
        entry.domain === 'JOURNEYS' ? { ...entry, state: 'UNAVAILABLE' as const } : entry,
      ),
    };

    const text = visibleText(
      await render({ context: context({ modelState: 'BUILDING' }), model: unavailable }),
    );

    expect(text).toContain('Journey analysis is still running');
  });
});

describe('a snapshot the repository has moved past', () => {
  test('says the code has changed since these paths were traced', async () => {
    const text = visibleText(
      await render({ context: context({ modelState: 'STALE_AFTER_CHANGE' }) }),
    );

    expect(text).toMatch(/repository changed after this analysis ran/i);
  });

  test('offers the newest analysis when a newer commit exists', async () => {
    const html = await render({
      context: context({ modelState: 'NEWER_COMMIT_AVAILABLE', newerCommitAvailable: true }),
      snapshot: 'snp_journeys_1',
    });

    expect(visibleText(html)).toContain('read the newest analysis');
  });

  test('offers nothing of the kind when the page is not pinned to a snapshot', async () => {
    const html = await render({
      context: context({ modelState: 'NEWER_COMMIT_AVAILABLE', newerCommitAvailable: true }),
    });

    expect(visibleText(html)).not.toContain('read the newest analysis');
  });
});

describe('no analysis at all', () => {
  test('is a different sentence from an analysis that is running', async () => {
    const text = visibleText(await render({ context: context({ modelState: 'UNAVAILABLE' }) }));

    expect(text).toContain('No analysis yet');
    expect(text).not.toContain('still running');
  });
});

describe('a context that could not be read', () => {
  test('says which commit is unknown rather than leaving the page unpinned in silence', async () => {
    const text = visibleText(await render({ contextFails: true }));

    expect(text).toContain('Snapshot details unavailable');
    expect(text).toContain('which one is not established');
  });

  test('still renders the journeys below it', async () => {
    const html = await render({ contextFails: true });

    expect(html).toContain('pc-journey-row');
  });
});
