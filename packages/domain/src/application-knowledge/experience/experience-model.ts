/**
 * The Experience Model, assembled.
 *
 * One projection of the canonical System Model into the vocabulary Journeys
 * needs: screens, the states they can be found in, what a person can do on
 * them, and what each of those things moves them to. Nothing here extracts
 * anything. The screens are canonical routes, the bindings are canonical
 * relationships and reconstructed page actions, and every claim carries the
 * evidence that produced it.
 *
 * The model is bounded on purpose. A repository with two thousand routes and
 * ten thousand controls produces a payload nobody can render and a traversal
 * nobody can finish, so the assembly caps what it emits and reports the cap
 * rather than trimming quietly. A truncated answer that says it is truncated
 * is usable; one that does not is indistinguishable from a complete answer
 * about a smaller application.
 */
import {
  EXPERIENCE_MODEL_VERSION,
  type EvidenceRef,
  type ExperienceDeclaredJourneyDto,
  type ExperienceEntryPointDto,
  type ExperienceInteractionDto,
  type ExperienceModelDto,
  type ExperienceScreenDto,
  type ExperienceScreenStateDto,
  type ExperienceStateKind,
  type ExperienceStateTransitionDto,
  type ExperienceTerminalDto,
  type StaticPageModel,
} from '@procli/contracts';

import { isPageRouteSubject } from '../page/page-routes';
import { projectDomainCoverage } from '../coverage';
import {
  buildExperienceModel,
  buildJourneys,
  resolveClaim,
  type CanonicalSystemSubject,
  type SystemModelBundle,
} from '../../system-model';
import { toKnowledgeDerivation, toKnowledgeEvidenceRef } from '../graph';
import { buildScreenInteractions, type CanonicalInteractionFact } from './interactions';
import { buildRoutePatternIndex } from './route-matching';
import { buildScreenStates, STATE_LIMITATIONS } from './states';
import { buildStateTransitions } from './transitions';

export const EXPERIENCE_LIMITATIONS = {
  NO_SCREENS: 'NO_ROUTES_EXTRACTED_SO_NO_SCREENS_COULD_BE_BUILT',
  NO_INTERACTIONS: 'NO_EVIDENCED_INTERACTIONS_WERE_FOUND',
  NO_PAGES: 'NO_PAGES_WERE_RECONSTRUCTED_SO_ONLY_ROUTE_LEVEL_FACTS_WERE_READ',
  TRUNCATED: 'THE_MODEL_WAS_TRUNCATED_AT_ITS_CONFIGURED_LIMIT',
  DECLARED_STEP_UNMATCHED: 'A_DECLARED_STEP_NAMES_A_ROUTE_THAT_IS_NOT_A_SCREEN',
  INFERRED_JOURNEYS_WITHHELD:
    'JOURNEY_SUBJECTS_INFERRED_FROM_ROUTE_NAMES_ARE_NOT_PRESENTED_AS_DECLARED',
} as const;

/**
 * Evidence origins that mean a person stated this journey.
 *
 * The distinction matters more here than anywhere else in the model. A journey
 * subject carrying repository evidence was assembled by an engine that read
 * route names and chained them — `Home → Orders` is a sentence about a
 * directory listing, not about anybody's intent. Presenting it beside a
 * journey somebody wrote down would make the one claim on this page that is
 * genuinely about purpose indistinguishable from a guess at it.
 *
 * So only journeys a person is behind are carried as declarations. The rest
 * are not lost — every route sequence in them is traced, from evidence, by the
 * path discovery — they are simply not given a name they did not earn.
 */
const DECLARED_ORIGINS = new Set(['DECLARATION', 'REVIEW_DECISION']);

/**
 * The caps, and why each one is where it is.
 *
 * Screens bound the payload; interactions and transitions bound the traversal
 * that runs over it. They are defaults rather than constants so an operator
 * can raise one deliberately, and so the tests can lower one to a size where
 * truncation is observable.
 */
export const EXPERIENCE_LIMIT_DEFAULTS = {
  screens: 2_000,
  interactions: 20_000,
  transitions: 60_000,
} as const;

export interface ExperienceModelOptions {
  /** Reconstructed pages by canonical route subject id. */
  readonly pages?: ReadonlyMap<string, StaticPageModel>;
  readonly limits?: {
    readonly screens?: number;
    readonly interactions?: number;
    readonly transitions?: number;
  };
}

/** The canonical state-file kinds, already normalized by the system model. */
function conventionKind(kind: string): ExperienceStateKind {
  return kind as ExperienceStateKind;
}

function evidenceOf(subject: { evidence: readonly Parameters<typeof toKnowledgeEvidenceRef>[0][] }): EvidenceRef[] {
  return subject.evidence.map(toKnowledgeEvidenceRef);
}

function derivationOf(
  subject: CanonicalSystemSubject,
  snapshotId: string | undefined,
): ReturnType<typeof toKnowledgeDerivation> {
  return toKnowledgeDerivation(resolveClaim(subject.evidence, snapshotId).state);
}

export function buildBuilderOnlyExperience(
  bundle: SystemModelBundle,
  options: ExperienceModelOptions = {},
): ExperienceModelDto {
  const snapshotId = bundle.snapshot?.snapshotId;
  const pages = options.pages ?? new Map<string, StaticPageModel>();
  const limits = {
    screens: options.limits?.screens ?? EXPERIENCE_LIMIT_DEFAULTS.screens,
    interactions: options.limits?.interactions ?? EXPERIENCE_LIMIT_DEFAULTS.interactions,
    transitions: options.limits?.transitions ?? EXPERIENCE_LIMIT_DEFAULTS.transitions,
  };

  const limitationCodes = new Set<string>();
  const canonical = buildExperienceModel(bundle.subjects, bundle.relationships, { snapshotId });
  for (const code of canonical.limitationCodes) limitationCodes.add(code);

  const subjectsById = new Map(bundle.subjects.map((subject) => [subject.id, subject]));

  /* ------------------------------------------------------------- screens */

  // Sorted by route subject id so the same snapshot always truncates at the
  // same boundary. A cap applied to an arbitrarily ordered list would drop a
  // different two hundred screens on every run.
  const orderedScreens = [...canonical.screens].sort((left, right) =>
    left.routeSubjectId < right.routeSubjectId
      ? -1
      : left.routeSubjectId > right.routeSubjectId
        ? 1
        : 0,
  );
  const keptScreens = orderedScreens.slice(0, limits.screens);
  const screensTruncated = orderedScreens.length > keptScreens.length;

  const screenIdByRoute = new Map(
    keptScreens.map((screen) => [screen.routeSubjectId, screen.id]),
  );
  // Screens the cap cut. Carried so a destination reaching one is reported as
  // a screen this model stopped short of, rather than as something that is
  // not a screen at all.
  const truncatedRouteSubjectIds = new Set(
    orderedScreens.slice(limits.screens).map((screen) => screen.routeSubjectId),
  );

  const screens: ExperienceScreenDto[] = keptScreens.map((screen) => {
    const subject = subjectsById.get(screen.routeSubjectId);
    const application = screen.applicationSubjectId
      ? subjectsById.get(screen.applicationSubjectId)
      : undefined;

    return {
      id: screen.id,
      routeSubjectId: screen.routeSubjectId,
      humanName: screen.humanName,
      routePattern: screen.routePattern ?? screen.technicalName,
      applicationSubjectId: screen.applicationSubjectId,
      applicationName: application?.humanName,
      layoutSubjectId: screen.layoutSubjectId,
      dynamic: screen.dynamic,
      accessSubjectIds: [...screen.accessSubjectIds],
      reconstructed: pages.has(screen.routeSubjectId),
      derivation: subject ? derivationOf(subject, snapshotId) : 'UNKNOWN',
      evidence: evidenceOf(screen),
      limitationCodes: [...screen.limitationCodes],
    };
  });

  if (screens.length === 0) limitationCodes.add(EXPERIENCE_LIMITATIONS.NO_SCREENS);
  if (pages.size === 0) limitationCodes.add(EXPERIENCE_LIMITATIONS.NO_PAGES);
  limitationCodes.add(STATE_LIMITATIONS.RUNTIME_ONLY);

  /* -------------------------------------------------------------- states */

  // Every route pattern the snapshot carries, including API routes: a form
  // that posts to `/api/orders` resolves to a subject even though that subject
  // is not a screen, and losing it would turn a resolved destination into an
  // unresolved one.
  const routeIndex = buildRoutePatternIndex(
    bundle.subjects
      .filter((subject) => subject.subjectType === 'ROUTE' || subject.subjectType === 'API_ENDPOINT')
      .map((subject) => ({
        subjectId: subject.id,
        pattern:
          (typeof subject.detail?.routePattern === 'string' ? subject.detail.routePattern : undefined) ??
          subject.technicalName ??
          subject.humanName,
      })),
  );

  const statesByScreen = new Map<string, ExperienceScreenStateDto[]>();
  const pageStateLookup = new Map<string, ReadonlyMap<string, string>>();
  const states: ExperienceScreenStateDto[] = [];

  for (const screen of screens) {
    const conventions = canonical.states
      .filter((state) => state.screenId === screen.id && state.kind !== 'DEFAULT')
      .map((state) => ({
        id: state.id,
        kind: conventionKind(state.kind),
        convention: state.convention,
        derivation: toKnowledgeDerivation(resolveClaim(state.evidence, snapshotId).state),
        evidence: state.evidence.map(toKnowledgeEvidenceRef),
      }));

    const result = buildScreenStates({
      screenId: screen.id,
      routeSubjectId: screen.routeSubjectId,
      screenDerivation: screen.derivation,
      screenEvidence: screen.evidence,
      page: pages.get(screen.routeSubjectId),
      conventions,
      accessSubjectIds: screen.accessSubjectIds,
    });

    statesByScreen.set(screen.id, [...result.states]);
    pageStateLookup.set(screen.id, result.byPageStateId);
    states.push(...result.states);
  }

  /* -------------------------------------------------------- interactions */

  const canonicalByScreen = new Map<string, CanonicalInteractionFact[]>();
  const canonicalTargetNames = new Map<string, string>();

  for (const action of canonical.actions) {
    const target = action.targetSubjectId ? subjectsById.get(action.targetSubjectId) : undefined;
    if (target) {
      canonicalTargetNames.set(action.id, target.technicalName ?? target.humanName);
    }

    const fact: CanonicalInteractionFact = {
      id: action.id,
      screenId: action.screenId,
      label: action.humanName,
      subjectId: action.subjectId,
      relationshipId: action.relationshipId,
      navigationKind: action.navigationKind,
      targetSubjectId: action.targetSubjectId,
      targetName: target ? (target.technicalName ?? target.humanName) : undefined,
      unresolvedTarget: action.unresolvedTargetRef,
      asynchronous: action.asynchronous,
      derivation: toKnowledgeDerivation(resolveClaim(action.evidence, snapshotId).state),
      evidence: action.evidence.map(toKnowledgeEvidenceRef),
      limitationCodes: [...action.limitationCodes],
    };

    const existing = canonicalByScreen.get(action.screenId);
    if (existing) existing.push(fact);
    else canonicalByScreen.set(action.screenId, [fact]);
  }

  const allInteractions: ExperienceInteractionDto[] = [];

  for (const screen of screens) {
    allInteractions.push(
      ...buildScreenInteractions({
        screenId: screen.id,
        routeSubjectId: screen.routeSubjectId,
        page: pages.get(screen.routeSubjectId),
        canonical: canonicalByScreen.get(screen.id) ?? [],
        states: statesByScreen.get(screen.id) ?? [],
        stateIdByPageStateId: pageStateLookup.get(screen.id) ?? new Map(),
        routeIndex,
        screenIdByRoute,
        truncatedRouteSubjectIds,
        canonicalTargetNames,
      }),
    );
  }

  const interactions = allInteractions.slice(0, limits.interactions);
  const interactionsTruncated = allInteractions.length > interactions.length;

  if (interactions.length === 0) limitationCodes.add(EXPERIENCE_LIMITATIONS.NO_INTERACTIONS);

  /* --------------------------------------------------------- transitions */

  const allTransitions = buildStateTransitions({ states, interactions });
  const transitions: ExperienceStateTransitionDto[] = allTransitions.slice(0, limits.transitions);
  const transitionsTruncated = allTransitions.length > transitions.length;

  // What a person can do while a state is showing, read back from the
  // transitions that were actually built rather than from which state a
  // control is rendered in. The two used to be derived separately, and they
  // disagreed: a state listed three controls a path out of it could not take,
  // so the same model both offered an interaction and reported that nothing
  // left the screen.
  const interactionsByState = new Map<string, Set<string>>();
  for (const transition of transitions) {
    if (!transition.interactionId) continue;
    const existing = interactionsByState.get(transition.fromStateId);
    if (existing) existing.add(transition.interactionId);
    else interactionsByState.set(transition.fromStateId, new Set([transition.interactionId]));
  }

  const statesWithInteractions = states.map((state) => ({
    ...state,
    interactionIds: [...(interactionsByState.get(state.id) ?? [])].sort(),
  }));

  if (screensTruncated || interactionsTruncated || transitionsTruncated) {
    limitationCodes.add(EXPERIENCE_LIMITATIONS.TRUNCATED);
  }

  /* ----------------------------------------------- entries and terminals */

  const entryPoints = buildEntryPoints(screens, interactions, bundle);
  const terminals = buildTerminals(screens, statesWithInteractions, interactions);

  /* ----------------------------------------------------------- declared */

  const allJourneys = buildJourneys(bundle.subjects, bundle.relationships, snapshotId);
  const stated = allJourneys.filter((journey) => DECLARED_ORIGINS.has(journey.origin));

  if (stated.length < allJourneys.length) {
    limitationCodes.add(EXPERIENCE_LIMITATIONS.INFERRED_JOURNEYS_WITHHELD);
  }

  const declaredJourneys: ExperienceDeclaredJourneyDto[] = stated.map((journey) => ({
    id: journey.id,
    humanName: journey.humanName,
    actor: journey.actor,
    outcome: journey.outcome,
    steps: journey.steps.map((step) => {
      const screenId = step.routeSubjectId ? screenIdByRoute.get(step.routeSubjectId) : undefined;
      if (step.routeSubjectId && !screenId) {
        limitationCodes.add(EXPERIENCE_LIMITATIONS.DECLARED_STEP_UNMATCHED);
      }

      return {
        id: step.id,
        order: step.order,
        humanName: step.humanName,
        routeSubjectId: step.routeSubjectId,
        screenId,
        asynchronous: step.asynchronous,
        derivation: toKnowledgeDerivation(step.claimState),
        gapReason: step.gapReason,
      };
    }),
    derivation: toKnowledgeDerivation(
      journey.completeness === 'BROKEN' ? 'CONTRADICTED' : 'DECLARED',
    ),
    evidence: [],
    limitationCodes: [...journey.limitations],
  }));

  return {
    version: EXPERIENCE_MODEL_VERSION,
    projectId: bundle.projectId,
    snapshotId,
    screens,
    states: statesWithInteractions,
    interactions,
    transitions,
    entryPoints,
    terminals,
    declaredJourneys,
    coverage: projectDomainCoverage(bundle, {
      pageExtraction: {
        eligible: bundle.subjects.filter(isPageRouteSubject).length,
        extracted: pages.size,
      },
    }),
    truncation: {
      screensTruncated,
      interactionsTruncated,
      transitionsTruncated,
      screenLimit: limits.screens,
      interactionLimit: limits.interactions,
      transitionLimit: limits.transitions,
    },
    limitationCodes: [...limitationCodes].sort(),
  };
}

/**
 * Where a person can start.
 *
 * Three readings, and none of them is "this is the front door". The root route
 * is one by definition. A screen nothing navigates to is one only in the sense
 * that no inbound path was established — which is a statement about the
 * analysis and is worded that way everywhere it is shown. A screen an external
 * system reaches is one because something outside the application arrives
 * there.
 */
function buildEntryPoints(
  screens: readonly ExperienceScreenDto[],
  interactions: readonly ExperienceInteractionDto[],
  bundle: SystemModelBundle,
): ExperienceEntryPointDto[] {
  const reached = new Set<string>();
  for (const interaction of interactions) {
    if (interaction.targetScreenId) reached.add(interaction.targetScreenId);
    for (const candidate of interaction.candidateScreenIds) reached.add(candidate);
  }

  const externallyReached = new Set<string>();
  for (const relationship of bundle.relationships) {
    if (relationship.relationshipType !== 'SENDS_WEBHOOK' && relationship.relationshipType !== 'RECEIVES_WEBHOOK') {
      continue;
    }
    const screen = screens.find((entry) => entry.routeSubjectId === relationship.targetSubjectId);
    if (screen) externallyReached.add(screen.id);
  }

  const entries: ExperienceEntryPointDto[] = [];

  for (const screen of screens) {
    if (screen.routePattern === '/') {
      entries.push({
        screenId: screen.id,
        reason: 'ROOT_ROUTE',
        derivation: 'PROVEN',
        limitationCodes: [],
      });
      continue;
    }

    if (externallyReached.has(screen.id)) {
      entries.push({
        screenId: screen.id,
        reason: 'EXTERNAL_INBOUND',
        derivation: 'RESOLVED',
        limitationCodes: [],
      });
      continue;
    }

    if (!reached.has(screen.id)) {
      entries.push({
        screenId: screen.id,
        reason: 'NO_INBOUND_NAVIGATION',
        // Inferred, always. "Nothing links here" is a statement about what was
        // resolved, and an unresolved link into this screen would change it.
        derivation: 'INFERRED',
        limitationCodes: ['NO_INBOUND_PATH_WAS_ESTABLISHED_FOR_THIS_SCREEN'],
      });
    }
  }

  return entries;
}

/** Where a path stops, and which kind of stop it is. */
function buildTerminals(
  screens: readonly ExperienceScreenDto[],
  states: readonly ExperienceScreenStateDto[],
  interactions: readonly ExperienceInteractionDto[],
): ExperienceTerminalDto[] {
  const terminals: ExperienceTerminalDto[] = [];
  const byScreen = new Map<string, ExperienceInteractionDto[]>();

  for (const interaction of interactions) {
    const existing = byScreen.get(interaction.screenId);
    if (existing) existing.push(interaction);
    else byScreen.set(interaction.screenId, [interaction]);
  }

  for (const screen of screens) {
    const own = byScreen.get(screen.id) ?? [];

    if (own.length === 0) {
      terminals.push({
        screenId: screen.id,
        reason: 'NO_OUTGOING_INTERACTIONS',
        limitationCodes: ['NO_EVIDENCED_INTERACTION_LEAVES_THIS_SCREEN'],
      });
    }

    for (const state of states.filter(
      (entry) => entry.screenId === screen.id && entry.kind === 'SUCCESS',
    )) {
      terminals.push({ screenId: screen.id, stateId: state.id, reason: 'SUCCESS_STATE', limitationCodes: [] });
    }

    if (own.some((interaction) => interaction.asynchronous)) {
      terminals.push({
        screenId: screen.id,
        reason: 'ASYNCHRONOUS_BOUNDARY',
        limitationCodes: ['WORK_CONTINUES_OUTSIDE_THE_USER_SESSION'],
      });
    }

    if (own.some((interaction) => interaction.targetKind === 'EXTERNAL')) {
      terminals.push({ screenId: screen.id, reason: 'EXTERNAL_BOUNDARY', limitationCodes: [] });
    }

    if (own.some((interaction) => interaction.targetKind === 'BROKEN')) {
      terminals.push({
        screenId: screen.id,
        reason: 'BROKEN_TARGET',
        limitationCodes: ['A_DESTINATION_ON_THIS_SCREEN_REFERENCES_SOMETHING_THAT_DOES_NOT_EXIST'],
      });
    } else if (own.some((interaction) => interaction.targetKind === 'UNKNOWN')) {
      terminals.push({
        screenId: screen.id,
        reason: 'UNRESOLVED_TARGET',
        limitationCodes: ['A_DESTINATION_ON_THIS_SCREEN_COULD_NOT_BE_RESOLVED'],
      });
    }
  }

  return terminals;
}
