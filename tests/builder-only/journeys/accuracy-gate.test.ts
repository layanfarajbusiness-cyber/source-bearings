/**
 * The journey accuracy gate.
 *
 * A system that produces no journeys invents nothing, and would pass any test
 * that only counted invented steps. So this file measures both directions at
 * once: precision — was everything it said true? — and recall — did it find
 * what is there?
 *
 * The ground truth below is written from the corpus source, by hand, before
 * looking at what the extractor produced. Every entry names the file and the
 * construct it comes from, so a reviewer can check the truth rather than the
 * output. Where the truth says a destination is unresolvable, that *is* the
 * correct answer, and a run that resolved it would be wrong rather than
 * better.
 *
 * Two counts have no tolerance at all. An invented step — a screen, state or
 * destination in the output that the source does not contain — is a failure at
 * one. So is a silently dropped step: a transition the model established and
 * a journey passed over without saying so.
 */
import { describe, expect, test } from 'vitest';

import { buildBuilderOnlyExperience } from '@procli/domain/application-knowledge';
import { buildJourneyIndex, discoverJourneys } from '@procli/analysis/builder-only/journeys';
import type { ExperienceModelDto } from '@procli/contracts';

import { buildCorpus } from './corpus';

/* --------------------------------------------------------- the ground truth */

/** Every route in the corpus that renders a screen. From `app/**\/page.tsx`. */
const EXPECTED_SCREENS = [
  '/',
  '/account',
  '/cart',
  '/checkout',
  '/orders/:orderId',
  '/products',
  '/products/:productId',
] as const;

/**
 * Every state a person can find a screen in, from the branches in its file.
 *
 * `DEFAULT` is on every screen by definition and is not listed. The checkout
 * conventions (`loading.tsx`, `error.tsx`) name the same two states its page
 * branches do, and are grouped into them rather than counted twice.
 */
const EXPECTED_STATES: Readonly<Record<string, readonly string[]>> = {
  '/': [],
  '/account': [],
  '/cart': ['EMPTY', 'POPULATED'],
  '/checkout': ['LOADING', 'SUCCESS', 'ERROR'],
  '/orders/:orderId': [],
  '/products': ['EMPTY', 'POPULATED'],
  '/products/:productId': ['MODAL_OPEN'],
};

/**
 * Every interaction a person can perform, with where the source says it goes.
 *
 * `null` means the destination is genuinely not resolvable from source: a
 * handler this analysis does not follow, or a URL that matches no route. A run
 * that resolved one of these would be wrong.
 */
const EXPECTED_INTERACTIONS: readonly {
  readonly screen: string;
  readonly label: string;
  readonly target: string | null;
}[] = [
  { screen: '/', label: 'Browse products', target: '/products' },
  { screen: '/products', label: 'First product', target: '/products/:productId' },
  { screen: '/products/:productId', label: 'Size guide', target: null },
  { screen: '/products/:productId', label: 'Go to cart', target: '/cart' },
  { screen: '/cart', label: 'Checkout', target: '/checkout' },
  { screen: '/checkout', label: 'Pay now', target: null },
  { screen: '/checkout', label: 'Retry', target: null },
  { screen: '/checkout', label: 'Cancel', target: null },
  { screen: '/checkout', label: 'Payment terms', target: null },
  { screen: '/checkout', label: 'Your orders', target: '/orders/:orderId' },
  { screen: '/orders/:orderId', label: 'Receipt', target: null },
  { screen: '/orders/:orderId', label: 'Keep shopping', target: '/products' },
];

/** Destinations the source writes that no route in the snapshot matches. */
const EXPECTED_UNRESOLVED = ['/orders/nowhere-at-all/receipt'] as const;

/* -------------------------------------------------------------- measurement */

interface Score {
  readonly precision: number;
  readonly recall: number;
  readonly truePositives: number;
  readonly falsePositives: number;
  readonly falseNegatives: number;
}

function score(found: readonly string[], expected: readonly string[]): Score {
  const expectedSet = new Set(expected);
  const foundSet = new Set(found);

  // Sets hide two failures this gate exists to catch: two controls merged into
  // one, and one transition emitted twice. Membership stays perfect through
  // both, so duplication is a failure here rather than an invisible one.
  if (foundSet.size !== found.length) {
    throw new Error(
      `the model produced duplicates: ${found.length} entries, ${foundSet.size} distinct`,
    );
  }

  const truePositives = [...foundSet].filter((entry) => expectedSet.has(entry)).length;
  const falsePositives = foundSet.size - truePositives;
  const falseNegatives = [...expectedSet].filter((entry) => !foundSet.has(entry)).length;

  return {
    precision: foundSet.size === 0 ? 0 : truePositives / foundSet.size,
    recall: expectedSet.size === 0 ? 1 : truePositives / expectedSet.size,
    truePositives,
    falsePositives,
    falseNegatives,
  };
}

const CORPUS = buildCorpus();
const MODEL: ExperienceModelDto = buildBuilderOnlyExperience(CORPUS.bundle, {
  pages: CORPUS.pages,
});
const INDEX = buildJourneyIndex(MODEL);
const JOURNEYS = [...discoverJourneys(INDEX).journeys];

function patternOf(screenId: string | undefined): string {
  return MODEL.screens.find((screen) => screen.id === screenId)?.routePattern ?? '';
}

/* ------------------------------------------------------------------- gates */

describe('screens', () => {
  const result = score(
    MODEL.screens.map((screen) => screen.routePattern ?? ''),
    EXPECTED_SCREENS,
  );

  test('precision and recall are both perfect', () => {
    expect(result).toMatchObject({ precision: 1, recall: 1, falsePositives: 0 });
  });
});

describe('states', () => {
  const found = MODEL.states
    .filter((state) => state.kind !== 'DEFAULT' && state.kind !== 'UNAUTHENTICATED')
    .map((state) => `${patternOf(state.screenId)}::${state.kind}`);

  const expected = Object.entries(EXPECTED_STATES).flatMap(([pattern, kinds]) =>
    kinds.map((kind) => `${pattern}::${kind}`),
  );

  const result = score(found, expected);

  test('recall is complete: every branch the source draws is a state', () => {
    expect(result.recall).toBe(1);
  });

  test('precision is complete: no state exists that the source does not draw', () => {
    expect(result.precision).toBe(1);
    expect(result.falsePositives).toBe(0);
  });
});

describe('interactions', () => {
  const found = MODEL.interactions.map(
    (interaction) => `${patternOf(interaction.screenId)}::${interaction.label}`,
  );
  const expected = EXPECTED_INTERACTIONS.map((entry) => `${entry.screen}::${entry.label}`);
  const result = score(found, expected);

  test('recall is complete: every evidenced control is listed', () => {
    expect(result.recall).toBe(1);
  });

  test('every control is listed once, not merged into another', () => {
    // Two controls heading for the same screen are two things a person can
    // do. A join that took them for one description of the same movement
    // deleted the second, and a set comparison could not see it.
    expect(MODEL.interactions).toHaveLength(EXPECTED_INTERACTIONS.length);
  });

  test('precision is complete: nothing is listed that is not a control', () => {
    expect(result.precision).toBe(1);
  });

  test('no component without a binding became an interaction', () => {
    // `/account` renders a heading and nothing else. A model that produced an
    // interaction for it would be reading names rather than bindings.
    const account = MODEL.screens.find((screen) => screen.routePattern === '/account')!;

    expect(MODEL.interactions.filter((entry) => entry.screenId === account.id)).toEqual([]);
  });
});

describe('target resolution', () => {
  const resolvable = EXPECTED_INTERACTIONS.filter((entry) => entry.target !== null);

  const found = MODEL.interactions
    .filter((interaction) => interaction.targetKind === 'INTERNAL_SCREEN')
    .map(
      (interaction) =>
        `${patternOf(interaction.screenId)}::${interaction.label}::${patternOf(
          interaction.targetScreenId,
        )}`,
    );

  const expected = resolvable.map((entry) => `${entry.screen}::${entry.label}::${entry.target}`);
  const result = score(found, expected);

  test('every destination the source states is resolved to the right screen', () => {
    expect(result.recall).toBe(1);
  });

  test('no destination is resolved that the source does not state', () => {
    expect(result.precision).toBe(1);
  });

  test('a destination that cannot be resolved is not resolved anyway', () => {
    for (const entry of EXPECTED_INTERACTIONS.filter((item) => item.target === null)) {
      const interaction = MODEL.interactions.find(
        (item) => item.label === entry.label && patternOf(item.screenId) === entry.screen,
      );

      expect(interaction).toBeDefined();
      expect(interaction!.targetKind).not.toBe('INTERNAL_SCREEN');
    }
  });

  test('unresolved destinations are kept, by their literal, rather than dropped', () => {
    const literals = MODEL.interactions
      .map((interaction) => interaction.unresolvedTarget)
      .filter((literal): literal is string => literal !== undefined);

    for (const expectedLiteral of EXPECTED_UNRESOLVED) {
      expect(literals).toContain(expectedLiteral);
    }
  });
});

describe('journey steps', () => {
  test('no step is invented: every one sits on a screen the source contains', () => {
    let invented = 0;

    for (const journey of JOURNEYS) {
      for (const step of journey.steps) {
        if (!EXPECTED_SCREENS.includes(step.routePattern as (typeof EXPECTED_SCREENS)[number])) {
          invented += 1;
        }
      }
    }

    expect(invented).toBe(0);
  });

  test('no connector is invented: every one names a transition the model holds', () => {
    const transitionIds = new Set(MODEL.transitions.map((transition) => transition.id));
    let invented = 0;

    for (const journey of JOURNEYS) {
      for (const step of journey.steps.slice(1)) {
        if (!transitionIds.has(step.arrivedBy!.transitionId)) invented += 1;
      }
    }

    expect(invented).toBe(0);
  });

  test('no step is silently dropped: consecutive steps are joined by their transition', () => {
    const byId = new Map(MODEL.transitions.map((transition) => [transition.id, transition]));
    let dropped = 0;

    for (const journey of JOURNEYS) {
      for (let position = 1; position < journey.steps.length; position += 1) {
        const previous = journey.steps[position - 1]!;
        const current = journey.steps[position]!;
        const transition = byId.get(current.arrivedBy!.transitionId);

        if (
          !transition ||
          transition.fromStateId !== previous.stateId ||
          transition.toStateId !== current.stateId
        ) {
          dropped += 1;
        }
      }
    }

    expect(dropped).toBe(0);
  });

  test('the unresolved destination shows up as a path that stops there', () => {
    const stopped = JOURNEYS.filter(
      (journey) => journey.ending === 'UNRESOLVED_DESTINATION',
    );

    expect(stopped.length).toBeGreaterThan(0);
  });

  test('the corpus produces a complete path, so precision is not bought with silence', () => {
    // A journeys feature that produces nothing invents nothing. Recall is what
    // stops that passing — and it has to be the real path, reaching the
    // success branch, not whichever one the rule happened to call complete.
    const complete = JOURNEYS.filter((journey) => journey.completeness === 'COMPLETE');

    expect(complete).toHaveLength(1);
    expect(complete[0]!.ending).toBe('OUTCOME_REACHED');
    expect(complete[0]!.steps[complete[0]!.steps.length - 1]!.stateKind).toBe('SUCCESS');
  });
});

/**
 * What the corpus's paths are, stated by hand.
 *
 * Written from the source rather than re-derived from the rule under test. An
 * earlier version of this block recomputed the expectation with a near-copy of
 * `assessPath`, so the two agreed however wrong they both were — it cheerfully
 * confirmed that opening a size-guide dialog was a completed journey.
 */
const EXPECTED_PATHS: readonly {
  readonly name: string;
  readonly completeness: string;
  readonly why: string;
}[] = [
  {
    name: 'Path from / to Checkout — Success',
    completeness: 'COMPLETE',
    why: 'Every step resolved, ending in the success branch the source draws.',
  },
  {
    name: 'Path from / to Checkout — Error',
    completeness: 'PARTIAL',
    why: 'Ends where the tracing stopped, not at an outcome.',
  },
  {
    name: 'Path from / to Products — Dialog open',
    completeness: 'PARTIAL',
    why: 'Opening a dialog is not a completed journey.',
  },
  {
    name: 'Path from / stopping at Follow “Payment terms”',
    completeness: 'PARTIAL',
    why: 'Leaves the application; what happens next is outside the source.',
  },
  {
    name: 'Path from / stopping at Use “Cancel”',
    completeness: 'PARTIAL',
    why: 'The handler body is not followed, so the destination is unresolved.',
  },
  {
    name: 'Path from / stopping at Use “Retry”',
    completeness: 'PARTIAL',
    why: 'The handler body is not followed, so the destination is unresolved.',
  },
  {
    name: 'Path from / stopping at Follow “Receipt”',
    completeness: 'BROKEN',
    why: '`/orders/nowhere-at-all/receipt` was followed and found missing — a defect in the application, not a limit of the analysis.',
  },
  {
    name: '7-screen path beginning at /',
    completeness: 'PARTIAL',
    why: 'Returns to a screen it has already visited.',
  },
  {
    name: 'Single screen at /account',
    completeness: 'UNKNOWN',
    why: 'Nothing links in and nothing leaves: too little to be a path.',
  },
];

describe('completeness classification', () => {
  test('finds exactly the paths the corpus contains, and no others', () => {
    expect([...JOURNEYS.map((journey) => journey.name)].sort()).toEqual(
      [...EXPECTED_PATHS.map((entry) => entry.name)].sort(),
    );
  });

  test('classifies every one of them the way the source says', () => {
    for (const expected of EXPECTED_PATHS) {
      const journey = JOURNEYS.find((entry) => entry.name === expected.name);

      expect(journey, `${expected.name} was not found`).toBeDefined();
      expect(journey!.completeness, expected.why).toBe(expected.completeness);
    }
  });
});
