/**
 * What the Journeys destination is allowed to claim.
 *
 * The failure this file guards against is the quietest one in the product: a
 * count of zero rendered for a domain nothing analysed. On screen, "no
 * journeys were found" and "journeys were never analysed" are the same
 * sentence, and only one of them is about the application.
 *
 * The second half is about reachability wording. Nothing here ever says
 * "unreachable": the analysed entry set is not sufficient to prove that claim,
 * and a comprehensive unreachable-route finding belongs to the Gaps
 * destination where the evidence for it is assembled deliberately.
 */
import { describe, expect, test } from 'vitest';

import { buildBuilderOnlyExperience } from '@procli/domain/application-knowledge';
import {
  REACHABILITY_SENTENCES,
  buildJourneyIndex,
  coverageOf,
  discoverJourneys,
  journeyOverview,
  reachabilityOf,
} from '@procli/analysis/builder-only/journeys';
import type { ExperienceModelDto, KnowledgeDomain } from '@procli/contracts';

import { buildCorpus, screenAt } from './corpus';

function built(): ExperienceModelDto {
  const corpus = buildCorpus();
  return buildBuilderOnlyExperience(corpus.bundle, { pages: corpus.pages });
}

function withCoverage(
  model: ExperienceModelDto,
  domain: KnowledgeDomain,
  state: 'AVAILABLE' | 'PARTIAL' | 'UNAVAILABLE',
): ExperienceModelDto {
  return {
    ...model,
    coverage: model.coverage.map((entry) =>
      entry.domain === domain ? { ...entry, state, limitationCodes: ['FORCED_FOR_TEST'] } : entry,
    ),
  };
}

const MODEL = built();
const INDEX = buildJourneyIndex(MODEL);
const FOUND = discoverJourneys(INDEX);

describe('coverage', () => {
  test('a domain with no coverage entry reads as unavailable, not as empty', () => {
    const stripped: ExperienceModelDto = { ...MODEL, coverage: [] };

    expect(coverageOf(stripped, 'JOURNEYS').state).toBe('UNAVAILABLE');
    expect(coverageOf(stripped, 'JOURNEYS').limitationCodes).toContain('COVERAGE_ENTRY_ABSENT');
  });

  test('journeys are never more established than the interactions under them', () => {
    const weakened = withCoverage(MODEL, 'ACTIONS', 'UNAVAILABLE');
    const rebuilt = buildBuilderOnlyExperience(buildCorpus().bundle, { pages: new Map() });

    // With no reconstructed pages, interaction coverage degrades, and journeys
    // degrade with it rather than reporting a complete answer over less.
    expect(coverageOf(rebuilt, 'JOURNEYS').state).not.toBe('AVAILABLE');
    expect(coverageOf(weakened, 'ACTIONS').state).toBe('UNAVAILABLE');
  });

  test('states are exactly as available as the page reconstruction behind them', () => {
    const withoutPages = buildBuilderOnlyExperience(buildCorpus().bundle, { pages: new Map() });

    expect(coverageOf(withoutPages, 'STATES').state).toBe('UNAVAILABLE');
  });
});

describe('the overview', () => {
  test('states a number for every figure when coverage allows it', () => {
    const overview = journeyOverview(MODEL, FOUND.journeys, FOUND.truncated);

    expect(overview.screens.count).toBe(MODEL.screens.length);
    expect(overview.interactions.count).toBe(MODEL.interactions.length);
    expect(overview.completePaths.count).toBeGreaterThan(0);
  });

  test('states no number at all where the domain is unavailable', () => {
    const overview = journeyOverview(
      withCoverage(MODEL, 'JOURNEYS', 'UNAVAILABLE'),
      FOUND.journeys,
      FOUND.truncated,
    );

    // Null rather than zero: a number that must not be shown should not be in
    // the data the component receives.
    expect(overview.completePaths.count).toBeNull();
    expect(overview.brokenPaths.count).toBeNull();
    expect(overview.completePaths.countState).toBe('UNAVAILABLE');
  });

  test('marks a partial domain as partial rather than known', () => {
    const overview = journeyOverview(
      withCoverage(MODEL, 'ROUTES', 'PARTIAL'),
      FOUND.journeys,
      FOUND.truncated,
    );

    expect(overview.screens.countState).toBe('PARTIAL');
    expect(overview.screens.count).toBe(MODEL.screens.length);
  });

  test('separates resolved transitions from unresolved ones', () => {
    const overview = journeyOverview(MODEL, FOUND.journeys, FOUND.truncated);

    expect(overview.unresolvedTransitions.count).toBeGreaterThan(0);
    expect(
      (overview.resolvedTransitions.count ?? 0) + (overview.unresolvedTransitions.count ?? 0),
    ).toBe(MODEL.transitions.length);
  });

  test('reports truncation rather than presenting a bounded answer as whole', () => {
    const overview = journeyOverview(MODEL, FOUND.journeys, true);

    expect(overview.truncated).toBe(true);
  });

  test('the headline never contains a count', () => {
    const overview = journeyOverview(MODEL, FOUND.journeys, FOUND.truncated);

    expect(overview.headline).not.toMatch(/\d/);
  });
});

describe('reachability wording', () => {
  test('a screen something links to is reached from an evidenced entry point', () => {
    const cart = screenAt(MODEL.screens, '/cart');

    expect(reachabilityOf(MODEL, cart.id)).toBe('REACHED_FROM_AN_EVIDENCED_ENTRY_POINT');
  });

  test('a screen nothing links to says no inbound path was established', () => {
    const account = screenAt(MODEL.screens, '/account');

    expect(reachabilityOf(MODEL, account.id)).toBe('NO_INBOUND_PATH_WAS_ESTABLISHED');
  });

  test('an unavailable domain says journey analysis is incomplete, not that nothing is reachable', () => {
    const unavailable = withCoverage(MODEL, 'JOURNEYS', 'UNAVAILABLE');
    const cart = screenAt(MODEL.screens, '/cart');

    expect(reachabilityOf(unavailable, cart.id)).toBe('JOURNEY_ANALYSIS_IS_INCOMPLETE');
  });

  test('no sentence this analysis can produce calls a route unreachable', () => {
    for (const sentence of Object.values(REACHABILITY_SENTENCES)) {
      expect(sentence.toLowerCase()).not.toContain('unreachable');
    }
  });
});
