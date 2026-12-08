/**
 * Where a route sits in the hierarchy, derived from the path itself.
 *
 * Parsing, never evaluating. A route path is a string that came out of an
 * extractor; nothing here imports, requires or executes anything belonging to
 * the repository under analysis, and the segment classification is pure
 * pattern matching over that string.
 *
 * The rule the grouping obeys is the one the design states outright: the tree
 * preserves framework truth. Grouping decides what a route is filed *under*;
 * it never rewrites what the route *is*, so `path` comes through untouched at
 * every level and a capability label could only ever be an extra column.
 */
import type { SystemSubjectType } from '@procli/contracts';

import { ROUTE_SPECIAL_FILES } from './types';
import type {
  RouteFamily,
  RouteSegment,
  RouteSegmentKind,
  RouteSourceStructure,
  RouteSpecialFile,
} from './types';

/**
 * Subject types that are entry points, and the family each one belongs to.
 *
 * Read from the canonical subject type rather than guessed from the path. A
 * path beginning `/api` is a convention, not a fact, and an application that
 * serves pages under `/api` would be misfiled by a path-sniffing rule.
 */
const FAMILY_BY_SUBJECT_TYPE: Partial<Record<SystemSubjectType, RouteFamily>> = {
  ROUTE: 'PAGE',
  API_ENDPOINT: 'API',
  RPC_PROCEDURE: 'API',
  GRAPHQL_OPERATION: 'API',
  SERVER_ACTION: 'SERVER_ACTION',
  WEBHOOK: 'WEBHOOK',
  BACKGROUND_JOB: 'JOB',
  SCHEDULE: 'JOB',
  QUEUE: 'JOB',
};

export function routeFamilyOf(type: SystemSubjectType): RouteFamily | undefined {
  return FAMILY_BY_SUBJECT_TYPE[type];
}

/** How strong a match constraint each kind expresses, for route-level roll-up. */
const SEGMENT_KIND_STRENGTH: Readonly<Record<RouteSegmentKind, number>> = {
  STATIC: 0,
  DYNAMIC: 1,
  CATCH_ALL: 2,
  OPTIONAL: 3,
};

export function classifySegment(segment: string): RouteSegmentKind {
  if (segment.startsWith('[[') && segment.endsWith(']]')) return 'OPTIONAL';
  if (segment.startsWith('[...') && segment.endsWith(']')) return 'CATCH_ALL';
  if (segment.startsWith('[') && segment.endsWith(']')) return 'DYNAMIC';
  // The normalised notations an extractor may have produced instead of the
  // framework's own. Recognised so a route pattern that reached Procli as
  // `/projects/:id` is not filed as a static route nobody can match.
  if (segment === '*' || segment.startsWith('*')) return 'CATCH_ALL';
  if (segment.startsWith(':')) return segment.endsWith('?') ? 'OPTIONAL' : 'DYNAMIC';
  return 'STATIC';
}

export function parseRoutePath(path: string): RouteSegment[] {
  return path
    .split('/')
    .filter((segment) => segment.length > 0)
    .map((segment) => ({ text: segment, kind: classifySegment(segment) }));
}

/**
 * The route's own kind: the strongest constraint anywhere in its path.
 *
 * A route is dynamic if any part of it is, not only its last part — filing
 * `/projects/[id]/settings` under "static" because it ends in a literal would
 * hide it from exactly the reader looking for the parameterised routes.
 */
export function routeSegmentKind(segments: readonly RouteSegment[]): RouteSegmentKind {
  let strongest: RouteSegmentKind = 'STATIC';

  for (const segment of segments) {
    if (SEGMENT_KIND_STRENGTH[segment.kind] > SEGMENT_KIND_STRENGTH[strongest]) {
      strongest = segment.kind;
    }
  }

  return strongest;
}

/**
 * The URL grouping a route falls under when no layout is evidenced.
 *
 * The parent path rather than the first segment: `/dashboard/projects/[id]`
 * groups under `/dashboard/projects`, which is the grouping a reader scanning
 * a large application actually navigates by.
 */
export function urlGroupingLabel(segments: readonly RouteSegment[]): string {
  if (segments.length <= 1) return '/';
  return `/${segments.slice(0, -1).map((segment) => segment.text).join('/')}`;
}

/* ------------------------------------------- the framework's own file names */

/**
 * The App Router file conventions, and what each one is to a reader.
 *
 * Read from the evidence path the canonical subject already cites, parsed as
 * text. Nothing here opens a repository, and nothing here invents structure:
 * `app/(marketing)/pricing/page.tsx` says "a page, at `/pricing`, filed under
 * the `(marketing)` group" in the framework's own words, and restating that is
 * not a second model of anything.
 *
 * A path that does not match the convention reads as unrecognised rather than
 * as a best guess. A plausible-looking guess is worse than an honest gap here,
 * because the reader has no way to tell one from the other.
 */
const SPECIAL_FILE_SET = new Set<string>(ROUTE_SPECIAL_FILES);

/** `(.)`, `(..)`, `(..)(..)`, `(...)` — the four interception distances. */
const INTERCEPTING_MARKER = /^(\(\.{1,3}\)|(?:\(\.\.\))+)(.+)$/;

const ROUTE_GROUP = /^\(([^()]+)\)$/;

const UNRECOGNISED_SOURCE: RouteSourceStructure = {
  recognised: false,
  routeGroups: [],
  parallelSlots: [],
  sourceSegments: [],
  urlSegments: [],
};

/**
 * Where the routing tree starts inside the repository.
 *
 * Every simple rule here is wrong on some real layout. The last `app` mistakes
 * a route segment called `app` for the root — `app/app/page.tsx` is `/app`.
 * Requiring the root to sit at the top or inside `src` misses the src-less
 * monorepo, `apps/web/app/...`, which is just as common. Naming the folders a
 * monorepo keeps packages in misses the sixth name somebody uses.
 *
 * `X/app/app/page.tsx` is genuinely undecidable from the path: a package
 * called `app` containing a router, or a router containing a segment called
 * `app`, are the same string. So the rule is chosen by which failure is worse
 * rather than by which is likelier.
 *
 * The root is the first `app` not immediately followed by `src` — the one
 * signal that is a convention rather than a name, since a package holds its
 * code under `src` and a router holds route segments. Preferring the first
 * means the ambiguous case resolves to a deeper path, and a deeper path is
 * never shared: preferring the last would put `X/app/page.tsx` and
 * `X/app/app/page.tsx` at the same address, and two files claiming one URL
 * reads as a duplicate in the application rather than a limit of the reading.
 *
 * Only the App Router convention is recognised. The Pages Router names its
 * files after their segments rather than by convention, so recognising its
 * root without reading its naming rules would classify every file in it as
 * unrecognised anyway — while telling a reader the convention was understood.
 */
function routeRoot(parts: readonly string[]): { readonly index: number } | undefined {
  let first = -1;

  for (const [position, part] of parts.entries()) {
    if (part !== 'app') continue;
    if (first < 0) first = position;
    if (parts[position + 1] !== 'src') return { index: position + 1 };
  }

  return first < 0 ? undefined : { index: first + 1 };
}

export function parseRouteSource(path: string | undefined): RouteSourceStructure {
  if (!path) return UNRECOGNISED_SOURCE;

  const parts = path.split('/').filter((part) => part.length > 0);
  if (parts.length === 0) return UNRECOGNISED_SOURCE;

  const file = parts[parts.length - 1]!;
  const baseName = file.replace(/\.[jt]sx?$/, '');
  const specialFile = SPECIAL_FILE_SET.has(baseName) ? (baseName as RouteSpecialFile) : undefined;

  const root = routeRoot(parts);
  if (!root || specialFile === undefined) return UNRECOGNISED_SOURCE;

  const directorySegments = parts.slice(root.index, parts.length - 1);

  const routeGroups: string[] = [];
  const parallelSlots: string[] = [];
  let intercepting: { marker: string; segment: string } | undefined;
  const sourceSegments: RouteSegment[] = [];
  const urlSegments: RouteSegment[] = [];

  for (const segment of directorySegments) {
    const interception = INTERCEPTING_MARKER.exec(segment);
    const group = ROUTE_GROUP.exec(segment);

    if (interception) {
      intercepting = { marker: interception[1]!, segment: interception[2]! };
      sourceSegments.push({ text: segment, kind: classifySegment(interception[2]!) });
      // An intercepting route is reached at the URL of the segment it
      // intercepts; the marker itself is a source-tree instruction.
      urlSegments.push({ text: interception[2]!, kind: classifySegment(interception[2]!) });
      continue;
    }

    if (group) {
      routeGroups.push(segment);
      sourceSegments.push({ text: segment, kind: 'STATIC' });
      // Deliberately not pushed to the URL. A route group organises files and
      // never appears in an address a person can visit.
      continue;
    }

    if (segment.startsWith('@')) {
      parallelSlots.push(segment);
      sourceSegments.push({ text: segment, kind: 'STATIC' });
      continue;
    }

    const parsed = { text: segment, kind: classifySegment(segment) };
    sourceSegments.push(parsed);
    urlSegments.push(parsed);
  }

  return {
    recognised: true,
    routerConvention: 'APP',
    directory: parts.slice(0, parts.length - 1).join('/'),
    specialFile,
    routeGroups,
    parallelSlots,
    intercepting,
    sourceSegments,
    urlSegments,
  };
}

/** The public URL these source segments produce, groups and slots removed. */
export function publicUrlOf(structure: RouteSourceStructure): string | undefined {
  if (!structure.recognised) return undefined;
  if (structure.urlSegments.length === 0) return '/';
  return `/${structure.urlSegments.map((segment) => segment.text).join('/')}`;
}

/**
 * Two paths compared for the same URL, in spite of different notations.
 *
 * `/projects/[projectId]` and `/projects/:projectId` are the same route said
 * two ways — one the framework's, one Procli's normalisation. Comparing them
 * literally would report a conflict on every dynamic route in the repository,
 * which would train a reader to ignore the conflict marker entirely.
 */
export function normalizeForComparison(path: string): string {
  return `/${parseRoutePath(path)
    // Every parameterised segment collapses to one token, whatever flavour of
    // notation it arrived in. `[[...slug]]`, `[...slug]` and `:slug*` are one
    // position in the path said three ways; distinguishing them here would
    // report a conflict on every dynamic route in the repository, and the
    // reader would learn to ignore the marker before they ever met a real one.
    .map((segment) => (segment.kind === 'STATIC' ? segment.text.toLowerCase() : '<param>'))
    .join('/')}`;
}
