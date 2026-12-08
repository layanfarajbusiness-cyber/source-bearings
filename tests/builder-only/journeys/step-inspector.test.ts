/**
 * One step, answered in full.
 *
 * The inspector is where the whole destination is finally checkable: a
 * storyboard is a picture, and a picture of a path nobody can trace back to a
 * file and a line is a diagram of an opinion. So the questions a reader asks
 * are answered in a fixed order, every one of them, on every step.
 *
 * "Every one of them" is the part with teeth. The inspector used to drop its
 * control section whenever a step had no interaction behind it, which is the
 * one moment a reader most needs to be told so — a step with a missing answer
 * and a step with a quietly missing section look identical, and only one of
 * them is honest. A section that has nothing to say says that, and stays.
 */
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, test, vi } from 'vitest';

import { buildBuilderOnlyExperience } from '@procli/domain/application-knowledge';
import {
  buildJourneyIndex,
  discoverJourneys,
  REACHABILITY_SENTENCES,
} from '@procli/analysis/builder-only/journeys';
import type { JourneyRecord } from '@procli/analysis/builder-only/journeys';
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
const JOURNEYS = discoverJourneys(INDEX).journeys;

/** The corpus path that reaches the checkout success state. */
const JOURNEY: JourneyRecord = JOURNEYS.find((journey) => journey.completeness === 'COMPLETE')!;

beforeEach(() => {
  apiGet.mockReset();
});

async function render(
  query: Record<string, string | undefined>,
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

/** The questions, in the order a person asks them. */
const QUESTIONS = [
  'What screen this is',
  'How the person arrived',
  'What control caused it',
  'What conditions apply',
  'What can happen next',
  'What else could have happened',
  'What is unresolved or broken',
  'What proves this step',
] as const;

describe('the eight answers', () => {
  test('every question is asked, in the same order, on every step', async () => {
    for (const step of JOURNEY.steps) {
      const text = visibleText(await render({ journey: JOURNEY.id, step: String(step.order) }));

      let cursor = -1;
      for (const question of QUESTIONS) {
        const position = text.indexOf(question);

        expect(position, `step ${step.order} does not ask "${question}"`).toBeGreaterThan(cursor);
        cursor = position;
      }
    }
  });

  test('the first step has no control behind it, and says so rather than dropping the section', async () => {
    const first = JOURNEY.steps[0]!;
    expect(first.arrivedBy).toBeUndefined();

    const text = visibleText(await render({ journey: JOURNEY.id, step: String(first.order) }));

    expect(text).toContain('What control caused it');
    expect(text).toMatch(/no control.*(path begins|starting point)/i);
  });
});

describe('what each answer carries', () => {
  test('the step says how well established it is, in a word a reader knows', async () => {
    const step = JOURNEY.steps[1]!;
    const text = visibleText(await render({ journey: JOURNEY.id, step: String(step.order) }));

    // Derivation is the one fact that decides how much weight to put on
    // everything else on the panel, so it is stated rather than implied by a
    // colour on the card upstream.
    expect(text.toLowerCase()).toContain('how well established');
  });

  test('a resolved control names its destination and the canonical subject behind it', async () => {
    const step = JOURNEY.steps.find((entry) => entry.arrivedBy?.interactionId !== undefined)!;
    const interaction = MODEL.interactions.find(
      (entry) => entry.id === step.arrivedBy!.interactionId,
    )!;

    const text = visibleText(await render({ journey: JOURNEY.id, step: String(step.order) }));

    expect(text).toContain(interaction.label);
    if (interaction.targetScreenId) {
      expect(text).toContain(interaction.targetScreenId);
    }
  });

  test('the conditions answer states the plain-language reading, not only the expression', async () => {
    // The checkout success step is behind a branch, so it has a condition.
    const step = JOURNEY.steps.find((entry) => entry.stateKind === 'SUCCESS')!;
    const state = MODEL.states.find((entry) => entry.id === step.stateId)!;

    expect(state.conditionSummary).toBeDefined();

    const text = visibleText(await render({ journey: JOURNEY.id, step: String(step.order) }));

    expect(text).toContain(state.conditionSummary!);
  });

  test('a step with no condition on it says so rather than leaving the answer blank', async () => {
    const step = JOURNEY.steps[0]!;
    const text = visibleText(await render({ journey: JOURNEY.id, step: String(step.order) }));

    expect(text).toMatch(/What conditions apply .*(No condition|nothing)/i);
  });

  test('alternatives are their own answer, separate from what happens next', async () => {
    const branching = JOURNEY.steps.find((entry) => entry.branches.length > 0)!;
    const text = visibleText(
      await render({ journey: JOURNEY.id, step: String(branching.order) }),
    );

    const next = text.indexOf('What can happen next');
    const alternatives = text.indexOf('What else could have happened');

    expect(alternatives).toBeGreaterThan(next);
    for (const branch of branching.branches) {
      expect(text.slice(alternatives)).toContain(branch.label);
    }
  });

  test('a step with no alternatives says nothing else was evidenced', async () => {
    const plain = JOURNEY.steps.find((entry) => entry.branches.length === 0)!;
    const text = visibleText(await render({ journey: JOURNEY.id, step: String(plain.order) }));

    expect(text).toMatch(/What else could have happened .*(No other|nothing else)/i);
  });
});

describe('reachability', () => {
  test('a screen something links to is described as reached, never as reachable-or-not', async () => {
    const step = JOURNEY.steps[1]!;
    const text = visibleText(await render({ journey: JOURNEY.id, step: String(step.order) }));

    expect(text).toContain(REACHABILITY_SENTENCES.REACHED_FROM_AN_EVIDENCED_ENTRY_POINT);
  });

  test('no step in this corpus is ever called unreachable', async () => {
    for (const step of JOURNEY.steps) {
      const text = visibleText(await render({ journey: JOURNEY.id, step: String(step.order) }));

      // The analysed entry set is not sufficient to prove that claim, and a
      // comprehensive unreachable-route finding belongs to the Gaps phase.
      expect(text.toLowerCase()).not.toContain('unreachable');
    }
  });
});


/* --------------------------------------------------------------- declared */

/**
 * A journey somebody wrote down, which has no connectors at all.
 *
 * Declared steps carry no `arrivedBy` by construction — nothing in the source
 * establishes that one follows another — and the panel read that absence as
 * "this is step one". A three-step declaration then said the path began at
 * every step of it and ended at every step of it. The corpus contains no
 * declaration, which is why nothing caught it.
 */
function withDeclaration(): ExperienceModelDto {
  const screens = ['/', '/cart', '/checkout'].map(
    (pattern) => MODEL.screens.find((screen) => screen.routePattern === pattern)!,
  );

  return {
    ...MODEL,
    declaredJourneys: [
      {
        id: 'declared:checkout',
        humanName: 'Buying something',
        actor: 'Shopper',
        outcome: 'An order is placed',
        steps: screens.map((screen, position) => ({
          id: `declared:checkout:step-${position + 1}`,
          order: position + 1,
          humanName: screen.humanName,
          routeSubjectId: screen.routeSubjectId,
          screenId: screen.id,
          asynchronous: false,
          derivation: 'RESOLVED' as const,
        })),
        derivation: 'RESOLVED' as const,
        evidence: [],
        limitationCodes: [],
      },
    ],
  };
}

describe('a journey somebody declared', () => {
  test('says the path begins only on the step that begins it', async () => {
    const model = withDeclaration();

    const first = visibleText(await render({ journey: 'declared:checkout', step: '1' }, model));
    expect(first).toContain('The path begins at this screen');

    const second = visibleText(await render({ journey: 'declared:checkout', step: '2' }, model));
    expect(second).not.toContain('The path begins at this screen');
  });

  test('says the move into a middle step is declared rather than evidenced', async () => {
    const text = visibleText(
      await render({ journey: 'declared:checkout', step: '2' }, withDeclaration()),
    );

    expect(text).toMatch(/declar\w+/i);
    expect(text).not.toContain('This is where the path begins');
  });

  test('does not call a middle step the end of the journey', async () => {
    const model = withDeclaration();
    const second = visibleText(await render({ journey: 'declared:checkout', step: '2' }, model));
    const third = visibleText(await render({ journey: 'declared:checkout', step: '3' }, model));

    // "What can happen next" on step two must name step three, not repeat the
    // journey's ending summary — which is what a missing connector produced.
    const next = second.slice(second.indexOf('What can happen next'));
    expect(next).toContain('Step 3');

    // The last step is where the ending belongs.
    expect(third.slice(third.indexOf('What can happen next'))).toContain('declaration says');
  });
});
