/**
 * Turning a sequence of evidenced states into a journey a person can read.
 *
 * The traversal decides which states a path visits; this decides what that
 * path *says*. Both halves have to be honest about different things. The
 * traversal must not invent a transition; this must not invent a meaning.
 *
 * So the naming here is deliberately flat. "Path from Home to Checkout" and
 * "Navigation beginning at /dashboard" are descriptions of a route sequence.
 * "Customer conversion journey" is a claim about why somebody is doing it, and
 * nothing in the source says why — a folder called `checkout` is a folder.
 *
 * Completeness is the other load-bearing judgement. `COMPLETE` is reserved for
 * a path whose every step is established and whose ending is an outcome rather
 * than a place the evidence ran out. `BROKEN` is reserved for a destination
 * that was followed and found missing. Everything the analysis merely could
 * not follow is `PARTIAL`, because calling it broken would report a limit of
 * Procli as a defect in somebody's application.
 */
import type {
  ExperienceInteractionDto,
  ExperienceStateTransitionDto,
  KnowledgeDerivationState,
} from '@procli/contracts';

import { TRANSITION_LIMITATIONS } from '@procli/domain/application-knowledge';

import { type JourneyIndex } from './experience-index';
import type {
  JourneyBranch,
  JourneyBranchOutcome,
  JourneyCompleteness,
  JourneyConnector,
  JourneyEndingKind,
  JourneyRecord,
  JourneySource,
  JourneyStepRecord,
} from './types';

/**
 * A path's identity, derived from the path.
 *
 * It has to survive the application changing around it, because it is what a
 * shared link carries. An emit counter does not: adding one link anywhere
 * renumbers every path discovered after it, and yesterday's `?journey=…:3`
 * quietly opens a different journey today.
 *
 * So the id is a hash of the states visited and the transitions taken, which
 * are canonical ids. Two runs over one snapshot produce the same id; a run
 * over a snapshot where this path is unchanged produces the same id again;
 * and a path that genuinely changed gets a new one, which is the honest
 * outcome — the link named a path that no longer exists.
 *
 * FNV-1a rather than anything cryptographic: this is a naming scheme, and it
 * has to produce the same characters on every engine.
 */
export function journeyIdFor(
  prefix: string,
  stateIds: readonly string[],
  transitionIds: readonly string[],
): string {
  const material = `${stateIds.join('>')}::${transitionIds.join('>')}`;
  let hash = 0x811c9dc5;
  for (let index = 0; index < material.length; index += 1) {
    hash ^= material.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return `${prefix}:${hash.toString(16).padStart(8, '0')}`;
}

export const JOURNEY_LIMITATIONS = {
  DEPTH: 'PATH_STOPPED_AT_THE_CONFIGURED_DEPTH_LIMIT',
  BRANCHES: 'SOME_BRANCHES_WERE_NOT_EXPLORED_AT_THE_CONFIGURED_LIMIT',
  LOOP: 'THIS_PATH_RETURNS_TO_A_STEP_IT_HAS_ALREADY_VISITED',
  UNRESOLVED_ENDING: 'THE_LAST_DESTINATION_ON_THIS_PATH_COULD_NOT_BE_RESOLVED',
  BROKEN_ENDING: 'THE_LAST_DESTINATION_ON_THIS_PATH_REFERENCES_SOMETHING_THAT_DOES_NOT_EXIST',
  RUNTIME: 'SOME_STEPS_ON_THIS_PATH_NEED_A_RUNNING_APPLICATION_TO_CONFIRM',
  NO_PAGE: 'NO_PAGE_WAS_RECONSTRUCTED_FOR_THIS_SCREEN',
} as const;

const ENDING_SUMMARIES: Readonly<Record<JourneyEndingKind, string>> = {
  OUTCOME_REACHED: 'The path ends in a state the source establishes as its result.',
  NO_FURTHER_INTERACTIONS:
    'No interaction is evidenced as available from this state, so the path ends here. That is what was found, not proof the screen is a dead end.',
  EXTERNAL_BOUNDARY: 'The path leaves this application. What happens next is outside the source.',
  ASYNCHRONOUS_BOUNDARY:
    'The request is handed to a background process here. Static analysis does not prove when that work finishes.',
  UNRESOLVED_DESTINATION:
    'The next destination could not be resolved, so the evidence stops here rather than the application.',
  BROKEN_DESTINATION: 'The next destination references something that does not exist.',
  LOOPS_BACK: 'The path returns to a step it has already visited.',
  DEPTH_LIMIT_REACHED:
    'The path was cut at the depth limit. There is more beyond this step that was not traced.',
};

/** How a derivation ranks. Lower is less established. */
const DERIVATION_ORDER: readonly KnowledgeDerivationState[] = [
  'BROKEN',
  'UNKNOWN',
  'INFERRED',
  'RESOLVED',
  'PROVEN',
];

function weakest(states: readonly KnowledgeDerivationState[]): KnowledgeDerivationState {
  let result: KnowledgeDerivationState = 'PROVEN';
  for (const state of states) {
    if (DERIVATION_ORDER.indexOf(state) < DERIVATION_ORDER.indexOf(result)) result = state;
  }
  return result;
}

/* --------------------------------------------------------------- connectors */

/**
 * What a person does to move along a connector, in words.
 *
 * Built from the interaction's own label and event, never from the
 * destination. "Click Buy now" is what the source says; "Proceed to payment"
 * would be what somebody assumed.
 */
function connectorLabel(
  interaction: ExperienceInteractionDto | undefined,
  transition: ExperienceStateTransitionDto,
): string {
  if (!interaction) {
    return transition.conditionSummary ?? 'The screen changes state';
  }

  const verb =
    interaction.eventType === 'SUBMIT'
      ? 'Submit'
      : interaction.eventType === 'CHANGE'
        ? 'Change'
        : interaction.eventType === 'AUTOMATIC'
          ? 'Redirected by'
          : interaction.eventType === 'NAVIGATION'
            ? 'Follow'
            : 'Use';

  return interaction.label ? `${verb} “${interaction.label}”` : verb;
}

function buildConnector(
  index: JourneyIndex,
  transition: ExperienceStateTransitionDto,
): JourneyConnector {
  const interaction = transition.interactionId
    ? index.interactionsById.get(transition.interactionId)
    : undefined;

  return {
    transitionId: transition.id,
    interactionId: transition.interactionId,
    label: connectorLabel(interaction, transition),
    kind: interaction?.kind ?? 'STATE_CHANGE',
    condition: transition.condition,
    conditionSummary: transition.conditionSummary,
    asynchronous: transition.asynchronous,
    runtimeRequired: transition.runtimeRequired,
    derivation: transition.derivation,
    evidence: transition.evidence,
    limitationCodes: transition.limitationCodes,
  };
}

/**
 * Whether a transition leaves the application.
 *
 * Read from the transition's own limitation code rather than by regexing the
 * literal. The literal is source text and is withheld from a reader with no
 * source entitlement, so deciding from it made a claim about the application —
 * "this path leaves for Stripe" versus "this destination could not be
 * resolved" — change with the reader's permissions.
 */
export function leavesTheApplication(
  transition: ExperienceStateTransitionDto,
): boolean {
  return transition.limitationCodes.includes(TRANSITION_LIMITATIONS.EXTERNAL_BOUNDARY);
}

function branchOutcome(
  index: JourneyIndex,
  transition: ExperienceStateTransitionDto,
): JourneyBranchOutcome {
  if (transition.derivation === 'BROKEN') return 'BROKEN';
  if (transition.asynchronous) return 'ASYNCHRONOUS';
  if (!transition.toStateId) {
    return leavesTheApplication(transition) ? 'EXTERNAL' : 'UNRESOLVED';
  }
  return transition.sameScreen ? 'STATE' : 'SCREEN';
}

function buildBranch(
  index: JourneyIndex,
  transition: ExperienceStateTransitionDto,
): JourneyBranch {
  const connector = buildConnector(index, transition);
  const outcome = branchOutcome(index, transition);
  const target = transition.toStateId ? index.statesById.get(transition.toStateId) : undefined;
  const targetScreen = target ? index.screensById.get(target.screenId) : undefined;

  const targetName =
    outcome === 'STATE'
      ? target?.humanName
      : outcome === 'SCREEN'
        ? targetScreen?.humanName
        : undefined;

  const trailing =
    targetName ??
    (outcome === 'EXTERNAL'
      ? (transition.unresolvedTarget ?? 'a destination outside this application')
      : outcome === 'ASYNCHRONOUS'
        ? 'background work'
        : outcome === 'BROKEN'
          ? 'a destination that does not exist'
          : 'a destination that could not be resolved');

  return {
    connector,
    outcome,
    targetScreenId: targetScreen?.id,
    targetName,
    unresolvedTarget: transition.unresolvedTarget,
    label: `${connector.conditionSummary ?? connector.label} → ${trailing}`,
  };
}

/* -------------------------------------------------------------------- steps */

/** One visited state, with everything a step card needs to draw itself. */
function buildStep(
  index: JourneyIndex,
  input: {
    readonly journeyId: string;
    readonly order: number;
    readonly stateId: string;
    readonly arrivedBy?: ExperienceStateTransitionDto;
    readonly followedTransitionId?: string;
    readonly loopsToStepId?: string;
  },
): JourneyStepRecord | undefined {
  const state = index.statesById.get(input.stateId);
  if (!state) return undefined;

  const screen = index.screensById.get(state.screenId);
  if (!screen) return undefined;

  const outgoing = index.outgoing.get(state.id) ?? [];
  const branches = outgoing
    .filter((transition) => transition.id !== input.followedTransitionId)
    .map((transition) => buildBranch(index, transition));

  const limitationCodes = new Set<string>([
    ...state.limitationCodes,
    ...(screen.reconstructed ? [] : [JOURNEY_LIMITATIONS.NO_PAGE]),
    ...(input.loopsToStepId ? [JOURNEY_LIMITATIONS.LOOP] : []),
  ]);

  return {
    id: `${input.journeyId}:step-${input.order}`,
    order: input.order,
    screenId: screen.id,
    routeSubjectId: screen.routeSubjectId,
    screenName: screen.humanName,
    routePattern: screen.routePattern,
    applicationName: screen.applicationName,
    stateId: state.id,
    stateName: state.humanName,
    stateKind: state.kind,
    reconstructed: screen.reconstructed,
    arrivedBy: input.arrivedBy ? buildConnector(index, input.arrivedBy) : undefined,
    branches,
    loopsToStepId: input.loopsToStepId,
    derivation: weakest([
      state.derivation,
      screen.derivation,
      ...(input.arrivedBy ? [input.arrivedBy.derivation] : []),
    ]),
    limitationCodes: [...limitationCodes].sort(),
  };
}

/* ------------------------------------------------------------------- naming */

/**
 * A name that describes the path and claims nothing about its purpose.
 *
 * Three shapes, chosen by what is actually known: both ends, one end, or a
 * length. A path whose ending is a place the evidence stopped never gets a
 * "to X" name, because there is no X.
 */
function nameFor(
  steps: readonly JourneyStepRecord[],
  ending: JourneyEndingKind,
  stoppedBy?: JourneyConnector,
): string {
  const first = steps[0];
  const last = steps[steps.length - 1];
  if (!first) return 'Empty path';

  const start = first.routePattern ?? first.screenName;

  if (!last || steps.length === 1) return `Single screen at ${start}`;

  const reached =
    ending === 'OUTCOME_REACHED' ||
    ending === 'NO_FURTHER_INTERACTIONS' ||
    ending === 'ASYNCHRONOUS_BOUNDARY';

  if (reached) {
    const end =
      last.stateKind && last.stateKind !== 'DEFAULT'
        ? `${last.screenName} — ${last.stateName}`
        : (last.routePattern ?? last.screenName);
    return `Path from ${start} to ${end}`;
  }

  // Where the path stopped is the only thing that distinguishes three paths
  // over the same screens. Naming them all "5-screen path beginning at /"
  // gave a reader three identical rows and no way to choose between them.
  if (stoppedBy) {
    return `Path from ${start} stopping at ${stoppedBy.label}`;
  }

  return `${steps.length}-screen path beginning at ${start}`;
}

/* ------------------------------------------------------------ completeness */

interface PathAssessment {
  readonly completeness: JourneyCompleteness;
  readonly unresolvedCount: number;
  readonly limitationCodes: readonly string[];
}

function assessPath(
  steps: readonly JourneyStepRecord[],
  ending: JourneyEndingKind,
  startEstablished: boolean,
): PathAssessment {
  const limitationCodes = new Set<string>();
  const connectors = steps
    .map((step) => step.arrivedBy)
    .filter((connector): connector is JourneyConnector => connector !== undefined);

  const unresolvedCount =
    connectors.filter(
      (connector) => connector.derivation === 'UNKNOWN' || connector.derivation === 'BROKEN',
    ).length + (ending === 'UNRESOLVED_DESTINATION' || ending === 'BROKEN_DESTINATION' ? 1 : 0);

  if (connectors.some((connector) => connector.runtimeRequired)) {
    limitationCodes.add(JOURNEY_LIMITATIONS.RUNTIME);
  }
  if (ending === 'DEPTH_LIMIT_REACHED') limitationCodes.add(JOURNEY_LIMITATIONS.DEPTH);
  if (ending === 'LOOPS_BACK') limitationCodes.add(JOURNEY_LIMITATIONS.LOOP);
  if (ending === 'UNRESOLVED_DESTINATION') limitationCodes.add(JOURNEY_LIMITATIONS.UNRESOLVED_ENDING);
  if (ending === 'BROKEN_DESTINATION') limitationCodes.add(JOURNEY_LIMITATIONS.BROKEN_ENDING);

  // A destination that was followed and found missing. The only case in which
  // this analysis calls a path broken, because it is the only one that is a
  // statement about the application rather than about the evidence.
  const broken =
    ending === 'BROKEN_DESTINATION' ||
    connectors.some((connector) => connector.derivation === 'BROKEN') ||
    steps.some((step) => step.derivation === 'BROKEN');

  if (broken) {
    return { completeness: 'BROKEN', unresolvedCount, limitationCodes: [...limitationCodes].sort() };
  }

  // Too little to be a path at all: one screen, nothing leaving it that was
  // established, and nothing that says where a person came from.
  if (steps.length < 2 && connectors.length === 0) {
    return { completeness: 'UNKNOWN', unresolvedCount, limitationCodes: [...limitationCodes].sort() };
  }

  if (steps.every((step) => step.derivation === 'UNKNOWN')) {
    return { completeness: 'UNKNOWN', unresolvedCount, limitationCodes: [...limitationCodes].sort() };
  }

  const everyStepEstablished = steps.every(
    (step) => step.derivation !== 'UNKNOWN' && step.derivation !== 'BROKEN',
  );
  const everyConnectorResolved = connectors.every(
    (connector) => connector.derivation !== 'UNKNOWN' && connector.derivation !== 'BROKEN',
  );
  // Only a reached outcome. `NO_FURTHER_INTERACTIONS` is this analysis saying
  // it found nothing more, which its own summary says is not proof the screen
  // is a dead end — and a path is not complete because the tracing stopped.
  const endedAtAnOutcome = ending === 'OUTCOME_REACHED';

  const complete =
    startEstablished &&
    everyStepEstablished &&
    everyConnectorResolved &&
    endedAtAnOutcome &&
    connectors.length > 0;

  return {
    completeness: complete ? 'COMPLETE' : 'PARTIAL',
    unresolvedCount,
    limitationCodes: [...limitationCodes].sort(),
  };
}

/* --------------------------------------------------------------- assembly */

export interface PathInput {
  readonly id: string;
  readonly source: JourneySource;
  readonly actor?: string;
  /** State ids in order, each reachable from the one before it. */
  readonly stateIds: readonly string[];
  /** The transition taken out of each state, one shorter than `stateIds`. */
  readonly transitions: readonly ExperienceStateTransitionDto[];
  readonly ending: JourneyEndingKind;
  readonly startEstablished: boolean;
  /** Set when the last step returns to a state already on the path. */
  readonly loopsToOrder?: number;
  readonly nameOverride?: string;
}

/**
 * Assemble one journey record.
 *
 * Returns nothing when the sequence references a state or screen the model
 * does not carry. A path with a hole in it is not a shorter path; it is a
 * path this analysis cannot stand behind, and the honest answer is to produce
 * none rather than one that silently skips a step.
 */
export function buildJourneyRecord(
  index: JourneyIndex,
  input: PathInput,
): JourneyRecord | undefined {
  const steps: JourneyStepRecord[] = [];

  for (const [position, stateId] of input.stateIds.entries()) {
    const step = buildStep(index, {
      journeyId: input.id,
      order: position + 1,
      stateId,
      arrivedBy: position > 0 ? input.transitions[position - 1] : undefined,
      followedTransitionId: input.transitions[position]?.id,
      loopsToStepId:
        input.loopsToOrder !== undefined && position === input.stateIds.length - 1
          ? `${input.id}:step-${input.loopsToOrder}`
          : undefined,
    });

    if (!step) return undefined;
    steps.push(step);
  }

  const first = steps[0];
  if (!first) return undefined;

  // A dead-end walk carries one more transition than it has steps: the one it
  // tried to follow and could not. That connector is what the path stopped at.
  const stoppedBy =
    input.transitions.length >= input.stateIds.length
      ? buildConnector(index, input.transitions[input.stateIds.length - 1]!)
      : undefined;

  const last = steps[steps.length - 1]!;
  const assessment = assessPath(steps, input.ending, input.startEstablished);
  const screen = first.screenId ? index.screensById.get(first.screenId) : undefined;

  const haystack = [
    input.nameOverride ?? '',
    stoppedBy?.label ?? '',
    ...steps.flatMap((step) => [
      step.screenName,
      step.routePattern ?? '',
      step.stateName ?? '',
      step.arrivedBy?.label ?? '',
      ...step.branches.map((branch) => branch.label),
    ]),
  ]
    .join(' | ')
    .toLowerCase();

  return {
    id: input.id,
    name: input.nameOverride ?? nameFor(steps, input.ending, stoppedBy),
    stoppedBy,
    source: input.source,
    actor: input.actor,
    startScreenId: first.screenId,
    startScreenName: first.screenName,
    endScreenId: last.screenId,
    endScreenName: last.screenName,
    endStateName: last.stateKind === 'DEFAULT' ? undefined : last.stateName,
    ending: input.ending,
    endingSummary: ENDING_SUMMARIES[input.ending],
    steps,
    stepCount: steps.length,
    branchCount: steps.reduce((total, step) => total + step.branches.length, 0),
    unresolvedCount: assessment.unresolvedCount,
    completeness: assessment.completeness,
    applicationSubjectId: screen?.applicationSubjectId,
    applicationName: screen?.applicationName,
    derivation: weakest(steps.map((step) => step.derivation)),
    limitationCodes: assessment.limitationCodes,
    haystack,
  };
}
