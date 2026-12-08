/**
 * Every limitation the Journeys destination can report, said in words.
 *
 * The analysis reports what it could not establish as a code —
 * `TRANSITION_TARGET_COULD_NOT_BE_RESOLVED`, `SEVERAL_BRANCHES_MATCH_THIS_CONTROL_SO_NONE_IS_CLAIMED`.
 * A code is exactly right for a bug report and exactly wrong for the reader
 * this product is for, who meets a line of shouted capitals at the moment the
 * interface is telling them something did not work and reads it as an error
 * they caused.
 *
 * So this file is a census, not a sample. It walks the limitation constants
 * the experience model and the journey analysis actually export and demands a
 * sentence for each one, which is what stops the table drifting behind the
 * extractors: a new code added to either side fails here rather than reaching
 * a reader as capitals. The generic fallback stays — new extractors will
 * always be able to emit something this table has not seen — but it is a
 * safety net, never the answer for a code that exists today.
 */
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, test, vi } from 'vitest';

import {
  EXPERIENCE_LIMITATIONS,
  INTERACTION_LIMITATIONS,
  ROUTE_MATCH_LIMITATIONS,
  STATE_LIMITATIONS,
  TRANSITION_LIMITATIONS,
} from '@procli/domain/application-knowledge';
import {
  COVERAGE_ABSENT,
  DECLARED_LIMITATIONS,
  JOURNEY_LIMITATIONS,
  PATH_EXPLORER_LIMITATIONS,
} from '@procli/analysis/builder-only/journeys';

import {
  isRecognisedLimitation,
  readLimitation,
  readLimitations,
} from '../../../apps/web/src/features/builder-only/inspector/limitation-language';

/** Every code the two halves of this phase can put in front of a reader. */
const CODES: readonly string[] = [
  ...Object.values(EXPERIENCE_LIMITATIONS),
  ...Object.values(STATE_LIMITATIONS),
  ...Object.values(INTERACTION_LIMITATIONS),
  ...Object.values(TRANSITION_LIMITATIONS),
  ...Object.values(ROUTE_MATCH_LIMITATIONS),
  ...Object.values(JOURNEY_LIMITATIONS),
  ...Object.values(DECLARED_LIMITATIONS),
  ...Object.values(PATH_EXPLORER_LIMITATIONS),
  COVERAGE_ABSENT,
];

describe('the census', () => {
  test('covers every limitation constant both halves of the phase export', () => {
    // Guards the census itself: a constant object renamed away would empty
    // this list and every assertion below would pass over nothing.
    expect(CODES.length).toBeGreaterThan(40);
    expect(new Set(CODES).size).toBe(CODES.length);
  });

  test('every one of them has its own sentence, not the generic fallback', () => {
    const unread = CODES.filter((code) => !isRecognisedLimitation(code));

    expect(unread).toEqual([]);
  });
});

describe('each sentence', () => {
  test('is a sentence, rather than the code with spaces in it', () => {
    for (const code of CODES) {
      const reading = readLimitation(code);

      expect(reading.sentence).not.toContain(code);
      expect(reading.sentence).not.toMatch(/[A-Z]{3,}_[A-Z]/);
      expect(reading.sentence.trim()).toMatch(/^[A-Z].*[.]$/s);
      expect(reading.sentence.split(' ').length).toBeGreaterThan(5);
    }
  });

  test('keeps the code beside it, so a reader can still quote it', () => {
    for (const code of CODES) {
      expect(readLimitation(code).code).toBe(code);
    }
  });

  test('says what Procli could not do, never that the application is broken', () => {
    // The distinction the whole destination rests on. A limitation is a fact
    // about the analysis; a reader who takes it for a fault in their
    // application goes looking for a bug that is not there.
    for (const code of CODES) {
      expect(readLimitation(code).sentence.toLowerCase()).not.toMatch(
        /\byour (app|application|code) is broken\b/,
      );
    }
  });
});

describe('a code no table knows', () => {
  test('still gets a sentence, and still shows its name', () => {
    const reading = readLimitation('SOMETHING_A_LATER_EXTRACTOR_WILL_EMIT');

    expect(reading.recognised).toBe(false);
    expect(reading.sentence).toContain('SOMETHING_A_LATER_EXTRACTOR_WILL_EMIT');
  });
});

describe('a list of codes', () => {
  test('is de-duplicated and keeps the order it was given', () => {
    const readings = readLimitations([
      JOURNEY_LIMITATIONS.LOOP,
      JOURNEY_LIMITATIONS.RUNTIME,
      JOURNEY_LIMITATIONS.LOOP,
    ]);

    expect(readings.map((reading) => reading.code)).toEqual([
      JOURNEY_LIMITATIONS.LOOP,
      JOURNEY_LIMITATIONS.RUNTIME,
    ]);
  });
});

/* ------------------------------------------- the destination, as rendered */

/**
 * The same rule, one level up.
 *
 * A table full of sentences nothing reads from is the failure this half
 * catches: the Journeys destination rendered its codes directly, and the
 * table beside it had been correct and unused the whole time. So these
 * assertions are about the markup a reader receives, not about the table.
 */
const apiGet = vi.fn();

vi.mock('../../../apps/web/src/server/api-client', () => ({
  apiGet: (...args: unknown[]) => apiGet(...args),
  apiSend: vi.fn(),
  fixturesEnabled: () => false,
}));

const { JourneysScreen } = await import(
  '../../../apps/web/src/features/builder-only/journeys/JourneysScreen'
);

const { buildJourneyIndex, discoverJourneys } = await import(
  '@procli/analysis/builder-only/journeys'
);
const { buildBuilderOnlyExperience } = await import('@procli/domain/application-knowledge');
const { buildCorpus } = await import('./corpus');

const CORPUS = buildCorpus();
const MODEL = buildBuilderOnlyExperience(CORPUS.bundle, { pages: CORPUS.pages });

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

/** Every limitation code the rendered markup mentions anywhere. */
function codesIn(html: string): string[] {
  return CODES.filter((code) => html.includes(code));
}

describe('the rendered destination', () => {
  test('never shows a limitation code without the sentence that reads it', async () => {
    const journeys = discoverJourneys(buildJourneyIndex(MODEL)).journeys;
    const withLimitations = journeys.find((journey) => journey.limitationCodes.length > 0);

    // The corpus is built to produce one: it contains an unresolved
    // destination and a loop, both of which record a limitation.
    expect(withLimitations).toBeDefined();

    const html = await render({ journey: withLimitations!.id, step: '1' });

    for (const code of codesIn(html)) {
      expect(html).toContain(readLimitation(code).sentence);
    }
  });

  test('the overview reads its limitations rather than listing their names', async () => {
    const html = await render();

    expect(codesIn(html).length).toBeGreaterThan(0);
    for (const code of codesIn(html)) {
      expect(html).toContain(readLimitation(code).sentence);
    }
  });

  test('the storyboard text alternative carries the sentences too', async () => {
    const journeys = discoverJourneys(buildJourneyIndex(MODEL)).journeys;
    const withLimitations = journeys.find((journey) => journey.limitationCodes.length > 0)!;

    const html = await render({ journey: withLimitations.id });
    const alternative = html.slice(html.indexOf('pc-storyboard__text-list'));

    for (const code of withLimitations.limitationCodes) {
      expect(alternative).toContain(readLimitation(code).sentence);
    }
  });
});
