/**
 * The bounded, filtered, sorted window the Gaps catalogue reads.
 *
 * Three properties this has to hold, and each of them has cost somebody a bad
 * afternoon somewhere:
 *
 * - **The window is over groups, not findings.** Paging over findings would
 *   split one root cause across two pages, and the reader would count its
 *   impacts twice.
 * - **A filter that matched nothing returns nothing, and says which filter.**
 *   An empty catalogue and an application with no findings look identical, and
 *   only one of them is worth celebrating.
 * - **Facet counts describe the same set the rows came from.** Computed after
 *   filtering, from the filtered set, so the chips and the list cannot
 *   disagree — the only person who notices a disagreement is the one who
 *   counted, and they will be right.
 */
import type {
  GapCategory,
  GapClassification,
  GapFindingGroupDto,
  GapLifecycleState,
  GapsFacetsDto,
  KnowledgeDerivationState,
} from '@procli/contracts';

export const DEFAULT_GAPS_PAGE_SIZE = 25;
export const MAX_GAPS_PAGE_SIZE = 100;

export const GAP_SORTS = ['PRIORITY', 'ROUTES', 'JOURNEYS', 'EVIDENCE', 'LIFECYCLE'] as const;
export type GapSort = (typeof GAP_SORTS)[number];

export interface GapFilters {
  readonly query?: string;
  readonly applicationSubjectIds?: readonly string[];
  readonly categories?: readonly GapCategory[];
  readonly classifications?: readonly GapClassification[];
  readonly lifecycles?: readonly GapLifecycleState[];
  readonly derivations?: readonly KnowledgeDerivationState[];
  /** Matched against route subject ids and route patterns. */
  readonly routeText?: string;
  readonly journeyIds?: readonly string[];
  /** When set, only groups a reader has (or has not) annotated. */
  readonly annotated?: boolean;
  /** When set, only groups whose annotation is one of these. */
  readonly annotationStatuses?: readonly string[];
}

export interface GapWindowRequest {
  readonly filters?: GapFilters;
  readonly sort?: GapSort;
  readonly offset?: number;
  readonly limit?: number;
}

export interface GapWindow {
  readonly groups: readonly GapFindingGroupDto[];
  /**
   * Everything the filters matched, before the window was taken.
   *
   * Carried so the facets can be counted over the same set the rows came from
   * rather than over the page of rows or over everything. Counting the page
   * would make a chip's number change as somebody paged; counting everything
   * would make a chip promise rows the filters have already excluded.
   */
  readonly filtered: readonly GapFindingGroupDto[];
  readonly total: number;
  readonly offset: number;
  readonly limit: number;
}

/**
 * Free-text search, over words a reader can see.
 *
 * Title, explanation and the human names of the subjects — never the
 * fingerprint, the id or a file path. Searching identifiers would let a reader
 * find a finding by a string they are not entitled to see, and would return
 * matches they cannot explain.
 */
function matchesQuery(group: GapFindingGroupDto, query: string): boolean {
  const needle = query.trim().toLowerCase();
  if (needle.length === 0) return true;

  const haystack = [group.primary, ...group.supporting]
    .flatMap((finding) => [
      finding.title,
      finding.explanation,
      finding.primarySubject.humanName,
      ...finding.relatedSubjects.map((subject) => subject.humanName),
      ...finding.impacts.map((impact) => impact.humanName),
    ])
    .join(' ')
    .toLowerCase();

  return haystack.includes(needle);
}

function matchesRoute(group: GapFindingGroupDto, routeText: string): boolean {
  const needle = routeText.trim().toLowerCase();
  if (needle.length === 0) return true;

  return [group.primary, ...group.supporting].some((finding) =>
    finding.impacts.some(
      (impact) =>
        impact.kind === 'ROUTE' &&
        (impact.id.toLowerCase().includes(needle) ||
          (impact.routePattern ?? '').toLowerCase().includes(needle) ||
          impact.humanName.toLowerCase().includes(needle)),
    ),
  );
}

export function filterGapGroups(
  groups: readonly GapFindingGroupDto[],
  filters: GapFilters | undefined,
  applicationOf: (routeSubjectId: string) => string | undefined,
): GapFindingGroupDto[] {
  if (!filters) return [...groups];

  return groups.filter((group) => {
    if (filters.query && !matchesQuery(group, filters.query)) return false;
    if (filters.routeText && !matchesRoute(group, filters.routeText)) return false;

    if (filters.categories && filters.categories.length > 0) {
      if (!filters.categories.includes(group.primary.category)) return false;
    }

    if (filters.classifications && filters.classifications.length > 0) {
      if (!filters.classifications.includes(group.primary.classification)) return false;
    }

    if (filters.lifecycles && filters.lifecycles.length > 0) {
      if (!filters.lifecycles.includes(group.primary.lifecycle)) return false;
    }

    if (filters.derivations && filters.derivations.length > 0) {
      if (!filters.derivations.includes(group.primary.derivation)) return false;
    }

    if (filters.journeyIds && filters.journeyIds.length > 0) {
      const matched = group.affectedJourneyIds.some((id) => filters.journeyIds?.includes(id));
      if (!matched) return false;
    }

    if (filters.applicationSubjectIds && filters.applicationSubjectIds.length > 0) {
      const applications = new Set(
        group.affectedRouteIds
          .map((routeSubjectId) => applicationOf(routeSubjectId))
          .filter((value): value is string => value !== undefined),
      );
      const matched = [...applications].some((application) =>
        filters.applicationSubjectIds?.includes(application),
      );
      if (!matched) return false;
    }

    if (filters.annotated !== undefined) {
      if (filters.annotated !== (group.annotation !== undefined)) return false;
    }

    if (filters.annotationStatuses && filters.annotationStatuses.length > 0) {
      if (!group.annotation) return false;
      if (!filters.annotationStatuses.includes(group.annotation.status)) return false;
    }

    return true;
  });
}

/**
 * The sort, applied on top of the priority ordering the grouping already did.
 *
 * `PRIORITY` keeps that ordering untouched, which is why it is the default:
 * the domain has already ranked these by classification and then by evidenced
 * impact, and re-sorting here would be a second opinion about the same
 * question. The others are single-column re-sorts a reader asked for
 * explicitly, and each falls back to the fingerprint so the order is total.
 */
export function sortGapGroups(
  groups: readonly GapFindingGroupDto[],
  sort: GapSort = 'PRIORITY',
): GapFindingGroupDto[] {
  const ordered = [...groups];

  if (sort === 'PRIORITY') return ordered;

  const key = (group: GapFindingGroupDto): number => {
    switch (sort) {
      case 'ROUTES':
        return group.affectedRouteIds.length;
      case 'JOURNEYS':
        return group.affectedJourneyIds.length;
      case 'EVIDENCE':
        return group.evidenceCount;
      case 'LIFECYCLE':
        return group.primary.lifecycle === 'NEW' ? 2 : group.primary.lifecycle === 'CHANGED' ? 1 : 0;
      default:
        return 0;
    }
  };

  return ordered.sort((left, right) => {
    const difference = key(right) - key(left);
    if (difference !== 0) return difference;
    return left.rootCauseFingerprint < right.rootCauseFingerprint ? -1 : 1;
  });
}

export function selectGapWindow(
  groups: readonly GapFindingGroupDto[],
  request: GapWindowRequest,
  applicationOf: (routeSubjectId: string) => string | undefined,
): GapWindow {
  const filtered = filterGapGroups(groups, request.filters, applicationOf);
  const sorted = sortGapGroups(filtered, request.sort);

  const limit = Math.min(
    Math.max(request.limit ?? DEFAULT_GAPS_PAGE_SIZE, 1),
    MAX_GAPS_PAGE_SIZE,
  );
  const offset = Math.max(request.offset ?? 0, 0);

  return {
    groups: sorted.slice(offset, offset + limit),
    filtered: sorted,
    total: sorted.length,
    offset,
    limit,
  };
}

/**
 * Counts for every filter chip, over the set the rows came from.
 *
 * Computed from the *filtered* groups rather than from everything, so a chip
 * never promises rows a reader cannot get to. The cost is that clearing a
 * filter can reveal chips that were not there — which is honest, because those
 * rows genuinely were not in the set.
 */
export function gapFacets(
  groups: readonly GapFindingGroupDto[],
  applicationNameOf: (subjectId: string) => string,
  applicationOf: (routeSubjectId: string) => string | undefined,
): GapsFacetsDto {
  const count = <T extends string>(values: readonly T[]): { value: T; count: number }[] => {
    const tally = new Map<T, number>();
    for (const value of values) tally.set(value, (tally.get(value) ?? 0) + 1);
    return [...tally.entries()]
      .map(([value, total]) => ({ value, count: total }))
      .sort((left, right) => (left.value < right.value ? -1 : 1));
  };

  const applications = new Map<string, number>();
  for (const group of groups) {
    const seen = new Set<string>();
    for (const routeSubjectId of group.affectedRouteIds) {
      const application = applicationOf(routeSubjectId);
      if (!application || seen.has(application)) continue;
      seen.add(application);
      applications.set(application, (applications.get(application) ?? 0) + 1);
    }
  }

  return {
    categories: count(groups.map((group) => group.primary.category)),
    classifications: count(groups.map((group) => group.primary.classification)),
    lifecycles: count(groups.map((group) => group.primary.lifecycle)),
    derivations: count(groups.map((group) => group.primary.derivation)),
    applications: [...applications.entries()]
      .map(([subjectId, total]) => ({
        subjectId,
        humanName: applicationNameOf(subjectId),
        count: total,
      }))
      .sort((left, right) => (left.humanName < right.humanName ? -1 : 1)),
  };
}
