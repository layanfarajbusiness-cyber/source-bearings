/**
 * The experience model: the system as the person using it meets it.
 *
 * Screens, the states a screen can be in, the actions on it and the movements
 * between them. All of it is a *projection* of the canonical model — no new
 * subjects, no second scan, no separate identity. Every screen points at the
 * route subject it came from, every action at the subject and relationship that
 * evidenced it, so anything shown here can be traced back to a file and a line.
 *
 * The rules that keep it honest, each written because the opposite would read
 * as a finding about the product rather than about the model:
 *
 * - **A route proves a route.** A page file is a screen. What that screen is
 *   *for* is not derivable from its path, and nothing here writes a purpose.
 * - **A component name is not an action.** An action exists when an
 *   interaction binding was evidenced: a form with a target, a control with a
 *   handler, a link, a redirect. A component called `SaveButton` with no
 *   evidenced handler produces no action.
 * - **A branch is not a state.** A state exists where a framework convention
 *   or an explicit state component establishes one. Conditional rendering is
 *   recorded as a qualification on what is drawn, not exploded into a UX state
 *   per boolean.
 * - **An unresolved target stays unresolved.** A form that submits somewhere
 *   the extractor could not resolve is an action with an unresolved target,
 *   never a missing action and never a guessed one.
 * - **Async stays async.** An action whose evidenced reach ends at a queue or
 *   a job is marked as leaving the user's session, because "submitted" and
 *   "done" are different promises.
 */
import type { ExperienceStateKind } from '@procli/contracts';

import type {
  CanonicalSystemRelationship,
  CanonicalSystemSubject,
  Confidence,
  EvidenceOrigin,
  SourceEvidenceRef,
  SystemRelationshipType,
} from './source.types';

/** How a user reaches somewhere else. */
export type ExperienceNavigationKind =
  /** A link or an imperative router push: the user chose it. */
  | 'LINK'
  /** The system moved them. */
  | 'REDIRECT'
  /** A form submission carrying a payload. */
  | 'FORM_SUBMIT'
  /** A server action invoked from the client. */
  | 'SERVER_ACTION'
  /** A framework binding from a route to its handler. */
  | 'ROUTE_HANDLER'
  /** Evidenced movement whose flavour the extractor did not record. */
  | 'UNSPECIFIED';

/**
 * The normalized states a screen can be found in.
 *
 * Re-exported from the contract rather than redeclared. The union was written
 * twice — once here and once in `system.types.ts` — and the two agreed only
 * until one of them gained a member; the domain would then be able to build a
 * state the wire could not carry. One definition, in the older home, and this
 * module reads it.
 */
export type { ExperienceStateKind } from '@procli/contracts';

/** What kind of interaction an action is. */
export type ExperienceActionKind =
  /** A form submit with an evidenced target. */
  | 'SUBMIT'
  /** A control with an evidenced handler. */
  | 'CONTROL'
  /** A link or router push out of this screen. */
  | 'NAVIGATE'
  /** A redirect the screen performs. */
  | 'REDIRECT';

export interface ExperienceScreen {
  readonly id: string;
  /** The canonical route subject. The screen never replaces it. */
  readonly routeSubjectId: string;
  readonly humanName: string;
  /** The URL pattern, where the route carries one. */
  readonly routePattern?: string;
  readonly technicalName?: string;
  /** The route subject of the layout that contains this screen, when evidenced. */
  readonly layoutSubjectId?: string;
  /** The application subject that contains it, when evidenced. */
  readonly applicationSubjectId?: string;
  readonly origin: EvidenceOrigin;
  readonly confidence: Confidence;
  readonly evidence: readonly SourceEvidenceRef[];
  readonly limitationCodes: readonly string[];
  /** True where the route is parameterised. */
  readonly dynamic: boolean;
  /**
   * Authentication or authorization subjects the route is bound to.
   *
   * Presence means a check was evidenced on this route. It never means the
   * screen is safe, and an empty list never means the screen is open — it
   * means nothing was found, which the limitation codes say.
   */
  readonly accessSubjectIds: readonly string[];
}

export interface ExperienceScreenState {
  readonly id: string;
  readonly screenId: string;
  readonly kind: ExperienceStateKind;
  readonly humanName: string;
  /** The component subject that evidences the state, where there is one. */
  readonly subjectId?: string;
  /** The framework convention that proves it, e.g. `loading`, `not-found`. */
  readonly convention?: string;
  readonly origin: EvidenceOrigin;
  readonly confidence: Confidence;
  readonly evidence: readonly SourceEvidenceRef[];
  readonly limitationCodes: readonly string[];
}

export interface ExperienceAction {
  readonly id: string;
  readonly screenId: string;
  readonly kind: ExperienceActionKind;
  /** The evidenced label, or the control's element where that is all there is. */
  readonly humanName: string;
  /** The component subject the interaction was read from, when there is one. */
  readonly subjectId?: string;
  /** The canonical relationship that evidenced the binding. */
  readonly relationshipId?: string;
  readonly relationshipType?: SystemRelationshipType;
  /** What the action reaches, when the extractor resolved it. */
  readonly targetSubjectId?: string;
  /** What it was reaching for, when it did not. Never dropped. */
  readonly unresolvedTargetRef?: string;
  readonly navigationKind: ExperienceNavigationKind;
  /**
   * True when the evidenced reach leaves the user's session — a queue, a
   * producer, a background job. "Accepted" is not "finished".
   */
  readonly asynchronous: boolean;
  readonly origin: EvidenceOrigin;
  readonly confidence: Confidence;
  readonly evidence: readonly SourceEvidenceRef[];
  readonly limitationCodes: readonly string[];
}

export interface ExperienceNavigation {
  readonly id: string;
  readonly relationshipId: string;
  readonly fromScreenId: string;
  /** The screen reached, when the target resolved to a route. */
  readonly toScreenId?: string;
  /** What it was reaching for, when it did not resolve. */
  readonly unresolvedTargetRef?: string;
  readonly kind: ExperienceNavigationKind;
  readonly origin: EvidenceOrigin;
  readonly confidence: Confidence;
  readonly inferred: boolean;
  readonly evidence: readonly SourceEvidenceRef[];
  readonly limitationCodes: readonly string[];
}

export interface ExperienceModel {
  readonly snapshotId?: string;
  readonly screens: readonly ExperienceScreen[];
  readonly states: readonly ExperienceScreenState[];
  readonly actions: readonly ExperienceAction[];
  readonly navigation: readonly ExperienceNavigation[];
  /** What this model could not establish. Stated, never implied by silence. */
  readonly limitationCodes: readonly string[];
}

export interface ExperienceModelOptions {
  readonly snapshotId?: string;
  /** How far a screen's own components are followed. One hop by default. */
  readonly componentDepth?: number;
}

/** Subject types whose reach ends the user's synchronous involvement. */
const ASYNCHRONOUS_TYPES = new Set([
  'QUEUE',
  'EVENT_PRODUCER',
  'BACKGROUND_JOB',
  'SCHEDULE',
]);

/**
 * Builds the experience model from the canonical model.
 *
 * Pure and total: an empty or unrecognisable model produces an empty
 * experience model with limitation codes, never a throw and never an invented
 * screen.
 */
export function buildExperienceModel(
  subjects: readonly CanonicalSystemSubject[],
  relationships: readonly CanonicalSystemRelationship[],
  options: ExperienceModelOptions = {},
): ExperienceModel {
  const byId = new Map(subjects.map((subject) => [subject.id, subject]));
  const limitations = new Set<string>();

  const routes = subjects.filter((subject) => subject.subjectType === 'ROUTE');
  const pages = routes.filter((subject) => subject.detail?.routeKind !== 'LAYOUT');
  const layouts = routes.filter((subject) => subject.detail?.routeKind === 'LAYOUT');

  if (routes.length === 0) limitations.add('NO_ROUTES_EXTRACTED_NO_SCREENS_CAN_BE_BUILT');
  if (pages.length === 0 && layouts.length > 0) {
    limitations.add('ONLY_LAYOUTS_FOUND_NO_USER_FACING_SCREEN_ESTABLISHED');
  }

  const outgoing = groupBy(relationships, (relationship) => relationship.sourceSubjectId);
  const incoming = groupBy(
    relationships.filter((relationship) => relationship.targetSubjectId),
    (relationship) => relationship.targetSubjectId!,
  );

  const screenIdByRoute = new Map<string, string>();
  const screens: ExperienceScreen[] = [];

  for (const route of pages) {
    const screenId = `exp_screen:${route.id}`;
    screenIdByRoute.set(route.id, screenId);

    const containers = (incoming.get(route.id) ?? []).filter(
      (relationship) =>
        relationship.relationshipType === 'CONTAINS' || relationship.relationshipType === 'RENDERS',
    );

    const layout = containers
      .map((relationship) => byId.get(relationship.sourceSubjectId))
      .find((subject) => subject?.subjectType === 'ROUTE' && subject.detail?.routeKind === 'LAYOUT');

    const application = containers
      .map((relationship) => byId.get(relationship.sourceSubjectId))
      .find((subject) => subject?.subjectType === 'APPLICATION');

    const access = (outgoing.get(route.id) ?? [])
      .filter(
        (relationship) =>
          relationship.relationshipType === 'AUTHENTICATES_WITH' ||
          relationship.relationshipType === 'AUTHORIZES' ||
          relationship.relationshipType === 'ENFORCES',
      )
      .map((relationship) => relationship.targetSubjectId)
      .filter((id): id is string => Boolean(id));

    screens.push({
      id: screenId,
      routeSubjectId: route.id,
      humanName: route.humanName,
      routePattern: stringDetail(route, 'routePattern'),
      technicalName: route.technicalName,
      layoutSubjectId: layout?.id,
      applicationSubjectId: application?.id,
      origin: route.origin,
      confidence: route.confidence,
      evidence: route.evidence,
      limitationCodes: route.limitationCodes,
      dynamic: route.detail?.routeKind === 'DYNAMIC',
      accessSubjectIds: [...new Set(access)],
    });
  }

  const states = buildStates(screens, subjects, limitations);
  const actions = buildActions({
    screens,
    screenIdByRoute,
    byId,
    outgoing,
    incoming,
    componentDepth: options.componentDepth ?? 1,
    limitations,
  });
  const navigation = buildNavigation({ screens, screenIdByRoute, relationships, byId });

  return {
    snapshotId: options.snapshotId,
    screens,
    states,
    actions,
    navigation,
    limitationCodes: [...limitations].sort(),
  };
}

/**
 * The states a screen can be found in.
 *
 * Two sources, both deterministic. A route-segment state file — App Router
 * `loading`, `error`, `not-found` — proves the framework will render that state
 * for that route. Everything else is left alone: a component holding a boolean
 * called `isOpen` is not a modal state until something binds it, and inventing
 * one would fill every screen with states nobody can check.
 *
 * Every screen also carries a DEFAULT state, which is what the route renders
 * when nothing else applies. That one is a description of the route itself, not
 * an extra claim.
 */
function buildStates(
  screens: readonly ExperienceScreen[],
  subjects: readonly CanonicalSystemSubject[],
  limitations: Set<string>,
): ExperienceScreenState[] {
  const states: ExperienceScreenState[] = [];

  const stateSubjects = subjects.filter(
    (subject) => subject.subjectType === 'COMPONENT' && typeof subject.detail?.uiState === 'string',
  );

  for (const screen of screens) {
    states.push({
      id: `exp_state:${screen.routeSubjectId}:DEFAULT`,
      screenId: screen.id,
      kind: 'DEFAULT',
      humanName: 'Default',
      origin: screen.origin,
      confidence: screen.confidence,
      evidence: screen.evidence,
      limitationCodes: [],
    });
  }

  for (const subject of stateSubjects) {
    const pattern = stringDetail(subject, 'routePattern');
    // A state file belongs to a route segment. Without a pattern there is
    // nothing to attach it to, and attaching it to the nearest screen by name
    // would be a guess.
    const screen = pattern
      ? screens.find((candidate) => candidate.routePattern === pattern)
      : undefined;

    if (!screen) {
      limitations.add('STATE_FILE_NOT_MATCHED_TO_A_SCREEN');
      continue;
    }

    const kind = normalizeStateKind(String(subject.detail?.uiState));

    states.push({
      id: `exp_state:${screen.routeSubjectId}:${subject.id}`,
      screenId: screen.id,
      kind,
      humanName: `${kind.charAt(0)}${kind.slice(1).toLowerCase().replace(/_/g, ' ')}`,
      subjectId: subject.id,
      convention: stringDetail(subject, 'stateConvention'),
      origin: subject.origin,
      confidence: subject.confidence,
      evidence: subject.evidence,
      // The convention proves the state exists and can be reached. It proves
      // nothing about what the user is shown inside it.
      limitationCodes: ['STATE_CONTENT_NOT_ESTABLISHED_FROM_SOURCE'],
    });
  }

  // Runtime-only states — a spinner toggled by a hook, a toast on success —
  // cannot be proven from source, and their absence here is not their absence
  // from the product.
  limitations.add('RUNTIME_ONLY_UI_STATES_NOT_PROVABLE_FROM_SOURCE');

  return states;
}

function normalizeStateKind(value: string): ExperienceStateKind {
  const known: readonly ExperienceStateKind[] = [
    'DEFAULT',
    'LOADING',
    'EMPTY',
    'ERROR',
    'NOT_FOUND',
    'SUCCESS',
    'PENDING',
    'MODAL_OPEN',
  ];

  const upper = value.toUpperCase().replace(/[- ]/g, '_') as ExperienceStateKind;
  return known.includes(upper) ? upper : 'CUSTOM';
}

/**
 * The actions on each screen.
 *
 * An action needs two things: a component the screen actually renders, and an
 * evidenced binding out of it. A form with a submit target, a control with a
 * resolved handler, a link, a redirect. The render chain is followed one hop by
 * default — a screen renders a component, that component holds the button —
 * because following it indefinitely turns every shared component's every
 * button into an action on every screen that uses it.
 */
function buildActions(input: {
  screens: readonly ExperienceScreen[];
  screenIdByRoute: ReadonlyMap<string, string>;
  byId: ReadonlyMap<string, CanonicalSystemSubject>;
  outgoing: ReadonlyMap<string, CanonicalSystemRelationship[]>;
  incoming: ReadonlyMap<string, CanonicalSystemRelationship[]>;
  componentDepth: number;
  limitations: Set<string>;
}): ExperienceAction[] {
  const actions: ExperienceAction[] = [];

  for (const screen of input.screens) {
    const reached = renderedSubjects(screen.routeSubjectId, input, input.componentDepth);

    // The route itself can carry navigation — a redirect in a server component
    // is an action of the screen even though no control declares it.
    for (const subjectId of [screen.routeSubjectId, ...reached]) {
      const subject = input.byId.get(subjectId);
      if (!subject) continue;

      const isRoute = subjectId === screen.routeSubjectId;
      const componentKind = stringDetail(subject, 'componentKind');

      for (const relationship of input.outgoing.get(subjectId) ?? []) {
        const kind = actionKindFor(relationship, componentKind, isRoute);
        if (!kind) continue;

        const target = relationship.targetSubjectId
          ? input.byId.get(relationship.targetSubjectId)
          : undefined;

        const limitationCodes = new Set(relationship.limitationCodes);
        if (!relationship.targetSubjectId) {
          limitationCodes.add('ACTION_TARGET_UNRESOLVED');
        }
        if (subject.detail?.conditionalRender === true) {
          // The control is rendered inside a condition, so it is not
          // necessarily on the screen every time it is opened.
          limitationCodes.add('RENDERED_CONDITIONALLY');
        }
        if (!isRoute && componentKind !== 'FORM' && componentKind !== 'CONTROL') {
          limitationCodes.add('ACTION_READ_FROM_A_COMPONENT_NOT_A_CONTROL');
        }

        actions.push({
          id: `exp_action:${screen.routeSubjectId}:${relationship.id}`,
          screenId: screen.id,
          kind,
          // The element or component the interaction was read from. No label
          // is invented from an icon, a class name or a guess at intent.
          humanName: stringDetail(subject, 'controlTag') ?? subject.humanName,
          subjectId: isRoute ? undefined : subject.id,
          relationshipId: relationship.id,
          relationshipType: relationship.relationshipType,
          targetSubjectId: relationship.targetSubjectId,
          unresolvedTargetRef: relationship.unresolvedTargetRef,
          navigationKind: navigationKindOf(relationship),
          asynchronous: Boolean(target && ASYNCHRONOUS_TYPES.has(target.subjectType)),
          origin: relationship.origin,
          confidence: relationship.confidence,
          evidence: relationship.evidence,
          limitationCodes: [...limitationCodes],
        });
      }

      // A control's handler is recorded pointing at the control — the fact
      // layer states a handler binding as "this symbol handles that control",
      // the same shape it uses for a route and its request handler. Read from
      // the control's side it is still one evidenced binding, and dropping it
      // because of which way the arrow was stored would lose every button
      // whose handler was resolved.
      if (!isRoute && (componentKind === 'CONTROL' || componentKind === 'FORM')) {
        for (const relationship of input.incoming.get(subjectId) ?? []) {
          if (navigationKindOf(relationship) !== 'ROUTE_HANDLER') continue;

          const limitationCodes = new Set(relationship.limitationCodes);
          if (subject.detail?.conditionalRender === true) limitationCodes.add('RENDERED_CONDITIONALLY');

          const handler = input.byId.get(relationship.sourceSubjectId);

          actions.push({
            id: `exp_action:${screen.routeSubjectId}:${relationship.id}`,
            screenId: screen.id,
            kind: 'CONTROL',
            humanName: stringDetail(subject, 'controlTag') ?? subject.humanName,
            subjectId: subject.id,
            relationshipId: relationship.id,
            relationshipType: relationship.relationshipType,
            targetSubjectId: relationship.sourceSubjectId,
            navigationKind: 'ROUTE_HANDLER',
            asynchronous: Boolean(handler && ASYNCHRONOUS_TYPES.has(handler.subjectType)),
            origin: relationship.origin,
            confidence: relationship.confidence,
            evidence: relationship.evidence,
            limitationCodes: [...limitationCodes],
          });
        }
      }
    }
  }

  // A control whose handler could not be resolved to anything in the
  // repository leaves no relationship behind at all, so it cannot appear here.
  // The screen showing fewer actions than the page has buttons is a gap in the
  // model, and saying so is the only honest way to show it.
  input.limitations.add('CONTROLS_WITH_UNRESOLVED_HANDLERS_ARE_NOT_LISTED');

  if (actions.length === 0) {
    input.limitations.add('NO_EVIDENCED_USER_ACTIONS_FOUND');
  }

  return actions;
}

/**
 * Whether a relationship out of a rendered subject is a user action.
 *
 * Only bindings a person can trigger. An `IMPORTS` edge is not an action; a
 * `READS` from a server component is the screen loading its own data, not
 * something the user did.
 */
function actionKindFor(
  relationship: CanonicalSystemRelationship,
  componentKind: string | undefined,
  isRoute: boolean,
): ExperienceActionKind | undefined {
  const navigation = navigationKindOf(relationship);

  if (relationship.relationshipType === 'REDIRECTS') return 'REDIRECT';
  if (relationship.relationshipType === 'NAVIGATES') return 'NAVIGATE';
  if (relationship.relationshipType === 'SUBMITS') return 'SUBMIT';
  // Answering a request at an address is not something a person does on a
  // screen, so it is not an action in the experience model.
  if (relationship.relationshipType === 'HANDLES') return undefined;

  // Running a named server-side operation. From a form it is the submit — the
  // person pressed the button and their input went somewhere. From anything
  // else it is a control doing its work, which is a different thing to say.
  if (relationship.relationshipType === 'INVOKES') {
    return componentKind === 'FORM' ? 'SUBMIT' : 'CONTROL';
  }

  if (relationship.relationshipType === 'CALLS') {
    if (navigation === 'FORM_SUBMIT') return 'SUBMIT';
    if (navigation === 'SERVER_ACTION') return componentKind === 'FORM' ? 'SUBMIT' : 'CONTROL';
    // A plain call from a control is the handler doing its work. The same call
    // from a route is the screen fetching its own data, which no user
    // performed and which is not an action.
    return componentKind === 'CONTROL' || componentKind === 'FORM' ? 'CONTROL' : undefined;
  }

  if (relationship.relationshipType === 'TRIGGERS' && !isRoute) {
    return componentKind === 'CONTROL' || componentKind === 'FORM' ? 'CONTROL' : undefined;
  }

  return undefined;
}

function navigationKindOf(
  relationship: CanonicalSystemRelationship,
): ExperienceNavigationKind {
  const value = relationship.detail?.navigationKind;
  switch (value) {
    case 'LINK':
    case 'REDIRECT':
    case 'FORM_SUBMIT':
    case 'SERVER_ACTION':
    case 'ROUTE_HANDLER':
      return value;
    default:
      return 'UNSPECIFIED';
  }
}

/** The subjects a screen renders, followed `depth` hops through RENDERS. */
function renderedSubjects(
  routeSubjectId: string,
  input: {
    byId: ReadonlyMap<string, CanonicalSystemSubject>;
    outgoing: ReadonlyMap<string, CanonicalSystemRelationship[]>;
  },
  depth: number,
): string[] {
  const seen = new Set<string>([routeSubjectId]);
  let frontier = [routeSubjectId];

  for (let step = 0; step < Math.max(0, depth); step += 1) {
    const next: string[] = [];

    for (const id of frontier) {
      for (const relationship of input.outgoing.get(id) ?? []) {
        // Rendering is the only edge followed. An import made a symbol
        // available; it did not put anything on the screen.
        if (relationship.relationshipType !== 'RENDERS') continue;
        const target = relationship.targetSubjectId;
        if (!target || seen.has(target)) continue;
        seen.add(target);
        next.push(target);
      }
    }

    frontier = next;
  }

  seen.delete(routeSubjectId);
  return [...seen];
}

/** Movement between screens, taken from canonical `ROUTES_TO` relationships. */
function buildNavigation(input: {
  screens: readonly ExperienceScreen[];
  screenIdByRoute: ReadonlyMap<string, string>;
  relationships: readonly CanonicalSystemRelationship[];
  byId: ReadonlyMap<string, CanonicalSystemSubject>;
}): ExperienceNavigation[] {
  const navigation: ExperienceNavigation[] = [];

  for (const relationship of input.relationships) {
    if (
      relationship.relationshipType !== 'NAVIGATES' &&
      relationship.relationshipType !== 'REDIRECTS'
    ) {
      continue;
    }

    const fromScreenId = input.screenIdByRoute.get(relationship.sourceSubjectId);
    if (!fromScreenId) continue;

    const target = relationship.targetSubjectId
      ? input.byId.get(relationship.targetSubjectId)
      : undefined;

    const toScreenId = relationship.targetSubjectId
      ? input.screenIdByRoute.get(relationship.targetSubjectId)
      : undefined;

    const limitationCodes = new Set(relationship.limitationCodes);
    if (!relationship.targetSubjectId) limitationCodes.add('NAVIGATION_TARGET_UNRESOLVED');
    if (target && !toScreenId) {
      // Resolved, but to something that is not a screen — an API route, a
      // layout. Kept, and labelled, rather than drawn as a screen transition.
      limitationCodes.add('NAVIGATION_TARGET_IS_NOT_A_SCREEN');
    }

    navigation.push({
      id: `exp_nav:${relationship.id}`,
      relationshipId: relationship.id,
      fromScreenId,
      toScreenId,
      unresolvedTargetRef: relationship.unresolvedTargetRef,
      kind: navigationKindOf(relationship),
      origin: relationship.origin,
      confidence: relationship.confidence,
      inferred: relationship.inferred,
      evidence: relationship.evidence,
      limitationCodes: [...limitationCodes],
    });
  }

  return navigation;
}

function stringDetail(
  subject: CanonicalSystemSubject,
  key: string,
): string | undefined {
  const value = subject.detail?.[key];
  return typeof value === 'string' ? value : undefined;
}

function groupBy<T>(
  items: readonly T[],
  key: (item: T) => string,
): Map<string, T[]> {
  const groups = new Map<string, T[]>();

  for (const item of items) {
    const id = key(item);
    const list = groups.get(id);
    if (list) list.push(item);
    else groups.set(id, [item]);
  }

  return groups;
}
