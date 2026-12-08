/**
 * One pass over the Experience Model, into the lookups every journey question
 * needs.
 *
 * This is the only structure whose size grows with the repository, so what it
 * does not do matters as much as what it does: it builds no paths, expands no
 * transitions per screen, and copies no screen, state or interaction. Every
 * later question — what leaves this state, what reaches that screen, what is
 * this connector called — is answered from these maps.
 *
 * Ordering is settled here, once. Transitions out of a state are sorted so a
 * traversal explores them in the same sequence on every run: resolved before
 * unresolved, same-screen state changes before navigations, then by id. Two
 * runs over one snapshot must produce byte-identical journeys, and a
 * traversal that followed whatever order the payload arrived in would not.
 */
import type {
  ExperienceInteractionDto,
  ExperienceModelDto,
  ExperienceScreenDto,
  ExperienceScreenStateDto,
  ExperienceStateTransitionDto,
} from '@procli/contracts';

export interface JourneyIndex {
  readonly model: ExperienceModelDto;
  readonly screensById: ReadonlyMap<string, ExperienceScreenDto>;
  readonly statesById: ReadonlyMap<string, ExperienceScreenStateDto>;
  readonly statesByScreen: ReadonlyMap<string, readonly ExperienceScreenStateDto[]>;
  readonly interactionsById: ReadonlyMap<string, ExperienceInteractionDto>;
  /** Transitions leaving a state, in traversal order. */
  readonly outgoing: ReadonlyMap<string, readonly ExperienceStateTransitionDto[]>;
  /** States that can be entered, by state id. Used for reachability wording. */
  readonly inboundStateIds: ReadonlySet<string>;
  /** The state a screen is first drawn in. */
  readonly defaultStateByScreen: ReadonlyMap<string, ExperienceScreenStateDto>;
}

/** How a transition sorts against its siblings. Lower explores first. */
function transitionRank(transition: ExperienceStateTransitionDto): number {
  if (transition.derivation === 'BROKEN') return 4;
  if (!transition.toStateId) return 3;
  if (transition.sameScreen) return 1;
  return 2;
}

export function buildJourneyIndex(model: ExperienceModelDto): JourneyIndex {
  const screensById = new Map(model.screens.map((screen) => [screen.id, screen]));
  const statesById = new Map(model.states.map((state) => [state.id, state]));
  const interactionsById = new Map(
    model.interactions.map((interaction) => [interaction.id, interaction]),
  );

  const statesByScreen = new Map<string, ExperienceScreenStateDto[]>();
  for (const state of model.states) {
    const existing = statesByScreen.get(state.screenId);
    if (existing) existing.push(state);
    else statesByScreen.set(state.screenId, [state]);
  }

  const defaultStateByScreen = new Map<string, ExperienceScreenStateDto>();
  for (const [screenId, states] of statesByScreen) {
    const chosen = states.find((state) => state.kind === 'DEFAULT') ?? states[0];
    if (chosen) defaultStateByScreen.set(screenId, chosen);
  }

  const outgoing = new Map<string, ExperienceStateTransitionDto[]>();
  const inboundStateIds = new Set<string>();

  for (const transition of model.transitions) {
    const existing = outgoing.get(transition.fromStateId);
    if (existing) existing.push(transition);
    else outgoing.set(transition.fromStateId, [transition]);

    if (transition.toStateId) inboundStateIds.add(transition.toStateId);
  }

  for (const transitions of outgoing.values()) {
    transitions.sort((left, right) => {
      const byRank = transitionRank(left) - transitionRank(right);
      if (byRank !== 0) return byRank;
      return left.id < right.id ? -1 : left.id > right.id ? 1 : 0;
    });
  }

  return {
    model,
    screensById,
    statesById,
    statesByScreen,
    interactionsById,
    outgoing,
    inboundStateIds,
    defaultStateByScreen,
  };
}
