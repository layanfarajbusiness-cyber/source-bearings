/**
 * The states a screen can be found in.
 *
 * Three sources, each with a different strength, and the difference is kept
 * all the way to the screen. A framework state file proves the framework will
 * render that state for that route. A branch in the reconstructed page proves
 * a different region is drawn, and the classification of *which* state that is
 * comes from reading an expression, so it is inferred. An access check bound
 * to the route proves there is a path where the viewer is refused, and proves
 * nothing at all about what they are shown.
 *
 * The rule that keeps the list usable is grouping. A page with four loading
 * branches has one loading state, not four: the branches differ, what the
 * person sees does not, and a state list with one row per boolean is a list
 * nobody can check. Grouping is reported rather than silent — the merged state
 * carries every condition that produced it and a limitation code saying so.
 *
 * A branch that draws nothing different produces no state at all. It is a
 * condition in the source, not something a person could ever point at.
 */
import type {
  EvidenceRef,
  ExperienceScreenStateDto,
  ExperienceStateKind,
  KnowledgeDerivationState,
  StaticPageModel,
  StaticPageNode,
  StaticPageState,
} from '@procli/contracts';

import { pageNodes } from '../page/page-knowledge';

export const STATE_LIMITATIONS = {
  /** Several source branches were shown as one state. */
  GROUPED: 'SEVERAL_BRANCHES_GROUPED_INTO_ONE_STATE',
  /** The convention proves the state exists, not what it contains. */
  CONTENT_NOT_ESTABLISHED: 'STATE_CONTENT_NOT_ESTABLISHED_FROM_SOURCE',
  /** The state kind was read from an expression's wording. */
  KIND_FROM_CONDITION: 'STATE_KIND_READ_FROM_THE_CONDITION_EXPRESSION',
  /** An access check proves a refusal path and not its appearance. */
  ACCESS_PATH_ONLY: 'ACCESS_CHECK_PROVES_A_REFUSAL_PATH_NOT_ITS_CONTENT',
  /** States a running application has and source cannot show. */
  RUNTIME_ONLY: 'RUNTIME_ONLY_UI_STATES_NOT_PROVABLE_FROM_SOURCE',
  /** No page was reconstructed, so only conventions could be read. */
  NO_PAGE_RECONSTRUCTION: 'NO_PAGE_RECONSTRUCTION_SO_ONLY_CONVENTIONS_WERE_READ',
} as const;

/**
 * The page contract's branch kinds, in the experience vocabulary.
 *
 * `VARIANT` becomes `CUSTOM` rather than being dropped: a branch the
 * classifier could not name is still a different screen, and the condition
 * beside it is what lets a reader name it themselves.
 */
const PAGE_STATE_KINDS: Readonly<Record<StaticPageState['kind'], ExperienceStateKind>> = {
  DEFAULT: 'DEFAULT',
  LOADING: 'LOADING',
  EMPTY: 'EMPTY',
  POPULATED: 'POPULATED',
  VALIDATION_ERROR: 'VALIDATION_ERROR',
  REQUEST_ERROR: 'ERROR',
  PERMISSION_DENIED: 'PERMISSION_DENIED',
  SUCCESS: 'SUCCESS',
  NOT_FOUND: 'NOT_FOUND',
  VARIANT: 'CUSTOM',
};

/** States that sit on top of the screen rather than replacing it. */
const OVERLAY_STATE_KINDS: ReadonlySet<ExperienceStateKind> = new Set<ExperienceStateKind>([
  'MODAL_OPEN',
  'DRAWER_OPEN',
  'MENU_OPEN',
]);

const HUMAN_NAMES: Readonly<Record<ExperienceStateKind, string>> = {
  DEFAULT: 'Default',
  LOADING: 'Loading',
  PENDING: 'Pending',
  SUCCESS: 'Success',
  EMPTY: 'Empty',
  POPULATED: 'Populated',
  ERROR: 'Error',
  VALIDATION_ERROR: 'Validation error',
  PERMISSION_DENIED: 'Permission denied',
  UNAUTHENTICATED: 'Not signed in',
  NOT_FOUND: 'Not found',
  MODAL_OPEN: 'Dialog open',
  DRAWER_OPEN: 'Drawer open',
  MENU_OPEN: 'Menu open',
  SELECTED: 'Selected',
  UNSELECTED: 'Not selected',
  ENABLED: 'Enabled',
  DISABLED: 'Disabled',
  FEATURE_ENABLED: 'Feature on',
  FEATURE_DISABLED: 'Feature off',
  CUSTOM: 'Variant',
  UNKNOWN: 'Unknown',
};

/** One screen's worth of input, so the builder never reaches for a bundle. */
export interface ScreenStateInput {
  readonly screenId: string;
  readonly routeSubjectId: string;
  readonly screenDerivation: KnowledgeDerivationState;
  readonly screenEvidence: readonly EvidenceRef[];
  /** The reconstructed page, when there is one. */
  readonly page?: StaticPageModel;
  /** Framework state files bound to this route, already normalized. */
  readonly conventions: readonly {
    readonly id: string;
    readonly kind: ExperienceStateKind;
    readonly convention?: string;
    readonly derivation: KnowledgeDerivationState;
    readonly evidence: readonly EvidenceRef[];
  }[];
  /** Access subjects the route is bound to. Empty never means "open". */
  readonly accessSubjectIds: readonly string[];
}

/**
 * A page branch whose drawn region contains a dialog is a dialog-open state.
 *
 * This is a structural reading rather than a naming one: the branch draws a
 * `DIALOG` node, and a screen showing a dialog is a different screen. A branch
 * named `isModalOpen` that draws no dialog gets no such promotion.
 */
function overlayKindFor(
  state: StaticPageState,
  nodesById: ReadonlyMap<string, StaticPageNode>,
): ExperienceStateKind | undefined {
  for (const nodeId of state.nodeIds) {
    if (nodesById.get(nodeId)?.kind === 'DIALOG') return 'MODAL_OPEN';
  }
  return undefined;
}

/**
 * The key several branches have to share to become one state.
 *
 * Named kinds group by kind: four loading branches are one loading state.
 * `CUSTOM` groups by its condition instead, because two unnamed variants are
 * genuinely two different screens and merging them would invent a state that
 * shows both at once.
 */
function groupKey(
  kind: ExperienceStateKind,
  condition: string | undefined,
  negated: boolean | undefined,
): string {
  // The two arms of one choice share an expression and are different screens,
  // so polarity is part of the key. Without it `{x ? <A/> : <B/>}` collapses
  // into one state showing both arms at once.
  return kind === 'CUSTOM' ? `CUSTOM::${negated ? '!' : ''}${condition ?? ''}` : kind;
}

/**
 * A short, stable suffix for a condition expression.
 *
 * Needed because an unnamed variant is identified by its condition, and a
 * condition is arbitrary source text that cannot go in an id verbatim. FNV-1a
 * rather than anything cryptographic: this is a naming scheme, not a
 * signature, and it has to produce the same eight characters on every engine.
 */
function conditionSuffix(condition: string): string {
  let hash = 0x811c9dc5;
  for (let index = 0; index < condition.length; index += 1) {
    hash ^= condition.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash.toString(16).padStart(8, '0');
}

/** What identifies a state before any branch has contributed to it. */
interface StateSeed {
  readonly kind: ExperienceStateKind;
  readonly source: ExperienceScreenStateDto['source'];
  readonly convention?: string;
  /**
   * The first contributing branch id.
   *
   * Kept for the inspector, and deliberately *not* part of the state's id: a
   * state grouped from several branches would otherwise be named after
   * whichever one happened to be visible to the reader, and the same state
   * would have two identities for two roles.
   */
  readonly anchorId: string;
}

interface StateAccumulator extends StateSeed {
  /** Page branch ids folded into this state, so a node can find its state. */
  pageStateIds: string[];
  /** Polarity of each contributing branch, in the same order as `conditions`. */
  negations: boolean[];
  conditions: string[];
  summaries: string[];
  nodeIds: Set<string>;
  evidence: EvidenceRef[];
  limitationCodes: Set<string>;
  derivations: KnowledgeDerivationState[];
}

/** The weakest derivation among the branches a state was built from. */
const DERIVATION_ORDER: readonly KnowledgeDerivationState[] = [
  'BROKEN',
  'UNKNOWN',
  'INFERRED',
  'RESOLVED',
  'PROVEN',
];

function weakestDerivation(
  states: readonly KnowledgeDerivationState[],
): KnowledgeDerivationState {
  let weakest: KnowledgeDerivationState = 'PROVEN';
  for (const state of states) {
    if (DERIVATION_ORDER.indexOf(state) < DERIVATION_ORDER.indexOf(weakest)) weakest = state;
  }
  return weakest;
}

/**
 * One screen's states, plus the lookup that survives grouping.
 *
 * `byPageStateId` is what lets a control say which state it is rendered in
 * after four branches became one state. Without it a grouped state would
 * silently detach every node that pointed at one of the branches it absorbed.
 */
export interface ScreenStatesResult {
  readonly states: readonly ExperienceScreenStateDto[];
  /** Page branch id to the experience state it was folded into. */
  readonly byPageStateId: ReadonlyMap<string, string>;
}

/**
 * Build one screen's states.
 *
 * Deterministic: accumulators are emitted in a fixed kind order and, within a
 * kind, by the anchoring branch id, so two runs over the same snapshot produce
 * the same list in the same order.
 */
export function buildScreenStates(input: ScreenStateInput): ScreenStatesResult {
  const accumulators = new Map<string, StateAccumulator>();

  const add = (
    key: string,
    seed: StateSeed,
    detail: {
      condition?: string;
      summary?: string;
      nodeIds?: readonly string[];
      negated?: boolean;
      pageStateId?: string;
      evidence?: readonly EvidenceRef[];
      limitationCodes?: readonly string[];
      derivation: KnowledgeDerivationState;
    },
  ): void => {
    let accumulator = accumulators.get(key);
    if (!accumulator) {
      accumulator = {
        ...seed,
        pageStateIds: [],
        negations: [],
        conditions: [],
        summaries: [],
        nodeIds: new Set<string>(),
        evidence: [],
        limitationCodes: new Set<string>(),
        derivations: [],
      };
      accumulators.set(key, accumulator);
    } else {
      // A second contributor means the reader is looking at a grouped state,
      // and has to be told rather than left to assume one branch produced it.
      accumulator.limitationCodes.add(STATE_LIMITATIONS.GROUPED);
    }

    if (detail.pageStateId) accumulator.pageStateIds.push(detail.pageStateId);
    if (detail.condition) {
      accumulator.conditions.push(detail.condition);
      accumulator.negations.push(detail.negated === true);
    }
    if (detail.summary) accumulator.summaries.push(detail.summary);
    for (const nodeId of detail.nodeIds ?? []) accumulator.nodeIds.add(nodeId);
    for (const item of detail.evidence ?? []) accumulator.evidence.push(item);
    for (const code of detail.limitationCodes ?? []) accumulator.limitationCodes.add(code);
    accumulator.derivations.push(detail.derivation);
  };

  // Every screen renders something when nothing else applies. That is a
  // description of the route itself rather than an extra claim about it.
  add(
    'DEFAULT',
    { kind: 'DEFAULT', source: 'ROUTE_DEFAULT', anchorId: 'default' },
    { evidence: input.screenEvidence, derivation: input.screenDerivation },
  );

  for (const convention of input.conventions) {
    add(
      groupKey(convention.kind, undefined, undefined),
      {
        kind: convention.kind,
        source: 'FRAMEWORK_CONVENTION',
        convention: convention.convention,
        anchorId: convention.id,
      },
      {
        evidence: convention.evidence,
        derivation: convention.derivation,
        limitationCodes: [STATE_LIMITATIONS.CONTENT_NOT_ESTABLISHED],
      },
    );
  }

  if (input.page) {
    const nodesById = new Map(pageNodes(input.page).map((node) => [node.id, node]));

    for (const state of input.page.states) {
      // A branch that draws no region of its own is a condition in the source,
      // not a state a person could point at. Dropping it is the difference
      // between a state list and a list of every boolean on the page.
      if (state.nodeIds.length === 0) continue;

      const kind = overlayKindFor(state, nodesById) ?? PAGE_STATE_KINDS[state.kind];

      add(
        groupKey(kind, state.condition, state.conditionNegated),
        { kind, source: 'PAGE_BRANCH', anchorId: state.id },
        {
          condition: state.condition,
          negated: state.conditionNegated,
          summary: state.conditionSummary,
          nodeIds: state.nodeIds,
          pageStateId: state.id,
          evidence: state.evidence,
          derivation: state.derivation,
          limitationCodes: [
            ...state.limitationCodes,
            ...(state.condition ? [STATE_LIMITATIONS.KIND_FROM_CONDITION] : []),
          ],
        },
      );
    }
  }

  if (input.accessSubjectIds.length > 0) {
    // A route bound to an access check has a path where the viewer is
    // refused. What they see on that path is not in this evidence.
    add(
      'UNAUTHENTICATED',
      { kind: 'UNAUTHENTICATED', source: 'ACCESS_CHECK', anchorId: 'access' },
      {
        evidence: input.screenEvidence,
        derivation: 'INFERRED',
        limitationCodes: [STATE_LIMITATIONS.ACCESS_PATH_ONLY],
      },
    );
  }

  const ordered = [...accumulators.entries()].sort(([left], [right]) =>
    left < right ? -1 : left > right ? 1 : 0,
  );

  const states: ExperienceScreenStateDto[] = ordered.map(([, accumulator]) => ({
    // Identified by what the state *is*, not by which branch was seen first.
    id:
      accumulator.kind === 'CUSTOM'
        ? `exp_state:${input.routeSubjectId}:CUSTOM:${conditionSuffix(
            `${accumulator.negations[0] ? '!' : ''}${accumulator.conditions.join(' | ')}`,
          )}`
        : `exp_state:${input.routeSubjectId}:${accumulator.kind}`,
    screenId: input.screenId,
    kind: accumulator.kind,
    humanName: HUMAN_NAMES[accumulator.kind],
    source: accumulator.source,
    condition: accumulator.conditions.length > 0 ? accumulator.conditions.join(' | ') : undefined,
    // Only stated where every contributing branch agrees. A state grouped from
    // a true arm and a false arm has no single polarity, and guessing one
    // would be worse than saying nothing.
    conditionNegated:
      accumulator.negations.length > 0 &&
      accumulator.negations.every((value) => value === accumulator.negations[0])
        ? accumulator.negations[0]
        : undefined,
    conditionSummary:
      accumulator.summaries.length > 0 ? [...new Set(accumulator.summaries)].join(' ') : undefined,
    convention: accumulator.convention,
    nodeIds: [...accumulator.nodeIds].sort(),
    interactionIds: [],
    siblingStateIds: [],
    derivation: weakestDerivation(accumulator.derivations),
    evidence: accumulator.evidence,
    limitationCodes: [...accumulator.limitationCodes].sort(),
  }));

  // Siblings are the alternatives a reader can switch between. An overlay is
  // not an alternative to the screen underneath it — the dialog sits on top —
  // so overlays are excluded from everybody's sibling list and carry none.
  const exclusive = states.filter((state) => !OVERLAY_STATE_KINDS.has(state.kind));

  const withSiblings = states.map((state) =>
    OVERLAY_STATE_KINDS.has(state.kind)
      ? state
      : {
          ...state,
          siblingStateIds: exclusive
            .filter((other) => other.id !== state.id)
            .map((other) => other.id),
        },
  );

  const byPageStateId = new Map<string, string>();
  ordered.forEach(([, accumulator], position) => {
    const stateId = withSiblings[position]!.id;
    for (const pageStateId of accumulator.pageStateIds) byPageStateId.set(pageStateId, stateId);
  });

  return { states: withSiblings, byPageStateId };
}
