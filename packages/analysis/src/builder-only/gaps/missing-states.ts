/**
 * Outcomes the back end can produce that the front end has nowhere to put.
 *
 * Every finding here is a **probable concern**, without exception, and that is
 * a deliberate refusal rather than caution about the implementation. A missing
 * error state is only a defect if somebody decided the application should show
 * one, and nothing in a repository says that. An application may handle errors
 * in a layout, in a framework boundary, in a toast raised from a hook this
 * analysis did not read, or by deciding the case cannot happen.
 *
 * So there is no rule here of the form "every page must have a loading state".
 * Each detector needs a *specific* evidenced outcome on one side and a
 * specific absence on the other, tied to the same screen: a validation step in
 * the flow this page submits to, and no state on this page that could show a
 * rejection. That is a question worth asking. "This page has no spinner" is
 * not.
 */
import type {
  DataFlowDto,
  ExperienceModelDto,
  ExperienceScreenDto,
  ExperienceScreenStateDto,
  GapImpactDto,
  GapSubcategory,
  KnowledgeDomainCoverage,
  StaticPageModel,
} from '@procli/contracts';

import type { GapCandidate } from './types';
import { investigationNote } from './wording';

export interface MissingStateInput {
  readonly experience: ExperienceModelDto;
  readonly dataFlows: readonly DataFlowDto[];
  readonly pages: readonly { readonly routeSubjectId: string; readonly model: StaticPageModel }[];
  readonly coverage: readonly KnowledgeDomainCoverage[];
}

/** State kinds that can show something has gone wrong. */
const FAILURE_STATES: ReadonlySet<ExperienceScreenStateDto['kind']> = new Set([
  'ERROR',
  'VALIDATION_ERROR',
  'PERMISSION_DENIED',
  'UNAUTHENTICATED',
  'NOT_FOUND',
]);

/** State kinds that can show something is in progress. */
const PENDING_STATES: ReadonlySet<ExperienceScreenStateDto['kind']> = new Set([
  'LOADING',
  'PENDING',
  'DISABLED',
]);

function impactOf(screen: ExperienceScreenDto): GapImpactDto {
  return {
    kind: 'ROUTE',
    id: screen.routeSubjectId,
    humanName: screen.humanName,
    routeSubjectId: screen.routeSubjectId,
    routePattern: screen.routePattern,
  };
}

export function detectMissingStates(input: MissingStateInput): GapCandidate[] {
  // States are the whole subject of this file. Without them the only honest
  // output is nothing at all — a screen with no recorded states and a screen
  // whose states could not be read are the same thing here, and reporting
  // either as "no error state" would be reading a gap in the analysis as a gap
  // in the application.
  const stateCoverage = input.coverage.find((entry) => entry.domain === 'STATES')?.state;
  if (stateCoverage === undefined || stateCoverage === 'UNAVAILABLE') return [];

  const statesByScreen = new Map<string, ExperienceScreenStateDto[]>();
  for (const state of input.experience.states) {
    const existing = statesByScreen.get(state.screenId);
    if (existing) existing.push(state);
    else statesByScreen.set(state.screenId, [state]);
  }

  const screensByRoute = new Map(
    input.experience.screens.map((screen) => [screen.routeSubjectId, screen]),
  );

  const candidates: GapCandidate[] = [];

  for (const flow of input.dataFlows) {
    const routeSubjectId = flow.startRouteSubjectId;
    if (!routeSubjectId) continue;

    const screen = screensByRoute.get(routeSubjectId);
    if (!screen) continue;

    const states = statesByScreen.get(screen.id) ?? [];
    const hasFailureState = states.some((state) => FAILURE_STATES.has(state.kind));
    const hasPendingState = states.some((state) => PENDING_STATES.has(state.kind));

    const rejects = flow.steps.some((step) => step.operation === 'VALIDATION');
    const errorsOut = flow.terminals.some((terminal) => terminal.kind === 'ERROR_OUTPUT');
    const continuesAsync = flow.steps.some((step) => step.asynchronous);

    if (errorsOut && !hasFailureState) {
      candidates.push(
        stateCandidate({
          subcategory: 'ERROR_RESPONSE_WITHOUT_PRESENTATION',
          screen,
          flow,
          impacts: [impactOf(screen), flowImpact(flow)],
          title: `${screen.humanName} submits to something that can fail, and no state on the page shows a failure`,
          explanation:
            `The work started from ${screen.humanName} has an evidenced failure outcome. No branch of this page was found that draws anything when that happens. ` +
            'The failure may be handled somewhere this analysis did not read — a layout, a framework error boundary, or code loaded at run time.',
          technicalExplanation: `Flow \`${flow.flowId}\` has an ERROR_OUTPUT terminal; screen \`${screen.id}\` has no failure state.`,
          impactExplanation:
            'If this is not handled elsewhere, somebody whose action fails is shown nothing about it.',
        }),
      );
    }

    if (rejects && !states.some((state) => state.kind === 'VALIDATION_ERROR')) {
      candidates.push(
        stateCandidate({
          subcategory: 'VALIDATION_REJECTION_WITHOUT_MESSAGE',
          screen,
          flow,
          impacts: [impactOf(screen), flowImpact(flow)],
          title: `What ${screen.humanName} sends is checked, and no state on the page shows a rejection`,
          explanation:
            `The values submitted from ${screen.humanName} pass through a check that can reject them, and no branch of this page was found that draws a message when it does.`,
          technicalExplanation: `Flow \`${flow.flowId}\` has a VALIDATION step; screen \`${screen.id}\` has no VALIDATION_ERROR state.`,
          impactExplanation:
            'Somebody whose entry is refused may see nothing change, and try again the same way.',
        }),
      );
    }

    if (continuesAsync && !hasPendingState && flow.startKind === 'FORM') {
      candidates.push(
        stateCandidate({
          subcategory: 'ASYNC_SUBMISSION_WITHOUT_PENDING_STATE',
          screen,
          flow,
          impacts: [impactOf(screen), flowImpact(flow)],
          title: `The form on ${screen.humanName} starts work that continues after it is submitted, with no in-progress state`,
          explanation:
            `Submitting this form starts work that carries on after the request returns, and no branch of this page was found that shows anything while it is happening.`,
          technicalExplanation: `Flow \`${flow.flowId}\` has asynchronous steps; screen \`${screen.id}\` has no pending state.`,
          impactExplanation:
            'Somebody may press the button twice because nothing told them the first press worked.',
        }),
      );
    }
  }

  candidates.push(...emptyBranchesWithoutContent(input, screensByRoute));
  candidates.push(...retriesWithoutTarget(input));
  candidates.push(...accessWithoutState(input, statesByScreen));

  return candidates;
}

function flowImpact(flow: DataFlowDto): GapImpactDto {
  return {
    kind: 'DATA_FLOW',
    id: flow.flowId,
    humanName: flow.name,
    routeSubjectId: flow.startRouteSubjectId,
  };
}

function stateCandidate(input: {
  readonly subcategory: GapSubcategory;
  readonly screen: ExperienceScreenDto;
  readonly flow?: DataFlowDto;
  /**
   * What tells two findings of one kind on one screen apart.
   *
   * A page with two empty branches has two of them, and an identity built from
   * the route alone collapsed the pair into one row — so the second branch was
   * never reported and nobody could tell.
   */
  readonly discriminator?: string;
  readonly impacts: readonly GapImpactDto[];
  readonly title: string;
  readonly explanation: string;
  readonly technicalExplanation: string;
  readonly impactExplanation: string;
}): GapCandidate {
  return {
    category: 'MISSING_STATE',
    subcategory: input.subcategory,
    // Never stronger. An application is allowed to decide a state is
    // unnecessary, and Procli has no way to know that it did not.
    proposedClassification: 'PROBABLE_CONCERN',
    derivation: 'INFERRED',
    confidence: 0.45,
    primarySubject: {
      subjectId: input.screen.routeSubjectId,
      kind: 'SCREEN',
      humanName: input.screen.humanName,
    },
    relatedSubjects: [],
    impacts: [...input.impacts],
    evidence: input.screen.evidence,
    title: input.title,
    explanation: input.explanation,
    technicalExplanation: input.technicalExplanation,
    impactExplanation: input.impactExplanation,
    limitationCodes: ['STATES_READ_FROM_RECONSTRUCTED_PAGES_ONLY'],
    requiredCoverage: ['STATES', 'PAGE_STRUCTURE', 'DATA_FLOW'],
    causeFamily: 'MISSING_STATE',
    causeSubjectKey: `${input.screen.routeSubjectId}::${input.subcategory}`,
    identityKeys: [
      input.screen.routeSubjectId,
      input.discriminator ?? input.flow?.flowId ?? '',
    ],
    recommendation: investigationNote(`the states of ${input.screen.humanName}`),
  };
}

/**
 * A branch that draws nothing.
 *
 * Read from the reconstructed page rather than from the experience model: the
 * page is where a branch's nodes live, and a branch the extractor proved
 * exists with no nodes inside it is an empty region a person can be shown. An
 * intentional blank is possible, which is why this is a concern rather than a
 * defect.
 */
function emptyBranchesWithoutContent(
  input: MissingStateInput,
  screensByRoute: ReadonlyMap<string, ExperienceScreenDto>,
): GapCandidate[] {
  const candidates: GapCandidate[] = [];

  for (const page of input.pages) {
    const screen = screensByRoute.get(page.routeSubjectId);
    if (!screen) continue;

    for (const state of page.model.states) {
      if (state.kind !== 'EMPTY') continue;
      if (state.nodeIds.length > 0) continue;

      candidates.push(
        stateCandidate({
          subcategory: 'EMPTY_BRANCH_WITHOUT_CONTENT',
          screen,
          discriminator: state.id,
          impacts: [impactOf(screen)],
          title: `${screen.humanName} has an “${state.label}” branch that draws nothing`,
          explanation:
            `The source proves this page has a branch for when there is nothing to show, and no element was found inside it. ` +
            'A person who reaches this state sees an empty region.',
          technicalExplanation: `Page state \`${state.id}\` on \`${page.routeSubjectId}\` has no nodes.`,
          impactExplanation:
            'Somebody with no data to see is shown blank space rather than an explanation.',
        }),
      );
    }
  }

  return candidates;
}

/** A retry control that has nothing to retry. */
function retriesWithoutTarget(input: MissingStateInput): GapCandidate[] {
  const screensById = new Map(input.experience.screens.map((screen) => [screen.id, screen]));
  const candidates: GapCandidate[] = [];

  for (const interaction of input.experience.interactions) {
    if (interaction.kind !== 'RETRY') continue;
    if (interaction.targetKind === 'INTERNAL_SCREEN' || interaction.targetKind === 'SAME_SCREEN_STATE') continue;
    if (interaction.targetSubjectId !== undefined) continue;

    const screen = screensById.get(interaction.screenId);
    if (!screen) continue;

    candidates.push({
      category: 'MISSING_STATE',
      subcategory: 'RETRY_WITHOUT_TARGET',
      proposedClassification: 'PROBABLE_CONCERN',
      derivation: interaction.derivation,
      confidence: 0.5,
      primarySubject: {
        subjectId: interaction.subjectId,
        kind: 'RETRY',
        humanName: interaction.label,
      },
      relatedSubjects: [],
      impacts: [impactOf(screen)],
      evidence: interaction.evidence,
      title: `“${interaction.label}” on ${screen.humanName} has nothing established to retry`,
      explanation:
        `This control is recognised as a retry, and what it would try again could not be established from the source.`,
      technicalExplanation: `Interaction \`${interaction.id}\` is a RETRY with target kind ${interaction.targetKind}.`,
      impactExplanation:
        'Somebody pressing this after a failure may find nothing happens.',
      limitationCodes: [...interaction.limitationCodes],
      requiredCoverage: ['ACTIONS', 'STATES'],
      causeFamily: 'RETRY_WITHOUT_TARGET',
      causeSubjectKey: interaction.id,
      identityKeys: [interaction.id],
      recommendation: investigationNote(`“${interaction.label}” on ${screen.humanName}`),
    });
  }

  return candidates;
}

/** A screen behind an access check with no state for being refused. */
function accessWithoutState(
  input: MissingStateInput,
  statesByScreen: ReadonlyMap<string, readonly ExperienceScreenStateDto[]>,
): GapCandidate[] {
  const candidates: GapCandidate[] = [];

  for (const screen of input.experience.screens) {
    if (screen.accessSubjectIds.length === 0) continue;

    const states = statesByScreen.get(screen.id) ?? [];
    const refused = states.some(
      (state) => state.kind === 'PERMISSION_DENIED' || state.kind === 'UNAUTHENTICATED',
    );
    if (refused) continue;

    candidates.push({
      category: 'MISSING_STATE',
      subcategory: 'PERMISSION_DENIAL_WITHOUT_STATE',
      proposedClassification: 'PROBABLE_CONCERN',
      derivation: 'INFERRED',
      confidence: 0.45,
      primarySubject: {
        subjectId: screen.routeSubjectId,
        kind: 'SCREEN',
        humanName: screen.humanName,
      },
      relatedSubjects: [],
      impacts: [impactOf(screen)],
      evidence: screen.evidence,
      title: `${screen.humanName} is behind an access check with no state for being refused`,
      explanation:
        `An access check is bound to this route, and no branch of the page was found that draws anything for somebody who does not pass it. ` +
        'The refusal may be handled by a redirect or a framework boundary this analysis did not read.',
      technicalExplanation: `Screen \`${screen.id}\` has access subjects and no PERMISSION_DENIED or UNAUTHENTICATED state.`,
      impactExplanation:
        'Somebody without permission may be shown a blank page or an unexplained error instead of being told.',
      limitationCodes: ['STATES_READ_FROM_RECONSTRUCTED_PAGES_ONLY'],
      requiredCoverage: ['STATES', 'ROUTES'],
      causeFamily: 'MISSING_STATE',
      causeSubjectKey: `${screen.routeSubjectId}::PERMISSION_DENIAL_WITHOUT_STATE`,
      identityKeys: [screen.routeSubjectId],
      recommendation: investigationNote(`what ${screen.humanName} shows somebody without access`),
    });
  }

  return candidates;
}
