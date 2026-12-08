/**
 * The hierarchy: the default view, for the reader who does not write code.
 *
 * Repository → application → layout → route → what the route contains. It is the
 * shape a non-coder already has in their head, and it is the one view where the
 * arrangement itself carries information, so two rules constrain it.
 *
 * **Folder nesting is not containment.** A directory called `dashboard` holding a
 * file called `settings.tsx` does not establish that one contains the other, and
 * a tree built from paths would present a filing convention as an architectural
 * fact. Every parent–child edge here comes from an evidenced `CONTAINS` or from
 * the framework's own layout routing; a subject whose owner was never established
 * is filed under a row that says exactly that rather than being quietly adopted
 * by the nearest plausible parent.
 *
 * **The rows are flat, and only the open ones are built.** A nested tree has to
 * be assembled whole before any of it can be sent, which defeats the bound; and a
 * tree that expanded everything by default would build ten thousand rows to show
 * forty. Expansion is explicit, closed rows report their child count without
 * enumerating their children, and the response says what it left out.
 */
import { GRAPH_VIEW_CONTRACT_VERSION } from '@procli/contracts';
import type {
  GraphHeader,
  GraphHierarchyResponse,
  GraphHierarchyRow,
  GraphHierarchyRowKind,
  KnowledgeSubjectDto,
} from '@procli/contracts';

import { clampWindow } from './graph-view-projection';
import type { GraphIndex, GraphWindowRequest } from './graph-view-projection';

/**
 * Said where nothing established which application owns a subject.
 *
 * Not "Unknown application", and not an empty string. The honest sentence is that
 * the containment was never established, and it has to read that way in a group
 * header somebody will see with no surrounding explanation.
 */
export const UNATTRIBUTED_ROW_LABEL = 'Application not established';

/** The bands a route's contents are grouped under, in reading order. */
const BANDS: readonly {
  readonly kind: GraphHierarchyRowKind;
  readonly childKind: GraphHierarchyRowKind;
  readonly label: string;
  readonly types: readonly string[];
}[] = [
  {
    kind: 'COMPONENT_BAND',
    childKind: 'COMPONENT',
    label: 'Components',
    types: ['COMPONENT', 'SHARED_COMPONENT'],
  },
  {
    kind: 'ELEMENT_BAND',
    childKind: 'ELEMENT',
    label: 'Visible elements',
    types: ['VISIBLE_ELEMENT', 'ERROR_MESSAGE'],
  },
  {
    kind: 'ACTION_BAND',
    childKind: 'ACTION',
    label: 'Actions',
    types: ['ACTION', 'SERVER_ACTION'],
  },
  {
    kind: 'API_BAND',
    childKind: 'API',
    label: 'APIs and services',
    types: ['API_ENDPOINT', 'ROUTE_HANDLER', 'SERVICE', 'RPC_PROCEDURE', 'GRAPHQL_OPERATION'],
  },
];

/** Subject types that stand for a place a person can be. */
const ROUTE_TYPES = new Set(['ROUTE']);
const OWNER_TYPES = new Set(['REPOSITORY', 'SYSTEM', 'APPLICATION', 'PACKAGE', 'WORKSPACE_PACKAGE']);

export interface GraphHierarchyProjectionInput extends GraphWindowRequest {
  readonly header: GraphHeader;
  /**
   * Row ids the reader has opened.
   *
   * Explicit rather than a depth, because "open these" survives a reload and "open
   * three levels" does not mean the same thing twice as the application changes.
   */
  readonly expandedRowIds?: readonly string[];
}

/**
 * Builds the visible rows.
 *
 * Every row is produced, then the window is taken — which costs a pass over the
 * open part of the tree and buys an honest `eligibleCount`. Counting the closed
 * parts is cheap because a closed row reports its child count from an index
 * rather than by walking.
 */
export function projectGraphHierarchy(
  index: GraphIndex,
  input: GraphHierarchyProjectionInput,
): GraphHierarchyResponse {
  const { limit, offset } = clampWindow(input);
  const expanded = new Set(input.expandedRowIds ?? []);

  const rows: GraphHierarchyRow[] = [];

  const owners = index.graph.subjects
    .filter((subject) => OWNER_TYPES.has(subject.type))
    .sort(byName);

  // Routes whose owner was never established. They are shown under a row that
  // says so rather than being attached to whichever owner sorts first: a guessed
  // parent is a claim about the application's structure.
  const unattributed = index.graph.subjects
    .filter(
      (subject) => ROUTE_TYPES.has(subject.type) && !index.ownerBySubjectId.has(subject.id),
    )
    .sort(byName);

  for (const owner of owners) {
    const ownerRowId = `owner:${owner.id}`;
    const routes = routesOwnedBy(index, owner.id);

    rows.push(
      row({
        id: ownerRowId,
        subjectId: owner.id,
        kind: kindForOwner(owner),
        depth: 0,
        label: owner.humanName,
        technicalName: owner.technicalName,
        derivation: owner.derivation,
        childCount: routes.length,
        expanded: expanded.has(ownerRowId),
        limitationCodes: owner.limitationCodes,
        counts: countsBelow(index, routes),
      }),
    );

    if (!expanded.has(ownerRowId)) continue;

    for (const route of routes) {
      appendRoute({ index, rows, route, depth: 1, expanded });
    }
  }

  if (unattributed.length > 0) {
    const rowId = 'owner:unattributed';

    rows.push(
      row({
        id: rowId,
        kind: 'APPLICATION',
        depth: 0,
        label: UNATTRIBUTED_ROW_LABEL,
        childCount: unattributed.length,
        expanded: expanded.has(rowId),
        // Named as a limitation, so the row is not mistaken for an application
        // the repository actually has.
        limitationCodes: ['APPLICATION_OWNERSHIP_NOT_ESTABLISHED'],
        counts: countsBelow(index, unattributed),
      }),
    );

    if (expanded.has(rowId)) {
      for (const route of unattributed) {
        appendRoute({ index, rows, route, depth: 1, expanded });
      }
    }
  }

  const windowed = rows.slice(offset, offset + limit);

  return {
    version: GRAPH_VIEW_CONTRACT_VERSION,
    header: input.header,
    rows: windowed,
    bound: {
      eligibleCount: rows.length,
      returnedCount: windowed.length,
      truncated: windowed.length < rows.length,
      limit,
      offset,
    },
  };
}

function appendRoute(input: {
  index: GraphIndex;
  rows: GraphHierarchyRow[];
  route: KnowledgeSubjectDto;
  depth: number;
  expanded: ReadonlySet<string>;
}): void {
  const { index, rows, route, depth, expanded } = input;
  const rowId = `route:${route.id}`;

  const bands = BANDS.map((band) => ({
    band,
    children: containedByType(index, route.id, band.types),
  })).filter((entry) => entry.children.length > 0);

  rows.push(
    row({
      id: rowId,
      subjectId: route.id,
      kind: 'ROUTE',
      depth,
      label: route.humanName,
      technicalName: route.technicalName,
      derivation: route.derivation,
      childCount: bands.reduce((total, entry) => total + entry.children.length, 0),
      expanded: expanded.has(rowId),
      limitationCodes: route.limitationCodes,
      counts: countsBelow(index, [route]),
    }),
  );

  if (!expanded.has(rowId)) return;

  for (const entry of bands) {
    const bandRowId = `band:${entry.band.kind}:${route.id}`;

    rows.push(
      row({
        id: bandRowId,
        kind: entry.band.kind,
        depth: depth + 1,
        label: entry.band.label,
        childCount: entry.children.length,
        expanded: expanded.has(bandRowId),
        counts: countsBelow(index, entry.children),
      }),
    );

    if (!expanded.has(bandRowId)) continue;

    for (const child of entry.children) {
      rows.push(
        row({
          id: `subject:${child.id}`,
          subjectId: child.id,
          kind: entry.band.childKind,
          depth: depth + 2,
          label: child.humanName,
          technicalName: child.technicalName,
          derivation: child.derivation,
          childCount: 0,
          expanded: false,
          limitationCodes: child.limitationCodes,
          counts: countsBelow(index, [child]),
        }),
      );
    }
  }
}

interface RowInput {
  id: string;
  subjectId?: string;
  kind: GraphHierarchyRowKind;
  depth: number;
  label: string;
  technicalName?: string;
  derivation?: GraphHierarchyRow['derivation'];
  childCount: number;
  expanded: boolean;
  limitationCodes?: readonly string[];
  counts: { unresolved: number; broken: number };
}

function row(input: RowInput): GraphHierarchyRow {
  return {
    id: input.id,
    subjectId: input.subjectId,
    kind: input.kind,
    depth: input.depth,
    label: input.label,
    technicalName: input.technicalName,
    derivation: input.derivation,
    childCount: input.childCount,
    expandable: input.childCount > 0,
    expanded: input.expanded && input.childCount > 0,
    unresolvedBelow: input.counts.unresolved,
    brokenBelow: input.counts.broken,
    limitationCodes:
      input.limitationCodes && input.limitationCodes.length > 0 ? input.limitationCodes : undefined,
  };
}

/**
 * Unresolved and broken relationships out of a set of subjects.
 *
 * Counted so a closed row can carry the badge that makes a reader open it. A
 * collapsed branch hiding every broken reference underneath it would make the
 * tree's tidiness a reason not to look.
 */
function countsBelow(
  index: GraphIndex,
  subjects: readonly KnowledgeSubjectDto[],
): { unresolved: number; broken: number } {
  let unresolved = 0;
  let broken = 0;

  for (const subject of subjects) {
    for (const relationship of index.outgoing.get(subject.id) ?? []) {
      if (relationship.derivation === 'BROKEN') broken += 1;
      else if (relationship.targetId === undefined) unresolved += 1;
    }
  }

  return { unresolved, broken };
}

function routesOwnedBy(index: GraphIndex, ownerId: string): KnowledgeSubjectDto[] {
  return index.graph.subjects
    .filter(
      (subject) =>
        ROUTE_TYPES.has(subject.type) && index.ownerBySubjectId.get(subject.id) === ownerId,
    )
    .sort(byName);
}

function containedByType(
  index: GraphIndex,
  subjectId: string,
  types: readonly string[],
): KnowledgeSubjectDto[] {
  const found = new Map<string, KnowledgeSubjectDto>();

  for (const relationship of index.outgoing.get(subjectId) ?? []) {
    // Containment and rendering both put something inside a route. An import does
    // not, and never will: a file that imports a modal and never mounts it is a
    // real and common shape, and listing it as something the page contains puts a
    // component on a screen it does not appear on.
    if (
      relationship.type !== 'CONTAINS' &&
      relationship.type !== 'RENDERS' &&
      relationship.type !== 'CONDITIONALLY_DISPLAYS' &&
      relationship.type !== 'DISPLAYS' &&
      relationship.type !== 'INVOKES' &&
      relationship.type !== 'CALLS'
    ) {
      continue;
    }

    if (relationship.targetId === undefined) continue;

    const child = index.subjects.get(relationship.targetId);
    if (!child || !types.includes(child.type)) continue;

    found.set(child.id, child);
  }

  return [...found.values()].sort(byName);
}

function kindForOwner(subject: KnowledgeSubjectDto): GraphHierarchyRowKind {
  if (subject.type === 'REPOSITORY' || subject.type === 'SYSTEM') return 'REPOSITORY';
  if (subject.type === 'APPLICATION') return 'APPLICATION';
  return 'PACKAGE';
}

/** Name, then canonical id. The id tie-break is what makes the order stable. */
function byName(left: KnowledgeSubjectDto, right: KnowledgeSubjectDto): number {
  return left.humanName.localeCompare(right.humanName) || (left.id < right.id ? -1 : 1);
}
