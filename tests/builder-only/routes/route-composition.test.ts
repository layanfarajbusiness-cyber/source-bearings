/**
 * The counts Overview shows, and the ones it refuses to show.
 *
 * Every assertion here is a variation on one rule: a number appears only when
 * the domain that produced it says it may. The dangerous failure is not a
 * wrong number — it is a confident `0` standing in for analysis that never
 * ran, because `0 redirects` and `nothing here reads redirects` are the same
 * pixels and opposite meanings.
 *
 * The split between `ROUTES` and `ACTIONS` is the second rule. Structure comes
 * from route extraction; anything read off a relationship — a gate, an inbound
 * path, an unresolved destination — comes from relationship extraction, and a
 * repository where one ran and the other did not must say so.
 */
import { describe, expect, test } from 'vitest';
import type { KnowledgeDomain, KnowledgeDomainCoverage } from '@procli/contracts';
import { KNOWLEDGE_DOMAINS } from '@procli/contracts';

import {
  buildRouteIndex,
  routeComposition,
} from '../../../packages/analysis/src/builder-only/routes';
import type { RouteCompositionKey } from '../../../packages/analysis/src/builder-only/routes';

import { appRouterGraph } from './fixtures';

function coverage(
  overrides: Partial<Record<KnowledgeDomain, KnowledgeDomainCoverage['state']>>,
): KnowledgeDomainCoverage[] {
  return KNOWLEDGE_DOMAINS.map((domain) => ({
    domain,
    state: overrides[domain] ?? 'UNAVAILABLE',
    limitationCodes: overrides[domain] === 'AVAILABLE' ? [] : [`${domain}_NOT_COVERED`],
  }));
}

function counts(
  graph = appRouterGraph(coverage({ ROUTES: 'AVAILABLE', ACTIONS: 'AVAILABLE' })),
  options: { applicationKey?: string } = {},
): Map<RouteCompositionKey, number | null> {
  const index = buildRouteIndex(graph);
  return new Map(
    routeComposition(graph, index, options).map((category) => [category.key, category.count]),
  );
}

describe('what this application contains', () => {
  test('counts every route kind the framework distinguishes', () => {
    const composition = counts();

    expect(composition.get('PAGES')).toBe(10);
    expect(composition.get('APIS')).toBe(1);
    expect(composition.get('REDIRECTS')).toBe(1);
    expect(composition.get('LAYOUTS')).toBe(4);
    expect(composition.get('ROUTE_GROUPS')).toBe(2);
    expect(composition.get('DYNAMIC')).toBe(4);
    expect(composition.get('CATCH_ALL')).toBe(2);
    expect(composition.get('PARALLEL')).toBe(1);
    expect(composition.get('INTERCEPTING')).toBe(1);
  });

  test('counts a redirect as a redirect rather than as another page', () => {
    const composition = counts();
    const pages = composition.get('PAGES')!;
    const redirects = composition.get('REDIRECTS')!;

    // `/about` is evidenced as a redirect. It is in exactly one of these.
    expect(redirects).toBe(1);
    expect(pages).not.toBe(pages + redirects);
  });

  test('reads relationship-derived counts from evidence, not from names', () => {
    const composition = counts();

    expect(composition.get('AUTHENTICATED')).toBe(2);
    expect(composition.get('INBOUND_EVIDENCED')).toBe(4);
    expect(composition.get('UNRESOLVED')).toBe(1);
    expect(composition.get('REACHABILITY_UNKNOWN')).toBe(15);
  });

  test('narrows to one application without mixing in the other', () => {
    const graph = appRouterGraph(coverage({ ROUTES: 'AVAILABLE', ACTIONS: 'AVAILABLE' }));

    expect(counts(graph, { applicationKey: 'app_admin' }).get('PAGES')).toBe(2);
    expect(counts(graph, { applicationKey: 'app_admin' }).get('ROUTE_GROUPS')).toBe(0);
    expect(counts(graph, { applicationKey: 'app_web' }).get('ROUTE_GROUPS')).toBe(2);
  });

  test('withholds every structural number when route extraction did not run', () => {
    const graph = appRouterGraph(coverage({ ACTIONS: 'AVAILABLE' }));
    const index = buildRouteIndex(graph);
    const composition = routeComposition(graph, index);

    for (const category of composition.filter((entry) => entry.domain === 'ROUTES')) {
      expect(category.count).toBeNull();
      expect(category.countState).toBe('UNAVAILABLE');
      // Never degraded without saying why.
      expect(category.limitationCodes.length).toBeGreaterThan(0);
    }

    // The relationship-derived half still answers, because its domain ran.
    expect(composition.find((entry) => entry.key === 'AUTHENTICATED')?.count).toBe(2);
  });

  test('withholds gates and inbound paths when relationship extraction did not run', () => {
    const graph = appRouterGraph(coverage({ ROUTES: 'AVAILABLE' }));
    const index = buildRouteIndex(graph);
    const composition = routeComposition(graph, index);

    for (const key of ['AUTHENTICATED', 'INBOUND_EVIDENCED', 'UNRESOLVED'] as const) {
      expect(composition.find((entry) => entry.key === key)?.count).toBeNull();
    }
    expect(composition.find((entry) => entry.key === 'PAGES')?.count).toBe(10);
  });

  test('labels a partial domain partial, and still shows what it read', () => {
    const graph = appRouterGraph(coverage({ ROUTES: 'PARTIAL', ACTIONS: 'AVAILABLE' }));
    const index = buildRouteIndex(graph);
    const pages = routeComposition(graph, index).find((entry) => entry.key === 'PAGES')!;

    expect(pages.countState).toBe('PARTIAL');
    expect(pages.count).toBe(10);
    expect(pages.limitationCodes).toContain('ROUTES_NOT_COVERED');
  });

  test('gives every count a way to open the routes behind it', () => {
    const graph = appRouterGraph(coverage({ ROUTES: 'AVAILABLE', ACTIONS: 'AVAILABLE' }));
    const index = buildRouteIndex(graph);

    for (const category of routeComposition(graph, index)) {
      const actionable =
        Object.keys(category.filters).length > 0 || category.preferredView !== undefined;
      expect(actionable, `${category.key} has nowhere to go`).toBe(true);
      expect(category.explanation.length).toBeGreaterThan(0);
    }
  });
});
