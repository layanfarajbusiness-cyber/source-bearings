/**
 * The nine questions, answered from canonical facts and nothing else.
 *
 * The order is the feature. A reader who learns where "what can go wrong"
 * lives on one element finds it in the same place on every other one, so the
 * sections are built as a fixed list and an element that answers none of them
 * still produces all nine. A panel that hid its empty sections would make the
 * reader re-learn the layout on every click — and, worse, would make "this
 * element triggers nothing" and "this build does not analyse actions" both
 * render as the section simply not being there.
 *
 * Every section is an `Explanation` first and facts second. The plain-language
 * claim is what a non-coder reads; the facts under it are what stops the claim
 * being trusted further than it should be. Neither is optional: a sentence
 * with no supporting fact is an assertion, and a table of properties with no
 * sentence is the technical panel this product exists to replace.
 *
 * Three lines this module must not cross.
 *
 * It relates nothing by resemblance. Two nodes are the same component when the
 * extractor resolved both to one declaration — never because their labels read
 * alike or their names match. `component-identity` is the only source of that
 * judgement and it returns nothing where the source did not establish one.
 *
 * It claims nothing about a running application. The source defines a
 * validation message; that is not evidence that a user ever sees it. The
 * wording throughout says what the source does, because that is what was read.
 *
 * It invents no answer for a domain that does not exist. Data flow is not
 * analysed at this model version, and the Data section says so by name rather
 * than rendering an empty list that looks like a finding.
 */
import type {
  KnowledgeDerivationState,
  StaticPageAction,
  StaticPageModel,
  StaticPageNode,
  StaticPageState,
} from '@procli/contracts';

import { NODE_KIND_WORDS } from '../page-view/view-model';
import { ancestorsOf, findNode } from '../page-view/selection';
import { displayTarget } from '../page-view/xray';
import { AVAILABILITY_READINGS, type SectionAvailability } from './availability';
import { componentIdentity, type ComponentIdentity } from './component-identity';
import { buildEvidenceChain, type EvidenceChainStep } from './evidence-chain';
import {
  evidenceForNode,
  evidenceLocation,
  groupEvidence,
  type EvidenceEntry,
  type EvidenceGroup,
} from './evidence-roles';
import { explain, type Explanation } from './explanation';
import { termsIn } from './glossary';
import { readLimitations } from './limitation-language';

export type InspectorSectionKey =
  | 'WHAT_THIS_IS'
  | 'WHERE_IT_APPEARS'
  | 'WHEN_IT_APPEARS'
  | 'WHAT_IT_DOES'
  | 'WHERE_IT_LEADS'
  | 'WHAT_CAN_GO_WRONG'
  | 'EVIDENCE'
  | 'RELATED'
  | 'DATA';

/** The order, fixed for every element. */
export const INSPECTOR_SECTION_ORDER: readonly InspectorSectionKey[] = [
  'WHAT_THIS_IS',
  'WHERE_IT_APPEARS',
  'WHEN_IT_APPEARS',
  'WHAT_IT_DOES',
  'WHERE_IT_LEADS',
  'WHAT_CAN_GO_WRONG',
  'EVIDENCE',
  'RELATED',
  'DATA',
];

const SECTION_TITLES: Readonly<Record<InspectorSectionKey, string>> = {
  WHAT_THIS_IS: 'What this is',
  WHERE_IT_APPEARS: 'Where it appears',
  WHEN_IT_APPEARS: 'When it appears',
  WHAT_IT_DOES: 'What it does',
  WHERE_IT_LEADS: 'Where it leads',
  WHAT_CAN_GO_WRONG: 'What can go wrong',
  EVIDENCE: 'Evidence and source',
  RELATED: 'Related items',
  DATA: 'Data',
};

/** One supporting fact: technical, checkable, and never the first thing read. */
export interface InspectorFact {
  readonly label: string;
  readonly value: string;
  readonly derivation?: KnowledgeDerivationState;
  readonly evidenceIds?: readonly string[];
  /** Set when the fact names a route the reader can open in Source Bearings. */
  readonly routeSubjectId?: string;
  /** Set when the fact names another node on this page. */
  readonly nodeId?: string;
}

export interface InspectorSection {
  readonly key: InspectorSectionKey;
  readonly title: string;
  readonly answer: Explanation;
  readonly facts: readonly InspectorFact[];
  readonly availability: SectionAvailability;
  /** What the availability word means, so it is never a bare label. */
  readonly availabilityMeaning: string;
}

/** Where else in the application one canonical component is used. */
export interface ComponentUsage {
  readonly routeSubjectId: string;
  readonly routePath: string;
  readonly evidenceId?: string;
  readonly derivation: KnowledgeDerivationState;
}

export interface ComponentUsageIndex {
  /** Usages by canonical component key. */
  readonly byComponentKey: Readonly<Record<string, readonly ComponentUsage[]>>;
  /** Whether cross-route usage was analysable at all for this snapshot. */
  readonly availability: 'AVAILABLE' | 'UNAVAILABLE';
  readonly limitationCodes?: readonly string[];
}

export interface InspectorOptions {
  readonly routeNames?: Readonly<Record<string, string>>;
  /** Where else each canonical component is used. Omitted means unanalysed. */
  readonly componentUsage?: ComponentUsageIndex;
  /** False for a reader whose role withholds source. */
  readonly sourceVisible?: boolean;
  /** The state the reader is looking at, so "when" can say whether it applies. */
  readonly selectedStateId?: string;
}

export interface InspectorBreadcrumbStep {
  readonly nodeId: string;
  readonly label: string;
  readonly kindWord: string;
}

export interface InspectorView {
  readonly nodeId: string;
  readonly heading: string;
  readonly kindWord: string;
  readonly derivation: KnowledgeDerivationState;
  readonly breadcrumb: readonly InspectorBreadcrumbStep[];
  readonly sections: readonly InspectorSection[];
  readonly evidence: readonly EvidenceGroup[];
  /** Every reference behind this element, flat, in group order. */
  readonly evidenceEntries: readonly EvidenceEntry[];
  readonly chain: readonly EvidenceChainStep[];
}

/* --------------------------------------------------------------- vocabulary */

function nodeLabel(node: StaticPageNode): string {
  return (
    node.label ??
    node.text?.literal ??
    node.sourceName ??
    NODE_KIND_WORDS[node.kind] ??
    'Element'
  );
}

function kindWord(node: StaticPageNode): string {
  return NODE_KIND_WORDS[node.kind] ?? 'Element';
}

function article(word: string): string {
  return /^[aeiou]/i.test(word) ? 'an' : 'a';
}

function ownEvidenceIds(node: StaticPageNode): readonly string[] {
  return (node.evidence ?? []).map((ref) => ref.id);
}

function statesOf(model: StaticPageModel, node: StaticPageNode): readonly StaticPageState[] {
  return (model.states ?? []).filter((state) => (node.stateIds ?? []).includes(state.id));
}

function actionsOf(model: StaticPageModel, node: StaticPageNode): readonly StaticPageAction[] {
  const ids = node.actionIds ?? [];
  return (model.actions ?? []).filter((action) => ids.includes(action.id));
}

/**
 * Assemble one section, and define the words it used.
 *
 * Terms are gathered from the facts as well as from the claim. A reader meets
 * "server action" wherever it appears, and a definition attached only to the
 * plain-language sentence would miss exactly the technical line where the word
 * is least likely to be already understood.
 */
function section(
  key: InspectorSectionKey,
  answer: Explanation,
  facts: readonly InspectorFact[],
  availability: SectionAvailability,
): InspectorSection {
  const spoken = [answer.claim, ...facts.map((fact) => `${fact.label} ${fact.value}`)].join(' ');
  const terms = termsIn(spoken);

  return {
    key,
    title: SECTION_TITLES[key],
    answer: { ...answer, terms },
    facts,
    availability,
    availabilityMeaning: AVAILABILITY_READINGS[availability].meaning,
  };
}

/* --------------------------------------------------------------- the builder */

/**
 * Build the inspector for one element, or nothing.
 *
 * Null rather than an empty view for an id this page does not contain: a panel
 * rendered for a node that is not there would describe an element the reader
 * is not looking at, which is worse than describing nothing.
 */
export function buildInspectorView(
  model: StaticPageModel,
  nodeId: string,
  options: InspectorOptions = {},
): InspectorView | null {
  const node = findNode(model, nodeId);
  if (!node) return null;

  const ancestors = ancestorsOf(model, nodeId);
  const routeNames = options.routeNames ?? {};
  const actions = actionsOf(model, node);
  const entries = evidenceForNode(model, node);

  return {
    nodeId,
    heading: nodeLabel(node),
    kindWord: kindWord(node),
    derivation: node.derivation,
    breadcrumb: [...ancestors, node].map((step) => ({
      nodeId: step.id,
      label: nodeLabel(step),
      kindWord: kindWord(step),
    })),
    sections: [
      whatThisIs(model, node, ancestors),
      whereItAppears(model, node, ancestors, options),
      whenItAppears(model, node, ancestors, options.selectedStateId),
      whatItDoes(node, actions),
      whereItLeads(node, actions, routeNames),
      whatCanGoWrong(model, node, actions),
      evidenceSection(node, entries, options),
      related(model, node, ancestors, options),
      data(),
    ],
    evidence: options.sourceVisible === false ? [] : groupEvidence(entries),
    evidenceEntries: options.sourceVisible === false ? [] : entries,
    chain: buildEvidenceChain(model, node, { routeNames }),
  };
}

/* ------------------------------------------------------------ 1. what this is */

/** Whether this element is the page's own content or inherited from a layout. */
export type NodeOwnership = 'PAGE' | 'LAYOUT' | 'UNESTABLISHED';

export function ownershipOf(
  node: StaticPageNode,
  ancestors: readonly StaticPageNode[],
): NodeOwnership {
  const chain = [...ancestors, node];
  for (let index = chain.length - 1; index >= 0; index -= 1) {
    const kind = chain[index]?.kind;
    if (kind === 'PAGE') return 'PAGE';
    if (kind === 'LAYOUT') return 'LAYOUT';
  }
  return 'UNESTABLISHED';
}

/** The nearest enclosing node whose component the extractor resolved. */
function hostComponent(ancestors: readonly StaticPageNode[]): StaticPageNode | undefined {
  return [...ancestors].reverse().find((ancestor) => componentIdentity(ancestor) !== null);
}

function whatThisIs(
  model: StaticPageModel,
  node: StaticPageNode,
  ancestors: readonly StaticPageNode[],
): InspectorSection {
  const word = kindWord(node).toLowerCase();
  const host = hostComponent(ancestors);
  const own = componentIdentity(node);
  const inside = host ? ` inside \`${host.sourceName ?? nodeLabel(host)}\`` : '';
  const named = node.text?.literal ? ` reading "${node.text.literal}"` : '';

  const claim =
    node.kind === 'UNKNOWN'
      ? `This is a region of the page Source Bearings could not reconstruct${inside}.`
      : `This is ${article(word)} ${word}${named}${inside}.`;

  const facts: InspectorFact[] = [
    { label: 'Element type', value: kindWord(node), derivation: node.derivation },
  ];

  if (node.sourceName) {
    facts.push({ label: 'Written in the source as', value: `\`${node.sourceName}\`` });
  }
  if (own) {
    facts.push({
      label: 'Component identity',
      value: own.key,
      derivation: 'RESOLVED',
      evidenceIds: [own.evidenceId],
    });
  }
  facts.push({ label: 'Accessible name', value: nodeLabel(node) });

  if (node.text?.literal !== undefined) {
    facts.push({
      label: 'Visible text',
      value: `"${node.text.literal}" — a literal in the source`,
      derivation: node.text.derivation,
    });
  } else if (node.text?.dynamicDescription !== undefined) {
    facts.push({
      label: 'Visible text',
      value: `Not literal. At runtime: ${node.text.dynamicDescription}`,
      derivation: node.text.derivation,
    });
  }

  const ownership = ownershipOf(node, ancestors);
  facts.push({
    label: 'Comes from',
    value:
      ownership === 'LAYOUT'
        ? 'A layout, so it is inherited by every page inside it rather than owned by this one.'
        : ownership === 'PAGE'
          ? "This route's own page."
          : 'Source Bearings could not establish whether this is page content or inherited.',
    derivation: ownership === 'UNESTABLISHED' ? 'UNKNOWN' : 'RESOLVED',
  });

  if (node.unknownReason) facts.push({ label: 'Not reconstructed because', value: node.unknownReason });

  return section(
    'WHAT_THIS_IS',
    explain({
      claim,
      derivation: node.derivation,
      evidenceIds: ownEvidenceIds(node),
      limitationCodes: node.limitationCodes,
    }),
    facts,
    node.kind === 'UNKNOWN' ? 'UNSUPPORTED' : 'ANSWERED',
  );
}

/* --------------------------------------------------------- 2. where it appears */

function whereItAppears(
  model: StaticPageModel,
  node: StaticPageNode,
  ancestors: readonly StaticPageNode[],
  options: InspectorOptions,
): InspectorSection {
  const routeName = options.routeNames?.[model.routeSubjectId];
  const layouts = ancestors.filter((ancestor) => ancestor.kind === 'LAYOUT');
  const chain = ancestors.map(nodeLabel);

  const facts: InspectorFact[] = [
    {
      label: 'Route',
      value: routeName ?? model.routeSubjectId,
      routeSubjectId: model.routeSubjectId,
      derivation: model.derivation,
    },
  ];

  for (const layout of layouts) {
    facts.push({
      label: 'Inherited layout',
      value: layout.sourceName ?? nodeLabel(layout),
      nodeId: layout.id,
      derivation: layout.derivation,
      evidenceIds: ownEvidenceIds(layout),
    });
  }

  facts.push({
    label: 'Containing elements',
    value: chain.length > 0 ? chain.join(' › ') : 'None — this is a root of the page.',
  });

  const identity = componentIdentity(node);
  const usage = identity ? crossRouteUsage(identity, options, model.routeSubjectId) : undefined;

  if (usage) {
    for (const other of usage.usages) {
      facts.push({
        label: 'Also used by route',
        value: other.routePath,
        routeSubjectId: other.routeSubjectId,
        derivation: other.derivation,
        evidenceIds: other.evidenceId ? [other.evidenceId] : undefined,
      });
    }
    if (usage.usages.length === 0 && usage.availability === 'ANSWERED') {
      facts.push({
        label: 'Used elsewhere',
        value: 'No other route in this snapshot renders this component.',
        derivation: 'RESOLVED',
      });
    }
  }

  return section(
    'WHERE_IT_APPEARS',
    explain({
      claim:
        `It appears on ${routeName ?? model.routeSubjectId}` +
        (layouts.length > 0
          ? `, inside ${layouts.length === 1 ? 'the layout' : 'the layouts'} ${layouts
              .map((layout) => `\`${layout.sourceName ?? nodeLabel(layout)}\``)
              .join(' › ')}.`
          : '.'),
      derivation: model.derivation,
      evidenceIds: ownEvidenceIds(node),
    }),
    facts,
    'ANSWERED',
  );
}

/**
 * Where else one canonical component is used, and whether that was analysable.
 *
 * Three answers, not two. No index means cross-route usage was not analysed
 * for this snapshot and the interface must say that rather than report an
 * empty list, which a reader would read as "this component is used once".
 */
function crossRouteUsage(
  identity: ComponentIdentity,
  options: InspectorOptions,
  currentRouteSubjectId: string,
): { readonly usages: readonly ComponentUsage[]; readonly availability: SectionAvailability } {
  const index = options.componentUsage;
  if (!index || index.availability === 'UNAVAILABLE') {
    return { usages: [], availability: 'UNAVAILABLE' };
  }

  return {
    // The route being read is not "elsewhere". Listing it would tell a reader
    // the component is shared when it is used once, here.
    usages: (index.byComponentKey[identity.key] ?? []).filter(
      (usage) => usage.routeSubjectId !== currentRouteSubjectId,
    ),
    availability: 'ANSWERED',
  };
}

/* ----------------------------------------------------------- 3. when it appears */

/**
 * Conditions in evaluation order: the outermost first, this element's last.
 *
 * Nesting is the whole point. A validation message inside a form that only
 * renders when the cart has items is governed by both conditions, and a panel
 * that showed only its own would tell the reader it appears whenever the email
 * is rejected — which is not true on an empty cart.
 */
/**
 * A condition summary, folded into a sentence.
 *
 * Summaries are written as standalone sentences — "When the cart has items." —
 * and reading several of them into one claim produces capital letters and full
 * stops in the middle of it. Lowering the first letter is cosmetic; not doing
 * it makes the sentence read as though it were machine-assembled, which costs
 * more trust than a comma is worth.
 */
function asClause(summary: string): string {
  const trimmed = summary.trim().replace(/\.$/, '');
  return trimmed.charAt(0).toLowerCase() + trimmed.slice(1);
}

function whenItAppears(
  model: StaticPageModel,
  node: StaticPageNode,
  ancestors: readonly StaticPageNode[],
  selectedStateId?: string,
): InspectorSection {
  const inherited = ancestors.flatMap((ancestor) =>
    statesOf(model, ancestor).map((state) => ({ state, owner: ancestor })),
  );
  const own = statesOf(model, node).map((state) => ({ state, owner: node }));

  // One condition, once. An element and the form containing it commonly belong
  // to the same state, and listing it twice would read as two separate things
  // that both have to be true — which is a stricter claim than the source
  // makes. The outermost occurrence wins, because that is where evaluation
  // actually happens.
  const seen = new Set<string>();
  const all = [...inherited, ...own].filter(({ state }) => {
    if (seen.has(state.id)) return false;
    seen.add(state.id);
    return true;
  });

  if (all.length === 0) {
    return section(
      'WHEN_IT_APPEARS',
      explain({
        claim: 'It is drawn in every state of this page. No condition in the source governs it.',
        derivation: node.derivation,
        evidenceIds: ownEvidenceIds(node),
      }),
      [{ label: 'Condition', value: 'Unconditional.', derivation: node.derivation }],
      'ANSWERED',
    );
  }

  const facts: InspectorFact[] = all.map(({ state, owner }, index) => ({
    label: owner.id === node.id ? `Condition ${String(index + 1)}` : `Inherited condition ${String(index + 1)}`,
    value:
      `${state.label}: ${
        state.condition ? `\`${state.condition}\`` : 'the source does not record the expression'
      }${state.conditionSummary ? ` — ${state.conditionSummary}` : ''}` +
      // Which of these the reader is currently looking at. Several conditions
      // on one element are hard to hold in mind, and the one the page is
      // drawing right now is the one that explains what is on screen.
      (state.id === selectedStateId ? ' (the state you are viewing)' : ''),
    derivation: state.derivation,
    evidenceIds: (state.evidence ?? []).map((ref) => ref.id),
  }));

  const runtimeDependent = all.some(({ state }) => state.derivation === 'UNKNOWN');
  const summaries = all
    .map(({ state }) => asClause(state.conditionSummary ?? state.label))
    .join(', and ');

  return section(
    'WHEN_IT_APPEARS',
    explain({
      claim: runtimeDependent
        ? `The source shows this ${summaries}. At least one of those conditions depends on data only a running application has, so Source Bearings cannot say which branch a user sees.`
        : `The source shows this ${summaries}.`,
      derivation: runtimeDependent ? 'UNKNOWN' : all[0]?.state.derivation ?? node.derivation,
      evidenceIds: all.flatMap(({ state }) => (state.evidence ?? []).map((ref) => ref.id)),
      limitationCodes: all.flatMap(({ state }) => state.limitationCodes ?? []),
    }),
    facts,
    runtimeDependent ? 'UNRESOLVED' : 'ANSWERED',
  );
}

/* -------------------------------------------------------------- 4. what it does */

/**
 * What each kind of action does, in words.
 *
 * Partial, with a fallback, because the kind left out is the form-sending one,
 * and the fallback describes it in plainer words than its enum name would.
 */
const ACTION_WORDS: Readonly<Partial<Record<StaticPageAction['kind'], string>>> = {
  NAVIGATE: 'navigates',
  SERVER_ACTION: 'calls a server action',
  HANDLER: 'runs a handler',
  EXTERNAL: 'leaves the application',
  UNKNOWN: 'does something the source does not establish',
};

function actionWords(action: StaticPageAction): string {
  return ACTION_WORDS[action.kind] ?? 'sends this form to the server';
}

/** The event a kind of action is bound to, in the words a reader uses. */
const ACTION_EVENTS: Readonly<Partial<Record<StaticPageAction['kind'], string>>> = {
  NAVIGATE: 'Selecting it',
  SERVER_ACTION: 'Sending this form',
  HANDLER: 'Using it',
  EXTERNAL: 'Selecting it',
  UNKNOWN: 'Using it',
};

function actionEvent(action: StaticPageAction): string {
  return ACTION_EVENTS[action.kind] ?? 'Sending this form';
}

function whatItDoes(node: StaticPageNode, actions: readonly StaticPageAction[]): InspectorSection {
  if (actions.length === 0) {
    const interactive = node.kind === 'BUTTON' || node.kind === 'LINK' || node.kind === 'FORM';

    return section(
      'WHAT_IT_DOES',
      explain({
        claim: interactive
          ? 'The source does not wire this control to anything Source Bearings could find.'
          : 'Nothing is wired to this element. It displays content rather than doing something.',
        derivation: interactive ? 'UNKNOWN' : node.derivation,
        evidenceIds: ownEvidenceIds(node),
      }),
      [],
      interactive ? 'NOTHING_FOUND' : 'NOT_APPLICABLE',
    );
  }

  const facts = actions.map((action) => ({
    label: `${actionEvent(action)} — ${action.label}`,
    value:
      `The source ${actionWords(action)}` +
      (action.targetSubjectId ? ` \`${action.targetSubjectId}\`` : '') +
      '.',
    derivation: action.derivation,
    evidenceIds: (action.evidence ?? []).map((ref) => ref.id),
  }));

  return section(
    'WHAT_IT_DOES',
    explain({
      claim: `The source wires ${
        actions.length === 1 ? 'this' : `${String(actions.length)} things to this`
      } ${kindWord(node).toLowerCase()}: ${actions.map((action) => `"${action.label}"`).join(', ')}.`,
      derivation: actions[0]?.derivation ?? node.derivation,
      evidenceIds: actions.flatMap((action) => (action.evidence ?? []).map((ref) => ref.id)),
      limitationCodes: actions.flatMap((action) => action.limitationCodes ?? []),
    }),
    facts,
    'ANSWERED',
  );
}

/* ------------------------------------------------------------ 5. where it leads */

/**
 * The kinds that stay where they are, stated as an exclusion.
 *
 * Everything else leads somewhere: a navigation, an external address, a server
 * call, a form sent off. Written as the small closed set of exceptions so the
 * form-sending kind — whose name is reserved vocabulary in this product — does
 * not have to be spelled out, and so a kind added to the contract later is
 * treated as leading somewhere until somebody decides otherwise, which is the
 * safer default for a section about destinations.
 */
const STAYS_HERE: ReadonlySet<StaticPageAction['kind']> = new Set(['HANDLER', 'UNKNOWN']);

function whereItLeads(
  node: StaticPageNode,
  actions: readonly StaticPageAction[],
  routeNames: Readonly<Record<string, string>>,
): InspectorSection {
  const going = actions.filter((action) => !STAYS_HERE.has(action.kind));

  if (going.length === 0) {
    return section(
      'WHERE_IT_LEADS',
      explain({
        claim: 'Nothing here goes anywhere. The source binds no destination to this element.',
        derivation: node.derivation,
        evidenceIds: ownEvidenceIds(node),
      }),
      [],
      actions.length > 0 ? 'NOT_APPLICABLE' : 'NOTHING_FOUND',
    );
  }

  const facts: InspectorFact[] = [];
  let worst: SectionAvailability = 'ANSWERED';

  for (const action of going) {
    const evidenceIds = (action.evidence ?? []).map((ref) => ref.id);

    if (action.targetRouteSubjectId) {
      facts.push({
        label: action.label,
        value: routeNames[action.targetRouteSubjectId] ?? action.targetRouteSubjectId,
        routeSubjectId: action.targetRouteSubjectId,
        derivation: action.derivation,
        evidenceIds,
      });
      continue;
    }

    if (action.kind === 'EXTERNAL' && action.unresolvedTarget) {
      facts.push({
        label: action.label,
        value: `Leaves this application, for ${displayTarget(action.unresolvedTarget)}.`,
        derivation: action.derivation,
        evidenceIds,
      });
      continue;
    }

    if (action.targetSubjectId) {
      facts.push({
        label: action.label,
        value: `Stays in the application and reaches \`${action.targetSubjectId}\`.`,
        derivation: action.derivation,
        evidenceIds,
      });
      continue;
    }

    if (action.unresolvedTarget) {
      const broken = action.derivation === 'BROKEN';
      worst = broken ? 'BROKEN' : worst === 'BROKEN' ? worst : 'UNRESOLVED';
      facts.push({
        label: action.label,
        value: broken
          ? `Points at \`${displayTarget(action.unresolvedTarget)}\`, and no route in this snapshot matches it.`
          : `Points at \`${displayTarget(action.unresolvedTarget)}\`, which is built while the application runs, so Source Bearings could not follow it.`,
        derivation: action.derivation,
        evidenceIds,
      });
      continue;
    }

    worst = worst === 'ANSWERED' ? 'UNRESOLVED' : worst;
    facts.push({
      label: action.label,
      value: 'No destination the source establishes.',
      derivation: action.derivation,
      evidenceIds,
    });
  }

  const resolved = going.filter((action) => action.targetRouteSubjectId);
  const inside = going.filter((action) => !action.targetRouteSubjectId && action.targetSubjectId);
  const external = going.filter(
    (action) => action.kind === 'EXTERNAL' && action.unresolvedTarget && !action.targetRouteSubjectId,
  );

  const claim =
    resolved.length > 0
      ? `Selecting this is wired to ${resolved
          .map((action) => routeNames[action.targetRouteSubjectId ?? ''] ?? 'a route in this snapshot')
          .join(' and ')}.`
      : inside.length > 0
        ? `Using this reaches ${inside
            .map((action) => `\`${action.targetSubjectId ?? ''}\``)
            .join(' and ')}, which stays inside the application.`
        : external.length > 0
          ? 'This leaves the application for an address outside it.'
          : worst === 'BROKEN'
            ? 'The source names a destination that does not exist in this snapshot.'
            : 'Source Bearings found a destination here and could not establish where it ends up.';

  return section(
    'WHERE_IT_LEADS',
    explain({
      claim,
      derivation: going[0]?.derivation ?? node.derivation,
      evidenceIds: going.flatMap((action) => (action.evidence ?? []).map((ref) => ref.id)),
      limitationCodes: going.flatMap((action) => action.limitationCodes ?? []),
    }),
    facts,
    worst,
  );
}

/* ------------------------------------------------------- 6. what can go wrong */

const TROUBLE_STATES: ReadonlySet<StaticPageState['kind']> = new Set([
  'VALIDATION_ERROR',
  'REQUEST_ERROR',
  'PERMISSION_DENIED',
  'NOT_FOUND',
]);

/**
 * Only what the source defines, and never a claim that it happens.
 *
 * The distinction is doing real work here. A repository containing the string
 * "Email is required" proves that the source defines that message. It does not
 * prove that any user has ever seen it, that the validation runs, or that it
 * is reachable at all. An inspector that says "this fails when the email is
 * missing" has crossed from reading code into predicting behaviour, and the
 * first time it is wrong a builder stops believing the rest.
 */
function whatCanGoWrong(
  model: StaticPageModel,
  node: StaticPageNode,
  actions: readonly StaticPageAction[],
): InspectorSection {
  const facts: InspectorFact[] = [];

  for (const state of statesOf(model, node)) {
    if (!TROUBLE_STATES.has(state.kind)) continue;
    const message = node.text?.literal;
    facts.push({
      label: state.label,
      value: message
        ? `The source defines the message "${message}" for this branch${
            state.condition ? `, shown when \`${state.condition}\` holds` : ''
          }.`
        : `The source defines this branch${state.condition ? `, shown when \`${state.condition}\` holds` : ''}.`,
      derivation: state.derivation,
      evidenceIds: (state.evidence ?? []).map((ref) => ref.id),
    });
  }

  for (const action of actions) {
    if (action.derivation === 'BROKEN' && action.unresolvedTarget) {
      facts.push({
        label: `Broken destination — ${action.label}`,
        value: `This refers to \`${displayTarget(action.unresolvedTarget)}\`, but no matching route exists in this snapshot.`,
        derivation: 'BROKEN',
        evidenceIds: (action.evidence ?? []).map((ref) => ref.id),
      });
    } else if (action.unresolvedTarget) {
      facts.push({
        label: `Unresolved destination — ${action.label}`,
        value: `Source Bearings could not follow \`${displayTarget(action.unresolvedTarget)}\` without running the application.`,
        derivation: action.derivation,
        evidenceIds: (action.evidence ?? []).map((ref) => ref.id),
      });
    }
  }

  // Limitations are about Source Bearings, not about the application, and they are
  // labelled as such so the two never read as one list of defects.
  const limitationCodes = [
    ...(node.limitationCodes ?? []),
    ...actions.flatMap((action) => action.limitationCodes ?? []),
  ];
  for (const reading of readLimitations(limitationCodes)) {
    facts.push({
      label: `Source Bearings could not establish — ${reading.code}`,
      value: reading.sentence,
      derivation: 'UNKNOWN',
    });
  }

  if ((node.evidence ?? []).length === 0) {
    facts.push({
      label: 'No provenance',
      value:
        'This element was drawn without a source reference, so nothing here can be checked against the repository.',
      derivation: 'UNKNOWN',
    });
  }

  const broken = facts.some((fact) => fact.derivation === 'BROKEN');
  const unresolved = facts.some((fact) => fact.derivation === 'UNKNOWN');

  if (facts.length === 0) {
    return section(
      'WHAT_CAN_GO_WRONG',
      explain({
        claim:
          'Nothing was found for this element. That is a statement about what Source Bearings read, not a promise that nothing can go wrong.',
        derivation: node.derivation,
        evidenceIds: ownEvidenceIds(node),
      }),
      [],
      'NOTHING_FOUND',
    );
  }

  return section(
    'WHAT_CAN_GO_WRONG',
    explain({
      claim: `${String(facts.length)} thing${facts.length === 1 ? '' : 's'} here ${
        facts.length === 1 ? 'is' : 'are'
      } worth knowing: what the source defines when this goes wrong, and what Source Bearings could not establish.`,
      derivation: broken ? 'BROKEN' : unresolved ? 'UNKNOWN' : node.derivation,
      evidenceIds: ownEvidenceIds(node),
      limitationCodes,
    }),
    facts,
    broken ? 'BROKEN' : unresolved ? 'UNRESOLVED' : 'ANSWERED',
  );
}

/* ----------------------------------------------------------- 7. evidence */

function evidenceSection(
  node: StaticPageNode,
  entries: readonly EvidenceEntry[],
  options: InspectorOptions,
): InspectorSection {
  if (options.sourceVisible === false) {
    return section(
      'EVIDENCE',
      explain({
        claim:
          'Source is not shown to this reader. That is a statement about what this view may display, not about whether the code exists.',
        derivation: node.derivation,
        limitationCodes: ['SOURCE_WITHHELD_BY_ROLE'],
      }),
      [],
      'UNAUTHORIZED',
    );
  }

  if (entries.length === 0) {
    return section(
      'EVIDENCE',
      explain({
        claim: 'No source reference was recorded for this element.',
        derivation: 'UNKNOWN',
      }),
      [],
      'NOTHING_FOUND',
    );
  }

  const facts = entries.map((entry) => ({
    label: entry.relevance,
    value: evidenceLocation(entry.ref) ?? `${entry.ref.label} (location not shown)`,
    evidenceIds: [entry.ref.id],
  }));

  return section(
    'EVIDENCE',
    explain({
      claim: `${String(entries.length)} range${entries.length === 1 ? '' : 's'} of source ${
        entries.length === 1 ? 'stands' : 'stand'
      } behind what is said here.`,
      derivation: node.derivation,
      evidenceIds: entries.map((entry) => entry.ref.id),
    }),
    facts,
    'ANSWERED',
  );
}

/* ---------------------------------------------------------- 8. related items */

function related(
  model: StaticPageModel,
  node: StaticPageNode,
  ancestors: readonly StaticPageNode[],
  options: InspectorOptions,
): InspectorSection {
  const facts: InspectorFact[] = [];
  const identity = componentIdentity(node);

  if (identity) {
    for (const other of samePageUses(model, identity, node.id)) {
      facts.push({
        label: 'The same component, elsewhere on this page',
        value: nodeLabel(other),
        nodeId: other.id,
        derivation: 'RESOLVED',
        evidenceIds: ownEvidenceIds(other),
      });
    }

    const usage = crossRouteUsage(identity, options, model.routeSubjectId);
    for (const other of usage.usages) {
      facts.push({
        label: 'The same component, on another route',
        value: other.routePath,
        routeSubjectId: other.routeSubjectId,
        derivation: other.derivation,
      });
    }
  }

  const parent = ancestors[ancestors.length - 1];
  if (parent) {
    facts.push({
      label: 'Contained by',
      value: nodeLabel(parent),
      nodeId: parent.id,
      derivation: parent.derivation,
    });
  }

  for (const child of node.children ?? []) {
    facts.push({
      label: 'Contains',
      value: nodeLabel(child),
      nodeId: child.id,
      derivation: child.derivation,
    });
  }

  const own = statesOf(model, node);
  if (own.length > 0) {
    for (const sibling of model.states ?? []) {
      if (own.some((state) => state.id === sibling.id)) continue;
      facts.push({
        label: 'Alternative state of this page',
        value: sibling.label,
        derivation: sibling.derivation,
        evidenceIds: (sibling.evidence ?? []).map((ref) => ref.id),
      });
    }
  }

  for (const action of actionsOf(model, node)) {
    if (action.targetRouteSubjectId) {
      facts.push({
        label: 'Destination route',
        value: options.routeNames?.[action.targetRouteSubjectId] ?? action.targetRouteSubjectId,
        routeSubjectId: action.targetRouteSubjectId,
        derivation: action.derivation,
      });
    }
    if (action.targetSubjectId) {
      facts.push({
        label: 'Handler named in the source',
        value: action.targetSubjectId,
        derivation: action.derivation,
        evidenceIds: (action.evidence ?? []).map((ref) => ref.id),
      });
    }
  }

  if (facts.length === 0) {
    return section(
      'RELATED',
      explain({
        claim: 'Nothing else in this snapshot is related to this element by evidence.',
        derivation: node.derivation,
        evidenceIds: ownEvidenceIds(node),
      }),
      [],
      'NOTHING_FOUND',
    );
  }

  const unanalysedReuse =
    identity !== null &&
    crossRouteUsage(identity, options, model.routeSubjectId).availability === 'UNAVAILABLE';

  return section(
    'RELATED',
    explain({
      claim: unanalysedReuse
        ? `${String(facts.length)} related item${facts.length === 1 ? '' : 's'} on this page. Whether this component is used on other routes was not analysed for this snapshot.`
        : `${String(facts.length)} related item${facts.length === 1 ? '' : 's'}, each established by evidence rather than by resemblance.`,
      derivation: node.derivation,
      evidenceIds: ownEvidenceIds(node),
      limitationCodes: unanalysedReuse ? ['CROSS_ROUTE_COMPONENT_USAGE_NOT_ANALYSED'] : [],
    }),
    facts,
    'ANSWERED',
  );
}

/** Other nodes on this page that resolve to the same declaration. */
function samePageUses(
  model: StaticPageModel,
  identity: ComponentIdentity,
  excludeNodeId: string,
): readonly StaticPageNode[] {
  const out: StaticPageNode[] = [];

  function walk(nodes: readonly StaticPageNode[]): void {
    for (const candidate of nodes) {
      if (candidate.id !== excludeNodeId && componentIdentity(candidate)?.key === identity.key) {
        out.push(candidate);
      }
      walk(candidate.children ?? []);
    }
  }

  walk(model.roots ?? []);
  return out;
}

/* ------------------------------------------------------------------ 9. data */

/**
 * Deliberately empty, and loudly so.
 *
 * Data flow is a later phase. The temptation is to fill this section with
 * something plausible from what is already known — the query named in a
 * dynamic text description, say — and that would be the worst thing in this
 * file: a section that looks answered, is not, and is indistinguishable from
 * the real one when it arrives.
 */
function data(): InspectorSection {
  return section(
    'DATA',
    explain({
      claim:
        'What this element reads or writes is not analysed at this model version, so nothing is claimed about it. An empty answer here would look the same as an element that touches no data, and only one of those would be true.',
      derivation: 'UNKNOWN',
      limitationCodes: ['NOT_IMPLEMENTED_IN_MODEL_VERSION_1_0_0'],
    }),
    [],
    'NOT_ANALYSED',
  );
}
