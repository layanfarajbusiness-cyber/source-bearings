/**
 * What a person can do on a screen, and where the evidence says it leads.
 *
 * Two sources meet here. The canonical model knows bindings between subjects —
 * a route that redirects, a form that calls a server action, a control whose
 * handler resolved to a symbol in the repository. The reconstructed page knows
 * the controls themselves: the label a person reads, the node they click, the
 * branch it lives in, and the literal destination written on it.
 *
 * Neither is sufficient alone. The canonical model has the resolved targets
 * and no labels; the page has the labels and, deliberately, no resolved
 * targets — the page walker records `href="/checkout"` and refuses to say
 * which route that is, because resolving a URL is not its job. Joining them is
 * this module's whole purpose, and the join is done on the destination, never
 * on a name that looks similar.
 *
 * The rules that stop it inventing things:
 *
 * - An interaction exists only where a binding was evidenced. A component
 *   called `SaveButton` with no handler, no href and no form action produces
 *   nothing here, on any screen.
 * - A destination resolves through the route patterns or not at all. No
 *   button text, icon name, class name or neighbouring route ever decides
 *   where something goes.
 * - Where the source says a control changes this screen rather than leaving
 *   it, that is only claimed when the control and the branch share an
 *   identifier. A handler named `openDialog` beside a branch on `showPanel`
 *   is two unrelated facts.
 */
import type {
  EvidenceRef,
  ExperienceEventType,
  ExperienceInteractionDto,
  ExperienceInteractionKind,
  ExperienceScreenStateDto,
  ExperienceTargetKind,
  KnowledgeDerivationState,
  StaticPageAction,
  StaticPageModel,
  StaticPageNode,
} from '@procli/contracts';

import { BROKEN_REFERENCE_CODES } from '../graph';
import { pageNodes } from '../page/page-knowledge';
import {
  resolveDestination,
  ROUTE_MATCH_LIMITATIONS,
  type RoutePatternIndex,
} from './route-matching';

export const INTERACTION_LIMITATIONS = {
  /** The interaction's flavour was read from its visible label. */
  KIND_FROM_LABEL: 'INTERACTION_KIND_READ_FROM_THE_VISIBLE_LABEL',
  /** The control is inside a branch, so it is not always on the screen. */
  CONDITIONAL: 'CONTROL_IS_RENDERED_INSIDE_A_BRANCH',
  /** A handler whose body this analysis does not follow. */
  HANDLER_BODY_NOT_FOLLOWED: 'HANDLER_BODY_NOT_FOLLOWED_TO_ITS_EFFECT',
  /** Several branches answer to the identifier this control sets. */
  STATE_BINDING_AMBIGUOUS: 'SEVERAL_BRANCHES_MATCH_THIS_CONTROL_SO_NONE_IS_CLAIMED',
  /** Controls whose handler resolved to nothing leave no binding to read. */
  UNRESOLVED_HANDLERS_ABSENT: 'CONTROLS_WITH_UNRESOLVED_HANDLERS_ARE_NOT_LISTED',
  /** The destination resolved to a subject that is not a screen. */
  TARGET_IS_NOT_A_SCREEN: 'DESTINATION_RESOLVED_TO_SOMETHING_THAT_IS_NOT_A_SCREEN',
  /** The destination is a screen this model was truncated before reaching. */
  TARGET_SCREEN_TRUNCATED: 'DESTINATION_IS_A_SCREEN_THIS_MODEL_WAS_TRUNCATED_BEFORE_REACHING',
  /** The reach leaves the user's session. */
  ASYNCHRONOUS: 'WORK_CONTINUES_AFTER_THE_USER_LEAVES_THIS_SCREEN',
} as const;

/**
 * Page-model limitations that this module's whole job is to lift.
 *
 * The page walker records `href="/cart"` and states, correctly, that it cannot
 * say which route that is — resolving a URL is not its job. Once the
 * destination *has* been resolved here, carrying that limitation forward would
 * put "the destination could not be resolved" on a control whose destination
 * is resolved and shown, which is the most confusing thing a limitation code
 * can do: contradict the claim it is attached to.
 *
 * They are dropped only where a destination was actually established. An
 * unresolved control keeps every one of them.
 */
const SUPERSEDED_BY_RESOLUTION: ReadonlySet<string> = new Set([
  'ROUTE_SUBJECT_RESOLUTION_NOT_AVAILABLE',
  'NAVIGATION_TARGET_NOT_RESOLVED',
]);

/**
 * Whether the extractor followed this reference and found nothing there.
 *
 * The distinction this carries is the one the whole product rests on. "I
 * could not follow this" is a limit of the analysis and stays `UNKNOWN`; "I
 * followed this and it goes nowhere" is a defect in the application and is
 * the only thing that becomes `BROKEN`. Promoting every unfollowable
 * reference would bury the real ones in noise Procli generated itself.
 */
function referenceIsBroken(limitationCodes: readonly string[]): boolean {
  return limitationCodes.some((code) => BROKEN_REFERENCE_CODES.includes(code));
}

/** Destinations that count as established. */
const RESOLVED_TARGET_KINDS: ReadonlySet<ExperienceTargetKind> = new Set<ExperienceTargetKind>([
  'INTERNAL_SCREEN',
  'SAME_SCREEN_STATE',
  'HANDLER',
  'EXTERNAL',
]);

/**
 * One binding the canonical model established, in a neutral shape.
 *
 * Neutral so this module never reaches into the system model itself: the
 * orchestrator adapts, and the rules here stay testable against a plain
 * object.
 */
export interface CanonicalInteractionFact {
  readonly id: string;
  readonly screenId: string;
  readonly label: string;
  readonly subjectId?: string;
  readonly relationshipId?: string;
  readonly navigationKind:
    | 'LINK'
    | 'REDIRECT'
    | 'FORM_SUBMIT'
    | 'SERVER_ACTION'
    | 'ROUTE_HANDLER'
    | 'UNSPECIFIED';
  readonly targetSubjectId?: string;
  /**
   * The resolved target's own name, as the source writes it.
   *
   * Carried so a form's `action={placeOrder}` can be joined to the server
   * action the canonical model already resolved on this same screen. The join
   * is on the symbol, within one screen's evidenced relationships — not a
   * search for a similarly named subject somewhere in the repository.
   */
  readonly targetName?: string;
  readonly unresolvedTarget?: string;
  readonly asynchronous: boolean;
  readonly derivation: KnowledgeDerivationState;
  readonly evidence: readonly EvidenceRef[];
  readonly limitationCodes: readonly string[];
}

export interface ScreenInteractionInput {
  readonly screenId: string;
  readonly routeSubjectId: string;
  readonly page?: StaticPageModel;
  readonly canonical: readonly CanonicalInteractionFact[];
  /** This screen's states, so a control can be tied to the branch it is in. */
  readonly states: readonly ExperienceScreenStateDto[];
  /**
   * Page branch id to the state it was folded into.
   *
   * Needed because states are grouped: a node rendered inside the third
   * loading branch belongs to the one loading state, and without this map it
   * would point at a branch id no state carries any more.
   */
  readonly stateIdByPageStateId: ReadonlyMap<string, string>;
  readonly routeIndex: RoutePatternIndex;
  /** Route subject id to screen id, for destinations that reach a screen. */
  readonly screenIdByRoute: ReadonlyMap<string, string>;
  /**
   * Route subjects that are screens but were cut by the model's own cap.
   *
   * Without this a destination reaching a truncated screen took the
   * "resolved to something that is not a screen" path and said so — a false
   * claim about the application caused by a limit of the payload.
   */
  readonly truncatedRouteSubjectIds: ReadonlySet<string>;
  /** Interaction id to the name of what it resolved to, for the symbol join. */
  readonly canonicalTargetNames: ReadonlyMap<string, string>;
}

/* ------------------------------------------------------------- label reading */

/**
 * Control flavours that can be read off a label, and only ever narrow one.
 *
 * This never creates an interaction and never decides a destination. It
 * relabels a binding the source already proved, so a storyboard can say "Retry"
 * instead of "Handler". Every interaction narrowed this way says so, because
 * a label is the weakest thing in the model and a reader has to know which
 * claims rest on it.
 */
const LABEL_KINDS: readonly { readonly kind: ExperienceInteractionKind; readonly pattern: RegExp }[] = [
  { kind: 'RETRY', pattern: /\b(?:retry|try again|reload|refresh)\b/i },
  { kind: 'CANCEL', pattern: /\b(?:cancel|dismiss|close|back|go back)\b/i },
  { kind: 'PAGINATE', pattern: /\b(?:next|previous|prev|page \d+|load more|show more)\b/i },
  { kind: 'SELECT', pattern: /\b(?:select|choose|pick)\b/i },
];

function narrowByLabel(label: string): ExperienceInteractionKind | undefined {
  return LABEL_KINDS.find((entry) => entry.pattern.test(label))?.kind;
}

/* ------------------------------------------------- handler to state binding */

/**
 * Identifiers a handler expression sets, and which way.
 *
 * Only the forms where the source states the direction: `setThing(true)`,
 * `openThing()`, `closeThing()`. A bare `toggleThing()` names the identifier
 * without saying which way it goes, so it produces no directed transition.
 */
interface HandlerEffect {
  readonly identifier: string;
  readonly opening: boolean;
}

function handlerEffects(expression: string): HandlerEffect[] {
  const effects: HandlerEffect[] = [];

  for (const match of expression.matchAll(/\bset([A-Z]\w*)\s*\(\s*(true|false)\s*\)/g)) {
    effects.push({ identifier: match[1]!, opening: match[2] === 'true' });
  }

  for (const match of expression.matchAll(/\b(open|show|close|hide)([A-Z]\w*)\s*\(/g)) {
    const verb = match[1]!;
    effects.push({ identifier: match[2]!, opening: verb === 'open' || verb === 'show' });
  }

  return effects;
}

/**
 * Whether a branch condition is about the identifier a handler sets.
 *
 * Compared case-insensitively on the bare identifier so `setIsOpen(true)` and
 * a branch on `isOpen` join, while `setIsOpen` and a branch on `isOpenDialog`
 * do not — a prefix match here would connect controls to branches that have
 * nothing to do with them.
 */
function conditionMentions(condition: string, identifier: string): boolean {
  return new RegExp(`\\b${identifier.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i').test(
    condition,
  );
}

/* --------------------------------------------------------------- page nodes */

interface NodeBinding {
  readonly nodeId: string;
  readonly stateIds: readonly string[];
}

function bindingsByAction(page: StaticPageModel): Map<string, NodeBinding> {
  const bindings = new Map<string, NodeBinding>();

  const visit = (node: StaticPageNode): void => {
    for (const actionId of node.actionIds) {
      if (!bindings.has(actionId)) {
        bindings.set(actionId, { nodeId: node.id, stateIds: node.stateIds });
      }
    }
  };

  for (const node of pageNodes(page)) visit(node);
  return bindings;
}

const EVENT_TYPES: Readonly<Record<string, ExperienceEventType>> = {
  click: 'CLICK',
  submit: 'SUBMIT',
  change: 'CHANGE',
  input: 'CHANGE',
  navigation: 'NAVIGATION',
};

function eventTypeOf(event: string | undefined): ExperienceEventType {
  if (!event) return 'UNSPECIFIED';
  return EVENT_TYPES[event.toLowerCase()] ?? 'UNSPECIFIED';
}

/* --------------------------------------------------------------- resolution */

interface ResolvedTarget {
  readonly targetKind: ExperienceTargetKind;
  readonly targetScreenId?: string;
  readonly targetSubjectId?: string;
  readonly candidateScreenIds: readonly string[];
  readonly unresolvedTarget?: string;
  readonly limitationCodes: readonly string[];
}

function resolveLiteral(
  literal: string | undefined,
  input: ScreenInteractionInput,
): ResolvedTarget {
  const outcome = resolveDestination(literal, input.routeIndex);

  switch (outcome.kind) {
    case 'INTERNAL': {
      const screenId = input.screenIdByRoute.get(outcome.subjectId);
      if (!screenId) {
        const truncated = input.truncatedRouteSubjectIds.has(outcome.subjectId);

        // Resolved, to something that is not a screen — an API route, a
        // layout. Kept and labelled rather than drawn as a screen transition.
        // Unless it *is* a screen and this model stopped short of it, which is
        // a different sentence and gets its own code.
        return {
          targetKind: truncated ? 'UNKNOWN' : 'HANDLER',
          targetSubjectId: truncated ? undefined : outcome.subjectId,
          candidateScreenIds: [],
          unresolvedTarget: literal,
          limitationCodes: [
            truncated
              ? INTERACTION_LIMITATIONS.TARGET_SCREEN_TRUNCATED
              : INTERACTION_LIMITATIONS.TARGET_IS_NOT_A_SCREEN,
          ],
        };
      }
      return {
        targetKind: 'INTERNAL_SCREEN',
        targetScreenId: screenId,
        targetSubjectId: outcome.subjectId,
        candidateScreenIds: [],
        limitationCodes: [],
      };
    }
    case 'CANDIDATES':
      return {
        targetKind: 'CANDIDATES',
        candidateScreenIds: outcome.subjectIds
          .map((subjectId) => input.screenIdByRoute.get(subjectId))
          .filter((id): id is string => Boolean(id)),
        unresolvedTarget: literal,
        limitationCodes: [ROUTE_MATCH_LIMITATIONS.AMBIGUOUS],
      };
    case 'EXTERNAL':
      return {
        targetKind: 'EXTERNAL',
        candidateScreenIds: [],
        unresolvedTarget: outcome.target,
        limitationCodes: [],
      };
    case 'SAME_SCREEN':
      return {
        targetKind: 'SAME_SCREEN_STATE',
        targetScreenId: input.screenId,
        candidateScreenIds: [],
        unresolvedTarget: outcome.target,
        limitationCodes: [],
      };
    case 'UNKNOWN':
      return {
        targetKind: 'UNKNOWN',
        candidateScreenIds: [],
        unresolvedTarget: literal,
        limitationCodes: [outcome.reason],
      };
  }
}

/* ---------------------------------------------------------------- merging */

/** Page classifications that say more than the canonical one does. */
const MORE_SPECIFIC_KINDS: ReadonlySet<ExperienceInteractionKind> =
  new Set<ExperienceInteractionKind>([
    'OPEN_STATE',
    'CLOSE_STATE',
    'RETRY',
    'CANCEL',
    'PAGINATE',
    'SELECT',
    'EXTERNAL',
  ]);

/**
 * The symbol part of a canonical name.
 *
 * A server action is identified as `app/checkout/actions.ts#placeOrder`: the
 * file is what makes it unique across the repository, the symbol is what the
 * form attribute wrote. Comparing the whole string would never match, and
 * comparing only the symbol across files would match any `placeOrder`
 * anywhere — so the comparison is scoped to one screen's own relationships
 * and made on the symbol within that scope.
 */
function symbolOf(name: string | undefined): string | undefined {
  if (!name) return undefined;
  const hash = name.lastIndexOf('#');
  return hash >= 0 ? name.slice(hash + 1) : name;
}

/**
 * The canonical interaction this page control is the same movement as.
 *
 * Three joins, in order of how much each one proves. A shared literal is the
 * strongest: the same reference, written once and read twice. A form action
 * naming a symbol the canonical model resolved on *this screen* is a symbol
 * join, bounded to one screen's own evidenced relationships — not a search for
 * a similarly named subject anywhere in the repository, which is exactly the
 * guess this module exists to refuse. A shared destination screen is the
 * weakest and comes last, because two different controls can lead to the same
 * place: a header link and a call to action both reaching `/products` are two
 * things a person can do, not one thing described twice.
 *
 * `absorbed` is what makes that weakest join safe. A canonical row takes at
 * most one page control; the second control heading for the same screen finds
 * no counterpart and is listed in its own right. Without it, a page with two
 * links to one route produced one interaction — the second silently
 * overwriting the first's label — and a control the application has vanished
 * from a model whose whole contract is that an evidenced control is never
 * dropped.
 */
function findCounterpart(
  interactions: readonly ExperienceInteractionDto[],
  input: {
    readonly action: StaticPageAction;
    readonly resolved: ResolvedTarget;
    readonly canonicalIds: ReadonlySet<string>;
    readonly targetNames: ReadonlyMap<string, string>;
    readonly absorbed: ReadonlySet<number>;
  },
): number {
  const { action, resolved } = input;

  const available = (candidate: ExperienceInteractionDto, index: number): boolean =>
    input.canonicalIds.has(candidate.id) && !input.absorbed.has(index);

  const literal = action.unresolvedTarget;

  if (literal) {
    const byLiteral = interactions.findIndex(
      (candidate, index) => available(candidate, index) && candidate.unresolvedTarget === literal,
    );
    if (byLiteral >= 0) return byLiteral;

    if (action.kind === 'SERVER_ACTION' || action.kind === 'SUBMIT') {
      const symbol = literal.trim();
      const bySymbol = interactions.findIndex(
        (candidate, index) =>
          available(candidate, index) &&
          (candidate.kind === 'SERVER_ACTION' || candidate.kind === 'SUBMIT') &&
          symbolOf(input.targetNames.get(candidate.id)) === symbol,
      );
      if (bySymbol >= 0) return bySymbol;
    }
  }

  if (resolved.targetKind === 'INTERNAL_SCREEN' && resolved.targetScreenId) {
    const byScreen = interactions.findIndex(
      (candidate, index) =>
        available(candidate, index) && candidate.targetScreenId === resolved.targetScreenId,
    );
    if (byScreen >= 0) return byScreen;
  }

  return -1;
}

/* ------------------------------------------------------------------ builder */

const PAGE_ACTION_KINDS: Readonly<Record<StaticPageAction['kind'], ExperienceInteractionKind>> = {
  NAVIGATE: 'NAVIGATE',
  SUBMIT: 'SUBMIT',
  SERVER_ACTION: 'SERVER_ACTION',
  HANDLER: 'HANDLER',
  EXTERNAL: 'EXTERNAL',
  UNKNOWN: 'UNKNOWN',
};

/**
 * One screen's interactions, from both sources, joined and de-duplicated.
 *
 * Canonical bindings come first so that when a page control and a canonical
 * relationship describe the same movement, the answer kept is the one with a
 * resolved subject behind it. The page control still contributes what only it
 * knows — the label and the node — rather than being discarded.
 */
export function buildScreenInteractions(
  input: ScreenInteractionInput,
): ExperienceInteractionDto[] {
  const interactions: ExperienceInteractionDto[] = [];
  const bindings = input.page ? bindingsByAction(input.page) : new Map<string, NodeBinding>();

  // Built once. Rebuilding it inside the loop below made the join quadratic in
  // a screen's controls, on a surface whose own budget is ten thousand of them.
  const canonicalIds = new Set(input.canonical.map((fact) => fact.id));
  // Canonical rows that have already taken a page control. Each takes at most
  // one; the next control heading the same way is listed in its own right.
  const absorbed = new Set<number>();

  for (const fact of input.canonical) {
    const resolved: ResolvedTarget = referenceIsBroken(fact.limitationCodes)
      ? {
          targetKind: 'BROKEN',
          candidateScreenIds: [],
          unresolvedTarget: fact.unresolvedTarget,
          limitationCodes: [],
        }
      : fact.targetSubjectId
      ? input.screenIdByRoute.has(fact.targetSubjectId)
        ? {
            targetKind: 'INTERNAL_SCREEN',
            targetScreenId: input.screenIdByRoute.get(fact.targetSubjectId),
            targetSubjectId: fact.targetSubjectId,
            candidateScreenIds: [],
            limitationCodes: [],
          }
        : {
            targetKind: input.truncatedRouteSubjectIds.has(fact.targetSubjectId)
              ? 'UNKNOWN'
              : 'HANDLER',
            targetSubjectId: input.truncatedRouteSubjectIds.has(fact.targetSubjectId)
              ? undefined
              : fact.targetSubjectId,
            candidateScreenIds: [],
            limitationCodes: [
              input.truncatedRouteSubjectIds.has(fact.targetSubjectId)
                ? INTERACTION_LIMITATIONS.TARGET_SCREEN_TRUNCATED
                : INTERACTION_LIMITATIONS.TARGET_IS_NOT_A_SCREEN,
            ],
          }
      : resolveLiteral(fact.unresolvedTarget, input);

    const kind: ExperienceInteractionKind =
      fact.navigationKind === 'REDIRECT'
        ? 'REDIRECT'
        : fact.navigationKind === 'FORM_SUBMIT'
          ? 'SUBMIT'
          : fact.navigationKind === 'SERVER_ACTION'
            ? 'SERVER_ACTION'
            : fact.navigationKind === 'LINK'
              ? 'NAVIGATE'
              : resolved.targetKind === 'EXTERNAL'
                ? 'EXTERNAL'
                : 'HANDLER';

    interactions.push({
      id: fact.id,
      screenId: input.screenId,
      subjectId: fact.subjectId,
      relationshipId: fact.relationshipId,
      label: fact.label,
      kind,
      eventType:
        fact.navigationKind === 'REDIRECT'
          ? 'AUTOMATIC'
          : fact.navigationKind === 'LINK'
            ? 'NAVIGATION'
            : fact.navigationKind === 'FORM_SUBMIT'
              ? 'SUBMIT'
              : 'UNSPECIFIED',
      targetKind: resolved.targetKind,
      targetScreenId: resolved.targetScreenId,
      targetSubjectId: resolved.targetSubjectId,
      candidateScreenIds: resolved.candidateScreenIds,
      unresolvedTarget: resolved.unresolvedTarget,
      asynchronous: fact.asynchronous,
      derivation:
        resolved.targetKind === 'BROKEN'
          ? 'BROKEN'
          : resolved.targetKind === 'UNKNOWN'
            ? 'UNKNOWN'
            : fact.derivation,
      evidence: fact.evidence,
      limitationCodes: [
        ...new Set([
          ...fact.limitationCodes,
          ...resolved.limitationCodes,
          ...(fact.asynchronous ? [INTERACTION_LIMITATIONS.ASYNCHRONOUS] : []),
        ]),
      ].sort(),
    });
  }

  for (const action of input.page?.actions ?? []) {
    const binding = bindings.get(action.id);
    const requiredStateId = binding?.stateIds
      .map((pageStateId) => input.stateIdByPageStateId.get(pageStateId))
      .find((stateId): stateId is string => stateId !== undefined);

    let kind = PAGE_ACTION_KINDS[action.kind];
    let resolved = resolveLiteral(action.unresolvedTarget, input);
    const limitationCodes = new Set<string>([
      ...action.limitationCodes,
      ...resolved.limitationCodes,
    ]);
    let targetStateId: string | undefined;

    if (action.kind === 'HANDLER') {
      // A handler is a name and a body this analysis does not follow. What it
      // can prove is a control and a branch reaching for the same identifier —
      // and which arm of that branch the control is heading for.
      //
      // Polarity is the whole of it. Both arms of `{open ? <A/> : <B/>}` carry
      // the expression `open`, so matching on the identifier alone binds
      // `setOpen(true)` to whichever arm happens to sort first. Half the time
      // that is the arm where the thing is shut, and the storyboard then draws
      // "Open" leading to the closed screen.
      const effects = handlerEffects(action.unresolvedTarget ?? '');

      const matches = effects.flatMap((effect) =>
        input.states
          .filter(
            (state) =>
              state.condition &&
              conditionMentions(state.condition, effect.identifier) &&
              // A branch with no recorded polarity is not one arm of a choice;
              // it is a guard, shown while the condition holds.
              (state.conditionNegated ?? false) === !effect.opening,
          )
          .map((state) => ({ effect, state })),
      );

      // One control, one destination. Where several states answer to the same
      // identifier and polarity, the source does not say which one this
      // control opens, and naming one would be a guess.
      const match = matches.length === 1 ? matches[0] : undefined;

      if (matches.length > 1) {
        limitationCodes.add(INTERACTION_LIMITATIONS.STATE_BINDING_AMBIGUOUS);
      }

      if (match?.state) {
        kind = match.effect.opening ? 'OPEN_STATE' : 'CLOSE_STATE';
        targetStateId = match.state.id;
        resolved = {
          targetKind: 'SAME_SCREEN_STATE',
          targetScreenId: input.screenId,
          candidateScreenIds: [],
          limitationCodes: [],
        };
        limitationCodes.delete(ROUTE_MATCH_LIMITATIONS.DYNAMIC);
        limitationCodes.delete(ROUTE_MATCH_LIMITATIONS.RELATIVE);
        limitationCodes.delete(ROUTE_MATCH_LIMITATIONS.ABSENT);
      } else {
        limitationCodes.add(INTERACTION_LIMITATIONS.HANDLER_BODY_NOT_FOLLOWED);
      }
    }

    // Narrowing by label only ever renames a binding the source already
    // proved, and only where the binding did not already name itself.
    if (kind === 'HANDLER') {
      const narrowed = narrowByLabel(action.label);
      if (narrowed) {
        kind = narrowed;
        limitationCodes.add(INTERACTION_LIMITATIONS.KIND_FROM_LABEL);
      }
    }

    if (binding && binding.stateIds.length > 0) {
      limitationCodes.add(INTERACTION_LIMITATIONS.CONDITIONAL);
    }

    if (RESOLVED_TARGET_KINDS.has(resolved.targetKind)) {
      for (const code of SUPERSEDED_BY_RESOLUTION) limitationCodes.delete(code);
    }

    // The same movement, already established from the canonical side. Merged
    // rather than listed twice: the canonical fact has the resolved subject,
    // the page has the label a person reads, and a storyboard needs both.
    const duplicateIndex = findCounterpart(interactions, {
      action,
      resolved,
      canonicalIds,
      targetNames: input.canonicalTargetNames,
      absorbed,
    });

    if (duplicateIndex >= 0) {
      const existing = interactions[duplicateIndex]!;
      absorbed.add(duplicateIndex);

      // The page's classification wins where it is the more specific of the
      // two — `Retry` and `Open dialog` say more than `Handler` — and the
      // canonical target wins always, because it is the resolved one.
      const merged = MORE_SPECIFIC_KINDS.has(kind) ? kind : existing.kind;

      interactions[duplicateIndex] = {
        ...existing,
        kind: merged,
        label: action.label || existing.label,
        nodeId: existing.nodeId ?? binding?.nodeId,
        eventType:
          existing.eventType === 'UNSPECIFIED' ? eventTypeOf(action.event) : existing.eventType,
        requiredStateId: existing.requiredStateId ?? requiredStateId,
        targetStateId: existing.targetStateId ?? targetStateId,
        evidence: [...existing.evidence, ...action.evidence],
        limitationCodes: [...new Set([...existing.limitationCodes, ...limitationCodes])].sort(),
      };
      continue;
    }

    interactions.push({
      id: action.id,
      screenId: input.screenId,
      nodeId: binding?.nodeId,
      label: action.label,
      kind,
      eventType: eventTypeOf(action.event),
      targetKind: resolved.targetKind,
      targetScreenId: resolved.targetScreenId,
      targetStateId,
      targetSubjectId: resolved.targetSubjectId,
      candidateScreenIds: resolved.candidateScreenIds,
      unresolvedTarget: resolved.unresolvedTarget ?? action.unresolvedTarget,
      requiredStateId,
      asynchronous: false,
      derivation:
        resolved.targetKind === 'UNKNOWN'
          ? 'UNKNOWN'
          : resolved.targetKind === 'CANDIDATES'
            ? 'INFERRED'
            : action.derivation,
      evidence: action.evidence,
      limitationCodes: [...limitationCodes].sort(),
    });
  }

  return interactions.sort((left, right) => (left.id < right.id ? -1 : left.id > right.id ? 1 : 0));
}
