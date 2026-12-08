/**
 * What Overview is allowed to say, and in what order.
 *
 * The old model answered one question — how many of each thing is there — and
 * answered it as a dashboard. That is the wrong first screen for somebody who
 * does not know their own application: a grid of totals tells them what to
 * count, not what they are looking at.
 *
 * So this reading is shaped by the seven questions a reader arrives with, in
 * the order they arrive: what was analysed, what applications exist, how the
 * repository is organised, where the main entry points are, what the
 * application contains, how much of that Source Bearings can stand behind, and what to
 * look at next.
 *
 * It computes almost nothing itself. Counts, the summary, the starting points
 * and the change comparison all come from the routes analysis, so Overview and
 * Routes cannot disagree about the same repository — which they would, sooner
 * or later, if this file did its own counting.
 */
import {
  applicationSummary,
  routeChangeSummary,
  routeComposition,
  selectRouteTree,
  startingPoints,
} from '@procli/analysis/builder-only/routes';
import type {
  ApplicationSummary,
  RouteApplication,
  RouteChangeSummary,
  RouteCompositionCategory,
  RouteIndex,
  RouteTreeView,
  StartingPointGroup,
} from '@procli/analysis/builder-only/routes';
import type {
  ApplicationKnowledgeGraphDto,
  KnowledgeDomain,
  KnowledgeDomainCoverage,
} from '@procli/contracts';

export interface DomainCoverageReading {
  readonly domain: KnowledgeDomain;
  readonly label: string;
  readonly state: KnowledgeDomainCoverage['state'];
  readonly headline: string;
  /** What this domain not being read costs the reader, in words. */
  readonly meaning: string;
  readonly limitationCodes: readonly string[];
}

/** One thing worth doing next, and why it is worth doing. */
export interface NextStep {
  readonly label: string;
  readonly reason: string;
  /** The composition category behind it, where a count drove the suggestion. */
  readonly categoryKey?: RouteCompositionCategory['key'];
}

export interface OverviewReading {
  readonly summary: ApplicationSummary;
  /**
   * Whether route extraction licenses this page to describe a structure.
   *
   * Route subjects can be present in a graph whose ROUTES domain never ran —
   * one extractor succeeding while the one that would have found the rest did
   * not. A preview and a list of starting points built from those survivors
   * would read as a survey of the application, which is the overstatement this
   * whole page is built to avoid.
   */
  readonly routesLicensed: boolean;
  readonly applications: readonly RouteApplication[];
  readonly selected?: RouteApplication;
  readonly composition: readonly RouteCompositionCategory[];
  /** A few levels of the hierarchy, never the whole tree. */
  readonly preview: RouteTreeView;
  readonly startingPoints: readonly StartingPointGroup[];
  readonly coverage: readonly DomainCoverageReading[];
  readonly change: RouteChangeSummary;
  readonly nextSteps: readonly NextStep[];
}

export const DOMAIN_LABELS: Readonly<Record<KnowledgeDomain, string>> = {
  ROUTES: 'Routes',
  PAGE_STRUCTURE: 'Page structure',
  STYLES: 'Styling',
  ACTIONS: 'Actions and links',
  STATES: 'States',
  JOURNEYS: 'Journeys',
  DATA_FLOW: 'Data flow',
  RECONCILIATION: 'Reconciliation',
  DUPLICATION: 'Duplication',
};

/**
 * What each domain covers, said once, in the reader's terms.
 *
 * Kept beside the coverage state rather than in a help page, because the
 * question a reader has when they see "Not analysed" is always the same one:
 * what am I therefore not being told?
 */
const DOMAIN_MEANING: Readonly<Record<KnowledgeDomain, string>> = {
  ROUTES: 'Which addresses exist and how they are organised.',
  PAGE_STRUCTURE: 'What each page is built from.',
  STYLES: 'How each page is styled.',
  ACTIONS: 'What links to what, and which routes have a sign-in or permission check.',
  STATES: 'The loading, empty, error and success states a page can be in.',
  JOURNEYS: 'Paths a person can take through the application, end to end.',
  DATA_FLOW: 'Where a value comes from and where it ends up.',
  RECONCILIATION: 'Whether the front end and the back end agree about what exists.',
  DUPLICATION: 'Which parts of the application repeat each other.',
};

const DOMAIN_HEADLINES: Readonly<
  Record<KnowledgeDomainCoverage['state'], (label: string) => string>
> = {
  AVAILABLE: (label) => `${label} were read from this commit.`,
  PARTIAL: (label) => `${label} were read in part. What is missing is missing, not absent.`,
  UNAVAILABLE: (label) =>
    `${label} are not analysed for this commit. Nothing on this page counts them.`,
};

/** How many branches the hierarchy preview may show before "explore all". */
export const PREVIEW_ROW_LIMIT = 14;

/** How many rows the fuller structure preview may show. Still a preview. */
export const STRUCTURE_ROW_LIMIT = 48;

/**
 * How much of the organisation the preview opens.
 *
 * The skeleton is the first level — applications and their top folders. The
 * structure opens every level, bounded by its own row limit, for a reader who
 * wants the shape without leaving the overview.
 */
export type OverviewTreeMode = 'skeleton' | 'structure';

export function readOverview(
  graph: ApplicationKnowledgeGraphDto,
  index: RouteIndex,
  options: {
    readonly applicationKey?: string;
    /** The previous analysed snapshot, where one could be read. */
    readonly previous?: RouteIndex;
    readonly previousSnapshotId?: string;
    /** Why no comparison is possible, when the reason is Source Bearings's. */
    readonly previousUnreadable?: string;
    readonly treeMode?: OverviewTreeMode;
  } = {},
): OverviewReading {
  const selected = options.applicationKey
    ? index.applications.find(
        (application) => (application.subjectId ?? application.name) === options.applicationKey,
      )
    : undefined;

  const composition = routeComposition(graph, index, {
    applicationKey: selected ? (selected.subjectId ?? selected.name) : undefined,
  });

  const routesLicensed =
    (graph.coverage.find((entry) => entry.domain === 'ROUTES')?.state ?? 'UNAVAILABLE') !==
    'UNAVAILABLE';

  // One level deep, and bounded. A preview that opened the whole tree would be
  // the tree, and then the "explore all routes" action below it would be a
  // link to the page the reader is already on.
  const preview = selectRouteTree(index, {
    filters: selected
      ? { applicationIds: [selected.subjectId ?? selected.name] }
      : undefined,
    expandedGroupIds:
      options.treeMode === 'structure'
        ? ['*']
        : index.applications.map((application) => application.subjectId ?? application.name),
    limit: routesLicensed
      ? options.treeMode === 'structure'
        ? STRUCTURE_ROW_LIMIT
        : PREVIEW_ROW_LIMIT
      : 0,
  });

  return {
    summary: applicationSummary(graph, index, { selected }),
    routesLicensed,
    applications: index.applications,
    selected,
    composition,
    preview,
    startingPoints: routesLicensed
      ? startingPoints(index, {
          applicationKey: selected ? (selected.subjectId ?? selected.name) : undefined,
        })
      : [],
    coverage: graph.coverage.map((entry) => ({
      domain: entry.domain,
      label: DOMAIN_LABELS[entry.domain],
      state: entry.state,
      headline: DOMAIN_HEADLINES[entry.state](DOMAIN_LABELS[entry.domain]),
      meaning: DOMAIN_MEANING[entry.domain],
      limitationCodes: entry.limitationCodes,
    })),
    change: routeChangeSummary(options.previous, index, {
      previousSnapshotId: options.previousSnapshotId,
      unreadable: options.previousUnreadable,
    }),
    nextSteps: nextStepsFrom(composition, graph.coverage),
  };
}

/**
 * What to look at next, derived from what was found rather than from a list.
 *
 * Every suggestion names the number behind it. A "you should check your
 * routes" with nothing behind it is advice; "seventeen routes reference a
 * destination Source Bearings could not follow" is a finding the reader can act on, and
 * only the second is worth a reader's attention.
 */
function nextStepsFrom(
  composition: readonly RouteCompositionCategory[],
  coverage: readonly KnowledgeDomainCoverage[],
): NextStep[] {
  const steps: NextStep[] = [];
  const byKey = new Map(composition.map((category) => [category.key, category]));

  const unresolved = byKey.get('UNRESOLVED');
  if (unresolved?.count) {
    steps.push({
      label: `Look at the ${unresolved.count.toLocaleString()} routes with an unresolved destination`,
      reason:
        'The code points somewhere Source Bearings could not follow. Some of those are runtime decisions and fine; some are references to something that no longer exists.',
      categoryKey: 'UNRESOLVED',
    });
  }

  const unreached = byKey.get('REACHABILITY_UNKNOWN');
  if (unreached?.count) {
    steps.push({
      label: `Check the ${unreached.count.toLocaleString()} routes nothing was found leading to`,
      reason:
        'Source Bearings found no link, redirect or call arriving at these. They may be reached in ways it cannot read — or they may be left over.',
      categoryKey: 'REACHABILITY_UNKNOWN',
    });
  }

  const gated = byKey.get('AUTHENTICATED');
  if (gated && gated.count === 0) {
    steps.push({
      label: 'No route has an evidenced sign-in or permission check',
      reason:
        'That is not proof the application is open. It does mean nothing here can tell you which routes are protected, so this is worth confirming another way.',
      categoryKey: 'AUTHENTICATED',
    });
  }

  const unread = coverage.filter((entry) => entry.state !== 'AVAILABLE').length;
  if (unread > 0) {
    steps.push({
      label: `${unread} of ${coverage.length} areas were not fully read for this commit`,
      reason:
        'Each one says below what it would have told you. Nothing on this page counts what they would have found.',
    });
  }

  return steps;
}
