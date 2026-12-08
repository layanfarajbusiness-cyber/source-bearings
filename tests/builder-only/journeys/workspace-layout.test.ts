/**
 * The Journeys destination in its workspace frame.
 *
 * The page has two arrangements — the catalogue, and one journey open — and
 * the rules below are the ones the frame could quietly lose: the catalogue
 * must step aside for a journey and come back with its filters intact, the
 * step column must say what it is for before anything is chosen, the board
 * must read left to right unless asked otherwise, and the page preview on a
 * card must cross into the client rather than crash the server render.
 *
 * That last one is not hypothetical. The replica keeps a ref per node, a ref
 * is a client-only hook, and the storyboard is a server component: in Next
 * every journey with a reconstructed page threw "useRef only works in Client
 * Components". A static render in this suite does not enforce the boundary,
 * so the boundary itself is asserted in the source.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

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
const { parseJourneyQuery } = await import(
  '../../../apps/web/src/features/builder-only/journeys/query'
);

import { buildCorpus } from './corpus';

const JOURNEYS_DIR = join(
  __dirname,
  '..',
  '..',
  '..',
  'apps',
  'web',
  'src',
  'features',
  'builder-only',
  'journeys',
);

const CORPUS = buildCorpus();
const MODEL = buildBuilderOnlyExperience(CORPUS.bundle, { pages: CORPUS.pages });
const JOURNEY = discoverJourneys(buildJourneyIndex(MODEL)).journeys.find(
  (journey) => journey.stepCount > 2,
)!;

beforeEach(() => {
  apiGet.mockReset();
});

async function render(query: Record<string, string | undefined> = {}): Promise<string> {
  apiGet.mockImplementation(async (path: string) => {
    if (String(path).includes('/builder-only/experience')) return { status: 'OK', data: MODEL };
    if (/\/page-(model|reconstruction)\//.test(String(path))) {
      return { status: 'UNAVAILABLE', code: 'RESOURCE_NOT_FOUND', message: 'No page.' };
    }
    return { status: 'OK', data: { modelState: 'CURRENT', commitSha: 'c0ffee1' } };
  });

  return renderToStaticMarkup(await JourneysScreen({ projectId: 'p1', query }));
}

function decode(href: string): string {
  return decodeURIComponent(href.replace(/&amp;/g, '&'));
}

describe('with nothing open', () => {
  test('the catalogue and the path explorer sit side by side, under one toolbar', async () => {
    const html = await render();

    expect(html).toContain('pc-jn-toolbar');
    expect(html).toContain('pc-journey-catalogue__list');
    expect(html).toContain('pc-path-explorer');
    expect(html.indexOf('pc-journey-catalogue__list')).toBeLessThan(
      html.indexOf('pc-path-explorer'),
    );
  });

  test('a filter says how many values it is narrowed by, and there is a way to clear them', async () => {
    const html = await render({ state: 'COMPLETE', q: 'cart' });

    expect(html).toMatch(/Completeness<span class="pc-rw-menu__count">1<\/span>/);
    const clear = /href="([^"]*)"[^>]*>Clear search and filters/.exec(html);
    expect(clear).not.toBeNull();
    expect(decode(clear![1]!)).not.toContain('state=');
    expect(decode(clear![1]!)).not.toContain('q=');
  });
});

describe('with a journey open', () => {
  test('the catalogue steps aside, and the back link returns to it with the filters kept', async () => {
    const html = await render({ journey: JOURNEY.id, state: 'PARTIAL', step: '2' });

    expect(html).not.toContain('pc-journey-catalogue__list');
    expect(html).not.toContain('pc-path-explorer');

    const back = /href="([^"]*)"[^>]*><span aria-hidden="true">←<\/span> Back to journeys/.exec(
      html,
    );
    expect(back).not.toBeNull();
    expect(decode(back![1]!)).toContain('state=PARTIAL');
    expect(decode(back![1]!)).not.toContain('journey=');
    expect(decode(back![1]!)).not.toContain('step=');
  });

  test('the step column says what it is for before a step is chosen', async () => {
    const html = await render({ journey: JOURNEY.id });

    expect(html).toContain('No step selected');
    expect(html).not.toContain('pc-step-inspector');
  });

  test('a chosen step can be closed without closing the journey', async () => {
    const html = await render({ journey: JOURNEY.id, step: '2' });
    const close = /href="([^"]*)"[^>]*aria-label="Close the step explanation"/.exec(html);

    expect(close).not.toBeNull();
    expect(decode(close![1]!)).toContain(`journey=${JOURNEY.id}`);
    expect(decode(close![1]!)).not.toContain('step=');
  });

  test('the header states the size of the path, never a zero for moves nobody traced', async () => {
    const html = await render({ journey: JOURNEY.id });

    expect(html).toContain(`${JOURNEY.stepCount} screens`);
    expect(html).not.toMatch(/\b0 actions traced\b/);
  });
});

describe('the board reads left to right', () => {
  test('by default', async () => {
    expect(parseJourneyQuery({}).orientation).toBe('HORIZONTAL');
    expect(await render({ journey: JOURNEY.id })).toContain('data-orientation="HORIZONTAL"');
  });

  test('until the reader asks for top to bottom, and links made before still work', () => {
    expect(parseJourneyQuery({ layout: 'vertical' }).orientation).toBe('VERTICAL');
    expect(parseJourneyQuery({ layout: 'horizontal' }).orientation).toBe('HORIZONTAL');
  });

  test('the top-to-bottom control is a link that says so', async () => {
    const html = await render({ journey: JOURNEY.id });
    const link = /href="([^"]*)"[^>]*>Top to bottom/.exec(html);

    expect(link).not.toBeNull();
    expect(decode(link![1]!)).toContain('layout=vertical');
  });
});

describe('the page preview on a step card', () => {
  test('is drawn by a client component, so the server render does not call a client hook', () => {
    const preview = readFileSync(join(JOURNEYS_DIR, 'StepPreview.tsx'), 'utf8');
    const storyboard = readFileSync(join(JOURNEYS_DIR, 'JourneyStoryboard.tsx'), 'utf8');

    expect(preview.trimStart().startsWith("'use client'")).toBe(true);
    expect(preview).toContain('PageReplica');
    expect(storyboard).toContain("from './StepPreview'");
    expect(storyboard).not.toMatch(/import\s*\{[^}]*PageReplica[^}]*\}/);
  });
});
