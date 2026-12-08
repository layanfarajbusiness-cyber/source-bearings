/**
 * The sentences Overview is allowed to say, and where to begin reading.
 *
 * Everything here is generated from structured facts and nothing is written by
 * a model. That is not a stylistic preference: a summary that reads fluently
 * and overstates by one word is worse than no summary, because the reader has
 * no way to check it and every reason to believe it. So each sentence is built
 * from a count the coverage rules already licensed, and a fact that could not
 * be established produces a sentence saying so rather than being dropped.
 *
 * The same rule governs the starting points. Phase one suggested the first
 * five page routes in alphabetical order, which is a statement about the
 * alphabet. Every suggestion here carries the structural reason it qualifies —
 * it is the root, it has the most evidenced inbound paths, it is an API root,
 * it sits behind an authentication gate — and a route is never suggested
 * because its name sounds important.
 */
import type { ApplicationKnowledgeGraphDto } from '@procli/contracts';

import { routeComposition } from './composition';
import type { RouteCompositionKey } from './composition';
import type { RouteApplication, RouteIndex, RouteRecord } from './types';

/* ------------------------------------------------------------- the summary */

export interface SummaryFact {
  /** A sentence, complete on its own. */
  readonly text: string;
  /** The composition category the numbers in it came from, where they did. */
  readonly sourceKeys: readonly RouteCompositionKey[];
}

export interface ApplicationSummary {
  readonly sentences: readonly SummaryFact[];
  /** What could not be established, named rather than omitted. */
  readonly limitations: readonly string[];
}

function plural(count: number, singular: string, pluralForm = `${singular}s`): string {
  return `${count.toLocaleString()} ${count === 1 ? singular : pluralForm}`;
}

const NUMBER_WORDS = ['no', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine'];

function countWord(count: number): string {
  return count < NUMBER_WORDS.length ? NUMBER_WORDS[count]! : count.toLocaleString();
}

/**
 * Join a list the way a person writes one.
 *
 * Worth the six lines: "214 page routes, 38 API routes and 16 layouts" is a
 * sentence, and "214 page routes, 38 API routes, 16 layouts" is a table read
 * aloud. This paragraph is the one place the product speaks in prose.
 */
function series(parts: readonly string[]): string {
  if (parts.length <= 1) return parts[0] ?? '';
  return `${parts.slice(0, -1).join(', ')} and ${parts[parts.length - 1]}`;
}

/**
 * What this repository and this application contain, in plain sentences.
 *
 * `selected` is the application the reader is looking at, or undefined for the
 * repository summary. The two are different sentences on purpose: a repository
 * with two applications must never be described as though it were one, and the
 * combined figure is a sum rather than a system.
 */
export function applicationSummary(
  graph: ApplicationKnowledgeGraphDto,
  index: RouteIndex,
  options: { readonly selected?: RouteApplication } = {},
): ApplicationSummary {
  const sentences: SummaryFact[] = [];
  const limitations: string[] = [];

  const applications = index.applications;
  const frameworks = [
    ...new Set(
      applications
        .map((application) => application.framework)
        .filter((framework): framework is string => framework !== undefined),
    ),
  ].sort();

  if (applications.length === 0) {
    sentences.push({
      text:
        'Procli found no routes in this commit, so it cannot yet say what this repository contains.',
      sourceKeys: [],
    });
    limitations.push('No application in this commit had a route Procli could read.');
    return { sentences, limitations };
  }

  const frameworkClause =
    frameworks.length === 1
      ? ` Both read as ${frameworks[0]} projects.`
      : frameworks.length > 1
        ? ` They use ${series(frameworks)}.`
        : '';

  sentences.push({
    text:
      applications.length === 1
        ? `This repository contains one application Procli could read routes for: ${applications[0]!.name}.${
            applications[0]!.framework ? ` It reads as a ${applications[0]!.framework} project.` : ''
          }`
        : `This repository contains ${countWord(applications.length)} applications Procli could read routes for: ${series(
            applications.map((application) => application.name),
          )}.${applications.length === 2 ? frameworkClause : ''}`,
    sourceKeys: [],
  });

  if (frameworks.length === 0) {
    limitations.push(
      'No framework was established: none of the route files matched a routing convention Procli reads.',
    );
  }

  const composition = routeComposition(graph, index, {
    applicationKey: options.selected
      ? (options.selected.subjectId ?? options.selected.name)
      : undefined,
  });

  const byKey = new Map(composition.map((category) => [category.key, category]));
  const subject = options.selected ? `${options.selected.name} has` : 'Together they have';

  const counted: string[] = [];
  const used: RouteCompositionKey[] = [];

  for (const [key, singular] of [
    ['PAGES', 'page route'],
    ['APIS', 'API route'],
    ['LAYOUTS', 'layout'],
  ] as const) {
    const category = byKey.get(key);
    if (!category || category.count === null) continue;
    counted.push(plural(category.count, singular));
    used.push(key);
  }

  if (counted.length > 0) {
    sentences.push({
      text: `${subject} ${series(counted)}.`,
      sourceKeys: used,
    });
  } else {
    limitations.push(
      'Route extraction did not cover this commit, so no count of pages, APIs or layouts is shown.',
    );
  }

  // Where the routes sit. Stated only when one group actually dominates, and
  // phrased as a share rather than as a rule about the application: "most
  // public routes begin under the marketing layout" is a claim about this
  // commit's file tree, not about how anybody intended it to work.
  const scope = options.selected
    ? index.routes.filter(
        (route) =>
          (route.applicationId ?? route.applicationName) ===
          (options.selected!.subjectId ?? options.selected!.name),
      )
    : index.routes;

  const dominant = dominantGroup(scope);
  if (dominant) {
    sentences.push({
      text: `Most of its routes — ${dominant.count.toLocaleString()} of ${scope.length.toLocaleString()} — sit under the ${dominant.label} route group, which organises the files without appearing in any address.`,
      sourceKeys: ['ROUTE_GROUPS'],
    });
  }

  const authenticated = byKey.get('AUTHENTICATED');
  if (authenticated?.count !== null && authenticated !== undefined) {
    sentences.push({
      text:
        authenticated.count === 0
          ? 'Procli found no sign-in or permission check attached to any route. That is not proof that every route is open — only that nothing here established a gate.'
          : `Procli found a sign-in or permission check on ${plural(authenticated.count, 'route')}. Routes without one are not proven to be open.`,
      sourceKeys: ['AUTHENTICATED'],
    });
  } else {
    limitations.push(
      'Relationship extraction did not cover this commit, so nothing is said about authentication, inbound paths or unresolved destinations.',
    );
  }

  return { sentences, limitations };
}

/** The route group holding more than half the scope, if one does. */
function dominantGroup(
  routes: readonly RouteRecord[],
): { readonly label: string; readonly count: number } | undefined {
  if (routes.length === 0) return undefined;

  const counts = new Map<string, number>();
  for (const route of routes) {
    for (const group of route.routeGroups) counts.set(group, (counts.get(group) ?? 0) + 1);
  }

  const ranked = [...counts.entries()].sort(
    ([leftLabel, left], [rightLabel, right]) => right - left || (leftLabel < rightLabel ? -1 : 1),
  );

  const top = ranked[0];
  if (!top || top[1] * 2 <= routes.length) return undefined;

  return { label: top[0], count: top[1] };
}

/* ------------------------------------------------------- starting points */

export const STARTING_POINT_CATEGORIES = [
  'ROOT',
  'NO_GATE_FOUND',
  'BEHIND_A_GATE',
  'MOST_LINKED',
  'API_ROOT',
  'STRUCTURAL',
] as const;

export type StartingPointCategory = (typeof STARTING_POINT_CATEGORIES)[number];

export interface StartingPoint {
  readonly subjectId: string;
  readonly label: string;
  /** The framework's own path. Secondary to the name and never hidden. */
  readonly path: string;
  readonly urlPath?: string;
  readonly category: StartingPointCategory;
  /** Why this route is offered. Structural, never a reading of its name. */
  readonly reason: string;
}

export interface StartingPointGroup {
  readonly category: StartingPointCategory;
  readonly label: string;
  readonly explanation: string;
  readonly points: readonly StartingPoint[];
}

const CATEGORY_LABELS: Readonly<Record<StartingPointCategory, string>> = {
  ROOT: 'The home entry',
  NO_GATE_FOUND: 'Entry points with no gate found',
  BEHIND_A_GATE: 'Entry points behind a gate',
  MOST_LINKED: 'Most linked-to routes',
  API_ROOT: 'API roots',
  STRUCTURAL: 'Structurally important routes',
};

const CATEGORY_EXPLANATIONS: Readonly<Record<StartingPointCategory, string>> = {
  ROOT: 'The address at the top of the application.',
  NO_GATE_FOUND:
    'Shallow pages with no sign-in or permission check attached. Procli finding none is not proof they are open to everyone.',
  BEHIND_A_GATE: 'Pages where Procli found a sign-in or permission check.',
  MOST_LINKED:
    'Routes the most other parts of the application were found navigating to. Counted from evidence, not from how the route is named.',
  API_ROOT: 'The shallowest address under each API branch.',
  STRUCTURAL: 'Layouts that frame the largest number of routes beneath them.',
};

const MAX_PER_CATEGORY = 4;

function isPage(route: RouteRecord): boolean {
  return route.kind === 'PAGE' || route.kind === 'REDIRECT';
}

function depthOf(route: RouteRecord): number {
  return route.segments.length;
}

function byDepthThenId(left: RouteRecord, right: RouteRecord): number {
  return depthOf(left) - depthOf(right) || (left.subjectId < right.subjectId ? -1 : 1);
}

function point(
  route: RouteRecord,
  category: StartingPointCategory,
  reason: string,
): StartingPoint {
  return {
    subjectId: route.subjectId,
    label: route.humanName,
    path: route.path,
    urlPath: route.urlPath,
    category,
    reason,
  };
}

/**
 * Where a reader should look first, and why.
 *
 * Returns the groups that have members. An empty group is left out rather than
 * rendered empty, because "no route here" and "this category was not worked
 * out" are the same blank space, and only the first is true.
 */
export function startingPoints(
  index: RouteIndex,
  options: { readonly applicationKey?: string } = {},
): readonly StartingPointGroup[] {
  const routes = options.applicationKey
    ? index.routes.filter(
        (route) => (route.applicationId ?? route.applicationName) === options.applicationKey,
      )
    : index.routes;

  const pages = routes.filter(isPage);

  const groups: StartingPointGroup[] = [];

  const roots = pages
    .filter((route) => (route.urlPath ?? route.path) === '/')
    .sort(byDepthThenId)
    .slice(0, MAX_PER_CATEGORY)
    .map((route) => point(route, 'ROOT', 'This is the address at the top of the application.'));

  if (roots.length > 0) {
    groups.push({
      category: 'ROOT',
      label: CATEGORY_LABELS.ROOT,
      explanation: CATEGORY_EXPLANATIONS.ROOT,
      points: roots,
    });
  }

  const shallowOpen = pages
    .filter(
      (route) =>
        route.authentication === 'NOT_ESTABLISHED' &&
        depthOf(route) <= 1 &&
        (route.urlPath ?? route.path) !== '/',
    )
    .sort(byDepthThenId)
    .slice(0, MAX_PER_CATEGORY)
    .map((route) =>
      point(
        route,
        'NO_GATE_FOUND',
        `Near the top of the application, at depth ${depthOf(route)}, with no authentication gate found.`,
      ),
    );

  if (shallowOpen.length > 0) {
    groups.push({
      category: 'NO_GATE_FOUND',
      label: CATEGORY_LABELS.NO_GATE_FOUND,
      explanation: CATEGORY_EXPLANATIONS.NO_GATE_FOUND,
      points: shallowOpen,
    });
  }

  const gated = pages
    .filter((route) => route.authentication === 'REQUIRED')
    .sort(byDepthThenId)
    .slice(0, MAX_PER_CATEGORY)
    .map((route) =>
      point(route, 'BEHIND_A_GATE', 'Procli found a sign-in or permission check on this route.'),
    );

  if (gated.length > 0) {
    groups.push({
      category: 'BEHIND_A_GATE',
      label: CATEGORY_LABELS.BEHIND_A_GATE,
      explanation: CATEGORY_EXPLANATIONS.BEHIND_A_GATE,
      points: gated,
    });
  }

  const linked = routes
    .filter((route) => route.inboundCount > 0)
    .sort(
      (left, right) =>
        right.inboundCount - left.inboundCount || (left.subjectId < right.subjectId ? -1 : 1),
    )
    .slice(0, MAX_PER_CATEGORY)
    .map((route) =>
      point(
        route,
        'MOST_LINKED',
        `${plural(route.inboundCount, 'other part')} of the application was found leading here.`,
      ),
    );

  if (linked.length > 0) {
    groups.push({
      category: 'MOST_LINKED',
      label: CATEGORY_LABELS.MOST_LINKED,
      explanation: CATEGORY_EXPLANATIONS.MOST_LINKED,
      points: linked,
    });
  }

  // One root per API branch rather than the shallowest four overall, so a
  // repository with forty endpoints under one prefix does not spend the whole
  // category on that prefix.
  const apiRoots = new Map<string, RouteRecord>();
  for (const route of routes.filter((candidate) => candidate.kind === 'API')) {
    const branch = route.segments[0]?.text ?? '/';
    const existing = apiRoots.get(branch);
    if (!existing || byDepthThenId(route, existing) < 0) apiRoots.set(branch, route);
  }

  const apis = [...apiRoots.entries()]
    .sort(([left], [right]) => (left < right ? -1 : 1))
    .slice(0, MAX_PER_CATEGORY)
    .map(([branch, route]) =>
      point(route, 'API_ROOT', `The shallowest address Procli read under the ${branch} branch.`),
    );

  if (apis.length > 0) {
    groups.push({
      category: 'API_ROOT',
      label: CATEGORY_LABELS.API_ROOT,
      explanation: CATEGORY_EXPLANATIONS.API_ROOT,
      points: apis,
    });
  }

  const layoutReach = new Map<string, number>();
  for (const route of routes) {
    for (const layoutId of route.inheritedLayoutIds) {
      layoutReach.set(layoutId, (layoutReach.get(layoutId) ?? 0) + 1);
    }
  }

  const structural = [...layoutReach.entries()]
    .sort(([leftId, left], [rightId, right]) => right - left || (leftId < rightId ? -1 : 1))
    .slice(0, MAX_PER_CATEGORY)
    .map(([layoutId, reach]) => {
      const route = index.bySubjectId.get(layoutId);
      return route
        ? point(
            route,
            'STRUCTURAL',
            `${plural(reach, 'route')} beneath this layout inherit${reach === 1 ? 's' : ''} it.`,
          )
        : undefined;
    })
    .filter((entry): entry is StartingPoint => entry !== undefined);

  if (structural.length > 0) {
    groups.push({
      category: 'STRUCTURAL',
      label: CATEGORY_LABELS.STRUCTURAL,
      explanation: CATEGORY_EXPLANATIONS.STRUCTURAL,
      points: structural,
    });
  }

  return groups;
}

/* --------------------------------------------------------- change summary */

export interface RouteChangeSummary {
  readonly comparable: boolean;
  /** Why no comparison is shown, when none is. */
  readonly reason?: string;
  readonly previousSnapshotId?: string;
  readonly added: number;
  readonly removed: number;
  /** Routes present in both whose source file or place in the tree moved. */
  readonly moved: number;
  readonly layoutsAdded: number;
  readonly layoutsRemoved: number;
  /** Change in the number of routes with a destination nothing resolves. */
  readonly unresolvedDelta: number;
}

const NO_COMPARISON: RouteChangeSummary = {
  comparable: false,
  reason:
    'There is no earlier analysed snapshot of this project to compare against, so no change summary is shown.',
  added: 0,
  removed: 0,
  moved: 0,
  layoutsAdded: 0,
  layoutsRemoved: 0,
  unresolvedDelta: 0,
};

/**
 * What changed between two analysed snapshots, in the small.
 *
 * Deliberately a handful of numbers rather than a diff product. It answers
 * "should I look again?" — and answering more than that here would build a
 * second, weaker snapshot comparison beside the canonical one.
 *
 * Routes are matched on their canonical subject id, which is derived from the
 * route pattern rather than from the file. A page moved between route groups
 * therefore reads as moved rather than as one route removed and another added,
 * which is the whole reason the identity is built that way.
 */
export function routeChangeSummary(
  previous: RouteIndex | undefined,
  current: RouteIndex,
  options: {
    readonly previousSnapshotId?: string;
    /**
     * Why no comparison could be made, where the reason is Procli's rather
     * than the project's. "There is no earlier snapshot" and "the earlier
     * snapshot could not be read" are different facts about the same blank
     * space, and only one of them means nothing changed.
     */
    readonly unreadable?: string;
  } = {},
): RouteChangeSummary {
  if (!previous) {
    return options.unreadable
      ? { ...NO_COMPARISON, reason: options.unreadable }
      : NO_COMPARISON;
  }

  let added = 0;
  let removed = 0;
  let moved = 0;

  for (const route of current.routes) {
    const before = previous.bySubjectId.get(route.subjectId);
    if (!before) {
      added += 1;
      continue;
    }
    if (
      before.filePath !== route.filePath ||
      before.branchKeys.join('/') !== route.branchKeys.join('/')
    ) {
      moved += 1;
    }
  }

  for (const route of previous.routes) {
    if (!current.bySubjectId.has(route.subjectId)) removed += 1;
  }

  const layoutsBefore = new Set(
    previous.routes.filter((route) => route.kind === 'LAYOUT').map((route) => route.subjectId),
  );
  const layoutsNow = new Set(
    current.routes.filter((route) => route.kind === 'LAYOUT').map((route) => route.subjectId),
  );

  const unresolvedOf = (index: RouteIndex): number =>
    index.routes.filter((route) => route.unresolvedOutbound > 0).length;

  return {
    comparable: true,
    previousSnapshotId: options.previousSnapshotId,
    added,
    removed,
    moved,
    layoutsAdded: [...layoutsNow].filter((id) => !layoutsBefore.has(id)).length,
    layoutsRemoved: [...layoutsBefore].filter((id) => !layoutsNow.has(id)).length,
    unresolvedDelta: unresolvedOf(current) - unresolvedOf(previous),
  };
}
