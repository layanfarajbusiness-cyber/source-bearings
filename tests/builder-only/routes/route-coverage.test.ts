/**
 * What the Routes destination is allowed to say about how many routes exist.
 *
 * This is the accuracy rule that is easiest to break by accident, because the
 * broken version is the natural one: count the route subjects, render the
 * number. On a repository whose route extraction did not run, that number is
 * zero and it reads as a fact about the application rather than a fact about
 * Procli. The two are indistinguishable on screen and only one of them is
 * true, so the count is read against its domain coverage before it exists at
 * all — `null`, not `0`.
 */
import { describe, expect, test } from 'vitest';

import { routeCoverageReading } from '@procli/analysis/builder-only/routes';

import { coverageOf, handBuiltGraph, syntheticRouteGraph } from './fixtures';

describe('route coverage decides whether a count may be shown', () => {
  test('an available domain reports a known count', () => {
    const reading = routeCoverageReading(syntheticRouteGraph(120));

    expect(reading.state).toBe('AVAILABLE');
    expect(reading.countState).toBe('KNOWN');
    expect(reading.count).toBe(120);
  });

  test('a partial domain shows its count and says it is partial', () => {
    const reading = routeCoverageReading(
      syntheticRouteGraph(120, { coverage: coverageOf('PARTIAL', ['SCAN_BUDGET_EXCEEDED']) }),
    );

    expect(reading.state).toBe('PARTIAL');
    expect(reading.countState).toBe('PARTIAL');
    expect(reading.count).toBe(120);
    expect(reading.limitationCodes).toContain('SCAN_BUDGET_EXCEEDED');
    expect(reading.headline.toLowerCase()).toContain('partial');
  });

  test('an unavailable domain reports no count at all, not a zero', () => {
    const reading = routeCoverageReading(
      syntheticRouteGraph(120, { coverage: coverageOf('UNAVAILABLE', ['ROUTES_NOT_COVERED']) }),
    );

    expect(reading.state).toBe('UNAVAILABLE');
    expect(reading.countState).toBe('UNAVAILABLE');
    expect(reading.count).toBeNull();
    expect(reading.limitationCodes).toContain('ROUTES_NOT_COVERED');
  });

  test('an available domain over an empty repository is still not a claim of zero routes', () => {
    // No route subjects and coverage that never ran: the honest reading is
    // unavailable, because "we found none" needs an extractor that looked.
    const reading = routeCoverageReading({
      ...handBuiltGraph(coverageOf('UNAVAILABLE', ['ROUTES_NOT_COVERED'])),
      subjects: [],
      relationships: [],
    });

    expect(reading.count).toBeNull();
    expect(reading.countState).toBe('UNAVAILABLE');
  });

  test('every reading explains itself in words a reader can act on', () => {
    for (const state of ['AVAILABLE', 'PARTIAL', 'UNAVAILABLE'] as const) {
      const reading = routeCoverageReading(
        syntheticRouteGraph(4, { coverage: coverageOf(state, ['A_REASON']) }),
      );

      expect(reading.headline.length).toBeGreaterThan(10);
      expect(reading.headline).not.toMatch(/\b0 routes\b/i);
    }
  });

  test('a graph missing the ROUTES domain entirely is unavailable, not available', () => {
    const graph = syntheticRouteGraph(9);
    const reading = routeCoverageReading({
      ...graph,
      coverage: graph.coverage.filter((entry) => entry.domain !== 'ROUTES'),
    });

    expect(reading.state).toBe('UNAVAILABLE');
    expect(reading.count).toBeNull();
  });
});
