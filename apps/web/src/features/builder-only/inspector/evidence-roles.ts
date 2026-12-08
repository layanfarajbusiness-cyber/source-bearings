/**
 * Every reference behind an element, and what each one is doing there.
 *
 * A selected element rarely has one piece of evidence. A component has two —
 * the line where it is used and the line where it is declared, in different
 * files — and once its conditions, actions and styles are counted a single
 * control can carry six ranges. Showing the first and listing the rest as
 * paths, which is what this panel used to do, answers the easy half of the
 * question: a reader who wants to see the handler is shown the `<button>`.
 *
 * So references are classified and grouped. The classification is structural,
 * never textual. A reference attached to a state is a condition because it is
 * attached to a state; a reference carrying a symbol name on a node that names
 * a component is that component's declaration because that is where the
 * extractor puts it. Nothing here reads a label and guesses from the words in
 * it — a label is prose, prose changes, and a grouping built on prose starts
 * filing handlers under styles the first time someone rewords an extractor.
 *
 * Each entry also carries why the range is relevant. A code window with no
 * sentence beside it asks the reader to work out what they are looking at,
 * which is the whole job this product is supposed to be doing for them.
 */
import type {
  EvidenceRef,
  StaticPageAction,
  StaticPageModel,
  StaticPageNode,
  StaticPageState,
} from '@procli/contracts';

export type EvidenceRole =
  | 'ELEMENT'
  | 'COMPONENT_CALL_SITE'
  | 'COMPONENT_DEFINITION'
  | 'CONDITION'
  | 'ACTION'
  | 'STYLE';

export interface EvidenceEntry {
  readonly ref: EvidenceRef;
  readonly role: EvidenceRole;
  /** Why this range matters to the selected element, in one sentence. */
  readonly relevance: string;
}

export interface EvidenceGroup {
  readonly role: EvidenceRole;
  readonly title: string;
  readonly entries: readonly EvidenceEntry[];
}

export const EVIDENCE_ROLE_TITLES: Readonly<Record<EvidenceRole, string>> = {
  ELEMENT: 'Where this element is written',
  COMPONENT_CALL_SITE: 'Where this component is used',
  COMPONENT_DEFINITION: 'Where this component is defined',
  CONDITION: 'The condition that governs it',
  ACTION: 'What it is wired to',
  STYLE: 'Where its styling comes from',
};

/** The fixed order groups appear in: the element, then outwards from it. */
const ROLE_ORDER: readonly EvidenceRole[] = [
  'ELEMENT',
  'COMPONENT_CALL_SITE',
  'COMPONENT_DEFINITION',
  'CONDITION',
  'ACTION',
  'STYLE',
];

/**
 * The declaration reference on a node, if the extractor resolved one.
 *
 * A resolved component carries a second reference with the declared symbol's
 * name on it, in the file the import led to. That symbol name is the marker:
 * the extractor sets it when — and only when — it followed an import to a
 * declaration it could read. Its absence is what "Source Bearings did not resolve this
 * component" looks like in the data, and the interface must not paper over it.
 */
export function definitionRef(node: StaticPageNode): EvidenceRef | undefined {
  if (!node.sourceName) return undefined;
  return (node.evidence ?? []).find((ref) => typeof ref.symbolName === 'string' && ref.symbolName.length > 0);
}

function statesOf(model: StaticPageModel, node: StaticPageNode): readonly StaticPageState[] {
  return (model.states ?? []).filter((state) => (node.stateIds ?? []).includes(state.id));
}

function actionsOf(model: StaticPageModel, node: StaticPageNode): readonly StaticPageAction[] {
  return (model.actions ?? []).filter((action) => (node.actionIds ?? []).includes(action.id));
}

/**
 * Every reference behind one element, classified, de-duplicated, in a fixed
 * order.
 *
 * De-duplication keeps the first role a reference was seen under. One range
 * can legitimately be both where an element is written and where its action is
 * bound — a link is its own destination — and listing it twice would make a
 * reader believe there are two places to look.
 */
export function evidenceForNode(
  model: StaticPageModel,
  node: StaticPageNode,
): readonly EvidenceEntry[] {
  const entries: EvidenceEntry[] = [];
  const seen = new Set<string>();

  function add(ref: EvidenceRef | undefined, role: EvidenceRole, relevance: string): void {
    if (!ref || seen.has(ref.id)) return;
    seen.add(ref.id);
    entries.push({ ref, role, relevance });
  }

  const definition = definitionRef(node);
  const own = node.evidence ?? [];

  for (const ref of own) {
    if (definition && ref.id === definition.id) continue;

    if (definition) {
      add(
        ref,
        'COMPONENT_CALL_SITE',
        `Where \`${node.sourceName ?? 'this component'}\` is placed on this page.`,
      );
    } else {
      add(ref, 'ELEMENT', 'The lines that produced this element.');
    }
  }

  add(
    definition,
    'COMPONENT_DEFINITION',
    `Where \`${definition?.symbolName ?? node.sourceName ?? 'it'}\` is declared. Changing it changes every page that uses it.`,
  );

  for (const state of statesOf(model, node)) {
    for (const ref of state.evidence ?? []) {
      add(ref, 'CONDITION', `The source of the condition behind "${state.label}".`);
    }
  }

  for (const action of actionsOf(model, node)) {
    for (const ref of action.evidence ?? []) {
      add(ref, 'ACTION', `Where the source wires "${action.label}".`);
    }
  }

  for (const token of node.styles ?? []) {
    add(
      token.evidence,
      'STYLE',
      `Where \`${token.property}\` is set for this element.`,
    );
  }

  return entries;
}

/** The same entries, grouped by role, with empty groups left out. */
export function groupEvidence(entries: readonly EvidenceEntry[]): readonly EvidenceGroup[] {
  return ROLE_ORDER.map((role) => ({
    role,
    title: EVIDENCE_ROLE_TITLES[role],
    entries: entries.filter((entry) => entry.role === role),
  })).filter((group) => group.entries.length > 0);
}

/**
 * Whether this reader may see source at all.
 *
 * Read from the payload rather than from a role check repeated here. Redaction
 * strips the path, line range and symbol from every reference before the page
 * is served, so a model whose references carry no location at all is a model
 * served to somebody who may not see the repository — and the interface must
 * say "not shown" rather than "no code recorded", which is the same panel with
 * the opposite meaning.
 *
 * A model with no references whatsoever is a different case and reports
 * `true`: nothing was withheld, there was simply nothing to withhold.
 */
export function sourceIsVisible(model: StaticPageModel): boolean {
  let sawReference = false;

  function look(nodes: readonly StaticPageNode[]): boolean {
    for (const node of nodes) {
      for (const ref of node.evidence ?? []) {
        sawReference = true;
        if (ref.path) return true;
      }
      if (look(node.children ?? [])) return true;
    }
    return false;
  }

  if (look(model.roots ?? [])) return true;
  return !sawReference;
}

/**
 * A reference's location, as a reader would quote it.
 *
 * Absent for a reader without source permission, which reads correctly rather
 * than as a file at the root of the repository: redaction removes the path,
 * and a location string built from an absent path would invent one.
 */
export function evidenceLocation(ref: EvidenceRef): string | undefined {
  if (!ref.path) return undefined;
  if (ref.startLine === undefined) return ref.path;
  if (ref.endLine === undefined || ref.endLine === ref.startLine) {
    return `${ref.path}:${String(ref.startLine)}`;
  }
  return `${ref.path}:${String(ref.startLine)}-${String(ref.endLine)}`;
}
