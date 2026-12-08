/**
 * Finding the paths worth showing, without enumerating the ones that are not.
 *
 * A moderately connected application of a few hundred screens contains more
 * distinct paths than there are atoms worth counting, so the interesting
 * design question is not how to find them all — it is which bounded, stable
 * subset answers a builder's question. This module's answer: start where a
 * person can start, walk outwards shortest-first, stop where the evidence
 * stops, and say every limit out loud.
 *
 * Breadth-first rather than depth-first, deliberately. Depth-first returns
 * whichever long path it stumbled into first and truncates before it ever
 * reaches the short one beside it; breadth-first returns the short paths a
 * reader actually recognises and truncates the long tail, which is the part
 * nobody was going to read.
 *
 * Every limit is reported. A silent cutoff makes a bounded answer look like a
 * complete one, which is the single thing a bounded answer must never do.
 */
import type { ExperienceStateTransitionDto } from '@procli/contracts';

import type { JourneyIndex } from './experience-index';
import { buildJourneyRecord, journeyIdFor, leavesTheApplication } from './paths';
import type { JourneyEndingKind, JourneyRecord } from './types';

/**
 * The caps, and what each one is protecting.
 *
 * `maxDepth` bounds one path. `maxBranching` bounds the fan-out at one state,
 * which is what stops a global navigation bar — a link to every screen, on
 * every screen — turning every journey into a permutation of the site map.
 * `maxPathsPerEntry` keeps one busy entry point from filling the catalogue,
 * and `maxPaths` bounds the whole answer.
 */
export interface DiscoveryLimits {
  readonly maxDepth: number;
  readonly maxBranching: number;
  readonly maxPathsPerEntry: number;
  readonly maxPaths: number;
}

export const DISCOVERY_DEFAULTS: DiscoveryLimits = {
  maxDepth: 10,
  maxBranching: 6,
  maxPathsPerEntry: 12,
  maxPaths: 300,
};

export interface DiscoveryResult {
  readonly journeys: readonly JourneyRecord[];
  /** True when a cap stopped the search before it ran out of paths. */
  readonly truncated: boolean;
  /** The caps that were in force, so a reader can see what was applied. */
  readonly limits: DiscoveryLimits;
  /** Entry points that produced no path at all. */
  readonly barrenEntryPointCount: number;
}

interface Frontier {
  readonly stateIds: readonly string[];
  readonly transitions: readonly ExperienceStateTransitionDto[];
}

/** Why a walk from this state cannot continue. */
function endingFor(
  index: JourneyIndex,
  stateId: string,
  outgoing: readonly ExperienceStateTransitionDto[],
): JourneyEndingKind | undefined {
  const state = index.statesById.get(stateId);

  if (state?.kind === 'SUCCESS') return 'OUTCOME_REACHED';
  if (outgoing.length === 0) return 'NO_FURTHER_INTERACTIONS';
  return undefined;
}

/**
 * Which paths survive the per-entry cap.
 *
 * Lower keeps. A screen with several controls whose destinations this analysis
 * cannot follow emits a dead-end path for each of them, and breadth-first
 * order reaches those before it reaches anything further away — so a cap
 * applied in emission order spends itself on stubs and drops the path that
 * reaches the outcome. Ranking first is what keeps the interesting answer.
 */
const ENDING_PRIORITY: Readonly<Record<JourneyEndingKind, number>> = {
  OUTCOME_REACHED: 0,
  NO_FURTHER_INTERACTIONS: 1,
  ASYNCHRONOUS_BOUNDARY: 2,
  BROKEN_DESTINATION: 3,
  EXTERNAL_BOUNDARY: 4,
  LOOPS_BACK: 5,
  UNRESOLVED_DESTINATION: 6,
  DEPTH_LIMIT_REACHED: 7,
};

/** What a transition that goes nowhere means for the path that took it. */
function deadEndFor(transition: ExperienceStateTransitionDto): JourneyEndingKind {
  if (transition.derivation === 'BROKEN') return 'BROKEN_DESTINATION';
  if (transition.asynchronous) return 'ASYNCHRONOUS_BOUNDARY';
  // From the transition's own limitation code, never from the literal: the
  // literal is redacted for some readers, and where a path ends is a claim
  // about the application rather than about the reader.
  if (leavesTheApplication(transition)) return 'EXTERNAL_BOUNDARY';
  return 'UNRESOLVED_DESTINATION';
}

/**
 * Every evidenced path from one starting state, shortest first.
 *
 * Deterministic throughout: the frontier is a queue, transitions come out of
 * the index already ordered, and ties never depend on object-key iteration.
 * Two runs over one snapshot produce the same paths in the same order.
 */
export function pathsFrom(
  index: JourneyIndex,
  startStateId: string,
  limits: DiscoveryLimits,
  idPrefix: string,
  startEstablished: boolean,
): { readonly journeys: JourneyRecord[]; readonly truncated: boolean } {
  const found: { readonly record: JourneyRecord; readonly ending: JourneyEndingKind }[] = [];
  let truncated = false;

  // How many paths are collected before ranking. Four times the cap is enough
  // for the interesting endings to be among them on every repository this has
  // been run against, and it is still a fixed bound rather than a search that
  // runs until it finishes.
  const collectionLimit = limits.maxPathsPerEntry * 4;

  const emit = (
    frontier: Frontier,
    ending: JourneyEndingKind,
    loopsToOrder?: number,
  ): void => {
    if (found.length >= collectionLimit) {
      truncated = true;
      return;
    }

    const record = buildJourneyRecord(index, {
      id: journeyIdFor(
        idPrefix,
        frontier.stateIds,
        frontier.transitions.map((transition) => transition.id),
      ),
      source: 'EXTRACTED',
      stateIds: frontier.stateIds,
      transitions: frontier.transitions,
      ending,
      startEstablished,
      loopsToOrder,
    });

    if (record) found.push({ record, ending });
  };

  const queue: Frontier[] = [{ stateIds: [startStateId], transitions: [] }];

  while (queue.length > 0) {
    if (found.length >= collectionLimit) {
      truncated = true;
      break;
    }

    const frontier = queue.shift()!;
    const stateId = frontier.stateIds[frontier.stateIds.length - 1]!;
    const outgoing = index.outgoing.get(stateId) ?? [];

    const ending = endingFor(index, stateId, outgoing);
    if (ending) {
      emit(frontier, ending);
      continue;
    }

    if (frontier.stateIds.length >= limits.maxDepth) {
      truncated = true;
      emit(frontier, 'DEPTH_LIMIT_REACHED');
      continue;
    }

    const considered = outgoing.slice(0, limits.maxBranching);
    if (considered.length < outgoing.length) truncated = true;

    for (const transition of considered) {
      if (!transition.toStateId) {
        // The path took a destination the evidence could not follow. That is
        // an ending in its own right, and the reason is carried with it.
        emit(
          { stateIds: frontier.stateIds, transitions: [...frontier.transitions, transition] },
          deadEndFor(transition),
        );
        continue;
      }

      const revisitAt = frontier.stateIds.indexOf(transition.toStateId);
      if (revisitAt >= 0) {
        // A loop is shown once, at the point it returns, rather than unrolled.
        emit(
          {
            stateIds: [...frontier.stateIds, transition.toStateId],
            transitions: [...frontier.transitions, transition],
          },
          'LOOPS_BACK',
          revisitAt + 1,
        );
        continue;
      }

      queue.push({
        stateIds: [...frontier.stateIds, transition.toStateId],
        transitions: [...frontier.transitions, transition],
      });
    }
  }

  // Ranked, then cut. Endings that reach somewhere first, then the shorter
  // path, then the id — so the cut falls in the same place on every run.
  const ranked = [...found].sort((left, right) => {
    const byEnding = ENDING_PRIORITY[left.ending] - ENDING_PRIORITY[right.ending];
    if (byEnding !== 0) return byEnding;

    const byLength = left.record.stepCount - right.record.stepCount;
    if (byLength !== 0) return byLength;

    return left.record.id < right.record.id ? -1 : left.record.id > right.record.id ? 1 : 0;
  });

  if (ranked.length > limits.maxPathsPerEntry) truncated = true;

  return {
    journeys: ranked.slice(0, limits.maxPathsPerEntry).map((entry) => entry.record),
    truncated,
  };
}

/**
 * Every path worth showing, from every evidenced entry point.
 *
 * Entry points come from the model rather than from a guess about which screen
 * is the front door, and they are walked in a fixed order so the global cap
 * always falls in the same place.
 */
export function discoverJourneys(
  index: JourneyIndex,
  limits: DiscoveryLimits = DISCOVERY_DEFAULTS,
): DiscoveryResult {
  const journeys: JourneyRecord[] = [];
  let truncated = false;
  let barrenEntryPointCount = 0;

  const entries = [...index.model.entryPoints].sort((left, right) =>
    left.screenId < right.screenId ? -1 : left.screenId > right.screenId ? 1 : 0,
  );

  for (const entry of entries) {
    if (journeys.length >= limits.maxPaths) {
      truncated = true;
      break;
    }

    const startState = index.defaultStateByScreen.get(entry.screenId);
    if (!startState) {
      barrenEntryPointCount += 1;
      continue;
    }

    const found = pathsFrom(
      index,
      startState.id,
      limits,
      `journey:${entry.screenId}`,
      // A root route is a start the framework establishes. "Nothing links
      // here" is a statement about what resolved, so a path that begins there
      // never counts as having an established beginning.
      entry.reason === 'ROOT_ROUTE' || entry.reason === 'EXTERNAL_INBOUND',
    );

    if (found.truncated) truncated = true;
    if (found.journeys.length === 0) barrenEntryPointCount += 1;

    for (const journey of found.journeys) {
      if (journeys.length >= limits.maxPaths) {
        truncated = true;
        break;
      }
      journeys.push(journey);
    }
  }

  return { journeys, truncated, limits, barrenEntryPointCount };
}
