/**
 * The journey catalogue: filtered, sorted and windowed.
 *
 * Bounded by construction. The rows a render receives are a slice, the total
 * is counted rather than collected, and the search runs over a haystack built
 * once when the journey was assembled instead of being rebuilt per keystroke.
 *
 * Filtering is closed: a value the catalogue does not recognise is not applied
 * at all. An unrecognised filter that reached a comparison would match
 * nothing, and the page would then show an empty catalogue for an application
 * full of journeys — an honest component rendering a dishonest result because
 * the request was never validated.
 */
import type { JourneyIndex } from './experience-index';
import type {
  JourneyCompleteness,
  JourneyFilters,
  JourneyRecord,
  JourneySort,
  JourneyWindow,
  JourneyWindowRequest,
} from './types';
import { DEFAULT_JOURNEY_WINDOW_LIMIT, MAX_JOURNEY_WINDOW_LIMIT } from './types';

/** Least complete first, so the rows that need attention sort to the top. */
const COMPLETENESS_ORDER: Readonly<Record<JourneyCompleteness, number>> = {
  BROKEN: 0,
  UNKNOWN: 1,
  PARTIAL: 2,
  COMPLETE: 3,
};

function matchesFilters(journey: JourneyRecord, filters: JourneyFilters): boolean {
  if (filters.sources && filters.sources.length > 0 && !filters.sources.includes(journey.source)) {
    return false;
  }

  if (
    filters.completeness &&
    filters.completeness.length > 0 &&
    !filters.completeness.includes(journey.completeness)
  ) {
    return false;
  }

  if (filters.applicationSubjectIds && filters.applicationSubjectIds.length > 0) {
    if (
      !journey.applicationSubjectId ||
      !filters.applicationSubjectIds.includes(journey.applicationSubjectId)
    ) {
      return false;
    }
  }

  if (filters.actors && filters.actors.length > 0) {
    if (!journey.actor || !filters.actors.includes(journey.actor)) return false;
  }

  if (filters.routeText && filters.routeText.length > 0) {
    const needle = filters.routeText.toLowerCase();
    if (!journey.steps.some((step) => (step.routePattern ?? '').toLowerCase().includes(needle))) {
      return false;
    }
  }

  if (filters.stateKinds && filters.stateKinds.length > 0) {
    if (
      !journey.steps.some((step) => step.stateKind && filters.stateKinds!.includes(step.stateKind))
    ) {
      return false;
    }
  }

  if (filters.onlyUnresolved && journey.unresolvedCount === 0) return false;

  return true;
}

function compare(sort: JourneySort, left: JourneyRecord, right: JourneyRecord): number {
  if (sort === 'LENGTH') {
    const byLength = left.stepCount - right.stepCount;
    if (byLength !== 0) return byLength;
  }

  if (sort === 'COMPLETENESS') {
    const byCompleteness =
      COMPLETENESS_ORDER[left.completeness] - COMPLETENESS_ORDER[right.completeness];
    if (byCompleteness !== 0) return byCompleteness;

    const byUnresolved = right.unresolvedCount - left.unresolvedCount;
    if (byUnresolved !== 0) return byUnresolved;
  }

  // Code-point order rather than `localeCompare`: collation depends on the
  // engine's ICU data, and this output is compared byte for byte between runs.
  const byName = left.name < right.name ? -1 : left.name > right.name ? 1 : 0;
  if (byName !== 0) return byName;

  // Ids break every remaining tie, so the order never depends on the order the
  // journeys were discovered in.
  return left.id < right.id ? -1 : left.id > right.id ? 1 : 0;
}

export function selectJourneyWindow(
  journeys: readonly JourneyRecord[],
  request: JourneyWindowRequest = {},
): JourneyWindow {
  const query = request.query?.trim().toLowerCase() ?? '';
  const filters = request.filters ?? {};
  const sort = request.sort ?? 'COMPLETENESS';
  const offset = Math.max(0, request.offset ?? 0);
  const limit = Math.min(
    Math.max(1, request.limit ?? DEFAULT_JOURNEY_WINDOW_LIMIT),
    MAX_JOURNEY_WINDOW_LIMIT,
  );

  const matched = journeys.filter(
    (journey) =>
      (query.length === 0 || journey.haystack.includes(query)) &&
      matchesFilters(journey, filters),
  );

  const ordered = [...matched].sort((left, right) => compare(sort, left, right));

  return {
    rows: ordered.slice(offset, offset + limit),
    offset,
    limit,
    matched: ordered.length,
    truncated: ordered.length > offset + limit,
  };
}

/** Every actor named by a journey in this set, for the actor filter. */
export function journeyActors(journeys: readonly JourneyRecord[]): string[] {
  return [
    ...new Set(
      journeys
        .map((journey) => journey.actor)
        .filter((actor): actor is string => actor !== undefined && actor.length > 0),
    ),
  ].sort();
}

/** Every application named by a screen in this model, for the application filter. */
export function journeyApplications(
  index: JourneyIndex,
): { readonly subjectId: string; readonly name: string }[] {
  const byId = new Map<string, string>();

  for (const screen of index.model.screens) {
    if (screen.applicationSubjectId && !byId.has(screen.applicationSubjectId)) {
      byId.set(screen.applicationSubjectId, screen.applicationName ?? screen.applicationSubjectId);
    }
  }

  return [...byId.entries()]
    .map(([subjectId, name]) => ({ subjectId, name }))
    .sort((left, right) => (left.name < right.name ? -1 : left.name > right.name ? 1 : 0));
}
