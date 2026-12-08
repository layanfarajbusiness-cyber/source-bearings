/**
 * The bounded views of the graph.
 *
 * One rule shapes every function here: a response says what it left out. The
 * counts are computed over the whole eligible set and only then is the window
 * taken, which costs a full pass and buys the one thing a reader needs — the
 * ability to know whether they have seen the application or a fragment of it. A
 * response carrying forty of six hundred routes with no way to tell is worse
 * than an error, because the reader acts on it.
 *
 * A second rule, less obvious and just as load-bearing: filtering and bounding
 * happen over indexes built once, not over the graph repeatedly. The natural
 * implementation of "how many relationships does this subject have" is a filter
 * over every relationship, which on ten thousand subjects and thirty thousand
 * relationships is three hundred million comparisons for one page of a hundred
 * rows. The indexes are built in one pass and every later question reads them.
 *
 * Nothing here reads a repository.
 */
import {
  GRAPH_DEFAULT_LIMIT,
  GRAPH_DEFAULT_NEIGHBOURHOOD_DEPTH,
  GRAPH_DEFAULT_NEIGHBOURHOOD_NODES,
  GRAPH_MAX_LIMIT,
  GRAPH_MAX_NEIGHBOURHOOD_DEPTH,
  GRAPH_MAX_NEIGHBOURHOOD_NODES,
  GRAPH_VIEW_CONTRACT_VERSION,
} from '@procli/contracts';
import type {
  ApplicationKnowledgeGraphDto,
  GraphBound,
  GraphFilters,
  GraphHeader,
  GraphNeighbourhoodEdge,
  GraphNeighbourhoodNode,
  GraphNeighbourhoodResponse,
  GraphTableResponse,
  GraphTableRow,
  KnowledgeDerivationState,
  KnowledgeRelationshipDto,
  KnowledgeSubjectDto,
  SystemRelationshipType,
} from '@procli/contracts';
import { describeGraphShape } from '@procli/domain/application-knowledge';

/**
 * Plain language for each relationship, in the second person where it helps.
 *
 * Exhaustive over the vocabulary by construction: the map is a total `Record`, so
 * adding a relationship without deciding how to say it in English is a type
 * error rather than an edge that renders as `CONDITIONALLY_DISPLAYS` on a map a
 * non-coder is reading.
 */
const PLAIN_LABELS: Readonly<Record<SystemRelationshipType, string>> = {
  AFFECTS: 'affects',
  AUTHENTICATES_WITH: 'checks who you are using',
  AUTHORIZES: 'checks whether you are allowed',
  CALLS: 'calls',
  CATCHES: 'handles failures from',
  CONDITIONALLY_DISPLAYS: 'shows, but only sometimes',
  CONSUMES: 'listens for',
  CONTAINS: 'contains',
  DECLARES: 'declares',
  DELETES: 'deletes from',
  DEPENDS_ON: 'depends on',
  DISPLAYS: 'shows',
  EMITS: 'sends out',
  ENFORCES: 'applies a limit from',
  EVIDENCED_BY: 'is backed by',
  EXPORTS: 'makes available',
  FALLS_BACK: 'falls back to',
  HANDLES: 'answers requests at',
  IMPLEMENTS: 'implements',
  IMPORTS: 'imports',
  INHERITS: 'inherits from',
  INVOKES: 'runs',
  NAVIGATES: 'links to',
  PROVES: 'proves',
  PUBLISHES: 'publishes to',
  READS: 'reads from',
  RECEIVES_WEBHOOK: 'receives calls from',
  REDIRECTS: 'sends you to',
  RENDERS: 'shows',
  RETRIES: 'retries',
  SATISFIES: 'satisfies',
  SCHEDULES: 'schedules',
  SENDS_WEBHOOK: 'calls out to',
  STORES_IN: 'stores data in',
  SUBMITS: 'submits to',
  TESTED_BY: 'is tested by',
  TESTS: 'tests',
  TRANSFERS_TO: 'passes data to',
  TRANSFORMS: 'reshapes',
  TRIGGERS: 'starts',
  UNRESOLVED_REFERENCE_TO: 'refers to something that could not be followed',
  USES: 'uses',
  VALIDATES: 'checks the input of',
  WRITES: 'writes to',
};

export function plainLabelFor(type: SystemRelationshipType): string {
  return PLAIN_LABELS[type];
}

/**
 * Subject types that own other subjects.
 *
 * Read from the canonical type rather than guessed from a path, because a path
 * beginning `apps/` is a convention and an application boundary is a fact.
 */
const OWNER_TYPES = new Set(['REPOSITORY', 'SYSTEM', 'APPLICATION', 'PACKAGE', 'WORKSPACE_PACKAGE']);

/**
 * Everything the bounded views need, indexed once.
 *
 * Built per request rather than cached, because a cached index that disagrees
 * with the graph it describes is the one failure mode worse than rebuilding it.
 */
export interface GraphIndex {
  readonly graph: ApplicationKnowledgeGraphDto;
  readonly subjects: ReadonlyMap<string, KnowledgeSubjectDto>;
  readonly outgoing: ReadonlyMap<string, readonly KnowledgeRelationshipDto[]>;
  readonly incoming: ReadonlyMap<string, readonly KnowledgeRelationshipDto[]>;
  /** Owner subject id per owned subject, where containment is evidenced. */
  readonly ownerBySubjectId: ReadonlyMap<string, string>;
  /** Lowercased searchable text per subject, built once rather than per keystroke. */
  readonly haystacks: ReadonlyMap<string, string>;
}

export function buildGraphIndex(graph: ApplicationKnowledgeGraphDto): GraphIndex {
  const subjects = new Map(graph.subjects.map((subject) => [subject.id, subject]));

  const outgoing = new Map<string, KnowledgeRelationshipDto[]>();
  const incoming = new Map<string, KnowledgeRelationshipDto[]>();
  const ownerBySubjectId = new Map<string, string>();

  for (const relationship of graph.relationships) {
    const from = outgoing.get(relationship.sourceId);
    if (from) from.push(relationship);
    else outgoing.set(relationship.sourceId, [relationship]);

    if (relationship.targetId === undefined) continue;

    const to = incoming.get(relationship.targetId);
    if (to) to.push(relationship);
    else incoming.set(relationship.targetId, [relationship]);

    if (relationship.type !== 'CONTAINS') continue;

    const owner = subjects.get(relationship.sourceId);
    if (!owner || !OWNER_TYPES.has(owner.type)) continue;

    // Lowest-sorting owner wins where several claim the same subject, so a
    // reordered graph files it the same way and the table does not reshuffle
    // between identical requests.
    const existing = ownerBySubjectId.get(relationship.targetId);
    if (existing === undefined || owner.id < existing) {
      ownerBySubjectId.set(relationship.targetId, owner.id);
    }
  }

  // Built here rather than at query time. A table that concatenated a subject's
  // name, path and type on every keystroke does ten thousand string builds per
  // character typed; doing it once is the difference between a usable filter and
  // a hanging one.
  const haystacks = new Map<string, string>();
  for (const subject of graph.subjects) {
    const parts = [subject.humanName, subject.technicalName ?? '', subject.type];
    for (const evidence of subject.evidence) {
      if (evidence.path) parts.push(evidence.path);
      if (evidence.symbolName) parts.push(evidence.symbolName);
    }
    haystacks.set(subject.id, parts.join(' \u0000 ').toLowerCase());
  }

  return { graph, subjects, outgoing, incoming, ownerBySubjectId, haystacks };
}

/* ------------------------------------------------------------------ header */

export interface GraphHeaderInput {
  readonly applicationName: string;
  readonly commitSha?: string;
  readonly branch?: string;
  readonly analysedAt?: string;
  readonly freshness?: GraphHeader['freshness'];
}

export function projectGraphHeader(
  index: GraphIndex,
  input: GraphHeaderInput,
): GraphHeader {
  let unresolvedCount = 0;
  let brokenCount = 0;

  for (const relationship of index.graph.relationships) {
    if (relationship.derivation === 'BROKEN') brokenCount += 1;
    else if (relationship.targetId === undefined) unresolvedCount += 1;
  }

  return {
    applicationName: input.applicationName,
    snapshotId: index.graph.snapshotId,
    commitSha: input.commitSha,
    branch: input.branch,
    analysedAt: input.analysedAt,
    // `UNKNOWN` unless something has actually checked. Defaulting to `FRESH`
    // would tell a reader the analysis is current on the strength of nothing.
    freshness: input.freshness ?? 'UNKNOWN',
    coverage: index.graph.coverage,
    unresolvedCount,
    brokenCount,
    subjectCount: index.graph.subjects.length,
    relationshipCount: index.graph.relationships.length,
  };
}

/* ------------------------------------------------------------------- table */

export interface GraphWindowRequest {
  readonly filters?: GraphFilters;
  readonly limit?: number;
  readonly offset?: number;
}

/**
 * Clamps a requested window.
 *
 * A limit a caller can raise without bound is not a limit, so a request for more
 * than the maximum gets the maximum rather than an error — an error here would
 * make a client that asks for too much show nothing instead of showing a lot,
 * and the response says what it left out either way.
 */
export function clampWindow(request: GraphWindowRequest): { limit: number; offset: number } {
  const requested = request.limit ?? GRAPH_DEFAULT_LIMIT;
  const limit = Number.isFinite(requested)
    ? Math.min(GRAPH_MAX_LIMIT, Math.max(1, Math.floor(requested)))
    : GRAPH_DEFAULT_LIMIT;

  const requestedOffset = request.offset ?? 0;
  const offset = Number.isFinite(requestedOffset)
    ? Math.max(0, Math.floor(requestedOffset))
    : 0;

  return { limit, offset };
}

function boundOf(input: {
  eligibleCount: number;
  returnedCount: number;
  limit: number;
  offset: number;
}): GraphBound {
  return {
    eligibleCount: input.eligibleCount,
    returnedCount: input.returnedCount,
    truncated: input.returnedCount < input.eligibleCount,
    limit: input.limit,
    offset: input.offset,
  };
}

const DERIVATION_COST: Readonly<Record<KnowledgeDerivationState, number>> = {
  PROVEN: 0,
  RESOLVED: 1,
  INFERRED: 3,
  UNKNOWN: 5,
  BROKEN: 8,
};

/**
 * Whether one subject survives the filters.
 *
 * Every clause is a narrowing, and an absent clause narrows nothing — so an
 * empty filter set returns everything, which is what an unparameterised request
 * means. An empty *array* is treated as absent for the same reason: a UI that
 * deselects every type is asking for no constraint, not for nothing.
 */
function matches(
  index: GraphIndex,
  subject: KnowledgeSubjectDto,
  filters: GraphFilters,
): boolean {
  if (filters.subjectTypes?.length && !filters.subjectTypes.includes(subject.type)) return false;
  if (filters.derivations?.length && !filters.derivations.includes(subject.derivation)) return false;

  if (filters.ownerIds?.length) {
    const owner = index.ownerBySubjectId.get(subject.id);
    if (owner === undefined || !filters.ownerIds.includes(owner)) return false;
  }

  if (filters.query) {
    const haystack = index.haystacks.get(subject.id) ?? '';
    // Every term must appear. An any-term match on a two-word query returns
    // most of the repository, which reads as a broken filter.
    for (const term of filters.query.toLowerCase().split(/\s+/).filter(Boolean)) {
      if (!haystack.includes(term)) return false;
    }
  }

  if (filters.resolution?.length) {
    const outgoing = index.outgoing.get(subject.id) ?? [];
    const hasBroken = outgoing.some((relationship) => relationship.derivation === 'BROKEN');
    const hasUnresolved = outgoing.some(
      (relationship) => relationship.targetId === undefined && relationship.derivation !== 'BROKEN',
    );

    const wanted = filters.resolution;
    const satisfied =
      (wanted.includes('BROKEN') && hasBroken) ||
      (wanted.includes('UNRESOLVED') && hasUnresolved) ||
      (wanted.includes('RESOLVED') && !hasBroken && !hasUnresolved);

    if (!satisfied) return false;
  }

  return true;
}

function relationshipCountOf(index: GraphIndex, subjectId: string): number {
  return (
    (index.outgoing.get(subjectId)?.length ?? 0) + (index.incoming.get(subjectId)?.length ?? 0)
  );
}

export interface GraphTableProjectionInput extends GraphWindowRequest {
  readonly header: GraphHeader;
  /** False for a reader not entitled to see where evidence lives. */
  readonly includeSourcePaths: boolean;
}

export function projectGraphTable(
  index: GraphIndex,
  input: GraphTableProjectionInput,
): GraphTableResponse {
  const filters = input.filters ?? {};
  const { limit, offset } = clampWindow(input);

  const eligible = index.graph.subjects.filter((subject) => matches(index, subject, filters));

  // Sorted before the window is taken, and always with the canonical id as the
  // final tie-break, so identical requests return identical content. A sort with
  // ties broken by array order returns different pages for the same request when
  // the graph is rebuilt.
  const sorted = [...eligible].sort((left, right) => compareRows(index, left, right, filters.sort));

  const rows: GraphTableRow[] = sorted.slice(offset, offset + limit).map((subject) => ({
    subjectId: subject.id,
    humanName: subject.humanName,
    technicalName: subject.technicalName,
    type: subject.type,
    owner: index.subjects.get(index.ownerBySubjectId.get(subject.id) ?? '')?.humanName,
    relationshipCount: relationshipCountOf(index, subject.id),
    derivation: subject.derivation,
    limitationCodes: subject.limitationCodes,
    sourcePath: input.includeSourcePaths
      ? subject.evidence.find((evidence) => evidence.path)?.path
      : undefined,
    reachability:
      (index.incoming.get(subject.id)?.length ?? 0) > 0
        ? 'INBOUND_EVIDENCED'
        : 'NO_INBOUND_EVIDENCE',
  }));

  return {
    version: GRAPH_VIEW_CONTRACT_VERSION,
    header: input.header,
    rows,
    bound: boundOf({
      eligibleCount: eligible.length,
      returnedCount: rows.length,
      limit,
      offset,
    }),
    applied: filters,
  };
}

function compareRows(
  index: GraphIndex,
  left: KnowledgeSubjectDto,
  right: KnowledgeSubjectDto,
  sort: GraphFilters['sort'],
): number {
  const byId = left.id < right.id ? -1 : left.id > right.id ? 1 : 0;

  switch (sort) {
    case 'TYPE':
      return left.type.localeCompare(right.type) || left.humanName.localeCompare(right.humanName) || byId;
    case 'RELATIONSHIPS':
      return (
        relationshipCountOf(index, right.id) - relationshipCountOf(index, left.id) || byId
      );
    case 'DERIVATION':
      return (
        DERIVATION_COST[left.derivation] - DERIVATION_COST[right.derivation] ||
        left.humanName.localeCompare(right.humanName) ||
        byId
      );
    case 'INCOMPLETENESS':
      return incompletenessOf(index, right) - incompletenessOf(index, left) || byId;
    case 'NAME':
    case undefined:
    default:
      return left.humanName.localeCompare(right.humanName) || byId;
  }
}

/**
 * How much about a subject is not established.
 *
 * Used for the "what should I look at first" sort. It counts what is missing
 * rather than scoring quality: a route with an unresolved destination and three
 * limitation codes is further from understood than one with neither, and that is
 * all this number claims.
 */
function incompletenessOf(index: GraphIndex, subject: KnowledgeSubjectDto): number {
  const outgoing = index.outgoing.get(subject.id) ?? [];

  return (
    DERIVATION_COST[subject.derivation] +
    subject.limitationCodes.length +
    outgoing.filter((relationship) => relationship.targetId === undefined).length +
    ((index.incoming.get(subject.id)?.length ?? 0) === 0 ? 1 : 0)
  );
}

/* ----------------------------------------------------------- neighbourhood */

export interface GraphNeighbourhoodRequest {
  readonly focusSubjectId: string;
  readonly depth?: number;
  readonly maxNodes?: number;
}

export interface GraphNeighbourhoodProjectionInput extends GraphNeighbourhoodRequest {
  readonly header: GraphHeader;
}

/**
 * The bounded neighbourhood of one subject.
 *
 * Breadth-first, so the bound cuts the furthest things rather than an arbitrary
 * branch: a reader who asked to focus here wants what is next to it, and a
 * depth-first walk would spend the whole budget down one path and report the
 * adjacent nodes as absent.
 *
 * Returns nothing for a subject that is not in the graph, rather than an empty
 * neighbourhood. "This subject does not exist" and "this subject is connected to
 * nothing" are different answers and the caller has to tell them apart.
 */
export function projectGraphNeighbourhood(
  index: GraphIndex,
  input: GraphNeighbourhoodProjectionInput,
): GraphNeighbourhoodResponse | undefined {
  const focus = index.subjects.get(input.focusSubjectId);
  if (!focus) return undefined;

  const depth = Math.min(
    GRAPH_MAX_NEIGHBOURHOOD_DEPTH,
    Math.max(1, Math.floor(input.depth ?? GRAPH_DEFAULT_NEIGHBOURHOOD_DEPTH)),
  );
  const maxNodes = Math.min(
    GRAPH_MAX_NEIGHBOURHOOD_NODES,
    Math.max(2, Math.floor(input.maxNodes ?? GRAPH_DEFAULT_NEIGHBOURHOOD_NODES)),
  );

  const distanceById = new Map<string, number>([[focus.id, 0]]);
  const order: string[] = [focus.id];

  /**
   * Every subject the walk reached, whether or not it was drawn.
   *
   * Separate from `distanceById`, which holds only the drawn ones. Counting
   * eligibility off `distanceById` meant a subject cut by the bound was never
   * recorded as seen, so each of its remaining neighbours counted it again — and
   * `eligibleCount` came out higher than the number of subjects in the graph. The
   * number exists so a reader can tell how much was left out; one that overcounts
   * tells them the neighbourhood is bigger than it is.
   */
  const reached = new Set<string>([focus.id]);

  // How many distinct neighbours each visited subject has, so a node can say it
  // has more than was drawn rather than appearing complete.
  const neighbourCount = new Map<string, number>();

  let head = 0;
  let eligibleCount = 1;

  while (head < order.length) {
    const currentId = order[head]!;
    head += 1;

    const currentDistance = distanceById.get(currentId)!;
    if (currentDistance >= depth) continue;

    const neighbours = new Set<string>();
    for (const relationship of index.outgoing.get(currentId) ?? []) {
      if (relationship.targetId !== undefined) neighbours.add(relationship.targetId);
    }
    for (const relationship of index.incoming.get(currentId) ?? []) {
      neighbours.add(relationship.sourceId);
    }
    neighbours.delete(currentId);
    neighbourCount.set(currentId, neighbours.size);

    // Sorted, so which neighbours survive the bound does not depend on the order
    // relationships happened to be emitted in.
    for (const neighbourId of [...neighbours].sort()) {
      if (reached.has(neighbourId)) continue;
      if (!index.subjects.has(neighbourId)) continue;

      // Counted once, on first sight, drawn or not.
      reached.add(neighbourId);
      eligibleCount += 1;

      if (order.length >= maxNodes) continue;

      distanceById.set(neighbourId, currentDistance + 1);
      order.push(neighbourId);
    }
  }

  const included = new Set(order);

  const nodes: GraphNeighbourhoodNode[] = order.map((subjectId) => {
    const subject = index.subjects.get(subjectId)!;
    const drawn = countDrawnNeighbours(index, subjectId, included);

    return {
      subjectId,
      humanName: subject.humanName,
      type: subject.type,
      derivation: subject.derivation,
      distance: distanceById.get(subjectId)!,
      // True when this node has neighbours the response does not carry. Without
      // it a node at the edge of the bound looks like a leaf, and a reader
      // concludes nothing more connects to it.
      hasMore: drawn < totalNeighbours(index, subjectId),
    };
  });

  // Every relationship with at least one end inside the neighbourhood, so an
  // unresolved reference out of a drawn node stays visible as an open question
  // rather than disappearing with its target.
  const edges: GraphNeighbourhoodEdge[] = index.graph.relationships
    .filter(
      (relationship) =>
        included.has(relationship.sourceId) &&
        (relationship.targetId === undefined || included.has(relationship.targetId)),
    )
    .map((relationship) => ({
      relationshipId: relationship.id,
      type: relationship.type,
      sourceId: relationship.sourceId,
      targetId: relationship.targetId,
      unresolvedTarget: relationship.unresolvedTarget,
      derivation: relationship.derivation,
      limitationCodes: relationship.limitationCodes,
      plainLabel: plainLabelFor(relationship.type),
    }));

  const shape = describeGraphShape({
    ...index.graph,
    subjects: index.graph.subjects.filter((subject) => included.has(subject.id)),
    relationships: edges.map((edge) => ({
      id: edge.relationshipId,
      type: edge.type,
      sourceId: edge.sourceId,
      targetId: edge.targetId,
      unresolvedTarget: edge.unresolvedTarget,
      derivation: edge.derivation,
      evidence: [],
      limitationCodes: edge.limitationCodes,
    })),
  });

  return {
    version: GRAPH_VIEW_CONTRACT_VERSION,
    header: input.header,
    focusSubjectId: focus.id,
    nodes,
    edges,
    bound: boundOf({
      eligibleCount,
      returnedCount: nodes.length,
      limit: maxNodes,
      offset: 0,
    }),
    cycleSubjectIds: shape.cycleSubjectIds,
    orphanSubjectIds: shape.orphanSubjectIds,
  };
}

function totalNeighbours(index: GraphIndex, subjectId: string): number {
  const neighbours = new Set<string>();

  for (const relationship of index.outgoing.get(subjectId) ?? []) {
    if (relationship.targetId !== undefined) neighbours.add(relationship.targetId);
  }
  for (const relationship of index.incoming.get(subjectId) ?? []) {
    neighbours.add(relationship.sourceId);
  }
  neighbours.delete(subjectId);

  return neighbours.size;
}

function countDrawnNeighbours(
  index: GraphIndex,
  subjectId: string,
  included: ReadonlySet<string>,
): number {
  const neighbours = new Set<string>();

  for (const relationship of index.outgoing.get(subjectId) ?? []) {
    if (relationship.targetId !== undefined && included.has(relationship.targetId)) {
      neighbours.add(relationship.targetId);
    }
  }
  for (const relationship of index.incoming.get(subjectId) ?? []) {
    if (included.has(relationship.sourceId)) neighbours.add(relationship.sourceId);
  }
  neighbours.delete(subjectId);

  return neighbours.size;
}
