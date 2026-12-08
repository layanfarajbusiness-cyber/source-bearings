/**
 * What a reader typed, turned into a screen — or not.
 *
 * The explorer's whole value rests on the two sentences it can end with
 * being true: "no path exists between these screens" and "Procli could not
 * establish a path". Both of them name the screens the reader chose, so a
 * resolver that rounds `/order` to `/orders` makes a true sentence about the
 * wrong pair and the reader has no way to tell.
 *
 * So the rule here is the same one the destination resolver upstream follows:
 * resolve what is stated, report what is ambiguous, and never let a near-miss
 * become a match.
 */
import { describe, expect, test } from 'vitest';

import { buildBuilderOnlyExperience } from '@procli/domain/application-knowledge';
import {
  DEFAULT_SCREEN_SUGGESTIONS,
  MAX_SCREEN_CANDIDATES,
  buildJourneyIndex,
  lookupScreen,
  screenLabel,
  screenStateOptions,
  screenSuggestions,
} from '@procli/analysis/builder-only/journeys';

import { buildCorpus } from './corpus';

const CORPUS = buildCorpus();
const MODEL = buildBuilderOnlyExperience(CORPUS.bundle, { pages: CORPUS.pages });
const INDEX = buildJourneyIndex(MODEL);

function screenAt(pattern: string) {
  const screen = MODEL.screens.find((entry) => entry.routePattern === pattern);
  expect(screen, `no screen at ${pattern}`).toBeDefined();
  return screen!;
}

describe('resolving', () => {
  test('a screen id resolves to itself', () => {
    const checkout = screenAt('/checkout');
    const result = lookupScreen(INDEX, checkout.id);

    expect(result.outcome).toBe('RESOLVED');
    expect(result.screenId).toBe(checkout.id);
    expect(result.matchedBy).toBe('SCREEN_ID');
  });

  test('a URL resolves to the screen at it', () => {
    const result = lookupScreen(INDEX, '/checkout');

    expect(result.screenId).toBe(screenAt('/checkout').id);
    expect(result.matchedBy).toBe('ROUTE_PATTERN');
  });

  test('a trailing slash and the wrong case still select the same route', () => {
    expect(lookupScreen(INDEX, '/Checkout/').screenId).toBe(screenAt('/checkout').id);
  });

  test('the root is not stripped down to nothing', () => {
    const result = lookupScreen(INDEX, '/');

    expect(result.outcome).toBe('RESOLVED');
    expect(result.screenId).toBe(screenAt('/').id);
  });

  test('the label a picker offers can be typed straight back', () => {
    const checkout = screenAt('/checkout');
    const result = lookupScreen(INDEX, screenLabel(checkout));

    expect(result.screenId).toBe(checkout.id);
  });

  test('a screen name resolves without the URL', () => {
    const result = lookupScreen(INDEX, 'checkout');

    expect(result.screenId).toBe(screenAt('/checkout').id);
    expect(result.matchedBy).toBe('SCREEN_NAME');
  });

  test('a word only one screen carries resolves by containment', () => {
    const result = lookupScreen(INDEX, 'orderId');

    expect(result.screenId).toBe(screenAt('/orders/:orderId').id);
    // Said out loud, so an interface can tell the reader the match was loose.
    expect(result.matchedBy).toBe('CONTAINS');
  });
});

describe('refusing to resolve', () => {
  test('a near-miss URL is never rounded to the route beside it', () => {
    // `/cart` exists and contains `/car`. A URL is matched exactly or not at
    // all, so the containment that would have caught it never runs.
    const result = lookupScreen(INDEX, '/car');

    expect(result.outcome).toBe('NOT_RECOGNISED');
    expect(result.screenId).toBeUndefined();
  });

  test('a URL is never resolved by containing another route', () => {
    for (const screen of MODEL.screens) {
      if (!screen.routePattern || screen.routePattern === '/') continue;

      const shortened = screen.routePattern.slice(0, -1);
      const result = lookupScreen(INDEX, shortened);

      // Unless some other route is literally at that shortened path.
      const genuine = MODEL.screens.some((entry) => entry.routePattern === shortened);
      if (!genuine) expect(result.outcome).not.toBe('RESOLVED');
    }
  });

  test('text several screens contain is answered with all of them', () => {
    // The corpus has `/products` and `/products/[productId]`.
    const result = lookupScreen(INDEX, 'products');

    expect(result.outcome).toBe('AMBIGUOUS');
    expect(result.screenId).toBeUndefined();
    expect(result.candidates.length).toBeGreaterThan(1);
    expect(result.candidates.length).toBeLessThanOrEqual(MAX_SCREEN_CANDIDATES);
  });

  test('an exact URL wins over a containment match that would also hit', () => {
    // `/products` is contained in `/products/[productId]`, so containment
    // alone would call this ambiguous. The exact pattern settles it.
    const result = lookupScreen(INDEX, '/products');

    expect(result.outcome).toBe('RESOLVED');
    expect(result.screenId).toBe(screenAt('/products').id);
  });

  test('text matching nothing says so, and quotes what was given', () => {
    const result = lookupScreen(INDEX, 'the invoicing area');

    expect(result.outcome).toBe('NOT_RECOGNISED');
    expect(result.given).toBe('the invoicing area');
  });

  test('nothing typed is absent, not unrecognised', () => {
    // The difference decides whether the interface says anything at all.
    expect(lookupScreen(INDEX, '   ').outcome).toBe('ABSENT');
    expect(lookupScreen(INDEX, undefined).outcome).toBe('ABSENT');
  });
});

describe('suggestions', () => {
  test('are bounded, and say how many were left out', () => {
    const offered = screenSuggestions(INDEX, 2);

    expect(offered.suggestions).toHaveLength(2);
    expect(offered.total).toBe(MODEL.screens.length);
    expect(offered.truncated).toBe(true);
  });

  test('put the evidenced places to start first', () => {
    const offered = screenSuggestions(INDEX);
    const lastEntry = offered.suggestions.findLastIndex((entry) => entry.entryPoint);
    const firstOther = offered.suggestions.findIndex((entry) => !entry.entryPoint);

    expect(offered.suggestions.some((entry) => entry.entryPoint)).toBe(true);
    if (firstOther !== -1) expect(lastEntry).toBeLessThan(firstOther);
  });

  test('are the same on every run', () => {
    expect(screenSuggestions(INDEX)).toEqual(screenSuggestions(INDEX));
  });

  test('a screen that was not suggested can still be looked up', () => {
    const offered = screenSuggestions(INDEX, 1);
    const missing = MODEL.screens.find(
      (screen) => screen.id !== offered.suggestions[0]?.screenId,
    )!;

    expect(lookupScreen(INDEX, missing.id).screenId).toBe(missing.id);
  });

  test('the default bound is a number the markup can carry', () => {
    expect(DEFAULT_SCREEN_SUGGESTIONS).toBeGreaterThan(0);
    expect(DEFAULT_SCREEN_SUGGESTIONS).toBeLessThanOrEqual(200);
  });
});

describe('the states of a chosen screen', () => {
  test('are offered with the default one first', () => {
    const checkout = screenAt('/checkout');
    const options = screenStateOptions(INDEX, checkout.id);

    expect(options.length).toBeGreaterThan(1);
    expect(options[0]!.label).toBe('Default');
  });

  test('are empty when no screen has been chosen, rather than every state', () => {
    expect(screenStateOptions(INDEX, undefined)).toEqual([]);
  });

  test('are empty for a screen this snapshot does not carry', () => {
    expect(screenStateOptions(INDEX, 'exp_screen:nowhere')).toEqual([]);
  });
});
