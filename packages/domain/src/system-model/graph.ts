/**
 * Architecture graph construction.
 *
 * The graph is a projection of canonical subjects and normalized
 * relationships. Three things it deliberately does not do:
 *
 * - It does not drop orphans. A service nothing links to is a finding about the
 *   model, not something to tidy away.
 * - It does not break cycles. A cycle is reported so someone can decide whether
 *   it is real.
 * - It does not cover itself in diagnostics. Findings arrive through an
 *   explicit overlay; by default the map shows architecture and behaviour.
 */
import type {
  CanonicalSystemRelationship,
  CanonicalSystemSubject,
  SubjectFindingRef,
  SystemSubjectType,
} from './source.types';
import { dedupeRelationships, normalizeRelationships } from './relationships';
import { LENS_DEFINITIONS, type SystemLens } from './trace';

export type GraphOverlay =
  | 'ARCHITECTURE'
  | 'SECURITY'
  | 'CRITICAL_QUALITY'
  | 'QUALITY_DETAILS'
  | 'ALL_DIAGNOSTICS';

/** Subject types that may appear as graph nodes. */
export const GRAPH_NODE_TYPES: readonly SystemSubjectType[] = [
  'APPLICATION',
  'PACKAGE',
  'CAPABILITY',
  'ROUTE_GROUP',
  'ROUTE',
  'SERVICE',
  'API_ENDPOINT',
  'SERVER_ACTION',
  'RPC_PROCEDURE',
  'GRAPHQL_OPERATION',
  'DATA_STORE',
  'DATA_ENTITY',
  'EXTERNAL_INTEGRATION',
  'AUTH_PROVIDER',
  'ACCESS_CONTROL',
  'SHARED_COMPONENT',
  'BACKGROUND_JOB',
  'QUEUE',
  'SCHEDULE',
  'WEBHOOK',
];

export interface GraphNode {
  readonly id: string;
  readonly subject: CanonicalSystemSubject;
  readonly overlays: readonly { kind: SubjectFindingRef['kind']; count: number }[];
  readonly unresolved: boolean;
  /**
   * The subject that evidence says contains this one.
   *
   * Read from an evidenced `CONTAINS` relationship, never from a folder name.
   * A grouping invented from a path would draw a boundary the repository does
   * not claim, so a subject nothing contains carries no group at all.
   */
  readonly groupId?: string;
}

export interface GraphResult {
  readonly nodes: readonly GraphNode[];
  readonly edges: readonly CanonicalSystemRelationship[];
  /** Nodes with no edge in either direction. Shown, never hidden. */
  readonly orphanNodeIds: readonly string[];
  /** Each cycle as the node ids it passes through. */
  readonly cycles: readonly (readonly string[])[];
  readonly overlay: GraphOverlay;
  /** True when a node budget cut the result; the interface has to say so. */
  readonly truncated: boolean;
  /**
   * Eligible nodes before the budget was applied.
   *
   * A truncated map that only says "truncated" leaves the reader guessing
   * whether they are missing two subjects or two thousand.
   */
  readonly eligibleNodeCount: number;
  /** The focus the neighbourhood was restricted to, echoed back. */
  readonly focusSubjectId?: string;
  /** The depth that focus was expanded to. Absent when there is no focus. */
  readonly neighbourDepth?: number;
  /** The lens this graph was filtered for. */
  readonly lens: SystemLens;
}

export interface GraphOptions {
  readonly overlay?: GraphOverlay;
  /**
   * The lens to draw.
   *
   * A lens is a filter over the same graph: it narrows which subject types and
   * relationship types are drawn and changes nothing about what either means.
   * The runtime lens hides `IMPORTS` because an import is not behaviour, not
   * because imports stopped existing.
   */
  readonly lens?: SystemLens;
  /** Maximum nodes to return. A truncated graph is labelled, not silent. */
  readonly maxNodes?: number;
  /** Restricts to a subject and its neighbours, for the neighbourhood view. */
  readonly focusSubjectId?: string;
  readonly neighbourDepth?: number;
}

/** Whether a subject is eligible to be drawn. */
export function isNodeEligible(subject: CanonicalSystemSubject): boolean {
  if (!GRAPH_NODE_TYPES.includes(subject.subjectType)) return false;
  if (subject.lifecycleState === 'REMOVED' || subject.lifecycleState === 'SUPERSEDED') return false;
  // A subject with no evidence at all and no declaration is not a thing we know
  // exists; drawing it would invent structure.
  return subject.evidence.length > 0 || subject.origin === 'DECLARATION';
}

/** Whether an edge may be drawn — an unresolved target still qualifies. */
export function isEdgeEligible(
  relationship: CanonicalSystemRelationship,
  nodeIds: ReadonlySet<string>,
): boolean {
  if (!nodeIds.has(relationship.sourceSubjectId)) return false;
  if (relationship.targetSubjectId) return nodeIds.has(relationship.targetSubjectId);
  return Boolean(relationship.unresolvedTargetRef);
}

/**
 * Builds the graph for a snapshot.
 *
 * Overlay counts come from Audit and Quality; the graph never re-derives a
 * severity, and a node with no findings shows no badge rather than a
 * reassuring green one.
 */
export function buildGraph(
  subjects: readonly CanonicalSystemSubject[],
  relationships: readonly CanonicalSystemRelationship[],
  findings: readonly SubjectFindingRef[],
  options: GraphOptions = {},
): GraphResult {
  const overlay = options.overlay ?? 'ARCHITECTURE';
  const lens = LENS_DEFINITIONS[options.lens ?? 'ARCHITECTURE'];
  const lensSubjectTypes = lens.subjectTypes ? new Set(lens.subjectTypes) : undefined;
  const lensRelationshipTypes = lens.relationshipTypes
    ? new Set(lens.relationshipTypes)
    : undefined;

  const eligible = subjects
    .filter(isNodeEligible)
    .filter((subject) => !lensSubjectTypes || lensSubjectTypes.has(subject.subjectType));

  const focused = options.focusSubjectId
    ? restrictToNeighbourhood(eligible, relationships, options.focusSubjectId, options.neighbourDepth ?? 1)
    : eligible;

  const maxNodes = options.maxNodes ?? 400;
  const truncated = focused.length > maxNodes;
  const kept = truncated ? focused.slice(0, maxNodes) : focused;
  const nodeIds = new Set(kept.map((subject) => subject.id));

  const edges = dedupeRelationships(normalizeRelationships(relationships)).filter(
    (relationship) =>
      isEdgeEligible(relationship, nodeIds) &&
      (!lensRelationshipTypes || lensRelationshipTypes.has(relationship.relationshipType)),
  );

  const connected = new Set<string>();
  for (const edge of edges) {
    connected.add(edge.sourceSubjectId);
    if (edge.targetSubjectId) connected.add(edge.targetSubjectId);
  }

  const groups = containmentGroups(edges, nodeIds);

  const nodes: GraphNode[] = kept.map((subject) => ({
    id: subject.id,
    subject,
    overlays: overlayBadges(subject.id, findings, overlay),
    unresolved: subject.lifecycleState === 'UNRESOLVED',
    groupId: groups.get(subject.id),
  }));

  return {
    nodes,
    edges,
    orphanNodeIds: kept.filter((subject) => !connected.has(subject.id)).map((subject) => subject.id),
    cycles: findCycles(kept.map((subject) => subject.id), edges),
    overlay,
    truncated,
    eligibleNodeCount: focused.length,
    lens: options.lens ?? 'ARCHITECTURE',
    focusSubjectId: options.focusSubjectId,
    neighbourDepth: options.focusSubjectId ? (options.neighbourDepth ?? 1) : undefined,
  };
}

/**
 * The container of each node, taken from evidenced `CONTAINS` edges.
 *
 * A subject contained by two sources keeps the first in edge order rather than
 * being assigned to both: the map draws one boundary per node, and choosing
 * between two evidenced containers is not the graph's decision to make.
 */
function containmentGroups(
  edges: readonly CanonicalSystemRelationship[],
  nodeIds: ReadonlySet<string>,
): Map<string, string> {
  const groups = new Map<string, string>();

  for (const edge of edges) {
    if (edge.relationshipType !== 'CONTAINS') continue;
    if (!edge.targetSubjectId) continue;
    if (!nodeIds.has(edge.sourceSubjectId) || !nodeIds.has(edge.targetSubjectId)) continue;
    if (groups.has(edge.targetSubjectId)) continue;
    groups.set(edge.targetSubjectId, edge.sourceSubjectId);
  }

  return groups;
}

function overlayBadges(
  subjectId: string,
  findings: readonly SubjectFindingRef[],
  overlay: GraphOverlay,
): { kind: SubjectFindingRef['kind']; count: number }[] {
  if (overlay === 'ARCHITECTURE') return [];

  const kinds: SubjectFindingRef['kind'][] =
    overlay === 'SECURITY'
      ? ['SECURITY']
      : overlay === 'CRITICAL_QUALITY'
        ? ['CRITICAL_QUALITY']
        : overlay === 'QUALITY_DETAILS'
          ? ['QUALITY', 'CRITICAL_QUALITY']
          : ['SECURITY', 'CRITICAL_QUALITY', 'QUALITY'];

  return findings
    .filter((finding) => finding.subjectId === subjectId && kinds.includes(finding.kind))
    .map((finding) => ({ kind: finding.kind, count: finding.count }));
}

function restrictToNeighbourhood(
  subjects: readonly CanonicalSystemSubject[],
  relationships: readonly CanonicalSystemRelationship[],
  focusId: string,
  depth: number,
): CanonicalSystemSubject[] {
  const included = new Set<string>([focusId]);
  let frontier = new Set<string>([focusId]);

  for (let step = 0; step < depth; step += 1) {
    const next = new Set<string>();

    for (const relationship of relationships) {
      if (frontier.has(relationship.sourceSubjectId) && relationship.targetSubjectId) {
        if (!included.has(relationship.targetSubjectId)) next.add(relationship.targetSubjectId);
      }
      if (relationship.targetSubjectId && frontier.has(relationship.targetSubjectId)) {
        if (!included.has(relationship.sourceSubjectId)) next.add(relationship.sourceSubjectId);
      }
    }

    for (const id of next) included.add(id);
    frontier = next;
  }

  return subjects.filter((subject) => included.has(subject.id));
}

/**
 * Finds cycles with an iterative depth-first search.
 *
 * Reported rather than resolved: a cycle between two services may be a genuine
 * design problem or a false edge from an over-eager extractor, and the graph is
 * not the place to decide which.
 */
export function findCycles(
  nodeIds: readonly string[],
  edges: readonly CanonicalSystemRelationship[],
): string[][] {
  const adjacency = new Map<string, string[]>();
  for (const id of nodeIds) adjacency.set(id, []);

  for (const edge of edges) {
    if (!edge.targetSubjectId) continue;
    adjacency.get(edge.sourceSubjectId)?.push(edge.targetSubjectId);
  }

  const cycles: string[][] = [];
  const seen = new Set<string>();
  const stack: string[] = [];
  const onStack = new Set<string>();

  function visit(start: string): void {
    const frames: { node: string; index: number }[] = [{ node: start, index: 0 }];
    stack.length = 0;

    while (frames.length > 0) {
      const frame = frames[frames.length - 1]!;

      if (frame.index === 0) {
        if (seen.has(frame.node) && !onStack.has(frame.node)) {
          frames.pop();
          continue;
        }
        seen.add(frame.node);
        onStack.add(frame.node);
        stack.push(frame.node);
      }

      const neighbours = adjacency.get(frame.node) ?? [];

      if (frame.index >= neighbours.length) {
        onStack.delete(frame.node);
        stack.pop();
        frames.pop();
        continue;
      }

      const neighbour = neighbours[frame.index]!;
      frame.index += 1;

      if (onStack.has(neighbour)) {
        const from = stack.indexOf(neighbour);
        if (from >= 0) cycles.push([...stack.slice(from), neighbour]);
        continue;
      }

      if (!seen.has(neighbour)) frames.push({ node: neighbour, index: 0 });
    }
  }

  for (const id of nodeIds) {
    if (!seen.has(id)) visit(id);
  }

  return dedupeCycles(cycles);
}

function dedupeCycles(cycles: readonly string[][]): string[][] {
  const byKey = new Map<string, string[]>();

  for (const cycle of cycles) {
    const key = [...cycle].sort().join('>');
    if (!byKey.has(key)) byKey.set(key, cycle);
  }

  return [...byKey.values()];
}

/** The shortest path between two subjects, or nothing if none exists. */
export function findPath(
  edges: readonly CanonicalSystemRelationship[],
  fromId: string,
  toId: string,
): string[] | undefined {
  const adjacency = new Map<string, string[]>();

  for (const edge of edges) {
    if (!edge.targetSubjectId) continue;
    const list = adjacency.get(edge.sourceSubjectId) ?? [];
    list.push(edge.targetSubjectId);
    adjacency.set(edge.sourceSubjectId, list);
  }

  const queue: string[][] = [[fromId]];
  const seen = new Set<string>([fromId]);

  while (queue.length > 0) {
    const path = queue.shift()!;
    const tail = path[path.length - 1]!;
    if (tail === toId) return path;

    for (const next of adjacency.get(tail) ?? []) {
      if (seen.has(next)) continue;
      seen.add(next);
      queue.push([...path, next]);
    }
  }

  return undefined;
}
