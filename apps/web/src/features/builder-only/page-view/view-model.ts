import type {
  KnowledgeDerivationState,
  StaticPageModel,
  StaticPageNode,
  StaticPageNodeKind,
  StaticPageState,
  StaticTextContent,
} from '@procli/contracts';

/**
 * Reading a `StaticPageModel`, with no React in sight.
 *
 * Everything here is a pure function over contract data. That is not tidiness
 * for its own sake: the vitest configuration compiles `tests/**\/*.test.ts`,
 * so the parts of this feature that can be tested by calling them are worth
 * far more than the parts that can only be tested by mounting them. The
 * components in this directory are thin wrappers over these functions.
 */

export type PageViewMode = 'PAGE' | 'XRAY';

export const PAGE_VIEW_MODES: ReadonlyArray<{
  readonly id: PageViewMode;
  readonly label: string;
  readonly description: string;
}> = [
  {
    id: 'PAGE',
    label: 'Page View',
    description: 'The route as the source establishes it, with nothing added.',
  },
  {
    id: 'XRAY',
    label: 'X-ray View',
    description: 'The same page, with one layer of explanation drawn over it.',
  },
];

/**
 * The word each primitive is called on screen.
 *
 * A builder reading their own page should not have to learn the extractor's
 * vocabulary to use it, so `REGION` reads as "Region" and `UNKNOWN` reads as
 * "Unknown region" — which is a claim, and is meant to be.
 */
export const NODE_KIND_WORDS: Readonly<Record<StaticPageNodeKind, string>> = {
  PAGE: 'Page',
  LAYOUT: 'Layout',
  REGION: 'Region',
  TEXT: 'Text',
  HEADING: 'Heading',
  LINK: 'Link',
  BUTTON: 'Control',
  FORM: 'Form',
  FIELD: 'Field',
  IMAGE: 'Image',
  ICON: 'Icon',
  LIST: 'List',
  TABLE: 'Table',
  DIALOG: 'Dialog',
  COMPONENT: 'Bounded component',
  UNKNOWN: 'Unknown region',
};

/** The five derivation words, said the way the accuracy contract says them. */
export const DERIVATION_WORDS: Readonly<Record<KnowledgeDerivationState, string>> = {
  PROVEN: 'Proven',
  RESOLVED: 'Resolved',
  INFERRED: 'Inferred',
  UNKNOWN: 'Unknown',
  BROKEN: 'Broken',
};

/** Every node in the model, outermost first, depth-first. */
export function collectNodes(model: StaticPageModel): readonly StaticPageNode[] {
  const out: StaticPageNode[] = [];

  function walk(nodes: readonly StaticPageNode[]): void {
    for (const node of nodes) {
      out.push(node);
      walk(node.children ?? []);
    }
  }

  walk(model.roots ?? []);
  return out;
}

export function nodeIds(model: StaticPageModel): readonly string[] {
  return collectNodes(model).map((node) => node.id);
}

/**
 * Whether a node is drawn in the chosen state.
 *
 * An empty `stateIds` means "present in every state", which is what makes the
 * common case — most of a page — survive a state switch untouched. A node that
 * names states appears only in those, so two mutually exclusive branches never
 * show at once.
 */
export function isNodeInState(node: StaticPageNode, selectedStateId?: string): boolean {
  const states = node.stateIds ?? [];
  if (states.length === 0) return true;
  if (!selectedStateId) return false;
  return states.includes(selectedStateId);
}

/** The states a node belongs to, resolved against the model. */
export function statesOfNode(
  model: StaticPageModel,
  node: StaticPageNode,
): readonly StaticPageState[] {
  return (model.states ?? []).filter((state) => (node.stateIds ?? []).includes(state.id));
}

/**
 * What a node says.
 *
 * A literal is the text the source proves. A `dynamicDescription` is not text
 * at all — it is a description of text that only a running application has —
 * so it comes back marked, and the renderer draws it as a placeholder. The
 * alternative, inventing three plausible rows, would make the page look
 * finished at exactly the point it is least known.
 */
export type NodeTextReading =
  | { readonly kind: 'LITERAL'; readonly value: string; readonly derivation: KnowledgeDerivationState }
  | { readonly kind: 'DYNAMIC'; readonly description: string; readonly derivation: KnowledgeDerivationState }
  | { readonly kind: 'NONE' };

export function readNodeText(text: StaticTextContent | undefined): NodeTextReading {
  if (!text) return { kind: 'NONE' };
  if (typeof text.literal === 'string') {
    return { kind: 'LITERAL', value: text.literal, derivation: text.derivation };
  }
  if (typeof text.dynamicDescription === 'string') {
    return { kind: 'DYNAMIC', description: text.dynamicDescription, derivation: text.derivation };
  }
  return { kind: 'NONE' };
}

/**
 * The name a screen reader announces for a node.
 *
 * It always starts with the kind, because in a replica the visual cue that
 * tells a sighted reader "this is a control, not a sentence" is the only cue
 * there is, and it does not survive being read aloud.
 */
export function nodeAccessibleName(node: StaticPageNode): string {
  const kind = NODE_KIND_WORDS[node.kind] ?? 'Element';
  const text = readNodeText(node.text);
  const detail =
    node.label ??
    (text.kind === 'LITERAL' ? text.value : undefined) ??
    (text.kind === 'DYNAMIC' ? text.description : undefined) ??
    node.sourceName;

  return detail ? `${kind} — ${detail}` : kind;
}

/** A heading level the renderer is willing to draw, from a property that may say anything. */
export function headingLevel(node: StaticPageNode): 1 | 2 | 3 | 4 | 5 | 6 {
  const raw = Number.parseInt(node.properties?.level ?? '', 10);
  if (raw >= 1 && raw <= 6) return raw as 1 | 2 | 3 | 4 | 5 | 6;
  return 2;
}

/** Properties as ordered pairs, so the renderer never iterates an object it was handed. */
export function propertyPairs(node: StaticPageNode): ReadonlyArray<readonly [string, string]> {
  const properties = node.properties;
  if (!properties) return [];
  return Object.keys(properties)
    .sort()
    .map((key) => [key, String(properties[key])] as const);
}

/** A node the reader can be told nothing about is still shown, and still says so. */
export function isUnattributed(node: StaticPageNode): boolean {
  return (node.evidence ?? []).length === 0;
}
