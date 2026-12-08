/**
 * The Experience Model: the canonical System Model as the person using the
 * application meets it.
 *
 * Screens, states, interactions and the movements between them, all of them
 * projections of canonical subjects and relationships rather than a second
 * extraction. Journey construction reads this; it does not read the repository.
 */

export {
  buildBuilderOnlyExperience,
  EXPERIENCE_LIMITATIONS,
  EXPERIENCE_LIMIT_DEFAULTS,
  type ExperienceModelOptions,
} from './experience-model';

export {
  buildScreenStates,
  STATE_LIMITATIONS,
  type ScreenStateInput,
  type ScreenStatesResult,
} from './states';

export {
  buildScreenInteractions,
  INTERACTION_LIMITATIONS,
  type CanonicalInteractionFact,
  type ScreenInteractionInput,
} from './interactions';

export {
  buildStateTransitions,
  TRANSITION_LIMITATIONS,
  type TransitionInput,
} from './transitions';

export {
  buildRoutePatternIndex,
  normalizeDestination,
  resolveDestination,
  ROUTE_MATCH_LIMITATIONS,
  type RouteMatchOutcome,
  type RoutePatternEntry,
  type RoutePatternIndex,
} from './route-matching';
