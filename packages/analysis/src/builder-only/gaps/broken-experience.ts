/**
 * Places where somebody using the application stops being able to continue.
 *
 * The hard part of this file is not finding dead ends. It is not reporting the
 * ones that are supposed to be there. A confirmation page with no outgoing
 * control is the correct design for a confirmation page, and a product that
 * flagged it would train its reader to ignore the section.
 *
 * So a terminal screen is only a finding when the evidence says the path was
 * *supposed* to continue and does not: a control wired to something that is
 * established not to exist, a journey whose next step is a broken transition,
 * a retry that retries nothing, a declared outcome whose screen cannot be
 * reached from where the journey starts. Everything the experience model
 * already recognised as an intentional end — a success state, an external
 * boundary, work that continues asynchronously — is left alone.
 *
 * The cycle detectors are the exception that earns its keep. A redirect loop
 * is never intentional, and a cluster of screens that can only send a person
 * back to each other is a trap whether or not anybody meant it.
 */
import type {
  ExperienceInteractionDto,
  ExperienceModelDto,
  ExperienceScreenDto,
  GapImpactDto,
} from '@procli/contracts';
import type { DataFlowDto } from '@procli/contracts';

import type { GapCandidate } from './types';
import { investigationNote, plural } from './wording';

export interface BrokenExperienceInput {
  readonly experience: ExperienceModelDto;
  readonly dataFlows: readonly DataFlowDto[];
  readonly screensById: ReadonlyMap<string, ExperienceScreenDto>;
}

function screenImpact(screen: ExperienceScreenDto): GapImpactDto {
  return {
    kind: 'ROUTE',
    id: screen.routeSubjectId,
    humanName: screen.humanName,
    routeSubjectId: screen.routeSubjectId,
    routePattern: screen.routePattern,
  };
}

export function detectBrokenExperiences(input: BrokenExperienceInput): GapCandidate[] {
  return [
    ...brokenControls(input),
    ...brokenJourneyTransitions(input),
    ...formsWithNowhereToGo(input),
    ...statesWithNoExit(input),
    ...redirectLoops(input),
    ...navigationTraps(input),
    ...unreachableSuccessScreens(input),
    ...displayedResultsOnBrokenFlows(input),
  ];
}

/**
 * Controls whose destination was followed and found to be absent.
 *
 * `targetKind === 'BROKEN'` is the experience model's own word for it, set
 * upstream from the same canonical evidence the broken-reference analyzer
 * reads. It is read rather than re-derived so the two analyzers cannot
 * disagree about whether a control is broken — they group under the same root
 * cause, which is what makes "this missing action breaks four things" one row.
 */
function brokenControls(input: BrokenExperienceInput): GapCandidate[] {
  const candidates: GapCandidate[] = [];

  for (const interaction of input.experience.interactions) {
    if (interaction.targetKind !== 'BROKEN') continue;

    const screen = input.screensById.get(interaction.screenId);
    if (!screen) continue;

    const target = interaction.unresolvedTarget ?? interaction.targetSubjectId ?? 'its target';
    const isHandler = interaction.kind === 'HANDLER' || interaction.kind === 'SERVER_ACTION';

    candidates.push({
      category: 'BROKEN_EXPERIENCE',
      subcategory: isHandler ? 'CONTROL_HANDLER_UNRESOLVABLE' : 'ACTION_WITH_BROKEN_TARGET',
      proposedClassification: 'CONFIRMED_DEFECT',
      derivation: 'BROKEN',
      confidence: 1,
      primarySubject: {
        subjectId: interaction.subjectId,
        relationshipId: interaction.relationshipId,
        kind: interaction.kind,
        humanName: interaction.label,
        unresolvedTarget: interaction.unresolvedTarget,
      },
      relatedSubjects: [],
      impacts: [
        screenImpact(screen),
        ...(interaction.nodeId
          ? [
              {
                kind: 'PAGE_ELEMENT' as const,
                id: interaction.nodeId,
                humanName: interaction.label,
                routeSubjectId: screen.routeSubjectId,
                routePattern: screen.routePattern,
              },
            ]
          : []),
      ],
      evidence: interaction.evidence,
      title: `“${interaction.label}” on ${screen.humanName} leads nowhere`,
      explanation:
        `The control labelled “${interaction.label}” is wired to “${target}”, and nothing in this commit provides it. ` +
        'The reference was followed; it is not a case of Procli being unable to read the destination.',
      // The label is what a person reads on the screen, so it stays. The
      // target is a literal out of the source, so it goes.
      plainTitle: `“${interaction.label}” on ${screen.humanName} leads nowhere`,
      plainExplanation:
        `The control labelled “${interaction.label}” is wired to something that is not in this commit. ` +
        'The reference was followed; it is not a case of Procli being unable to read the destination. ' +
        'What it names is not shown to this reader.',
      technicalExplanation:
        `Interaction \`${interaction.id}\` on \`${screen.routeSubjectId}\` has a broken target (${target}).`,
      impactExplanation: `Anyone who uses this control on ${screen.humanName} gets nothing, or an error.`,
      limitationCodes: [...interaction.limitationCodes],
      requiredCoverage: ['ROUTES', 'ACTIONS'],
      causeFamily: 'MISSING_TARGET',
      // The same cause key the broken-reference analyzer builds, so a missing
      // action reported from both sides is one row rather than two.
      causeSubjectKey: interaction.targetSubjectId ?? `?${target}`,
      identityKeys: [interaction.id, screen.routeSubjectId],
      recommendation: investigationNote(`“${interaction.label}” on ${screen.humanName}`),
    });
  }

  return candidates;
}

/** Journeys whose next step is a transition that was followed and ends nowhere. */
function brokenJourneyTransitions(input: BrokenExperienceInput): GapCandidate[] {
  const candidates: GapCandidate[] = [];

  const statesById = new Map(input.experience.states.map((state) => [state.id, state]));

  for (const transition of input.experience.transitions) {
    if (transition.derivation !== 'BROKEN') continue;

    const fromState = statesById.get(transition.fromStateId);
    const screen = fromState ? input.screensById.get(fromState.screenId) : undefined;
    if (!screen) continue;

    const target = transition.unresolvedTarget ?? 'the next screen';

    candidates.push({
      category: 'BROKEN_EXPERIENCE',
      subcategory: 'JOURNEY_ENDS_AT_BROKEN_TRANSITION',
      proposedClassification: 'CONFIRMED_DEFECT',
      derivation: 'BROKEN',
      confidence: 1,
      primarySubject: {
        subjectId: screen.routeSubjectId,
        kind: 'TRANSITION',
        humanName: `${screen.humanName} → ${target}`,
        unresolvedTarget: transition.unresolvedTarget,
      },
      relatedSubjects: [],
      impacts: [
        screenImpact(screen),
        {
          kind: 'JOURNEY',
          id: transition.id,
          humanName: `Journey through ${screen.humanName}`,
          routeSubjectId: screen.routeSubjectId,
          routePattern: screen.routePattern,
        },
      ],
      evidence: transition.evidence,
      title: `A journey through ${screen.humanName} stops at a step that is not there`,
      explanation:
        `From ${screen.humanName} the source moves a person on to “${target}”, and that destination does not exist in this commit. ` +
        'The journey cannot continue past this point.',
      plainTitle: `A journey through ${screen.humanName} stops at a step that is not there`,
      plainExplanation:
        `From ${screen.humanName} the source moves a person on to somewhere that does not exist in this commit. ` +
        'The journey cannot continue past this point. Where it was sending them is not shown to this reader.',
      technicalExplanation: `Transition \`${transition.id}\` from \`${transition.fromStateId}\` is broken.`,
      impactExplanation: 'Somebody part-way through this journey cannot finish it.',
      limitationCodes: [...transition.limitationCodes],
      requiredCoverage: ['ROUTES', 'ACTIONS', 'JOURNEYS'],
      causeFamily: 'MISSING_TARGET',
      causeSubjectKey: `?${target}`,
      identityKeys: [transition.id],
      recommendation: investigationNote(`the step after ${screen.humanName}`),
    });
  }

  return candidates;
}

/**
 * Forms with nothing to submit to.
 *
 * Only where page reconstruction found the form *and* no submit interaction
 * was bound to it at all. A form whose action is computed produces a submit
 * interaction with an unknown target, which is a different finding and a much
 * weaker one — this is the case where the source binds nothing.
 */
function formsWithNowhereToGo(input: BrokenExperienceInput): GapCandidate[] {
  const candidates: GapCandidate[] = [];

  const submitsByScreen = new Map<string, ExperienceInteractionDto[]>();
  for (const interaction of input.experience.interactions) {
    if (interaction.kind !== 'SUBMIT' && interaction.kind !== 'SERVER_ACTION') continue;
    const existing = submitsByScreen.get(interaction.screenId);
    if (existing) existing.push(interaction);
    else submitsByScreen.set(interaction.screenId, [interaction]);
  }

  // A form is evidenced by a flow that starts at one. Read from the traced
  // flows rather than re-walking page nodes, so "there is a form here" has one
  // source of truth across the product.
  const formRoutes = new Set(
    input.dataFlows
      .filter((flow) => flow.startKind === 'FORM' && flow.startRouteSubjectId !== undefined)
      .map((flow) => flow.startRouteSubjectId as string),
  );

  for (const screen of input.experience.screens) {
    if (!formRoutes.has(screen.routeSubjectId)) continue;

    const submits = submitsByScreen.get(screen.id) ?? [];
    const withSomewhereToGo = submits.filter(
      (interaction) =>
        interaction.targetKind !== 'BROKEN' &&
        (interaction.targetScreenId !== undefined ||
          interaction.targetSubjectId !== undefined ||
          interaction.candidateScreenIds.length > 0 ||
          interaction.unresolvedTarget !== undefined),
    );

    if (withSomewhereToGo.length > 0) continue;

    candidates.push({
      category: 'BROKEN_EXPERIENCE',
      subcategory: 'FORM_WITHOUT_SUBMISSION_PATH',
      // Not confirmed. A form may be submitted by a handler the analysis could
      // not read, and claiming a defect here would accuse the application of
      // something Procli's own limits could produce.
      proposedClassification: 'PROBABLE_CONCERN',
      derivation: 'INFERRED',
      confidence: 0.5,
      primarySubject: {
        subjectId: screen.routeSubjectId,
        kind: 'FORM',
        humanName: `The form on ${screen.humanName}`,
      },
      relatedSubjects: [],
      impacts: [screenImpact(screen)],
      evidence: screen.evidence,
      title: `The form on ${screen.humanName} has no evidenced place to send what is typed into it`,
      explanation:
        `A form was reconstructed on ${screen.humanName}, and no control on the page was found bound to anything that would receive it. ` +
        'It may be submitted by code this analysis could not follow.',
      technicalExplanation: `No SUBMIT or SERVER_ACTION interaction is bound on \`${screen.routeSubjectId}\`.`,
      impactExplanation:
        'If nothing receives this form, whatever a person types into it goes nowhere when they press the button.',
      limitationCodes: [],
      requiredCoverage: ['ROUTES', 'ACTIONS', 'PAGE_STRUCTURE'],
      causeFamily: 'FORM_WITHOUT_TARGET',
      causeSubjectKey: screen.routeSubjectId,
      identityKeys: [screen.routeSubjectId],
      recommendation: investigationNote(`the form on ${screen.humanName}`),
    });
  }

  return candidates;
}

/**
 * States a person can be put into and not led out of.
 *
 * The exclusions are the whole detector. A success state, a screen the
 * experience model already recorded as an intentional end, and a screen whose
 * work continues asynchronously are all left alone. What is left is a state
 * that is not an ending and has no way out — most often an error state whose
 * retry was never wired.
 */
function statesWithNoExit(input: BrokenExperienceInput): GapCandidate[] {
  const intentionalEnds = new Set(
    input.experience.terminals
      .filter(
        (terminal) =>
          terminal.reason === 'SUCCESS_STATE' ||
          terminal.reason === 'EXTERNAL_BOUNDARY' ||
          terminal.reason === 'ASYNCHRONOUS_BOUNDARY',
      )
      .map((terminal) => `${terminal.screenId}::${terminal.stateId ?? ''}`),
  );

  const interactionsByState = new Set(
    input.experience.interactions.flatMap((interaction) =>
      interaction.requiredStateId ? [interaction.requiredStateId] : [],
    ),
  );
  const transitionsFrom = new Set(
    input.experience.transitions.map((transition) => transition.fromStateId),
  );

  const candidates: GapCandidate[] = [];

  for (const state of input.experience.states) {
    // A state nothing can be done in is only a problem when it is a state a
    // person can be *stuck* in. `DEFAULT` and `POPULATED` are the screen as it
    // normally is, and their exits are the screen's own controls rather than
    // the state's.
    const stuckKinds = ['ERROR', 'VALIDATION_ERROR', 'PERMISSION_DENIED', 'UNAUTHENTICATED', 'NOT_FOUND'];
    if (!stuckKinds.includes(state.kind)) continue;

    if (intentionalEnds.has(`${state.screenId}::${state.id}`)) continue;
    if (interactionsByState.has(state.id) || transitionsFrom.has(state.id)) continue;
    if (state.interactionIds.length > 0) continue;

    const screen = input.screensById.get(state.screenId);
    if (!screen) continue;

    candidates.push({
      category: 'BROKEN_EXPERIENCE',
      subcategory: 'STATE_WITHOUT_EXIT',
      proposedClassification: 'PROBABLE_CONCERN',
      derivation: 'INFERRED',
      confidence: 0.5,
      primarySubject: {
        subjectId: screen.routeSubjectId,
        kind: state.kind,
        humanName: `${screen.humanName} — ${state.humanName}`,
      },
      relatedSubjects: [],
      impacts: [screenImpact(screen)],
      evidence: state.evidence,
      title: `${screen.humanName} can end up in “${state.humanName}” with nothing to do next`,
      explanation:
        `When ${screen.humanName} is in the “${state.humanName}” state, no control was found that a person could use from there. ` +
        'Nothing establishes how somebody gets out of it.',
      technicalExplanation: `State \`${state.id}\` has no interactions and no outgoing transitions.`,
      impactExplanation:
        'Somebody who reaches this state may have no way forward other than to leave the application.',
      limitationCodes: [...state.limitationCodes],
      requiredCoverage: ['STATES', 'ACTIONS'],
      causeFamily: 'STATE_WITHOUT_EXIT',
      causeSubjectKey: state.id,
      identityKeys: [state.id],
      recommendation: investigationNote(`the “${state.humanName}” state on ${screen.humanName}`),
    });
  }

  return candidates;
}

/**
 * Redirects that come back to where they started.
 *
 * Only over redirects, not over links. A person clicking between two pages in
 * a loop is browsing; a redirect chain that returns to its own start is a
 * loop the browser follows without anybody choosing to, and it ends in an
 * error page rather than anywhere.
 */
function redirectLoops(input: BrokenExperienceInput): GapCandidate[] {
  // A screen with more than one redirect is a screen whose redirect is
  // conditional, and following one arm as though it were unconditional would
  // invent a loop. Counted rather than toggled: deleting on the second and
  // re-adding on the third put a conditional arm back in the graph, which is
  // how a `CONFIRMED_DEFECT` redirect loop could be built out of an arm the
  // application may never take.
  const targets = new Map<string, string[]>();

  for (const interaction of input.experience.interactions) {
    if (interaction.kind !== 'REDIRECT') continue;
    if (!interaction.targetScreenId) continue;

    const existing = targets.get(interaction.screenId);
    if (existing) existing.push(interaction.targetScreenId);
    else targets.set(interaction.screenId, [interaction.targetScreenId]);
  }

  const edges = new Map<string, string>();
  for (const [screenId, destinations] of targets) {
    const distinct = [...new Set(destinations)];
    if (distinct.length !== 1) continue;
    edges.set(screenId, distinct[0] as string);
  }

  const candidates: GapCandidate[] = [];
  const reported = new Set<string>();

  for (const start of edges.keys()) {
    const path: string[] = [];
    let current: string | undefined = start;

    while (current !== undefined && !path.includes(current)) {
      path.push(current);
      current = edges.get(current);
    }

    if (current === undefined) continue;

    const cycle = path.slice(path.indexOf(current));
    const key = [...cycle].sort().join('|');
    if (reported.has(key)) continue;
    reported.add(key);

    const screens = cycle
      .map((screenId) => input.screensById.get(screenId))
      .filter((screen): screen is ExperienceScreenDto => screen !== undefined);

    if (screens.length === 0) continue;

    const primary = screens[0] as ExperienceScreenDto;

    candidates.push({
      category: 'BROKEN_EXPERIENCE',
      subcategory: 'REDIRECT_LOOP',
      proposedClassification: 'CONFIRMED_DEFECT',
      derivation: 'PROVEN',
      confidence: 1,
      primarySubject: {
        subjectId: primary.routeSubjectId,
        kind: 'REDIRECT',
        humanName: screens.map((screen) => screen.humanName).join(' → '),
      },
      relatedSubjects: screens.slice(1).map((screen) => ({
        subjectId: screen.routeSubjectId,
        kind: 'ROUTE',
        humanName: screen.humanName,
      })),
      impacts: screens.map(screenImpact),
      evidence: screens.flatMap((screen) => screen.evidence),
      title: `${plural(screens.length, 'page')} redirect to each other in a circle`,
      explanation:
        `${screens.map((screen) => screen.humanName).join(' sends the visitor to ')} sends the visitor back to ${primary.humanName}. ` +
        'A browser following this never arrives anywhere.',
      technicalExplanation: `Unconditional redirect cycle: ${cycle.join(' → ')} → ${cycle[0] ?? ''}.`,
      impactExplanation:
        'Anyone who reaches any of these addresses is bounced between them until the browser gives up.',
      limitationCodes: [],
      requiredCoverage: ['ROUTES', 'ACTIONS'],
      causeFamily: 'REDIRECT_LOOP',
      causeSubjectKey: key,
      identityKeys: cycle,
      recommendation: investigationNote(`the redirects on ${primary.humanName}`),
    });
  }

  return candidates;
}

/**
 * Clusters of screens that can only lead back to each other.
 *
 * A trap rather than a dead end, and the difference is a real cycle. Home
 * linking to Checkout, where Checkout's only control is broken, is a closed
 * set of two screens — and it is not a trap, it is a broken control, which is
 * already reported above. Reporting it here as well would file the same
 * problem twice under two different names, and the second one would read as a
 * structural fault in the navigation rather than as the missing action it is.
 *
 * So a trap is a **non-trivial strongly connected component with no way out**:
 * a group of screens each of which can reach every other, and from which no
 * control leads anywhere else. That is somewhere a person circles rather than
 * somewhere they stop.
 *
 * Found with one linear pass rather than a search from every screen. The
 * search-from-every-screen version is what this started as, and on a
 * two-thousand-screen application it did not finish: proving a cluster
 * circles by walking outwards from each of its members is cubic in the size
 * of the component, and a navigation graph is exactly the shape that makes
 * that bite. Tarjan's algorithm answers the same question in one traversal.
 */
function navigationTraps(input: BrokenExperienceInput): GapCandidate[] {
  const forward = new Map<string, Set<string>>();

  for (const interaction of input.experience.interactions) {
    if (!interaction.targetScreenId) continue;
    const existing = forward.get(interaction.screenId);
    if (existing) existing.add(interaction.targetScreenId);
    else forward.set(interaction.screenId, new Set([interaction.targetScreenId]));
  }

  const screens = input.experience.screens;
  if (screens.length < 3) return [];

  const components = stronglyConnectedComponents(
    screens.map((screen) => screen.id),
    forward,
  );

  const candidates: GapCandidate[] = [];

  for (const component of components) {
    // A single screen with no self-loop is not a cycle. A screen with nowhere
    // to go is a terminal, handled elsewhere.
    const trivial =
      component.length === 1 && !(forward.get(component[0] as string)?.has(component[0] as string) ?? false);
    if (trivial) continue;

    // The whole application circling is not a trap, it is an application where
    // everything links to everything.
    if (component.length === screens.length) continue;

    const members = new Set(component);
    const leaves = component.some((id) =>
      [...(forward.get(id) ?? [])].some((next) => !members.has(next)),
    );
    if (leaves) continue;

    const screenList = component
      .map((id) => input.screensById.get(id))
      .filter((entry): entry is ExperienceScreenDto => entry !== undefined);

    const primary = screenList[0];
    if (!primary) continue;

    candidates.push({
      category: 'BROKEN_EXPERIENCE',
      subcategory: 'NAVIGATION_CYCLE_BLOCKS_DESTINATION',
      proposedClassification: 'PROBABLE_CONCERN',
      derivation: 'INFERRED',
      confidence: 0.4,
      primarySubject: {
        subjectId: primary.routeSubjectId,
        kind: 'ROUTE',
        humanName: primary.humanName,
      },
      relatedSubjects: screenList
        .filter((member) => member.id !== primary.id)
        .map((member) => ({
          subjectId: member.routeSubjectId,
          kind: 'ROUTE',
          humanName: member.humanName,
        })),
      impacts: screenList.map(screenImpact),
      evidence: primary.evidence,
      title: `From ${primary.humanName} the only evidenced destinations lead back to the same ${plural(screenList.length, 'page')}`,
      explanation:
        `Every control found on these pages leads to another page in the same group, and each of them can be reached from every other. ` +
        `No evidenced path leaves the group, while ${plural(screens.length - screenList.length, 'other page')} in this application exist outside it.`,
      technicalExplanation: `Closed strongly connected component: ${[...component].sort().join(', ')}.`,
      impactExplanation:
        'Someone who arrives here may be unable to reach the rest of the application by using it.',
      limitationCodes: ['NAVIGATION_READ_FROM_EVIDENCED_CONTROLS_ONLY'],
      requiredCoverage: ['ROUTES', 'ACTIONS', 'JOURNEYS'],
      causeFamily: 'NAVIGATION_TRAP',
      causeSubjectKey: [...component].sort().join('|'),
      identityKeys: [...component].sort(),
      recommendation: investigationNote(`the controls on ${primary.humanName}`),
    });
  }

  return candidates;
}

/**
 * Tarjan's strongly connected components, iteratively.
 *
 * Iterative rather than recursive because a navigation graph is routinely a
 * long chain — a two-thousand-screen application produces a two-thousand-deep
 * traversal, and the recursive form overflows the stack on exactly the input
 * this function exists to handle.
 */
function stronglyConnectedComponents(
  nodes: readonly string[],
  forward: ReadonlyMap<string, ReadonlySet<string>>,
): string[][] {
  const index = new Map<string, number>();
  const low = new Map<string, number>();
  const onStack = new Set<string>();
  const stack: string[] = [];
  const components: string[][] = [];
  let counter = 0;

  for (const root of nodes) {
    if (index.has(root)) continue;

    // Each frame carries its own iterator position, which is what the
    // recursive form keeps on the call stack.
    const work: { node: string; edges: string[]; position: number }[] = [
      { node: root, edges: [...(forward.get(root) ?? [])], position: 0 },
    ];

    index.set(root, counter);
    low.set(root, counter);
    counter += 1;
    stack.push(root);
    onStack.add(root);

    while (work.length > 0) {
      const frame = work[work.length - 1] as { node: string; edges: string[]; position: number };

      if (frame.position < frame.edges.length) {
        const next = frame.edges[frame.position] as string;
        frame.position += 1;

        if (!index.has(next)) {
          index.set(next, counter);
          low.set(next, counter);
          counter += 1;
          stack.push(next);
          onStack.add(next);
          work.push({ node: next, edges: [...(forward.get(next) ?? [])], position: 0 });
        } else if (onStack.has(next)) {
          low.set(frame.node, Math.min(low.get(frame.node) ?? 0, index.get(next) ?? 0));
        }

        continue;
      }

      work.pop();

      const parent = work[work.length - 1];
      if (parent) {
        low.set(parent.node, Math.min(low.get(parent.node) ?? 0, low.get(frame.node) ?? 0));
      }

      if (low.get(frame.node) === index.get(frame.node)) {
        const component: string[] = [];
        let member: string | undefined;

        do {
          member = stack.pop();
          if (member === undefined) break;
          onStack.delete(member);
          component.push(member);
        } while (member !== frame.node);

        components.push(component);
      }
    }
  }

  return components;
}

/**
 * Journeys that declare an outcome whose screen cannot be reached from their
 * own first step.
 *
 * A declaration is a statement of intent; this checks it against the source
 * the one way that is checkable. Only journeys whose first and last steps both
 * resolved to screens are examined — a journey Procli could not resolve is not
 * evidence of anything, and reporting it would turn an analysis gap into a
 * broken promise.
 */
function unreachableSuccessScreens(input: BrokenExperienceInput): GapCandidate[] {
  const forward = new Map<string, Set<string>>();
  for (const interaction of input.experience.interactions) {
    if (!interaction.targetScreenId) continue;
    const existing = forward.get(interaction.screenId);
    if (existing) existing.add(interaction.targetScreenId);
    else forward.set(interaction.screenId, new Set([interaction.targetScreenId]));
  }
  for (const transition of input.experience.transitions) {
    if (!transition.toScreenId) continue;
    const fromScreen = input.experience.states.find(
      (state) => state.id === transition.fromStateId,
    )?.screenId;
    if (!fromScreen) continue;
    const existing = forward.get(fromScreen);
    if (existing) existing.add(transition.toScreenId);
    else forward.set(fromScreen, new Set([transition.toScreenId]));
  }

  const candidates: GapCandidate[] = [];

  for (const journey of input.experience.declaredJourneys) {
    const steps = [...journey.steps].sort((left, right) => left.order - right.order);
    const first = steps.find((step) => step.screenId !== undefined);
    const last = [...steps].reverse().find((step) => step.screenId !== undefined);

    if (!first?.screenId || !last?.screenId || first.screenId === last.screenId) continue;

    const reachable = new Set<string>();
    const queue = [first.screenId];
    while (queue.length > 0) {
      const current = queue.shift() as string;
      if (reachable.has(current)) continue;
      reachable.add(current);
      for (const next of forward.get(current) ?? []) queue.push(next);
    }

    if (reachable.has(last.screenId)) continue;

    const endScreen = input.screensById.get(last.screenId);
    const startScreen = input.screensById.get(first.screenId);
    if (!endScreen || !startScreen) continue;

    candidates.push({
      category: 'BROKEN_EXPERIENCE',
      subcategory: 'SUCCESS_SCREEN_UNREACHABLE',
      proposedClassification: 'PROBABLE_CONCERN',
      derivation: 'INFERRED',
      confidence: 0.5,
      primarySubject: {
        subjectId: endScreen.routeSubjectId,
        kind: 'JOURNEY',
        humanName: journey.humanName,
      },
      relatedSubjects: [
        { subjectId: startScreen.routeSubjectId, kind: 'ROUTE', humanName: startScreen.humanName },
      ],
      impacts: [
        screenImpact(startScreen),
        screenImpact(endScreen),
        {
          kind: 'JOURNEY',
          id: journey.id,
          humanName: journey.humanName,
          routeSubjectId: endScreen.routeSubjectId,
        },
      ],
      evidence: journey.evidence,
      title: `“${journey.humanName}” is written down as ending at ${endScreen.humanName}, and no evidenced path gets there`,
      explanation:
        `The written journey starts at ${startScreen.humanName} and ends at ${endScreen.humanName}. ` +
        `Following the controls and redirects the source actually contains, ${endScreen.humanName} is not reachable from ${startScreen.humanName}.`,
      technicalExplanation:
        `Declared journey \`${journey.id}\`: no resolved path from \`${startScreen.routeSubjectId}\` to \`${endScreen.routeSubjectId}\`.`,
      impactExplanation: `${journey.outcome ?? 'The outcome this journey promises'} may not be reachable by following the application.`,
      limitationCodes: [...journey.limitationCodes],
      requiredCoverage: ['ROUTES', 'ACTIONS', 'JOURNEYS'],
      causeFamily: 'DECLARED_OUTCOME_UNREACHABLE',
      causeSubjectKey: journey.id,
      identityKeys: [journey.id],
      recommendation: investigationNote(`the steps between ${startScreen.humanName} and ${endScreen.humanName}`),
    });
  }

  return candidates;
}

/**
 * Pages that show a result whose data never arrives.
 *
 * A flow that ends in something rendered, with a step in the middle the walk
 * established as broken. Distinct from a flow that merely could not be
 * followed: an unresolved step means Procli stopped, a broken one means the
 * source reaches for something absent.
 */
function displayedResultsOnBrokenFlows(input: BrokenExperienceInput): GapCandidate[] {
  const candidates: GapCandidate[] = [];

  for (const flow of input.dataFlows) {
    const rendersSomething = flow.terminals.some(
      (terminal) => terminal.kind === 'USER_VISIBLE_OUTPUT' || terminal.kind === 'REDIRECT',
    );
    if (!rendersSomething) continue;

    const brokenStep = flow.steps.find((step) => step.derivation === 'BROKEN');
    if (!brokenStep) continue;

    const routeSubjectId = flow.startRouteSubjectId ?? brokenStep.routeSubjectId;
    const screen = [...input.screensById.values()].find(
      (entry) => entry.routeSubjectId === routeSubjectId,
    );

    candidates.push({
      category: 'BROKEN_EXPERIENCE',
      subcategory: 'DISPLAYED_RESULT_WITH_BROKEN_FLOW',
      proposedClassification: 'PROBABLE_CONCERN',
      derivation: 'BROKEN',
      confidence: 0.6,
      primarySubject: {
        subjectId: brokenStep.subjectId,
        kind: brokenStep.operation,
        humanName: brokenStep.plainLabel,
      },
      relatedSubjects: [],
      impacts: [
        ...(screen ? [screenImpact(screen)] : []),
        { kind: 'DATA_FLOW' as const, id: flow.flowId, humanName: flow.name, routeSubjectId },
      ],
      evidence: brokenStep.evidence,
      title: `${screen?.humanName ?? flow.name} shows a result whose data stops part-way`,
      explanation:
        `The information this page displays passes through a step that reaches for something not present in this commit. ` +
        'What is shown here cannot be produced the way the source describes.',
      technicalExplanation: `Flow \`${flow.flowId}\` step \`${brokenStep.id}\` is broken and the flow ends in rendered output.`,
      impactExplanation: 'The part of the page that depends on this data will not show what it is meant to.',
      limitationCodes: [...brokenStep.limitationCodes],
      requiredCoverage: ['DATA_FLOW', 'PAGE_STRUCTURE'],
      causeFamily: 'MISSING_TARGET',
      causeSubjectKey: brokenStep.unresolvedTarget ? `?${brokenStep.unresolvedTarget}` : (brokenStep.subjectId ?? brokenStep.id),
      identityKeys: [flow.flowId, brokenStep.id],
      recommendation: investigationNote(`the step “${brokenStep.plainLabel}” in ${flow.name}`),
    });
  }

  return candidates;
}
