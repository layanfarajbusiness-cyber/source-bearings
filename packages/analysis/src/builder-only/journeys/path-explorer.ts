/**
 * "Can a person get from here to there, and how?"
 *
 * A calculated path is a view over canonical evidence, not a new extracted
 * fact. Nothing here writes a journey into the model; it answers a question a
 * reader asked, from the transitions that were already established.
 *
 * The distinction the whole feature turns on is between two answers that look
 * identical on screen and are not the same sentence:
 *
 * - **No path exists.** Every transition out of the start was followed, and
 *   none of them reaches the destination.
 * - **Procli could not establish a path.** The search ran into destinations it
 *   could not resolve, or hit its depth limit, and stopped.
 *
 * The first is a statement about the application. The second is a statement
 * about the analysis. Reporting the second as the first is how a builder ends
 * up looking for a bug that is really a gap in the tool.
 */
import type { ExperienceStateTransitionDto } from '@procli/contracts';

import type { JourneyIndex } from './experience-index';
import { buildJourneyRecord, journeyIdFor } from './paths';
import type { JourneyEndingKind, JourneyRecord } from './types';

export interface PathQuery {
  readonly fromScreenId: string;
  /** The state to start in. Defaults to the screen's default state. */
  readonly fromStateId?: string;
  readonly toScreenId: string;
  /** The state to arrive in. Any state of the screen when absent. */
  readonly toStateId?: string;
  readonly maxDepth?: number;
  /** How many alternatives to return beyond the shortest. */
  readonly maxAlternatives?: number;
  /**
   * How many partial paths the search may expand before it stops.
   *
   * Depth alone does not bound a breadth-first search over a graph that fans
   * out. Five links a screen at depth twelve is millions of walks, every one
   * of them inside the depth limit, and the search spends minutes proving
   * something the reader will not wait for. This is the bound that actually
   * holds, and spending it is reported like every other bound here — as
   * `NOT_ESTABLISHED`, never as `NO_PATH_EXISTS`.
   */
  readonly maxExpansions?: number;
}

export type PathOutcome =
  /** At least one evidenced path reaches the destination. */
  | 'FOUND'
  /** Everything reachable was explored and the destination was not among it. */
  | 'NO_PATH_EXISTS'
  /** The search stopped at a limit or an unresolved destination. */
  | 'NOT_ESTABLISHED'
  /** One of the endpoints is not in this model. */
  | 'ENDPOINT_UNKNOWN';

export interface PathExplorerResult {
  readonly outcome: PathOutcome;
  /** Shortest first. Empty for every outcome but `FOUND`. */
  readonly paths: readonly JourneyRecord[];
  /** True when a cap stopped the search before it ran out of states. */
  readonly truncated: boolean;
  /**
   * Destinations the whole search could not follow.
   *
   * A property of the search, not of the paths it returned. It decides
   * `NO_PATH_EXISTS` against `NOT_ESTABLISHED` and is not shown beside a
   * returned path — the branches it counted may be nowhere near that path.
   */
  readonly unresolvedEncountered: number;
  /** True when *a returned path* crosses a screen bound to an access check. */
  readonly crossedAccessBoundary: boolean;
  /** True when *a returned path* crosses a hand-off to background work. */
  readonly crossedAsynchronousBoundary: boolean;
  /** True when a cycle was found while searching. */
  readonly cyclesEncountered: boolean;
  /**
   * What is true of the paths returned.
   *
   * Computed from the returned paths rather than from the search, because the
   * codes are worded per path. A search that wandered past an unresolved
   * destination on a branch it discarded was reporting "this path crosses"
   * against a path that crosses nothing.
   */
  readonly limitationCodes: readonly string[];
}

export const PATH_EXPLORER_LIMITATIONS = {
  DEPTH: 'THE_SEARCH_STOPPED_AT_ITS_DEPTH_LIMIT',
  /**
   * The budget ran out, which is not the depth limit.
   *
   * Its own code because the two send a reader somewhere different: a depth
   * limit says there may be a path longer than the one looked for, a spent
   * budget says there was more of the graph left to look at at every depth.
   */
  EXPANSIONS: 'THE_SEARCH_LOOKED_AT_AS_MUCH_OF_THE_APPLICATION_AS_IT_IS_ALLOWED_TO',
  UNRESOLVED: 'THE_SEARCH_MET_DESTINATIONS_IT_COULD_NOT_RESOLVE',
  ACCESS: 'THE_PATH_CROSSES_A_SCREEN_BOUND_TO_AN_ACCESS_CHECK',
  ASYNCHRONOUS: 'THE_PATH_CROSSES_A_HAND_OFF_TO_BACKGROUND_WORK',
} as const;

const DEFAULT_MAX_DEPTH = 12;
const DEFAULT_MAX_ALTERNATIVES = 3;

/**
 * The default expansion budget.
 *
 * Chosen to be far above what any answer a reader waits for needs — the
 * corpus searches finish in the low hundreds — and far below what a fanned-out
 * graph would otherwise run through. It is a ceiling on the pathological
 * case, not a limit the ordinary case meets.
 */
const DEFAULT_MAX_EXPANSIONS = 20_000;

interface Walk {
  readonly stateIds: readonly string[];
  readonly transitions: readonly ExperienceStateTransitionDto[];
}

/**
 * Find paths between two endpoints.
 *
 * Breadth-first, so the first path found is a shortest one and the
 * alternatives after it are in non-decreasing length. States are not
 * globally visited-marked — that would return one path and hide every
 * alternative — but a state is never revisited *within a single walk*, which
 * is what keeps a cycle from running forever.
 */
export function findPaths(index: JourneyIndex, query: PathQuery): PathExplorerResult {
  const maxDepth = query.maxDepth ?? DEFAULT_MAX_DEPTH;
  const maxAlternatives = query.maxAlternatives ?? DEFAULT_MAX_ALTERNATIVES;
  const maxExpansions = query.maxExpansions ?? DEFAULT_MAX_EXPANSIONS;

  // A state only narrows the endpoint it was given with. The state ids live
  // in the URL beside the screens, so changing only the screen leaves the
  // previous screen's state behind — and honouring that would start the
  // search somewhere the form says it did not, making every sentence about
  // the result true of a pair the reader never chose.
  const namedStart = query.fromStateId ? index.statesById.get(query.fromStateId) : undefined;
  const start =
    namedStart?.screenId === query.fromScreenId
      ? namedStart
      : index.defaultStateByScreen.get(query.fromScreenId);

  const namedDestination = query.toStateId ? index.statesById.get(query.toStateId) : undefined;
  const destinationStateId =
    namedDestination?.screenId === query.toScreenId ? namedDestination.id : undefined;

  const destinationScreen = index.screensById.get(query.toScreenId);

  if (!start || !destinationScreen) {
    return {
      outcome: 'ENDPOINT_UNKNOWN',
      paths: [],
      truncated: false,
      unresolvedEncountered: 0,
      crossedAccessBoundary: false,
      crossedAsynchronousBoundary: false,
      cyclesEncountered: false,
      limitationCodes: [],
    };
  }

  const paths: JourneyRecord[] = [];
  let truncated = false;
  let budgetSpent = false;
  let unresolvedEncountered = 0;
  let cyclesEncountered = false;

  // The screen is always required, the state only narrows it further. The
  // state used to stand in for the screen entirely, so a stale one answered
  // about a screen the reader had not asked about.
  const arrived = (stateId: string): boolean => {
    const state = index.statesById.get(stateId);
    if (state?.screenId !== query.toScreenId) return false;
    return destinationStateId === undefined || stateId === destinationStateId;
  };

  // A head pointer rather than `shift`. Removing the first element of an
  // array is linear in its length, and on a graph that fans out the queue
  // reaches hundreds of thousands of walks — which turned the dequeue itself
  // into the slowest part of the search.
  const queue: Walk[] = [{ stateIds: [start.id], transitions: [] }];
  let head = 0;
  let expansions = 0;

  while (head < queue.length && paths.length <= maxAlternatives) {
    if (expansions >= maxExpansions) {
      truncated = true;
      budgetSpent = true;
      break;
    }
    expansions += 1;

    const walk = queue[head]!;
    head += 1;
    const stateId = walk.stateIds[walk.stateIds.length - 1]!;

    if (walk.stateIds.length > 1 && arrived(stateId)) {
      const record = buildJourneyRecord(index, {
        id: journeyIdFor(
          `selected:${query.fromScreenId}:${query.toScreenId}`,
          walk.stateIds,
          walk.transitions.map((transition) => transition.id),
        ),
        source: 'SELECTED',
        stateIds: walk.stateIds,
        transitions: walk.transitions,
        ending: endingAt(index, stateId),
        startEstablished: true,
      });
      if (record) paths.push(record);
      continue;
    }

    if (walk.stateIds.length >= maxDepth) {
      truncated = true;
      continue;
    }

    for (const transition of index.outgoing.get(stateId) ?? []) {
      if (!transition.toStateId) {
        unresolvedEncountered += 1;
        continue;
      }

      if (walk.stateIds.includes(transition.toStateId)) {
        cyclesEncountered = true;
        continue;
      }

      queue.push({
        stateIds: [...walk.stateIds, transition.toStateId],
        transitions: [...walk.transitions, transition],
      });
    }
  }

  if (head < queue.length) truncated = true;

  const returned = paths.slice(0, maxAlternatives + 1);

  // Read off the paths actually returned. A boundary on a branch the search
  // discarded is not a boundary a reader is being shown.
  const crossedAccessBoundary = returned.some((path) =>
    path.steps.some(
      (step, position) =>
        position > 0 &&
        step.screenId !== undefined &&
        (index.screensById.get(step.screenId)?.accessSubjectIds.length ?? 0) > 0,
    ),
  );
  const crossedAsynchronousBoundary = returned.some((path) =>
    path.steps.some((step) => step.arrivedBy?.asynchronous === true),
  );

  const limitationCodes = new Set<string>();
  if (crossedAccessBoundary) limitationCodes.add(PATH_EXPLORER_LIMITATIONS.ACCESS);
  if (crossedAsynchronousBoundary) {
    limitationCodes.add(PATH_EXPLORER_LIMITATIONS.ASYNCHRONOUS);
  }
  if (returned.length === 0 && unresolvedEncountered > 0) {
    // Only where nothing was found: then the unresolved destinations really
    // are the reason the reader has no answer.
    limitationCodes.add(PATH_EXPLORER_LIMITATIONS.UNRESOLVED);
  }
  if (returned.length === 0 && truncated) {
    limitationCodes.add(
      budgetSpent ? PATH_EXPLORER_LIMITATIONS.EXPANSIONS : PATH_EXPLORER_LIMITATIONS.DEPTH,
    );
  }

  const outcome: PathOutcome =
    paths.length > 0
      ? 'FOUND'
      : // Nothing reached the destination. Whether that means "there is no
        // path" or "Procli could not establish one" is decided by whether the
        // search ran to completion or ran into its own limits.
        truncated || unresolvedEncountered > 0
        ? 'NOT_ESTABLISHED'
        : 'NO_PATH_EXISTS';

  return {
    outcome,
    paths: returned,
    truncated,
    unresolvedEncountered,
    crossedAccessBoundary,
    crossedAsynchronousBoundary,
    cyclesEncountered,
    limitationCodes: [...limitationCodes].sort(),
  };
}

function endingAt(index: JourneyIndex, stateId: string): JourneyEndingKind {
  const state = index.statesById.get(stateId);
  if (state?.kind === 'SUCCESS') return 'OUTCOME_REACHED';
  return (index.outgoing.get(stateId) ?? []).length === 0
    ? 'NO_FURTHER_INTERACTIONS'
    : 'OUTCOME_REACHED';
}
