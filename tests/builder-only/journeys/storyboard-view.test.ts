/**
 * The controls over the storyboard, and what they actually do.
 *
 * "Fit to view" was a link that set the preview to 75%, sitting beside a link
 * labelled 75% that did the identical thing. Two controls with one behaviour
 * is not a cosmetic problem: a reader clicks the one that names what they
 * want, gets a fixed size that fits their window by luck, and has no way to
 * tell the control did not do what it said. So fitting is its own value in
 * the URL and its own rule in the stylesheet, and this file holds both ends
 * of that apart.
 *
 * The print rules are asserted here too, against the stylesheet rather than a
 * rendering. There is no export pipeline in Builder Only to hang a download
 * off, and print is the delivery the browser already provides — what it needs
 * from us is that the page does not fight it.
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
const { parseJourneyQuery, zoomParameterValue, STORYBOARD_ZOOM_STEPS } = await import(
  '../../../apps/web/src/features/builder-only/journeys/query'
);

import { buildCorpus } from './corpus';

const CORPUS = buildCorpus();
const MODEL = buildBuilderOnlyExperience(CORPUS.bundle, { pages: CORPUS.pages });
const JOURNEY = discoverJourneys(buildJourneyIndex(MODEL)).journeys[0]!;

const STYLES = readFileSync(
  join(__dirname, '..', '..', '..', 'apps', 'web', 'src', 'styles', 'builder-only.css'),
  'utf8',
);

beforeEach(() => {
  apiGet.mockReset();
});

async function render(query: Record<string, string | undefined>): Promise<string> {
  apiGet.mockImplementation(async (path: string) => {
    if (String(path).includes('/builder-only/experience')) return { status: 'OK', data: MODEL };
    if (/\/page-(model|reconstruction)\//.test(String(path))) {
      return { status: 'UNAVAILABLE', code: 'RESOURCE_NOT_FOUND', message: 'No page.' };
    }
    return { status: 'OK', data: { context: { projectId: 'p1', modelState: 'CURRENT', modelStateExplanation: '', extractionCompleteness: 1, unresolvedCount: 0, roleProjection: 'BUILDER' } } };
  });

  return renderToStaticMarkup(await JourneysScreen({ projectId: 'p1', query }));
}

describe('fit to view', () => {
  test('is a different value from every fixed size', () => {
    for (const step of STORYBOARD_ZOOM_STEPS) {
      expect(zoomParameterValue('FIT')).not.toBe(zoomParameterValue(step));
    }
  });

  test('round-trips through the URL', () => {
    expect(parseJourneyQuery({ zoom: 'fit' }).zoom).toBe('FIT');
    expect(parseJourneyQuery({ zoom: 'FIT' }).zoom).toBe('FIT');
  });

  test('a zoom the page does not offer still falls back to the default', () => {
    expect(parseJourneyQuery({ zoom: 'enormous' }).zoom).toBe(100);
    expect(parseJourneyQuery({ zoom: '9000' }).zoom).toBe(100);
  });

  test('its link does not point at a fixed size', async () => {
    const html = await render({ journey: JOURNEY.id });
    const fit = /href="([^"]*)"[^>]*>Fit to view/.exec(html);

    expect(fit).not.toBeNull();
    expect(decodeURIComponent(fit![1]!)).toContain('zoom=fit');
  });

  test('shows as the chosen option when it is chosen', async () => {
    const html = await render({ journey: JOURNEY.id, zoom: 'fit' });

    expect(html).toContain('data-zoom="FIT"');
    expect(html).toMatch(/data-active="true"[^>]*>Fit to view/);
  });

  test('says what it does for a reader who cannot see the board change', async () => {
    const html = await render({ journey: JOURNEY.id });

    expect(html).toContain('size each step card to the height of the window');
  });

  test('the stylesheet sizes it against the window rather than in pixels', () => {
    const rule = /\.pc-storyboard__preview\[data-zoom='FIT'\]\s*\{([^}]*)\}/.exec(STYLES);

    expect(rule).not.toBeNull();
    expect(rule![1]).toMatch(/vh/);
  });
});

describe('printing', () => {
  test('the stylesheet has print rules at all', () => {
    expect(STYLES).toContain('@media print');
  });

  test('controls a reader cannot use on paper are not printed', () => {
    const print = STYLES.slice(STYLES.indexOf('@media print'));

    expect(print).toContain('.pc-storyboard-controls');
    expect(print).toContain('.pc-path-explorer');
  });

  test('a step card is not cut across a page break', () => {
    const print = STYLES.slice(STYLES.indexOf('@media print'));

    expect(print).toMatch(/break-inside:\s*avoid/);
    expect(print).toMatch(/page-break-inside:\s*avoid/);
  });

  test('the text alternative is printed rather than folded away', async () => {
    const print = STYLES.slice(STYLES.indexOf('@media print'));

    // On paper the list is not an alternative to the picture, it is the
    // caption under it, and a collapsed `<details>` prints as its summary.
    expect(print).toContain('.pc-storyboard__text');
    expect(print).toMatch(/\.pc-storyboard__text-list\s*\{\s*display:\s*block/);
  });
});
