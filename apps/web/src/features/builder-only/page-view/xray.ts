import type {
  StaticWrapperRef,
  KnowledgeDerivationState,
  StaticPageAction,
  StaticPageModel,
  StaticPageNode,
  StaticPageState,
} from '@procli/contracts';

import { refusedStyleTokens } from './safe-styles';
import { ancestorsOf, visibleNodes } from './selection';
import { DERIVATION_WORDS, NODE_KIND_WORDS, readNodeText, statesOfNode } from './view-model';

/**
 * X-ray is an explanation drawn over the page, never a second page.
 *
 * The failure worth designing against is an X-ray that quietly becomes its own
 * renderer — filtering, reordering or relabelling while it annotates. Once
 * that happens the two views disagree about what is on the route and a builder
 * has no way to tell which is right. So everything here returns *annotations*:
 * lines of text keyed to a node. The replica draws the same nodes either way
 * and adds these beside them.
 *
 * Only one overlay is emphasised at a time, which is a product decision rather
 * than a technical one. Seven layers at once is a diagram nobody reads.
 *
 * Every annotation carries its derivation as a word. An overlay that marked
 * confidence with a colour would be unreadable to a reader who cannot
 * distinguish the colours, and — more commonly — to a reader looking at it on
 * a projector, in sunlight, or in the other theme.
 *
 * Density is handled here rather than in the renderer, for the same reason the
 * annotations are: a page with nine hundred nodes must not produce nine
 * hundred labels, and the decision about which ones to draw is part of what
 * the overlay means. `overlayPlan` narrows to the selected region and says how
 * much it left out, because an overlay that silently drew a tenth of the page
 * would be the most misleading thing in the product.
 */
export type XrayOverlayId =
  | 'COMPONENT_BOUNDARIES'
  | 'LAYOUT_INHERITANCE'
  | 'CONDITIONS'
  | 'NAVIGATION_TARGETS'
  | 'ACTIONS'
  | 'ERRORS_AND_VALIDATION'
  | 'UNRESOLVED';

export const XRAY_OVERLAYS: ReadonlyArray<{
  readonly id: XrayOverlayId;
  readonly label: string;
  readonly description: string;
  /** What the marks mean, for the legend. Never colour alone. */
  readonly legend: readonly string[];
}> = [
  {
    id: 'COMPONENT_BOUNDARIES',
    label: 'Component boundaries',
    description: 'Where one component ends and the next begins, by the declaration the source resolved.',
    legend: [
      'Component — the name written at the call site.',
      'Declared in — the file and symbol Source Bearings resolved it to.',
      'Used more than once — the same declaration appears elsewhere on this page.',
      'Boundary — its internals were not reconstructed.',
    ],
  },
  {
    id: 'LAYOUT_INHERITANCE',
    label: 'Layout inheritance',
    description: 'Which layout each part of the page is inherited from, and which parts the page owns.',
    legend: [
      'Layout — a frame the framework wraps around this page.',
      'Inherited from — this element comes from that layout, not from the page.',
      "Page content — this element is the route's own.",
    ],
  },
  {
    id: 'CONDITIONS',
    label: 'Conditions',
    description: 'What has to be true for a part of the page to appear.',
    legend: [
      'Always shown — no condition in the source governs it.',
      'Shown when — the condition, in words and as written.',
      'Alternative — a sibling state that replaces this one.',
      'Runtime dependent — the branch cannot be decided without running the application.',
    ],
  },
  {
    id: 'NAVIGATION_TARGETS',
    label: 'Navigation targets',
    description: 'Where a link or a control is wired to go, and where it is not.',
    legend: [
      'Goes to — a route in this snapshot.',
      'Leaves the application — an external destination.',
      'Unresolved — the destination is built while the application runs.',
      'Broken — the source names a route this snapshot does not contain.',
    ],
  },
  {
    id: 'ACTIONS',
    label: 'Actions',
    description: 'What the source says happens when a control is used.',
    legend: [
      'Event — what using the control is wired to.',
      'Server action, handler, submission — what the source attaches.',
      'Unresolved — the source attaches something Source Bearings could not follow.',
    ],
  },
  {
    id: 'ERRORS_AND_VALIDATION',
    label: 'Errors and validation',
    description: 'The error, validation and permission branches the source defines here.',
    legend: [
      'Validation — a message the source defines when a check fails.',
      'Error branch — content the source shows when something goes wrong.',
      'Disabled when — a condition the source uses to switch a control off.',
      'Defined, not observed — Source Bearings read this in the source and never ran it.',
    ],
  },
  {
    id: 'UNRESOLVED',
    label: 'Unresolved connections',
    description: 'Everything on this page the source does not establish.',
    legend: [
      'Unknown — Source Bearings could not establish this without running the application.',
      'Broken — the source reaches for something this snapshot does not contain.',
      'Style not applied — a style token the renderer refused.',
      'Limitation — a named reason something was not established.',
    ],
  },
];

export interface XrayAnnotation {
  readonly term: string;
  readonly detail: string;
  /** How well established. Always a word, never only a treatment. */
  readonly derivation?: KnowledgeDerivationState;
}

export interface XrayContext {
  /** The nearest enclosing layout's name, for the inheritance overlay. */
  readonly layoutName?: string;
}

/**
 * A literal destination, shown without handing a script location to the page.
 *
 * The literal is only ever drawn as text and never as an `href`, so it cannot
 * navigate. Echoing `javascript:…` back at a reader is still not worth doing:
 * it is the one string in a repository whose whole purpose is to look like
 * something you should click.
 */
export function displayTarget(literal: string): string {
  const scheme = /^\s*(javascript|data|vbscript|file):/i.exec(literal)?.[1];
  if (scheme) return `a ${scheme.toLowerCase()} location, which the replica does not show`;
  return literal;
}

const ACTION_KIND_WORDS: Readonly<Partial<Record<StaticPageAction['kind'], string>>> = {
  NAVIGATE: 'Goes to',
  SERVER_ACTION: 'Runs a server action',
  HANDLER: 'Runs a handler',
  EXTERNAL: 'Leaves the application',
  UNKNOWN: 'Does something the source does not establish',
};

function actionKindWords(action: StaticPageAction): string {
  return ACTION_KIND_WORDS[action.kind] ?? 'Sends the form';
}

function actionsOf(model: StaticPageModel, node: StaticPageNode): readonly StaticPageAction[] {
  const ids = node.actionIds ?? [];
  return (model.actions ?? []).filter((action) => ids.includes(action.id));
}

function targetWords(action: StaticPageAction): string {
  if (action.targetRouteSubjectId) return `the route ${action.targetRouteSubjectId}`;
  if (action.targetSubjectId) return action.targetSubjectId;
  if (action.unresolvedTarget) {
    return `${displayTarget(action.unresolvedTarget)} — the source did not resolve this`;
  }
  return 'no destination the source establishes';
}

/**
 * The declaration a component node resolved to, by the symbol the extractor
 * recorded.
 *
 * Kept here as well as in the inspector's identity module because the overlay
 * must not depend on the inspector: the renderer's safety tests assert it
 * renders nothing it does not own, and an import across that line is the first
 * step to the overlay growing an opinion of its own. Both read the same field
 * of the same contract, which is what keeps them agreeing.
 */
function declarationOf(node: StaticPageNode): { path?: string; symbolName: string } | undefined {
  if (!node.sourceName) return undefined;
  const ref = (node.evidence ?? []).find(
    (candidate) => typeof candidate.symbolName === 'string' && candidate.symbolName.length > 0,
  );
  return ref?.symbolName ? { path: ref.path, symbolName: ref.symbolName } : undefined;
}

function declarationKey(node: StaticPageNode): string | undefined {
  const declaration = declarationOf(node);
  return declaration ? `${declaration.path ?? ''}::${declaration.symbolName}` : undefined;
}

/**
 * How many nodes on this page resolve to the same declaration.
 *
 * Counted once per model and remembered. The naive version walks the whole
 * page for every component it annotates, which is quadratic and shows up as a
 * visible pause on the pages most in need of an overlay — the big ones. The
 * cache is keyed on the model object, which is immutable contract data handed
 * in from the server, so a stale entry cannot describe a page that changed
 * underneath it.
 */
const USE_COUNTS = new WeakMap<StaticPageModel, ReadonlyMap<string, number>>();

function useCounts(model: StaticPageModel): ReadonlyMap<string, number> {
  const cached = USE_COUNTS.get(model);
  if (cached) return cached;

  const counts = new Map<string, number>();

  function walk(nodes: readonly StaticPageNode[]): void {
    for (const node of nodes) {
      const key = declarationKey(node);
      if (key) counts.set(key, (counts.get(key) ?? 0) + 1);
      walk(node.children ?? []);
    }
  }

  walk(model.roots ?? []);
  USE_COUNTS.set(model, counts);
  return counts;
}

function useCount(model: StaticPageModel, key: string): number {
  return useCounts(model).get(key) ?? 1;
}

/** The error, validation and permission branches a state represents. */
const TROUBLE_STATE_WORDS: Readonly<Partial<Record<StaticPageState['kind'], string>>> = {
  VALIDATION_ERROR: 'Validation',
  REQUEST_ERROR: 'Error branch',
  PERMISSION_DENIED: 'Permission branch',
  NOT_FOUND: 'Not-found branch',
  LOADING: 'Loading branch',
};

/** What the emphasised overlay has to say about one node. Empty means nothing. */
export function overlayAnnotations(
  model: StaticPageModel,
  node: StaticPageNode,
  overlay: XrayOverlayId,
  context: XrayContext = {},
): readonly XrayAnnotation[] {
  switch (overlay) {
    case 'COMPONENT_BOUNDARIES': {
      const out: XrayAnnotation[] = [...wrapperAnnotations(node)];
      if (node.sourceName) {
        out.push({ term: 'Component', detail: node.sourceName, derivation: node.derivation });
      }

      const declaration = declarationOf(node);
      if (declaration) {
        out.push({
          term: 'Declared in',
          detail: `${declaration.path ?? 'a file this reader may not see'} — \`${declaration.symbolName}\``,
          derivation: 'RESOLVED',
        });

        const key = declarationKey(node);
        const uses = key ? useCount(model, key) : 1;
        if (uses > 1) {
          out.push({
            term: 'Used more than once',
            detail: `The same declaration is drawn ${String(uses)} times on this page.`,
            derivation: 'RESOLVED',
          });
        }
      } else if (node.sourceName && (node.kind === 'COMPONENT' || node.kind === 'UNKNOWN')) {
        // A named component with no declaration is an unresolved boundary, and
        // saying so is the point: the alternative is an overlay that draws a
        // confident box around something Source Bearings never opened.
        out.push({
          term: 'Unresolved boundary',
          detail: 'Source Bearings could not follow this to a declaration it can read.',
          derivation: 'UNKNOWN',
        });
      }

      if (node.kind === 'COMPONENT' || node.kind === 'UNKNOWN') {
        out.push({
          term: 'Boundary',
          detail: node.unknownReason ?? 'Internals were not reconstructed.',
          derivation: node.derivation,
        });
      }

      const children = (node.children ?? []).filter((child) => child.sourceName);
      if (children.length > 0) {
        out.push({
          term: 'Contains',
          detail: children.map((child) => child.sourceName ?? child.id).join(', '),
          derivation: node.derivation,
        });
      }

      return out;
    }

    case 'LAYOUT_INHERITANCE': {
      if (node.kind === 'LAYOUT') {
        return [
          {
            term: 'Layout',
            detail: node.sourceName ?? node.label ?? node.id,
            derivation: node.derivation,
          },
        ];
      }
      if (node.kind === 'PAGE') {
        return [
          {
            term: 'Page content',
            detail: "Everything below this is the route's own, not inherited.",
            derivation: node.derivation,
          },
        ];
      }
      if (!context.layoutName) return [];
      return [
        { term: 'Inherited from', detail: context.layoutName, derivation: node.derivation },
      ];
    }

    case 'CONDITIONS': {
      const states = statesOfNode(model, node);
      if (states.length === 0) {
        return [
          {
            term: 'Always shown',
            detail: 'No condition in the source governs this element.',
            derivation: node.derivation,
          },
        ];
      }

      const out: XrayAnnotation[] = states.map((state) => ({
        term: `Shown when — ${state.label}`,
        detail: `${state.conditionSummary ?? 'The source does not summarise this condition.'}${
          state.condition ? ` (${state.condition})` : ''
        }`,
        derivation: state.derivation,
      }));

      for (const state of states) {
        if (state.derivation === 'UNKNOWN') {
          out.push({
            term: 'Runtime dependent',
            detail: `Whether "${state.label}" applies depends on data only a running application has.`,
            derivation: 'UNKNOWN',
          });
        }
      }

      const alternatives = (model.states ?? []).filter(
        (state) => !states.some((own) => own.id === state.id),
      );
      if (alternatives.length > 0) {
        out.push({
          term: 'Alternative',
          detail: alternatives.map((state) => state.label).join(', '),
          derivation: 'RESOLVED',
        });
      }

      return out;
    }

    case 'NAVIGATION_TARGETS': {
      return actionsOf(model, node)
        .filter((action) => action.kind === 'NAVIGATE' || action.kind === 'EXTERNAL')
        .map((action) => ({
          term: action.derivation === 'BROKEN' ? `Broken — ${action.label}` : action.label,
          detail: `Goes to ${targetWords(action)}`,
          derivation: action.derivation,
        }));
    }

    case 'ACTIONS': {
      return actionsOf(model, node).map((action) => ({
        term: action.label,
        detail: `${actionKindWords(action)} — ${DERIVATION_WORDS[action.derivation]}`,
        derivation: action.derivation,
      }));
    }

    case 'ERRORS_AND_VALIDATION': {
      const out: XrayAnnotation[] = [];

      for (const state of statesOfNode(model, node)) {
        const word = TROUBLE_STATE_WORDS[state.kind];
        if (!word) continue;

        const message = node.text?.literal;
        out.push({
          term: word,
          detail: message
            ? `The source defines the message "${message}" for this branch${
                state.condition ? `, when \`${state.condition}\` holds` : ''
              }. Source Bearings read that in the source and never ran it.`
            : `The source defines this branch${
                state.condition ? `, when \`${state.condition}\` holds` : ''
              }. Source Bearings read that in the source and never ran it.`,
          derivation: state.derivation,
        });
      }

      // Properties the source uses to switch a control off. Read from the
      // resolved property bag rather than guessed from the element's name.
      const disabled = node.properties?.disabled;
      if (disabled !== undefined) {
        out.push({
          term: 'Disabled when',
          detail: `The source sets \`disabled\` to \`${disabled}\`.`,
          derivation: node.derivation,
        });
      }
      const required = node.properties?.required;
      if (required !== undefined && required !== 'false') {
        out.push({
          term: 'Validation',
          detail: `The source marks this field required.`,
          derivation: node.derivation,
        });
      }

      for (const action of actionsOf(model, node)) {
        if (action.derivation === 'BROKEN') {
          out.push({
            term: `Broken — ${action.label}`,
            detail: `The source names ${targetWords(action)}, which this snapshot does not contain.`,
            derivation: 'BROKEN',
          });
        }
      }

      return out;
    }

    case 'UNRESOLVED': {
      const out: XrayAnnotation[] = [];

      if (node.derivation === 'UNKNOWN' || node.derivation === 'BROKEN') {
        out.push({
          term: DERIVATION_WORDS[node.derivation],
          detail:
            node.unknownReason ??
            `The source does not establish this ${(NODE_KIND_WORDS[node.kind] ?? 'element').toLowerCase()}.`,
          derivation: node.derivation,
        });
      }

      const text = readNodeText(node.text);
      if (text.kind === 'DYNAMIC') {
        out.push({
          term: 'Content',
          detail: `Comes from ${text.description}, not from the source.`,
          derivation: text.derivation,
        });
      }

      for (const action of actionsOf(model, node)) {
        if (action.unresolvedTarget) {
          out.push({
            term: action.label,
            detail: `${displayTarget(action.unresolvedTarget)} — the source did not resolve this`,
            derivation: action.derivation,
          });
        }
      }

      for (const refused of refusedStyleTokens(node.styles ?? [])) {
        out.push({
          term: 'Style not applied',
          detail: `\`${refused.token.property}\` — ${refused.reason}`,
          derivation: refused.token.derivation,
        });
      }

      for (const code of node.limitationCodes ?? []) {
        out.push({ term: 'Limitation', detail: code, derivation: 'UNKNOWN' });
      }

      return out;
    }

    default:
      return [];
  }
}

/* ----------------------------------------------------------------- density */

/**
 * How many elements one overlay may label before the page stops being legible.
 *
 * Chosen for reading rather than for rendering cost: forty labels is already a
 * dense page, and the hundredth label is not read by anybody. Past this the
 * overlay narrows to the region around the selection and says how much it left
 * out.
 */
export const MAX_ANNOTATED_NODES = 40;

export interface XrayPlan {
  /** The nodes whose annotations should be drawn. */
  readonly annotate: ReadonlySet<string>;
  /** How many nodes this overlay has something to say about, in total. */
  readonly total: number;
  /** Set when the plan is narrower than the page. Always shown to the reader. */
  readonly summary?: string;
}

/**
 * Which annotations to draw, and what to say about the ones left out.
 *
 * The narrowing is by region rather than by truncation: the selected element,
 * everything containing it and everything inside it. A reader who has selected
 * a form wants that form explained, and an overlay that answered with the
 * first forty nodes of the page — which are the layout chrome — would be
 * technically bounded and practically useless.
 *
 * With nothing selected the plan takes the page in order and says how many it
 * left, so the reader knows the overlay is partial before they conclude
 * anything from it.
 */
export function overlayPlan(
  model: StaticPageModel,
  overlay: XrayOverlayId,
  options: {
    readonly selectedNodeId?: string;
    readonly selectedStateId?: string;
    readonly limit?: number;
  } = {},
): XrayPlan {
  const limit = options.limit ?? MAX_ANNOTATED_NODES;
  const drawn = visibleNodes(model, options.selectedStateId);

  // Layout names are carried down one walk rather than searched for per node:
  // an ancestor search inside a loop over every node is quadratic, and the
  // pages where an overlay matters most are the ones where that is felt.
  const layoutNames = layoutNameByNodeId(model);

  const speaks = drawn.filter(
    (node) =>
      overlayAnnotations(model, node, overlay, { layoutName: layoutNames.get(node.id) }).length > 0,
  );

  if (speaks.length <= limit) {
    return { annotate: new Set(speaks.map((node) => node.id)), total: speaks.length };
  }

  if (options.selectedNodeId) {
    const region = regionAround(model, options.selectedNodeId);
    const inRegion = speaks.filter((node) => region.has(node.id));

    if (inRegion.length > 0 && inRegion.length <= limit) {
      return {
        annotate: new Set(inRegion.map((node) => node.id)),
        total: speaks.length,
        summary: `This overlay has something to say about ${String(
          speaks.length,
        )} elements on this page. It is showing the ${String(
          inRegion.length,
        )} around your selection; select another element to move the region.`,
      };
    }
  }

  const first = speaks.slice(0, limit);
  return {
    annotate: new Set(first.map((node) => node.id)),
    total: speaks.length,
    summary: `This overlay has something to say about ${String(
      speaks.length,
    )} elements on this page. It is showing the first ${String(
      limit,
    )}; select an element to see the region around it instead.`,
  };
}

/** The selected node, everything containing it and everything inside it. */
function regionAround(model: StaticPageModel, nodeId: string): ReadonlySet<string> {
  const ids = new Set<string>();

  for (const ancestor of ancestorsOf(model, nodeId)) ids.add(ancestor.id);

  function walk(node: StaticPageNode): void {
    ids.add(node.id);
    for (const child of node.children ?? []) walk(child);
  }

  function find(nodes: readonly StaticPageNode[]): boolean {
    for (const node of nodes) {
      if (node.id === nodeId) {
        walk(node);
        return true;
      }
      if (find(node.children ?? [])) return true;
    }
    return false;
  }

  find(model.roots ?? []);
  return ids;
}

/** Every node's nearest enclosing layout name, from one walk of the page. */
function layoutNameByNodeId(model: StaticPageModel): ReadonlyMap<string, string> {
  const names = new Map<string, string>();

  function walk(nodes: readonly StaticPageNode[], inherited: string | undefined): void {
    for (const node of nodes) {
      if (inherited) names.set(node.id, inherited);
      const next =
        node.kind === 'LAYOUT' ? (node.sourceName ?? node.label ?? inherited) : inherited;
      walk(node.children ?? [], next);
    }
  }

  walk(model.roots ?? [], undefined);
  return names;
}

/** The nearest enclosing layout's name, which the inheritance overlay reads. */
export function nearestLayoutName(
  model: StaticPageModel,
  node: StaticPageNode,
): string | undefined {
  const layouts = ancestorsOf(model, node.id).filter((ancestor) => ancestor.kind === 'LAYOUT');
  const nearest = layouts[layouts.length - 1];
  return nearest?.sourceName ?? nearest?.label;
}

const WRAPPER_ROLE_WORDS: Readonly<Record<StaticWrapperRef['role'], string>> = {
  FRAGMENT: 'Fragment',
  STRICT_MODE: 'Development wrapper',
  SUSPENSE: 'Suspense boundary',
  CONTEXT_PROVIDER: 'Context provider',
  LIBRARY_PROVIDER: 'Library provider',
  PRIMITIVE_ROOT: 'Component root',
  PORTAL: 'Portal',
  SLOT: 'Pass-through wrapper',
};

const WRAPPER_CONFIDENCE: Readonly<Record<StaticWrapperRef['confidence'], KnowledgeDerivationState>> = {
  PROVEN_TRANSPARENT: 'PROVEN',
  KNOWN_LIBRARY_TRANSPARENT: 'RESOLVED',
  INFERRED_TRANSPARENT: 'INFERRED',
};

/**
 * The wrappers Page View draws through, named for X-ray.
 *
 * An inferred one says so: "draws nothing" is a claim the library's name
 * suggested, not one its source proved.
 */
export function wrapperAnnotations(node: StaticPageNode): XrayAnnotation[] {
  return (node.wrappers ?? []).map((wrapper) => ({
    term: WRAPPER_ROLE_WORDS[wrapper.role],
    detail:
      (wrapper.name ? `${wrapper.name} — ` : '') +
      (wrapper.confidence === 'INFERRED_TRANSPARENT'
        ? 'assumed to draw nothing of its own, from its name'
        : 'draws nothing of its own; its content is shown in its place'),
    derivation: WRAPPER_CONFIDENCE[wrapper.confidence],
  }));
}
