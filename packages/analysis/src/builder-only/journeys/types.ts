/**
 * The shapes a journey is read in.
 *
 * None of these is a second model. Every one of them carries the canonical
 * screen, state, interaction and transition ids straight through from the
 * Experience Model, holds no copy of a subject, and exists to answer a
 * presentation question the contract is not required to answer: what a step
 * card shows, which rows a filtered catalogue contains, and where a path
 * stopped being evidenced.
 *
 * The wording is deliberately two-valued where a third value would be a
 * guess. A path that ends at an unresolved destination is not a broken
 * application; it is an analysis that could not follow a reference, and the
 * two sentences are not interchangeable.
 */
import type {
  EvidenceRef,
  ExperienceInteractionKind,
  ExperienceStateKind,
  KnowledgeDerivationState,
} from '@procli/contracts';

/** Where a journey came from. Never merged, because they mean different things. */
export type JourneySource =
  /** Traced from resolved transitions between screens and states. */
  | 'EXTRACTED'
  /** Written down by somebody. A statement of intent, not of source. */
  | 'DECLARED'
  /** Calculated for endpoints a reader chose. A view, not a new fact. */
  | 'SELECTED';

export type JourneyCompleteness = 'COMPLETE' | 'PARTIAL' | 'BROKEN' | 'UNKNOWN';

export const JOURNEY_COMPLETENESS_VALUES = [
  'COMPLETE',
  'PARTIAL',
  'BROKEN',
  'UNKNOWN',
] as const satisfies readonly JourneyCompleteness[];

export const JOURNEY_SOURCES = [
  'EXTRACTED',
  'DECLARED',
  'SELECTED',
] as const satisfies readonly JourneySource[];

/**
 * How a person got from one step to the next.
 *
 * `runtimeRequired` is carried on every connector rather than folded into the
 * derivation, because the two answer different questions. A submit that leads
 * to a success screen is well evidenced *and* unproven until something runs;
 * a reader needs both halves to judge it.
 */
export interface JourneyConnector {
  readonly transitionId: string;
  readonly interactionId?: string;
  /** What the person does, in the source's own words. Never invented. */
  readonly label: string;
  readonly kind: ExperienceInteractionKind | 'STATE_CHANGE';
  readonly condition?: string;
  readonly conditionSummary?: string;
  readonly asynchronous: boolean;
  readonly runtimeRequired: boolean;
  readonly derivation: KnowledgeDerivationState;
  readonly evidence: readonly EvidenceRef[];
  readonly limitationCodes: readonly string[];
}

/** What is at the other end of a branch the path did not take. */
export type JourneyBranchOutcome =
  | 'SCREEN'
  | 'STATE'
  | 'EXTERNAL'
  | 'ASYNCHRONOUS'
  | 'UNRESOLVED'
  | 'BROKEN';

export interface JourneyBranch {
  readonly connector: JourneyConnector;
  readonly outcome: JourneyBranchOutcome;
  readonly targetScreenId?: string;
  readonly targetName?: string;
  readonly unresolvedTarget?: string;
  /** One line a reader can act on: "Error → Payment error state". */
  readonly label: string;
}

export interface JourneyStepRecord {
  readonly id: string;
  readonly order: number;
  /**
   * The screen this step is on.
   *
   * Absent only on a declared step naming a route that is not a screen in this
   * snapshot. An extracted step always has one — it was built by walking
   * between screens — and a declared step that lost its screen keeps its own
   * name so the declaration still reads as written.
   */
  readonly screenId?: string;
  readonly routeSubjectId?: string;
  readonly screenName: string;
  readonly routePattern?: string;
  readonly applicationName?: string;
  readonly stateId?: string;
  readonly stateName?: string;
  readonly stateKind?: ExperienceStateKind;
  /** True when a page was reconstructed, so a card can draw a preview. */
  readonly reconstructed: boolean;
  /** The connector that brought the person here. Absent on the first step. */
  readonly arrivedBy?: JourneyConnector;
  /** Evidenced ways out of this step that this path does not follow. */
  readonly branches: readonly JourneyBranch[];
  /** Set when this step returns to a state already on the path. */
  readonly loopsToStepId?: string;
  readonly derivation: KnowledgeDerivationState;
  readonly limitationCodes: readonly string[];
}

/** Why a path stops where it does. */
export type JourneyEndingKind =
  | 'OUTCOME_REACHED'
  | 'NO_FURTHER_INTERACTIONS'
  | 'EXTERNAL_BOUNDARY'
  | 'ASYNCHRONOUS_BOUNDARY'
  | 'UNRESOLVED_DESTINATION'
  | 'BROKEN_DESTINATION'
  | 'LOOPS_BACK'
  | 'DEPTH_LIMIT_REACHED';

export interface JourneyRecord {
  readonly id: string;
  /** Neutral where intent is unknown. Never a business outcome from a path. */
  readonly name: string;
  readonly source: JourneySource;
  /** Only where the source names one. Absent is not "User". */
  readonly actor?: string;
  readonly startScreenId?: string;
  readonly startScreenName: string;
  readonly endScreenId?: string;
  readonly endScreenName?: string;
  readonly endStateName?: string;
  readonly ending: JourneyEndingKind;
  /**
   * The connector the path tried to follow and could not.
   *
   * Present only on a path that stopped at a destination rather than at an
   * outcome. It is what tells three paths over the same screens apart.
   */
  readonly stoppedBy?: JourneyConnector;
  /** One sentence naming where the evidence stops. */
  readonly endingSummary: string;
  readonly steps: readonly JourneyStepRecord[];
  readonly stepCount: number;
  readonly branchCount: number;
  readonly unresolvedCount: number;
  readonly completeness: JourneyCompleteness;
  readonly applicationSubjectId?: string;
  readonly applicationName?: string;
  readonly derivation: KnowledgeDerivationState;
  readonly limitationCodes: readonly string[];
  /** Lowercased search haystack: names, patterns, labels and state names. */
  readonly haystack: string;
}

export interface JourneyFilters {
  readonly sources?: readonly JourneySource[];
  readonly completeness?: readonly JourneyCompleteness[];
  readonly applicationSubjectIds?: readonly string[];
  readonly actors?: readonly string[];
  /** Only journeys that touch this route pattern, matched as text. */
  readonly routeText?: string;
  readonly stateKinds?: readonly ExperienceStateKind[];
  /** Only journeys with at least one unresolved or broken step. */
  readonly onlyUnresolved?: boolean;
}

export type JourneySort = 'COMPLETENESS' | 'LENGTH' | 'NAME';

export interface JourneyWindowRequest {
  readonly query?: string;
  readonly filters?: JourneyFilters;
  readonly sort?: JourneySort;
  readonly offset?: number;
  readonly limit?: number;
}

export interface JourneyWindow {
  readonly rows: readonly JourneyRecord[];
  readonly offset: number;
  readonly limit: number;
  /** Journeys the filters match in full. Counted, never all collected. */
  readonly matched: number;
  readonly truncated: boolean;
}

/** The most journeys one render may ask for. */
export const DEFAULT_JOURNEY_WINDOW_LIMIT = 25;
export const MAX_JOURNEY_WINDOW_LIMIT = 100;
