/**
 * Journeys at the size the product has to survive.
 *
 * The shapes below are the ones that break a naive traversal, and each is here
 * because it is the realistic version of it rather than a worst case somebody
 * invented: a global navigation bar links every screen to a handful of others,
 * a hub screen fans out very wide, and a pair of screens link to each other.
 * On a graph like that, an unbounded search does not get slow — it does not
 * finish.
 *
 * So what is asserted is not only that it is fast. It is that the answer is
 * bounded, that the bound is reported, and that the same input produces the
 * same answer, because a bounded answer that varies run to run is worse than
 * no answer at all.
 */
import { describe, expect, test } from 'vitest';

import {
  EXPERIENCE_MODEL_VERSION,
  type ExperienceModelDto,
  type ExperienceInteractionDto,
  type ExperienceScreenDto,
  type ExperienceScreenStateDto,
  type ExperienceStateTransitionDto,
} from '@procli/contracts';
import {
  DISCOVERY_DEFAULTS,
  buildJourneyIndex,
  buildStoryboard,
  discoverJourneys,
  findPaths,
  journeyOverview,
  selectJourneyWindow,
} from '@procli/analysis/builder-only/journeys';

const SCREENS = 2_000;
/** Outgoing links per screen: the shared navigation every page carries. */
const FAN_OUT = 5;

/**
 * A synthetic application of the stated size.
 *
 * Built as a model rather than extracted from source: what is under test is
 * the traversal, and paying two thousand parses to reach it would make the
 * timing a measurement of the extractor.
 */
function largeModel(): ExperienceModelDto {
  const screens: ExperienceScreenDto[] = [];
  const states: ExperienceScreenStateDto[] = [];
  const interactions: ExperienceInteractionDto[] = [];
  const transitions: ExperienceStateTransitionDto[] = [];

  for (let index = 0; index < SCREENS; index += 1) {
    const screenId = `exp_screen:s${index}`;
    screens.push({
      id: screenId,
      routeSubjectId: `s${index}`,
      humanName: `Screen ${index}`,
      routePattern: `/section-${index % 40}/page-${index}`,
      applicationSubjectId: 'app_1',
      applicationName: 'Large',
      dynamic: false,
      accessSubjectIds: index % 7 === 0 ? ['auth_1'] : [],
      reconstructed: true,
      derivation: 'PROVEN',
      evidence: [],
      limitationCodes: [],
    });

    // Five states each: the screen itself, a waiting state, two results and
    // an overlay, so the submission lifecycle and same-screen movement are
    // exercised as well as plain navigation.
    for (const kind of ['DEFAULT', 'LOADING', 'SUCCESS', 'ERROR', 'MODAL_OPEN'] as const) {
      states.push({
        id: `exp_state:s${index}:${kind}`,
        screenId,
        kind,
        humanName: kind,
        source: kind === 'DEFAULT' ? 'ROUTE_DEFAULT' : 'PAGE_BRANCH',
        nodeIds: [],
        interactionIds: [],
        siblingStateIds: [],
        derivation: 'RESOLVED',
        evidence: [],
        limitationCodes: [],
      });
    }
  }

  for (let index = 0; index < SCREENS; index += 1) {
    for (let link = 0; link < FAN_OUT; link += 1) {
      // A mix of forward links, a hub everything reaches, and a back link
      // that closes a cycle with the screen before it.
      const target =
        link === 0
          ? (index + 1) % SCREENS
          : link === 1
            ? 0
            : (index * (link + 3) + 17) % SCREENS;

      const interactionId = `exp_action:s${index}:${link}`;
      interactions.push({
        id: interactionId,
        screenId: `exp_screen:s${index}`,
        label: `Go to ${target}`,
        kind: 'NAVIGATE',
        eventType: 'NAVIGATION',
        targetKind: link === FAN_OUT - 1 ? 'UNKNOWN' : 'INTERNAL_SCREEN',
        targetScreenId: link === FAN_OUT - 1 ? undefined : `exp_screen:s${target}`,
        candidateScreenIds: [],
        unresolvedTarget: link === FAN_OUT - 1 ? `/computed/${index}` : undefined,
        asynchronous: false,
        derivation: link === FAN_OUT - 1 ? 'UNKNOWN' : 'RESOLVED',
        evidence: [],
        limitationCodes: [],
      });

      transitions.push({
        id: `exp_transition:nav:${interactionId}`,
        fromStateId: `exp_state:s${index}:DEFAULT`,
        toStateId: link === FAN_OUT - 1 ? undefined : `exp_state:s${target}:DEFAULT`,
        toScreenId: link === FAN_OUT - 1 ? undefined : `exp_screen:s${target}`,
        interactionId,
        sameScreen: false,
        runtimeRequired: false,
        asynchronous: false,
        unresolvedTarget: link === FAN_OUT - 1 ? `/computed/${index}` : undefined,
        derivation: link === FAN_OUT - 1 ? 'UNKNOWN' : 'RESOLVED',
        evidence: [],
        limitationCodes: [],
      });
    }

    // Ten same-screen moves per screen: the submission lifecycle in both
    // directions, the overlay opening and closing from every state, and the
    // retry edges back to the start. This is what takes the graph to thirty
    // thousand transitions without inventing thirty thousand controls.
    const sameScreen: readonly (readonly [string, string])[] = [
      ['DEFAULT', 'LOADING'],
      ['LOADING', 'SUCCESS'],
      ['LOADING', 'ERROR'],
      ['ERROR', 'LOADING'],
      ['SUCCESS', 'DEFAULT'],
      ['DEFAULT', 'MODAL_OPEN'],
      ['MODAL_OPEN', 'DEFAULT'],
      ['SUCCESS', 'MODAL_OPEN'],
      ['ERROR', 'DEFAULT'],
      ['MODAL_OPEN', 'LOADING'],
    ];

    for (const [from, to] of sameScreen) {
      transitions.push({
        id: `exp_transition:${from}-${to}:s${index}`,
        fromStateId: `exp_state:s${index}:${from}`,
        toStateId: `exp_state:s${index}:${to}`,
        toScreenId: `exp_screen:s${index}`,
        sameScreen: true,
        runtimeRequired: true,
        asynchronous: false,
        derivation: 'RESOLVED',
        evidence: [],
        limitationCodes: [],
      });
    }
  }

  return {
    version: EXPERIENCE_MODEL_VERSION,
    projectId: 'prj_large',
    snapshotId: 'snp_large',
    screens,
    states,
    interactions,
    transitions,
    // Every screen with nothing inbound would be an entry point, so the hub
    // graph above leaves a realistic handful: the root and the unlinked tail.
    entryPoints: [
      { screenId: 'exp_screen:s0', reason: 'ROOT_ROUTE', derivation: 'PROVEN', limitationCodes: [] },
      ...Array.from({ length: 40 }, (_, index) => ({
        screenId: `exp_screen:s${index * 43}`,
        reason: 'NO_INBOUND_NAVIGATION' as const,
        derivation: 'INFERRED' as const,
        limitationCodes: [],
      })),
    ],
    terminals: [],
    declaredJourneys: [],
    coverage: [
      { domain: 'ROUTES', state: 'AVAILABLE', limitationCodes: [] },
      { domain: 'ACTIONS', state: 'AVAILABLE', limitationCodes: [] },
      { domain: 'STATES', state: 'AVAILABLE', limitationCodes: [] },
      { domain: 'JOURNEYS', state: 'AVAILABLE', limitationCodes: [] },
    ],
    truncation: {
      screensTruncated: false,
      interactionsTruncated: false,
      transitionsTruncated: false,
      screenLimit: 2_000,
      interactionLimit: 20_000,
      transitionLimit: 60_000,
    },
    limitationCodes: [],
  };
}

const MODEL = largeModel();

describe('the size under test', () => {
  test('is the size the phase names', () => {
    expect(MODEL.screens).toHaveLength(2_000);
    expect(MODEL.states).toHaveLength(10_000);
    expect(MODEL.interactions).toHaveLength(10_000);
    expect(MODEL.transitions).toHaveLength(30_000);
  });
});

describe('indexing', () => {
  test('is one pass, and fast enough to run per request', () => {
    const started = performance.now();
    const index = buildJourneyIndex(MODEL);
    const elapsed = performance.now() - started;

    expect(index.screensById.size).toBe(2_000);
    expect(elapsed).toBeLessThan(1_000);
  });
});

describe('discovery', () => {
  const index = buildJourneyIndex(MODEL);

  test('finishes on a graph full of cycles and shared navigation', () => {
    const started = performance.now();
    const found = discoverJourneys(index);
    const elapsed = performance.now() - started;

    expect(found.journeys.length).toBeGreaterThan(0);
    expect(elapsed).toBeLessThan(5_000);
  });

  test('is bounded by its caps, and says it was', () => {
    const found = discoverJourneys(index);

    expect(found.journeys.length).toBeLessThanOrEqual(DISCOVERY_DEFAULTS.maxPaths);
    for (const journey of found.journeys) {
      expect(journey.stepCount).toBeLessThanOrEqual(DISCOVERY_DEFAULTS.maxDepth);
    }
    // A cap that stopped the search is reported rather than applied silently.
    expect(found.truncated).toBe(true);
  });

  test('answers identically on a second run', () => {
    expect(JSON.stringify(discoverJourneys(index).journeys.map((entry) => entry.id))).toEqual(
      JSON.stringify(discoverJourneys(index).journeys.map((entry) => entry.id)),
    );
  });
});

describe('the catalogue', () => {
  const index = buildJourneyIndex(MODEL);
  const journeys = [...discoverJourneys(index).journeys];

  test('windows rather than rendering everything', () => {
    const view = selectJourneyWindow(journeys, { limit: 25 });

    expect(view.rows.length).toBeLessThanOrEqual(25);
    expect(view.matched).toBe(journeys.length);
  });

  test('filters and searches without walking the steps twice per keystroke', () => {
    const started = performance.now();
    for (let attempt = 0; attempt < 20; attempt += 1) {
      selectJourneyWindow(journeys, { query: `section-${attempt}`, limit: 25 });
    }
    const elapsed = performance.now() - started;

    expect(elapsed).toBeLessThan(1_000);
  });
});

describe('the path explorer', () => {
  const index = buildJourneyIndex(MODEL);

  test('answers a query across a large graph within its depth limit', () => {
    const started = performance.now();
    const result = findPaths(index, {
      fromScreenId: 'exp_screen:s0',
      toScreenId: 'exp_screen:s1999',
      maxDepth: 6,
    });
    const elapsed = performance.now() - started;

    expect(['FOUND', 'NOT_ESTABLISHED']).toContain(result.outcome);
    expect(elapsed).toBeLessThan(5_000);
  });

  test('answers at the depth the product actually uses', () => {
    // The test above pins `maxDepth: 6`. Nothing in the product passes a
    // depth, so every real search runs at the default — and measuring a
    // configuration the product never uses is how a four-second page render
    // stayed invisible behind a passing budget.
    const started = performance.now();
    const result = findPaths(index, {
      fromScreenId: 'exp_screen:s0',
      toScreenId: 'exp_screen:s1999',
    });
    const elapsed = performance.now() - started;

    expect(['FOUND', 'NOT_ESTABLISHED']).toContain(result.outcome);
    expect(elapsed).toBeLessThan(1_000);
  });

  test('is bounded by how much it explores, not only by how deep', () => {
    // Depth alone does not bound a search on a graph that fans out: five
    // links a screen at depth twelve is millions of walks, all of them
    // shorter than the limit.
    const started = performance.now();
    findPaths(index, {
      fromScreenId: 'exp_screen:s0',
      // Somewhere the shared navigation does not reach quickly, so the
      // search has to spend its budget rather than finish early.
      toScreenId: 'exp_screen:s1013',
      maxDepth: 40,
    });
    const elapsed = performance.now() - started;

    expect(elapsed).toBeLessThan(1_000);
  });

  test('says it was bounded rather than reporting no path', () => {
    const spent = findPaths(index, {
      fromScreenId: 'exp_screen:s0',
      toScreenId: 'exp_screen:s1999',
      maxExpansions: 5,
    });

    // The budget is what stopped this one: five expansions cannot reach a
    // screen the generous run below reaches.
    expect(spent.paths).toEqual([]);
    expect(spent.truncated).toBe(true);

    // And the distinction the whole feature turns on: a budget that reported
    // `NO_PATH_EXISTS` would turn a limit of Procli's into a claim about the
    // application.
    expect(spent.outcome).not.toBe('NO_PATH_EXISTS');

    const generous = findPaths(index, {
      fromScreenId: 'exp_screen:s0',
      toScreenId: 'exp_screen:s1999',
    });
    expect(generous.paths.length).toBeGreaterThan(0);
  });

  test('never runs a cycle forever', () => {
    const result = findPaths(index, {
      fromScreenId: 'exp_screen:s0',
      toScreenId: 'exp_screen:s0',
      maxDepth: 5,
    });

    for (const path of result.paths) {
      const seen = new Set(path.steps.map((step) => step.stateId));
      expect(seen.size).toBeGreaterThan(0);
    }
  });
});

describe('the overview', () => {
  test('counts without collecting', () => {
    const index = buildJourneyIndex(MODEL);
    const found = discoverJourneys(index);

    const started = performance.now();
    const overview = journeyOverview(MODEL, found.journeys, found.truncated);
    const elapsed = performance.now() - started;

    expect(overview.screens.count).toBe(2_000);
    expect(overview.states.count).toBe(10_000);
    expect(elapsed).toBeLessThan(500);
  });
});

describe('the storyboard', () => {
  test('lays out one journey without touching the rest of the graph', () => {
    const index = buildJourneyIndex(MODEL);
    const journey = discoverJourneys(index).journeys[0]!;

    const started = performance.now();
    const board = buildStoryboard(journey);
    const elapsed = performance.now() - started;

    expect(board.nodes.length).toBeGreaterThan(0);
    expect(elapsed).toBeLessThan(100);
  });
});
