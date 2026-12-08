/**
 * Movement between states.
 *
 * The temptation here is to read a file top to bottom and call that an order
 * of events. Nothing in this module does. A transition exists only where the
 * source establishes both ends and something that moves between them: a
 * control with a destination, a branch a submission can land in, a state file
 * the framework renders while a route resolves.
 *
 * Where the source establishes the ends but only a running application would
 * prove the movement — a submit that leads to a pending screen and then to a
 * success screen — the transition is emitted and marked `runtimeRequired`.
 * That flag is the honest half of the claim. Dropping the transition would
 * hide a path the application plainly has; dropping the flag would turn three
 * source facts and one promise into a recording of the product working.
 *
 * Asynchronous work never collapses. A submission that hands off to a queue
 * transitions to the state the user is left in, and the completion of that
 * work is not a step of theirs.
 */
import type {
  ExperienceInteractionDto,
  ExperienceScreenStateDto,
  ExperienceStateKind,
  ExperienceStateTransitionDto,
} from '@procli/contracts';

export const TRANSITION_LIMITATIONS = {
  /** Both ends are evidenced; only a running application proves the move. */
  RUNTIME_REQUIRED: 'TRANSITION_REQUIRES_RUNTIME_TO_CONFIRM',
  /** The destination left the application. */
  EXTERNAL_BOUNDARY: 'TRANSITION_LEAVES_THE_APPLICATION',
  /** The destination could not be resolved, so the path stops here. */
  UNRESOLVED: 'TRANSITION_TARGET_COULD_NOT_BE_RESOLVED',
  /** Several destinations match and the source does not say which. */
  AMBIGUOUS: 'TRANSITION_TARGET_MATCHES_SEVERAL_SCREENS',
  /** Work continues after the user's part of it ends. */
  ASYNCHRONOUS: 'WORK_CONTINUES_AFTER_THIS_STEP_OUTSIDE_THE_USER_SESSION',
  /** The submission has no evidenced landing state on this screen. */
  NO_RESULT_STATE: 'NO_RESULT_STATE_IS_EVIDENCED_FOR_THIS_SUBMISSION',
  /** Several submissions share this screen, so none of them owns the result. */
  SHARED_RESULT_STATE: 'SEVERAL_SUBMISSIONS_ON_THIS_SCREEN_SHARE_THIS_RESULT_STATE',
} as const;

/** States a submission can be waiting in. */
const WAITING_KINDS: readonly ExperienceStateKind[] = ['PENDING', 'LOADING'];

/** States a submission can land in, and what each one means in words. */
const RESULT_KINDS: readonly { readonly kind: ExperienceStateKind; readonly summary: string }[] = [
  { kind: 'SUCCESS', summary: 'when the source renders its success branch' },
  { kind: 'VALIDATION_ERROR', summary: 'when the entered values are rejected' },
  { kind: 'ERROR', summary: 'when the request behind the screen fails' },
];

export interface TransitionInput {
  readonly states: readonly ExperienceScreenStateDto[];
  readonly interactions: readonly ExperienceInteractionDto[];
}

function defaultStateOf(
  statesByScreen: ReadonlyMap<string, readonly ExperienceScreenStateDto[]>,
  screenId: string,
): ExperienceScreenStateDto | undefined {
  const states = statesByScreen.get(screenId) ?? [];
  return states.find((state) => state.kind === 'DEFAULT') ?? states[0];
}

function stateOfKind(
  statesByScreen: ReadonlyMap<string, readonly ExperienceScreenStateDto[]>,
  screenId: string,
  kind: ExperienceStateKind,
): ExperienceScreenStateDto | undefined {
  return (statesByScreen.get(screenId) ?? []).find((state) => state.kind === kind);
}

/** The state a submission on this screen waits in, if the source draws one. */
function waitingStateOf(
  statesByScreen: ReadonlyMap<string, readonly ExperienceScreenStateDto[]>,
  screenId: string,
): ExperienceScreenStateDto | undefined {
  return WAITING_KINDS.map((kind) => stateOfKind(statesByScreen, screenId, kind)).find(
    (state) => state !== undefined,
  );
}

/**
 * Build every evidenced transition.
 *
 * Pure and total. An input with no interactions produces no transitions and
 * no throw; a screen with a submit and no result states produces the step into
 * waiting and says, in a limitation code, that nothing establishes where it
 * lands.
 */
export function buildStateTransitions(
  input: TransitionInput,
): ExperienceStateTransitionDto[] {
  const statesByScreen = new Map<string, ExperienceScreenStateDto[]>();
  for (const state of input.states) {
    const existing = statesByScreen.get(state.screenId);
    if (existing) existing.push(state);
    else statesByScreen.set(state.screenId, [state]);
  }

  const statesById = new Map(input.states.map((state) => [state.id, state]));
  const transitions: ExperienceStateTransitionDto[] = [];

  const push = (transition: ExperienceStateTransitionDto): void => {
    transitions.push(transition);
  };

  for (const interaction of input.interactions) {
    const required = interaction.requiredStateId
      ? statesById.get(interaction.requiredStateId)
      : undefined;
    const fallback = defaultStateOf(statesByScreen, interaction.screenId);
    const origin = required ?? fallback;

    // A screen with no states at all cannot be the start of anything. That
    // only happens when the screen itself failed to build, and inventing an
    // origin would attach a transition to nothing.
    if (!origin) continue;

    // One origin, and only one. It is tempting to say an unconditional control
    // is available in every state of its screen — the "Go to cart" link is
    // presumably still there behind the dialog — but nothing in the source
    // establishes that, and asserting it doubles every path through a screen
    // with a dialog on it. What the model says instead is the conservative
    // thing: this control is evidenced from the state the screen is drawn in,
    // and a path that ends elsewhere says no interaction was *established* as
    // available from there, which is a statement about the analysis.
    for (const from of [origin]) {
      const base = {
        fromStateId: from.id,
        interactionId: interaction.id,
        asynchronous: interaction.asynchronous,
        evidence: interaction.evidence,
      };
      const suffix = from.id === origin.id ? '' : `:from:${from.id}`;

      switch (interaction.targetKind) {
        case 'INTERNAL_SCREEN': {
          const destination = interaction.targetScreenId
            ? defaultStateOf(statesByScreen, interaction.targetScreenId)
            : undefined;

          push({
            ...base,
            id: `exp_transition:nav:${interaction.id}${suffix}`,
            toStateId: destination?.id,
            toScreenId: interaction.targetScreenId,
            sameScreen: false,
            runtimeRequired: false,
            derivation: interaction.derivation,
            limitationCodes: destination
              ? [...interaction.limitationCodes]
              : [...interaction.limitationCodes, TRANSITION_LIMITATIONS.UNRESOLVED],
          });
          break;
        }

        case 'SAME_SCREEN_STATE': {
          // Only claimed where the control and a branch share an identifier;
          // a fragment link with no matching branch leaves the reader on the
          // screen they are already on, which is not a transition worth drawing.
          if (!interaction.targetStateId) break;

          push({
            ...base,
            id: `exp_transition:state:${interaction.id}${suffix}`,
            toStateId: interaction.targetStateId,
            toScreenId: interaction.screenId,
            sameScreen: true,
            runtimeRequired: true,
            derivation: interaction.derivation,
            limitationCodes: [
              ...interaction.limitationCodes,
              TRANSITION_LIMITATIONS.RUNTIME_REQUIRED,
            ],
          });
          break;
        }

        case 'EXTERNAL':
          push({
            ...base,
            id: `exp_transition:external:${interaction.id}${suffix}`,
            unresolvedTarget: interaction.unresolvedTarget,
            sameScreen: false,
            runtimeRequired: false,
            derivation: interaction.derivation,
            limitationCodes: [
              ...interaction.limitationCodes,
              TRANSITION_LIMITATIONS.EXTERNAL_BOUNDARY,
            ],
          });
          break;

        case 'CANDIDATES':
          push({
            ...base,
            id: `exp_transition:ambiguous:${interaction.id}${suffix}`,
            unresolvedTarget: interaction.unresolvedTarget,
            sameScreen: false,
            runtimeRequired: false,
            derivation: 'INFERRED',
            limitationCodes: [...interaction.limitationCodes, TRANSITION_LIMITATIONS.AMBIGUOUS],
          });
          break;

        case 'UNKNOWN':
        case 'BROKEN':
          push({
            ...base,
            id: `exp_transition:unresolved:${interaction.id}${suffix}`,
            unresolvedTarget: interaction.unresolvedTarget,
            sameScreen: false,
            runtimeRequired: false,
            derivation: interaction.targetKind === 'BROKEN' ? 'BROKEN' : 'UNKNOWN',
            limitationCodes: [...interaction.limitationCodes, TRANSITION_LIMITATIONS.UNRESOLVED],
          });
          break;

        case 'HANDLER':
          // A handler resolved to something that is not a screen. The user's
          // screen does not change, so there is no state movement to draw here;
          // the interaction itself still carries where it reaches.
          break;
      }
    }

    /* ------------------------------------------ into the waiting state */

    // The move *into* waiting belongs to the control: two forms on one screen
    // are two things a person can submit, and each one leads there.
    const submits = interaction.kind === 'SUBMIT' || interaction.kind === 'SERVER_ACTION';
    if (!submits) continue;

    const waiting = waitingStateOf(statesByScreen, interaction.screenId);
    if (!waiting) continue;

    push({
      id: `exp_transition:submit-wait:${interaction.id}`,
      fromStateId: origin.id,
      toStateId: waiting.id,
      toScreenId: interaction.screenId,
      interactionId: interaction.id,
      conditionSummary: 'while the submitted request is in flight',
      sameScreen: true,
      runtimeRequired: true,
      asynchronous: interaction.asynchronous,
      derivation: interaction.derivation,
      evidence: interaction.evidence,
      limitationCodes: [
        TRANSITION_LIMITATIONS.RUNTIME_REQUIRED,
        ...(interaction.asynchronous ? [TRANSITION_LIMITATIONS.ASYNCHRONOUS] : []),
      ],
    });
  }

  /* --------------------------------------- out of the waiting state */

  // Where a submission lands is a property of the screen, not of the control
  // that started it. Emitting it per control produced one copy of every
  // result edge per form — a screen with two forms had four identical paths
  // through it, and the second form was claimed to lead to the first's
  // success branch, which the source does not say.
  for (const [screenId, states] of statesByScreen) {
    const submitting = input.interactions
      .filter(
        (interaction) =>
          interaction.screenId === screenId &&
          (interaction.kind === 'SUBMIT' || interaction.kind === 'SERVER_ACTION'),
      )
      .sort((left, right) => (left.id < right.id ? -1 : left.id > right.id ? 1 : 0));

    if (submitting.length === 0) continue;

    const waiting = waitingStateOf(statesByScreen, screenId);
    const origin =
      waiting ?? defaultStateOf(statesByScreen, screenId) ?? states[0];
    if (!origin) continue;

    const asynchronous = submitting.some((interaction) => interaction.asynchronous);

    // Attributed to the one submission that started it, or to none when
    // several share the screen — the source does not say which submission a
    // success branch belongs to, and picking one would be a guess.
    const attributed = submitting.length === 1 ? submitting[0]!.id : undefined;
    const shared =
      submitting.length > 1 ? [TRANSITION_LIMITATIONS.SHARED_RESULT_STATE] : [];

    const results = RESULT_KINDS.map((result) => ({
      ...result,
      state: stateOfKind(statesByScreen, screenId, result.kind),
    })).filter((result) => result.state !== undefined);

    if (results.length === 0) {
      // The screen submits and nothing in the source says where it lands.
      // Said out loud rather than left as a path that quietly stops.
      push({
        id: `exp_transition:submit-result:${screenId}`,
        fromStateId: origin.id,
        toScreenId: screenId,
        interactionId: attributed,
        sameScreen: true,
        runtimeRequired: true,
        asynchronous,
        derivation: 'UNKNOWN',
        evidence: submitting[0]!.evidence,
        limitationCodes: [
          TRANSITION_LIMITATIONS.NO_RESULT_STATE,
          TRANSITION_LIMITATIONS.RUNTIME_REQUIRED,
          ...shared,
        ],
      });
      continue;
    }

    for (const result of results) {
      push({
        id: `exp_transition:submit-${result.kind.toLowerCase()}:${screenId}`,
        fromStateId: origin.id,
        toStateId: result.state!.id,
        toScreenId: screenId,
        interactionId: attributed,
        condition: result.state!.condition,
        conditionSummary: result.summary,
        sameScreen: true,
        runtimeRequired: true,
        asynchronous,
        derivation: result.state!.derivation,
        evidence: result.state!.evidence,
        limitationCodes: [
          TRANSITION_LIMITATIONS.RUNTIME_REQUIRED,
          ...(asynchronous ? [TRANSITION_LIMITATIONS.ASYNCHRONOUS] : []),
          ...shared,
        ],
      });
    }
  }

  /* ------------------------------------- a screen that fills with content */

  for (const [screenId, states] of statesByScreen) {
    const empty = states.find((state) => state.kind === 'EMPTY');
    const populated = states.find((state) => state.kind === 'POPULATED');
    if (!empty || !populated) continue;

    push({
      id: `exp_transition:fill:${screenId}`,
      fromStateId: empty.id,
      toStateId: populated.id,
      toScreenId: screenId,
      // The summary, not the expression. Both arms of a choice record the
      // same text, so the POPULATED arm's `condition` reads as the emptiness
      // check it is the opposite of — which beside "has something to show"
      // says two contradictory things at once.
      conditionSummary:
        populated.conditionSummary ??
        'when the source renders the branch that has something to show',
      sameScreen: true,
      runtimeRequired: true,
      asynchronous: false,
      derivation: populated.derivation,
      evidence: populated.evidence,
      limitationCodes: [TRANSITION_LIMITATIONS.RUNTIME_REQUIRED],
    });
  }

  return transitions.sort((left, right) =>
    left.id < right.id ? -1 : left.id > right.id ? 1 : 0,
  );
}
