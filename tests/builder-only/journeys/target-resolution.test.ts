/**
 * Turning a destination written in the source into a canonical route.
 *
 * Half of these assert that a resolution happens; the other half assert that
 * one does not. The second half is the important one. A resolver that is
 * usually right is worse than no resolver: a reader cannot tell which of the
 * two answers they are looking at, and every destination on every screen
 * becomes a claim they have to check by hand.
 */
import { describe, expect, test } from 'vitest';

import {
  ROUTE_MATCH_LIMITATIONS,
  buildRoutePatternIndex,
  normalizeDestination,
  resolveDestination,
} from '@procli/domain/application-knowledge';

const INDEX = buildRoutePatternIndex([
  { subjectId: 'rt_home', pattern: '/' },
  { subjectId: 'rt_pricing', pattern: '/pricing' },
  { subjectId: 'rt_docs_intro', pattern: '/docs/intro' },
  { subjectId: 'rt_docs_slug', pattern: '/docs/[slug]' },
  { subjectId: 'rt_project', pattern: '/projects/[projectId]' },
  { subjectId: 'rt_project_settings', pattern: '/projects/[projectId]/settings' },
  { subjectId: 'rt_files', pattern: '/files/[...path]' },
  { subjectId: 'rt_marketing', pattern: '/marketing/[[...slug]]' },
  { subjectId: 'rt_colon', pattern: '/orders/:orderId' },
]);

describe('normalising a destination', () => {
  test('drops the query and the fragment, which never select a route', () => {
    expect(normalizeDestination('/cart?step=2#summary')).toBe('/cart');
  });

  test('drops a trailing slash but never turns the root into nothing', () => {
    expect(normalizeDestination('/pricing/')).toBe('/pricing');
    expect(normalizeDestination('/')).toBe('/');
  });
});

describe('resolving', () => {
  test('an exact static path resolves to its route', () => {
    expect(resolveDestination('/pricing', INDEX)).toEqual({
      kind: 'INTERNAL',
      subjectId: 'rt_pricing',
      exact: true,
    });
  });

  test('the root resolves', () => {
    expect(resolveDestination('/', INDEX)).toMatchObject({ subjectId: 'rt_home' });
  });

  test('a path with one extra segment resolves through a dynamic segment', () => {
    expect(resolveDestination('/projects/p_42', INDEX)).toEqual({
      kind: 'INTERNAL',
      subjectId: 'rt_project',
      exact: false,
    });
  });

  test('a deeper path resolves to the deeper pattern, not the shorter one', () => {
    expect(resolveDestination('/projects/p_42/settings', INDEX)).toMatchObject({
      subjectId: 'rt_project_settings',
    });
  });

  test('the Express-style colon form resolves too', () => {
    expect(resolveDestination('/orders/17', INDEX)).toMatchObject({ subjectId: 'rt_colon' });
  });

  test('a catch-all captures the rest of the path', () => {
    expect(resolveDestination('/files/a/b/c.txt', INDEX)).toMatchObject({
      subjectId: 'rt_files',
    });
  });

  test('a catch-all needs at least one segment to capture', () => {
    expect(resolveDestination('/files', INDEX)).toMatchObject({ kind: 'UNKNOWN' });
  });

  test('an optional catch-all matches with nothing after it', () => {
    expect(resolveDestination('/marketing', INDEX)).toMatchObject({
      subjectId: 'rt_marketing',
    });
  });

  test('an exact match wins over a dynamic one that would also match', () => {
    expect(resolveDestination('/docs/intro', INDEX)).toEqual({
      kind: 'INTERNAL',
      subjectId: 'rt_docs_intro',
      exact: true,
    });
  });

  test('two patterns that both match are reported as candidates, not picked between', () => {
    const ambiguous = buildRoutePatternIndex([
      { subjectId: 'rt_a', pattern: '/x/[one]' },
      { subjectId: 'rt_b', pattern: '/x/[two]' },
    ]);

    expect(resolveDestination('/x/thing', ambiguous)).toEqual({
      kind: 'CANDIDATES',
      subjectIds: ['rt_a', 'rt_b'],
    });
  });
});

describe('refusing to resolve', () => {
  test('a path matching no pattern is unknown, and says which kind of unknown', () => {
    expect(resolveDestination('/nowhere-at-all', INDEX)).toEqual({
      kind: 'UNKNOWN',
      reason: ROUTE_MATCH_LIMITATIONS.NO_MATCH,
    });
  });

  test('an interpolated path is not matched as text', () => {
    expect(resolveDestination('/projects/${id}', INDEX)).toEqual({
      kind: 'UNKNOWN',
      reason: ROUTE_MATCH_LIMITATIONS.DYNAMIC,
    });
  });

  test('a relative path needs a current URL and says so', () => {
    expect(resolveDestination('settings', INDEX)).toEqual({
      kind: 'UNKNOWN',
      reason: ROUTE_MATCH_LIMITATIONS.RELATIVE,
    });
  });

  test('an absent destination is unknown rather than an empty match', () => {
    expect(resolveDestination(undefined, INDEX)).toEqual({
      kind: 'UNKNOWN',
      reason: ROUTE_MATCH_LIMITATIONS.ABSENT,
    });
  });

  test('a near-miss is never rounded to the route beside it', () => {
    // `/pricings` differs from `/pricing` by one character and resolves to
    // nothing. Nothing here measures similarity, deliberately.
    expect(resolveDestination('/pricings', INDEX)).toMatchObject({ kind: 'UNKNOWN' });
  });
});

describe('boundaries', () => {
  test('an absolute URL leaves the application', () => {
    expect(resolveDestination('https://stripe.com/legal', INDEX)).toEqual({
      kind: 'EXTERNAL',
      target: 'https://stripe.com/legal',
    });
  });

  test('a protocol-relative URL leaves too', () => {
    expect(resolveDestination('//cdn.example.com/x', INDEX)).toMatchObject({ kind: 'EXTERNAL' });
  });

  test('a mail link leaves', () => {
    expect(resolveDestination('mailto:hi@example.com', INDEX)).toMatchObject({
      kind: 'EXTERNAL',
    });
  });

  test('a fragment stays on this screen', () => {
    expect(resolveDestination('#summary', INDEX)).toEqual({
      kind: 'SAME_SCREEN',
      target: '#summary',
    });
  });
});

describe('determinism', () => {
  test('an index built from a reordered list answers identically', () => {
    const entries = [
      { subjectId: 'rt_b', pattern: '/x/[two]' },
      { subjectId: 'rt_a', pattern: '/x/[one]' },
    ];

    expect(resolveDestination('/x/thing', buildRoutePatternIndex(entries))).toEqual(
      resolveDestination('/x/thing', buildRoutePatternIndex([...entries].reverse())),
    );
  });
});
