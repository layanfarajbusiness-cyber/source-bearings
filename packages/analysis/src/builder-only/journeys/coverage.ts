/**
 * Whether the Journeys destination may state a number at all.
 *
 * The natural implementation of "interactions found" is to count the
 * interactions and render the result. On a repository whose page
 * reconstruction never ran that produces `0`, and `0` is indistinguishable on
 * screen from a real answer while being a statement about Procli rather than
 * about the application.
 *
 * So every count is read against its domain's coverage before it exists. An
 * unavailable domain yields `null` — not a zero to be hidden later by a
 * careful component, because a number that must not be shown should not be in
 * the data the component receives.
 */
import type {
  CountState,
  ExperienceModelDto,
  KnowledgeDomain,
  KnowledgeDomainCoverage,
} from '@procli/contracts';

import type { JourneyRecord } from './types';

export interface CoverageReading {
  readonly state: KnowledgeDomainCoverage['state'];
  readonly countState: CountState;
  readonly limitationCodes: readonly string[];
}

/** Said when the model carries no coverage entry for a domain at all. */
export const COVERAGE_ABSENT = 'COVERAGE_ENTRY_ABSENT';

const COUNT_STATE: Readonly<Record<KnowledgeDomainCoverage['state'], CountState>> = {
  AVAILABLE: 'KNOWN',
  PARTIAL: 'PARTIAL',
  UNAVAILABLE: 'UNAVAILABLE',
};

const HEADLINES: Readonly<Record<KnowledgeDomainCoverage['state'], string>> = {
  AVAILABLE:
    'Procli read the screens, states and interactions in the analysed commit. Every path below was traced through destinations it could follow.',
  PARTIAL:
    'Journey analysis is partial for this commit. What is shown was traced from source; what is missing has not been traced yet, and is not a statement that it is absent.',
  UNAVAILABLE:
    'Journey analysis is unavailable for this commit, so nothing here describes how a person moves through this application.',
};

export function coverageOf(model: ExperienceModelDto, domain: KnowledgeDomain): CoverageReading {
  const coverage = model.coverage.find((entry) => entry.domain === domain);

  // A model with no coverage entry has not said the domain is empty; it has
  // said nothing. The honest reading of silence is unavailable.
  const state = coverage?.state ?? 'UNAVAILABLE';

  return {
    state,
    countState: COUNT_STATE[state],
    limitationCodes: coverage ? [...coverage.limitationCodes] : [COVERAGE_ABSENT],
  };
}

/** One number, or the reason it cannot be claimed. */
export interface CountReading {
  readonly count: number | null;
  readonly countState: CountState;
}

function reading(coverage: CoverageReading, count: number): CountReading {
  return {
    count: coverage.state === 'UNAVAILABLE' ? null : count,
    countState: coverage.countState,
  };
}

export interface JourneyOverviewReading {
  readonly state: KnowledgeDomainCoverage['state'];
  readonly headline: string;
  readonly limitationCodes: readonly string[];
  readonly screens: CountReading;
  readonly states: CountReading;
  readonly interactions: CountReading;
  readonly resolvedTransitions: CountReading;
  readonly unresolvedTransitions: CountReading;
  readonly completePaths: CountReading;
  readonly partialPaths: CountReading;
  readonly brokenPaths: CountReading;
  readonly unknownPaths: CountReading;
  /** True when a cap stopped the model or the search short of the whole. */
  readonly truncated: boolean;
}

/**
 * The overview, computed once.
 *
 * Counts come from the model and the discovered paths rather than from a
 * stored tally. A stored tally is a number that can disagree with the rows it
 * describes, and the whole point of coverage is that it cannot.
 */
export function journeyOverview(
  model: ExperienceModelDto,
  journeys: readonly JourneyRecord[],
  discoveryTruncated: boolean,
): JourneyOverviewReading {
  const routes = coverageOf(model, 'ROUTES');
  const states = coverageOf(model, 'STATES');
  const actions = coverageOf(model, 'ACTIONS');
  const journeysCoverage = coverageOf(model, 'JOURNEYS');

  const resolved = model.transitions.filter((transition) => transition.toStateId !== undefined);
  const unresolved = model.transitions.length - resolved.length;

  const byCompleteness = (value: JourneyRecord['completeness']): number =>
    journeys.filter((journey) => journey.completeness === value).length;

  return {
    state: journeysCoverage.state,
    headline: HEADLINES[journeysCoverage.state],
    limitationCodes: [
      ...new Set([...journeysCoverage.limitationCodes, ...model.limitationCodes]),
    ].sort(),
    screens: reading(routes, model.screens.length),
    states: reading(states, model.states.length),
    interactions: reading(actions, model.interactions.length),
    resolvedTransitions: reading(journeysCoverage, resolved.length),
    unresolvedTransitions: reading(journeysCoverage, unresolved),
    completePaths: reading(journeysCoverage, byCompleteness('COMPLETE')),
    partialPaths: reading(journeysCoverage, byCompleteness('PARTIAL')),
    brokenPaths: reading(journeysCoverage, byCompleteness('BROKEN')),
    unknownPaths: reading(journeysCoverage, byCompleteness('UNKNOWN')),
    truncated:
      discoveryTruncated ||
      model.truncation.screensTruncated ||
      model.truncation.interactionsTruncated ||
      model.truncation.transitionsTruncated,
  };
}

/**
 * How a screen's reachability must be worded.
 *
 * Never "unreachable". The analysed entry set and the relationship coverage
 * behind it are not sufficient to prove that claim, and a comprehensive
 * unreachable-route finding belongs to the Gaps destination, where the
 * evidence for it is assembled deliberately.
 */
export type ReachabilityWording =
  | 'REACHED_FROM_AN_EVIDENCED_ENTRY_POINT'
  | 'NO_INBOUND_PATH_WAS_ESTABLISHED'
  | 'ONLY_REACHABLE_THROUGH_AN_UNRESOLVED_TRANSITION'
  | 'REFERENCED_BY_A_BROKEN_TARGET'
  | 'JOURNEY_ANALYSIS_IS_INCOMPLETE';

export const REACHABILITY_SENTENCES: Readonly<Record<ReachabilityWording, string>> = {
  REACHED_FROM_AN_EVIDENCED_ENTRY_POINT: 'Reached from an evidenced entry point.',
  NO_INBOUND_PATH_WAS_ESTABLISHED: 'No inbound path was established.',
  ONLY_REACHABLE_THROUGH_AN_UNRESOLVED_TRANSITION:
    'Only reachable through an unresolved transition.',
  REFERENCED_BY_A_BROKEN_TARGET: 'This route is referenced by a broken target.',
  JOURNEY_ANALYSIS_IS_INCOMPLETE: 'Journey analysis is incomplete for this application.',
};

export function reachabilityOf(
  model: ExperienceModelDto,
  screenId: string,
): ReachabilityWording {
  if (coverageOf(model, 'JOURNEYS').state === 'UNAVAILABLE') {
    return 'JOURNEY_ANALYSIS_IS_INCOMPLETE';
  }

  const inbound = model.transitions.filter((transition) => transition.toScreenId === screenId);

  if (inbound.some((transition) => transition.derivation === 'BROKEN')) {
    return 'REFERENCED_BY_A_BROKEN_TARGET';
  }

  const resolved = inbound.filter((transition) => transition.toStateId !== undefined);
  if (resolved.length > 0) return 'REACHED_FROM_AN_EVIDENCED_ENTRY_POINT';
  if (inbound.length > 0) return 'ONLY_REACHABLE_THROUGH_AN_UNRESOLVED_TRANSITION';

  return 'NO_INBOUND_PATH_WAS_ESTABLISHED';
}
