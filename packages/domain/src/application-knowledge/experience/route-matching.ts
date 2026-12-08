/**
 * Turning a destination written in the source into a canonical route.
 *
 * The page reconstruction reads `href="/checkout"` off a link and records the
 * literal, explicitly refusing to say which route it means — resolving a URL
 * to a route is the route hierarchy's identity to define, not the page
 * walker's to invent. This is where that resolution happens, once, so every
 * surface that asks "where does this button go?" gets the same answer.
 *
 * What it is allowed to use is the URL and the route patterns, matched segment
 * by segment. What it is never allowed to use is anything that merely looks
 * related: a button's text, an icon name, a CSS class, a nearby route name or
 * a folder that sorts next to another. Those produce a destination that is
 * usually right, and a destination that is usually right is worse than none —
 * a reader cannot tell which of the two they are looking at.
 *
 * Where a literal matches more than one pattern of the same kind the answer is
 * every match, not the first: two dynamic patterns that both accept
 * `/x/thing` are an ambiguity the source really contains, and picking one
 * would hide it.
 *
 * An exact pattern does beat a dynamic one. `/docs/intro` under both
 * `/docs/intro` and `/docs/[slug]` resolves to the static route, because that
 * is what the framework itself does at request time — reporting it as
 * ambiguous would describe a choice the router does not make.
 */

/** A route pattern, as the framework writes it, paired with its subject. */
export interface RoutePatternEntry {
  readonly subjectId: string;
  /** The pattern verbatim, e.g. `/projects/[projectId]`. */
  readonly pattern: string;
}

export type RouteMatchOutcome =
  /** Exactly one route pattern matches. */
  | { readonly kind: 'INTERNAL'; readonly subjectId: string; readonly exact: boolean }
  /** Several patterns match and the source does not say which. */
  | { readonly kind: 'CANDIDATES'; readonly subjectIds: readonly string[] }
  /** The destination leaves the application. */
  | { readonly kind: 'EXTERNAL'; readonly target: string }
  /** The destination stays on this screen — a fragment or a bare query. */
  | { readonly kind: 'SAME_SCREEN'; readonly target: string }
  /** Nothing could be established. `reason` is a limitation code. */
  | { readonly kind: 'UNKNOWN'; readonly reason: string };

export const ROUTE_MATCH_LIMITATIONS = {
  /** The literal is a relative path, which needs the current URL to resolve. */
  RELATIVE: 'DESTINATION_IS_RELATIVE_AND_NEEDS_A_CURRENT_URL',
  /** The literal is an expression, so only runtime knows where it goes. */
  DYNAMIC: 'DESTINATION_IS_COMPUTED_AT_RUNTIME',
  /** An absolute path that matches no route pattern in this snapshot. */
  NO_MATCH: 'DESTINATION_MATCHES_NO_ROUTE_IN_THIS_SNAPSHOT',
  /** Several route patterns match and the source does not disambiguate. */
  AMBIGUOUS: 'DESTINATION_MATCHES_SEVERAL_ROUTES',
  /** There is no literal at all. */
  ABSENT: 'NO_DESTINATION_WAS_RECORDED',
} as const;

/** Schemes and shapes that leave the application outright. */
const EXTERNAL_PATTERN = /^(?:[a-z][a-z0-9+.-]*:)?\/\//i;
const NON_HTTP_SCHEME = /^(?:mailto|tel|sms|ftp|data|javascript):/i;

/**
 * An index of route patterns, built once.
 *
 * Patterns are pre-split so a lookup is a segment comparison rather than a
 * parse. On a repository with two thousand routes and ten thousand controls
 * that is the difference between a page that renders and a page that does not.
 */
export interface RoutePatternIndex {
  /** Exact, fully static patterns. The common case, answered in one lookup. */
  readonly exact: ReadonlyMap<string, string[]>;
  /** Everything with a dynamic segment, which has to be walked. */
  readonly dynamic: readonly {
    readonly subjectId: string;
    readonly segments: readonly string[];
  }[];
}

type SegmentKind = 'STATIC' | 'DYNAMIC' | 'CATCH_ALL' | 'OPTIONAL_CATCH_ALL';

function segmentKind(segment: string): SegmentKind {
  if (segment.startsWith('[[...') && segment.endsWith(']]')) return 'OPTIONAL_CATCH_ALL';
  if (segment.startsWith('[...') && segment.endsWith(']')) return 'CATCH_ALL';
  if (segment.startsWith(':')) return 'DYNAMIC';
  if (segment.startsWith('[') && segment.endsWith(']')) return 'DYNAMIC';
  if (segment === '*') return 'CATCH_ALL';
  return 'STATIC';
}

/**
 * A path split into comparable segments.
 *
 * The root is an empty list rather than one empty segment, so `/` and `/a` do
 * not both start with a segment that compares equal.
 */
function splitPath(path: string): string[] {
  return path.split('/').filter((segment) => segment.length > 0);
}

/**
 * The part of a URL that selects a route.
 *
 * Query and fragment are dropped: neither changes which route matches, and
 * keeping them would make `/cart?step=2` and `/cart` different destinations
 * when the framework treats them as one.
 */
export function normalizeDestination(target: string): string {
  const withoutFragment = target.split('#')[0] ?? '';
  const withoutQuery = withoutFragment.split('?')[0] ?? '';
  if (withoutQuery.length > 1 && withoutQuery.endsWith('/')) return withoutQuery.slice(0, -1);
  return withoutQuery;
}

export function buildRoutePatternIndex(
  entries: readonly RoutePatternEntry[],
): RoutePatternIndex {
  const exact = new Map<string, string[]>();
  const dynamic: { subjectId: string; segments: string[] }[] = [];

  // Sorted by subject id so an index built from a reordered graph produces the
  // same candidate order, which the determinism gate compares byte for byte.
  const sorted = [...entries].sort((left, right) =>
    left.subjectId < right.subjectId ? -1 : left.subjectId > right.subjectId ? 1 : 0,
  );

  for (const entry of sorted) {
    if (!entry.pattern.startsWith('/')) continue;

    const normalized = normalizeDestination(entry.pattern);
    const segments = splitPath(normalized);

    if (segments.every((segment) => segmentKind(segment) === 'STATIC')) {
      const key = normalized === '' ? '/' : normalized;
      const existing = exact.get(key);
      if (existing) existing.push(entry.subjectId);
      else exact.set(key, [entry.subjectId]);
    } else {
      dynamic.push({ subjectId: entry.subjectId, segments });
    }
  }

  return { exact, dynamic };
}

function matchesPattern(
  patternSegments: readonly string[],
  urlSegments: readonly string[],
): boolean {
  let patternIndex = 0;
  let urlIndex = 0;

  while (patternIndex < patternSegments.length) {
    const segment = patternSegments[patternIndex]!;
    const kind = segmentKind(segment);

    if (kind === 'OPTIONAL_CATCH_ALL') {
      // Matches the rest of the URL including none of it, and only ever sits
      // last in a pattern, so there is nothing after it to satisfy.
      return patternIndex === patternSegments.length - 1;
    }

    if (kind === 'CATCH_ALL') {
      // Requires at least one segment to capture.
      return patternIndex === patternSegments.length - 1 && urlIndex < urlSegments.length;
    }

    if (urlIndex >= urlSegments.length) return false;

    if (kind === 'STATIC' && segment !== urlSegments[urlIndex]) return false;

    patternIndex += 1;
    urlIndex += 1;
  }

  return urlIndex === urlSegments.length;
}

/**
 * Resolve one destination literal against the route patterns.
 *
 * `target` is the literal as the source wrote it. An absent literal is
 * `UNKNOWN`, never an empty match — a control with no recorded destination and
 * a control that goes nowhere are different claims.
 */
export function resolveDestination(
  target: string | undefined,
  index: RoutePatternIndex,
): RouteMatchOutcome {
  if (target === undefined || target.trim().length === 0) {
    return { kind: 'UNKNOWN', reason: ROUTE_MATCH_LIMITATIONS.ABSENT };
  }

  const literal = target.trim();

  if (EXTERNAL_PATTERN.test(literal) || NON_HTTP_SCHEME.test(literal)) {
    return { kind: 'EXTERNAL', target: literal };
  }

  if (literal.startsWith('#') || literal.startsWith('?')) {
    return { kind: 'SAME_SCREEN', target: literal };
  }

  if (!literal.startsWith('/')) {
    // A template expression, a variable, a relative path: all of them need
    // something this analysis does not have. They are reported as unknown
    // rather than guessed at, and the literal stays visible beside them.
    const reason = /[${}`+()\s]/.test(literal)
      ? ROUTE_MATCH_LIMITATIONS.DYNAMIC
      : ROUTE_MATCH_LIMITATIONS.RELATIVE;
    return { kind: 'UNKNOWN', reason };
  }

  const normalized = normalizeDestination(literal);
  const path = normalized === '' ? '/' : normalized;

  // A path built from an interpolation cannot be matched as text, whatever it
  // starts with. `/projects/${id}` is a destination Procli cannot follow.
  if (/[${}`]/.test(path)) {
    return { kind: 'UNKNOWN', reason: ROUTE_MATCH_LIMITATIONS.DYNAMIC };
  }

  const exactMatches = index.exact.get(path) ?? [];
  if (exactMatches.length === 1) {
    return { kind: 'INTERNAL', subjectId: exactMatches[0]!, exact: true };
  }
  if (exactMatches.length > 1) {
    return { kind: 'CANDIDATES', subjectIds: [...exactMatches] };
  }

  const urlSegments = splitPath(path);
  const matched = index.dynamic
    .filter((entry) => matchesPattern(entry.segments, urlSegments))
    .map((entry) => entry.subjectId);

  if (matched.length === 1) return { kind: 'INTERNAL', subjectId: matched[0]!, exact: false };
  if (matched.length > 1) return { kind: 'CANDIDATES', subjectIds: matched };

  return { kind: 'UNKNOWN', reason: ROUTE_MATCH_LIMITATIONS.NO_MATCH };
}
