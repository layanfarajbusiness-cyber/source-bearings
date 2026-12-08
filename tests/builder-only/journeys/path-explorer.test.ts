/**
 * "Can a person get from here to there?"
 *
 * The assertion this file exists for is the one about wording. "No path
 * exists" and "Procli could not establish a path" look identical on screen and
 * are not the same claim, and only the first is a statement about somebody's
 * application. Reporting the second as the first sends a builder looking for a
 * bug that is really a gap in the tool.
 */
import { describe, expect, test } from 'vitest';

import { buildBuilderOnlyExperience } from '@procli/domain/application-knowledge';
import {
  PATH_EXPLORER_LIMITATIONS,
  buildJourneyIndex,
  findPaths,
} from '@procli/analysis/builder-only/journeys';
import type { ExperienceModelDto } from '@procli/contracts';

import { buildCorpus, screenAt } from './corpus';

function context(): { model: ExperienceModelDto; index: ReturnType<typeof buildJourneyIndex> } {
  const corpus = buildCorpus();
  const model = buildBuilderOnlyExperience(corpus.bundle, { pages: corpus.pages });
  return { model, index: buildJourneyIndex(model) };
}

describe('a path that exists', () => {
  const { model, index } = context();

  const result = findPaths(index, {
    fromScreenId: screenAt(model.screens, '/').id,
    toScreenId: screenAt(model.screens, '/checkout').id,
  });

  test('is found, and reported as found', () => {
    expect(result.outcome).toBe('FOUND');
    expect(result.paths.length).toBeGreaterThan(0);
  });

  test('is shortest first', () => {
    const lengths = result.paths.map((path) => path.stepCount);
    expect([...lengths].sort((left, right) => left - right)).toEqual(lengths);
  });

  test('is marked as calculated rather than traced', () => {
    for (const path of result.paths) {
      expect(path.source).toBe('SELECTED');
    }
  });

  test('every step of it names the screen it is on', () => {
    for (const step of result.paths[0]!.steps) {
      expect(step.screenName.length).toBeGreaterThan(0);
      expect(step.screenId).toBeTruthy();
    }
  });
});

describe('a path that does not exist', () => {
  const { model, index } = context();

  test('is reported as no path, when the search ran to completion', () => {
    // Nothing links out of `/account` at all, so everything reachable from it
    // is itself — and the search finishes rather than running into a limit.
    const result = findPaths(index, {
      fromScreenId: screenAt(model.screens, '/account').id,
      toScreenId: screenAt(model.screens, '/checkout').id,
    });

    expect(result.outcome).toBe('NO_PATH_EXISTS');
    expect(result.paths).toEqual([]);
  });

  test('is reported as not established when the search met its own limit', () => {
    const result = findPaths(index, {
      fromScreenId: screenAt(model.screens, '/').id,
      toScreenId: screenAt(model.screens, '/account').id,
      maxDepth: 2,
    });

    // `/account` is reachable from nothing, so the search stops on a limit
    // rather than on an exhausted graph — and that is a different sentence.
    expect(result.outcome).toBe('NOT_ESTABLISHED');
    expect(result.truncated || result.unresolvedEncountered > 0).toBe(true);
  });
});

describe('what the search met on the way', () => {
  const { model, index } = context();

  test('destinations it could not follow are counted rather than ignored', () => {
    const result = findPaths(index, {
      fromScreenId: screenAt(model.screens, '/').id,
      toScreenId: screenAt(model.screens, '/orders/:orderId').id,
    });

    expect(result.unresolvedEncountered).toBeGreaterThan(0);
  });

  test('does not claim a found path crosses what a discarded branch crossed', () => {
    // The search walks past `/checkout`'s unresolved Retry and Cancel on a
    // branch that never reaches `/cart`. Reporting that against the path it
    // did return would describe a route the reader is not being shown.
    const result = findPaths(index, {
      fromScreenId: screenAt(model.screens, '/').id,
      toScreenId: screenAt(model.screens, '/cart').id,
    });

    expect(result.outcome).toBe('FOUND');
    expect(result.limitationCodes).not.toContain(
      'THE_SEARCH_MET_DESTINATIONS_IT_COULD_NOT_RESOLVE',
    );
  });

  test('does say so when unresolved destinations are why there is no answer', () => {
    const result = findPaths(index, {
      fromScreenId: screenAt(model.screens, '/').id,
      toScreenId: screenAt(model.screens, '/account').id,
    });

    expect(result.paths).toEqual([]);
    expect(result.limitationCodes).toContain(
      'THE_SEARCH_MET_DESTINATIONS_IT_COULD_NOT_RESOLVE',
    );
  });

  test('a cycle is noticed and not followed forever', () => {
    // `/orders/:orderId` links back to `/products`, which is already on every
    // path that reaches it. A search that explores the whole graph — this one
    // is looking for a screen nothing links to — walks into that loop.
    const result = findPaths(index, {
      fromScreenId: screenAt(model.screens, '/').id,
      toScreenId: screenAt(model.screens, '/account').id,
    });

    expect(result.cyclesEncountered).toBe(true);
    expect(result.paths).toEqual([]);
  });
});

const { model: MODEL, index: INDEX } = context();

describe('a state that does not belong to the screen it was given with', () => {
  // Reachable from the interface: the state ids live in the URL beside the
  // screens, and changing only the screen leaves the previous screen's state
  // behind. Honouring it would start the search somewhere the form says it
  // did not, and every sentence about the result would name the wrong pair.
  test('does not silently move the start to another screen', () => {
    const checkout = screenAt(MODEL.screens, '/checkout');
    const home = screenAt(MODEL.screens, '/');
    const homeDefault = MODEL.states.find(
      (state) => state.screenId === home.id && state.kind === 'DEFAULT',
    )!;

    const result = findPaths(INDEX, {
      fromScreenId: checkout.id,
      fromStateId: homeDefault.id,
      toScreenId: checkout.id,
    });

    for (const path of result.paths) {
      expect(path.steps[0]!.screenId).toBe(checkout.id);
    }
  });

  test('does not let a stale destination state stand in for the destination screen', () => {
    const checkout = screenAt(MODEL.screens, '/checkout');
    const cart = screenAt(MODEL.screens, '/cart');
    const checkoutSuccess = MODEL.states.find(
      (state) => state.screenId === checkout.id && state.kind === 'SUCCESS',
    )!;

    const result = findPaths(INDEX, {
      fromScreenId: screenAt(MODEL.screens, '/').id,
      toScreenId: cart.id,
      toStateId: checkoutSuccess.id,
    });

    // Either it finds nothing, or what it finds ends on the cart. What it may
    // never do is answer about the checkout while the form says cart.
    for (const path of result.paths) {
      expect(path.steps[path.steps.length - 1]!.screenId).toBe(cart.id);
    }
  });
});

describe('a spent expansion budget', () => {
  test('is not reported as a depth limit', () => {
    const result = findPaths(INDEX, {
      fromScreenId: screenAt(MODEL.screens, '/').id,
      toScreenId: screenAt(MODEL.screens, '/checkout').id,
      maxExpansions: 1,
    });

    // The two stop for different reasons and a reader acts on them
    // differently: a depth limit says there may be a longer path, a spent
    // budget says there was more of the graph to look at.
    expect(result.limitationCodes).toContain(PATH_EXPLORER_LIMITATIONS.EXPANSIONS);
    expect(result.limitationCodes).not.toContain(PATH_EXPLORER_LIMITATIONS.DEPTH);
  });

  test('is still not a claim that no path exists', () => {
    const result = findPaths(INDEX, {
      fromScreenId: screenAt(MODEL.screens, '/').id,
      toScreenId: screenAt(MODEL.screens, '/checkout').id,
      maxExpansions: 1,
    });

    expect(result.outcome).toBe('NOT_ESTABLISHED');
  });
});

describe('endpoints that are not in this snapshot', () => {
  const { index } = context();

  test('are answered as an unknown endpoint, not as an empty result', () => {
    const result = findPaths(index, {
      fromScreenId: 'exp_screen:gone',
      toScreenId: 'exp_screen:also-gone',
    });

    expect(result.outcome).toBe('ENDPOINT_UNKNOWN');
  });
});

describe('determinism', () => {
  test('the same query answers identically twice', () => {
    const first = context();
    const second = context();

    const query = (built: ReturnType<typeof context>) =>
      JSON.stringify(
        findPaths(built.index, {
          fromScreenId: screenAt(built.model.screens, '/').id,
          toScreenId: screenAt(built.model.screens, '/checkout').id,
        }),
      );

    expect(query(first)).toEqual(query(second));
  });
});
