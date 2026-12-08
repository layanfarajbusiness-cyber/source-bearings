/**
 * The invariants the Canonical Application Graph is not allowed to break.
 *
 * Every rule here exists because breaking it produces a screen that lies
 * rather than a screen that errors, and a lie is the one failure this product
 * cannot absorb. A duplicated subject splits one route's relationships across
 * two rows so that neither is complete, and a reader who checks the first one
 * walks away with half the picture and no reason to doubt it. A dangling target
 * draws an arrow to nothing. A relationship with no provenance is an assertion
 * Procli cannot back if asked. An edge carrying both a resolved target and the
 * literal it could not resolve says two contradictory things at once, and
 * whichever the interface reads first silently becomes the answer.
 *
 * Two shapes are conspicuously *not* violations. Orphans and cycles are real
 * things real applications contain — a page nothing links to yet, a settings
 * screen that links back to itself through three others. The rule for both is
 * that they are reported, never repaired: a graph that dropped its orphans or
 * quietly cut its cycles would look tidier than the application it describes,
 * and that is the one direction this analysis must never err in.
 *
 * Nothing here reads a repository or evaluates anything from one. The input is
 * an already-projected graph.
 */
import type {
  ApplicationKnowledgeGraphDto,
  KnowledgeRelationshipDto,
  KnowledgeSubjectDto,
} from '@procli/contracts';

/**
 * Limitation codes that mean a reference is demonstrably invalid.
 *
 * Imported rather than restated. This module kept its own copy, and the copies
 * drifted the first time one of them gained a code: the projection learned that
 * the fact layer's `TARGET_NOT_FOUND` means broken, this list did not, and every
 * genuinely broken link the projection reported then failed the invariant that a
 * broken reference must name its reason. One list, one meaning.
 */
import { BROKEN_REFERENCE_CODES } from './graph';

/**
 * One broken rule.
 *
 * The `code` is what a gate asserts on and the `message` is what a person
 * debugging an extractor reads. Neither ever carries repository source: a
 * violation message travels into logs and error trackers, and an unresolved
 * literal can be an arbitrary fragment of somebody's code. Ids and codes are
 * enough to find the problem.
 */
export interface GraphInvariantViolation {
  readonly code: GraphInvariantCode;
  readonly message: string;
  readonly subjectId?: string;
  readonly relationshipId?: string;
}

export type GraphInvariantCode =
  | 'DUPLICATE_SUBJECT_ID'
  | 'DUPLICATE_RELATIONSHIP'
  | 'DUPLICATE_RELATIONSHIP_ID'
  | 'DANGLING_SOURCE'
  | 'DANGLING_TARGET'
  | 'RESOLVED_AND_UNRESOLVED_TARGET'
  | 'NO_TARGET_AND_NO_LITERAL'
  | 'RELATIONSHIP_WITHOUT_PROVENANCE'
  | 'RESOLVED_TARGET_WITHOUT_EVIDENCE'
  | 'SUBJECT_WITHOUT_PROVENANCE'
  | 'BROKEN_WITHOUT_REASON'
  | 'UNKNOWN_WITHOUT_LIMITATION'
  | 'RESOLVED_TARGET_REPORTED_UNKNOWN'
  | 'SUBJECTS_NOT_ORDERED'
  | 'RELATIONSHIPS_NOT_ORDERED';

export interface GraphInvariantReport {
  readonly holds: boolean;
  readonly violations: readonly GraphInvariantViolation[];
}

/**
 * The shape of a graph, as opposed to its correctness.
 *
 * Separate from the invariant report on purpose. Everything here is a fact
 * about the application that a reader is entitled to see — how many things
 * nothing connects to, whether navigation loops, how much could not be
 * followed. Mixing them into the violation list would make an honest
 * application look like a broken analysis.
 */
export interface GraphShape {
  readonly subjectCount: number;
  readonly relationshipCount: number;
  /** Subjects no relationship touches, in canonical id order. */
  readonly orphanSubjectIds: readonly string[];
  readonly orphanCount: number;
  readonly cyclic: boolean;
  /** Every subject on at least one cycle, in canonical id order. */
  readonly cycleSubjectIds: readonly string[];
  /** References that could not be followed. Not defects. */
  readonly unresolvedCount: number;
  /** References demonstrably pointing at nothing. Defects. */
  readonly brokenCount: number;
}

/**
 * The key that decides whether two edges mean the same thing.
 *
 * Source, destination and type. Two edges agreeing on all three are one fact
 * asserted twice, and leaving both in doubles every relationship count the
 * interface shows. The destination part uses the unresolved literal when there
 * is no target, so two unfollowable references to the same literal also
 * collapse into one.
 */
function normalizedKey(relationship: KnowledgeRelationshipDto): string {
  const destination =
    relationship.targetId ?? `unresolved:${relationship.unresolvedTarget ?? ''}`;

  return `${relationship.sourceId}\u0000${destination}\u0000${relationship.type}`;
}

function hasProvenance(
  item: Pick<KnowledgeSubjectDto, 'evidence' | 'limitationCodes'>,
): boolean {
  // Evidence, or a code saying why there is none. The second case is how an
  // inferred claim stays legible: it has no source range by definition, which
  // is exactly why it has to say so rather than look like something somebody
  // forgot to evidence.
  return item.evidence.length > 0 || item.limitationCodes.length > 0;
}

/**
 * Checks every invariant and reports all of them.
 *
 * All of them, rather than the first: an extractor that broke one rule has
 * usually broken several, and reporting them one build at a time turns a
 * morning's work into a week's.
 */
export function checkGraphInvariants(
  graph: ApplicationKnowledgeGraphDto,
): GraphInvariantReport {
  const violations: GraphInvariantViolation[] = [];
  const add = (violation: GraphInvariantViolation): void => {
    violations.push(violation);
  };

  /* ------------------------------------------------------------- subjects */

  const subjectIds = new Set<string>();

  for (const subject of graph.subjects) {
    if (subjectIds.has(subject.id)) {
      add({
        code: 'DUPLICATE_SUBJECT_ID',
        message: 'Two subjects share one canonical id, so neither holds all of its relationships.',
        subjectId: subject.id,
      });
    }
    subjectIds.add(subject.id);

    if (!hasProvenance(subject)) {
      add({
        code: 'SUBJECT_WITHOUT_PROVENANCE',
        message: 'A subject carries neither evidence nor a limitation code saying why it has none.',
        subjectId: subject.id,
      });
    }
  }

  if (!isSortedBy(graph.subjects, (subject) => subject.id)) {
    add({
      code: 'SUBJECTS_NOT_ORDERED',
      message:
        'Subjects are not in canonical id order, so two builds of one snapshot would not be byte-identical.',
    });
  }

  /* -------------------------------------------------------- relationships */

  const relationshipIds = new Set<string>();
  const normalizedKeys = new Set<string>();

  for (const relationship of graph.relationships) {
    const at = { relationshipId: relationship.id };

    if (relationshipIds.has(relationship.id)) {
      add({
        ...at,
        code: 'DUPLICATE_RELATIONSHIP_ID',
        message: 'Two relationships share one canonical id.',
      });
    }
    relationshipIds.add(relationship.id);

    const key = normalizedKey(relationship);
    if (normalizedKeys.has(key)) {
      add({
        ...at,
        code: 'DUPLICATE_RELATIONSHIP',
        message:
          'The same relationship between the same two subjects is asserted twice, which doubles every count that includes it.',
      });
    }
    normalizedKeys.add(key);

    if (!subjectIds.has(relationship.sourceId)) {
      add({
        ...at,
        code: 'DANGLING_SOURCE',
        message: 'The relationship starts at a subject that is not in this graph.',
      });
    }

    if (relationship.targetId !== undefined && !subjectIds.has(relationship.targetId)) {
      add({
        ...at,
        code: 'DANGLING_TARGET',
        message: 'The relationship resolves to a subject that is not in this graph.',
      });
    }

    const resolved = relationship.targetId !== undefined;
    const literal = relationship.unresolvedTarget !== undefined;

    if (resolved && literal) {
      add({
        ...at,
        code: 'RESOLVED_AND_UNRESOLVED_TARGET',
        message:
          'The relationship carries both a resolved target and an unresolved literal, so it claims to have followed the reference and not followed it.',
      });
    }

    if (!resolved && !literal) {
      add({
        ...at,
        code: 'NO_TARGET_AND_NO_LITERAL',
        message:
          'The relationship reaches nothing and does not say what it was reaching for, so it cannot be explained to a reader.',
      });
    }

    if (!hasProvenance(relationship)) {
      add({
        ...at,
        code: 'RELATIONSHIP_WITHOUT_PROVENANCE',
        message:
          'A relationship carries neither evidence nor a limitation code saying why it has none.',
      });
    }

    // A destination is the strongest thing an edge claims and the easiest to
    // get wrong, so it needs a source range of its own rather than inheriting
    // credibility from the subjects at either end.
    if (resolved && relationship.evidence.length === 0 && relationship.derivation !== 'INFERRED') {
      add({
        ...at,
        code: 'RESOLVED_TARGET_WITHOUT_EVIDENCE',
        message: 'A resolved destination is claimed with no evidence showing how it was resolved.',
      });
    }

    if (relationship.derivation === 'BROKEN') {
      const namesTheBreak = relationship.limitationCodes.some((code) =>
        BROKEN_REFERENCE_CODES.includes(code),
      );
      if (!namesTheBreak) {
        add({
          ...at,
          code: 'BROKEN_WITHOUT_REASON',
          message:
            'A relationship is reported broken without a code saying how, and broken is the one state that sends somebody hunting a bug.',
        });
      }
    }

    if (relationship.derivation === 'UNKNOWN') {
      if (resolved) {
        add({
          ...at,
          code: 'RESOLVED_TARGET_REPORTED_UNKNOWN',
          message:
            'A relationship that resolved to a subject is reported unknown, which contradicts itself.',
        });
      }

      if (relationship.limitationCodes.length === 0) {
        add({
          ...at,
          code: 'UNKNOWN_WITHOUT_LIMITATION',
          message:
            'A relationship is reported unknown without naming what stopped it, so the reader cannot tell whether it is a gap in the application or in Procli.',
        });
      }
    }
  }

  if (!isSortedBy(graph.relationships, (relationship) => relationship.id)) {
    add({
      code: 'RELATIONSHIPS_NOT_ORDERED',
      message:
        'Relationships are not in canonical id order, so two builds of one snapshot would not be byte-identical.',
    });
  }

  return { holds: violations.length === 0, violations };
}

/**
 * Throws when any invariant is broken.
 *
 * Used at the boundaries where a broken graph would otherwise reach a reader:
 * the write into persistence, and the projection out of it. Throwing is the
 * right answer at both — an interface that renders a graph it cannot vouch for
 * is worse than one that says it cannot show you this yet.
 */
export function assertGraphInvariants(graph: ApplicationKnowledgeGraphDto): void {
  const report = checkGraphInvariants(graph);
  if (report.holds) return;

  const lines = report.violations.map((violation) => {
    const at = violation.subjectId ?? violation.relationshipId;
    return at ? `${violation.code} (${at}): ${violation.message}` : `${violation.code}: ${violation.message}`;
  });

  throw new Error(
    `The application graph broke ${report.violations.length} invariant${
      report.violations.length === 1 ? '' : 's'
    }:\n${lines.join('\n')}`,
  );
}

/**
 * Describes the graph's shape without changing it.
 *
 * Iterative throughout. A recursive cycle walk is shorter to write and blows
 * the call stack on a chain a few thousand deep, which a repository with two
 * thousand routes and a deep component tree reaches easily — and it fails as a
 * crash in the read path, on the largest repositories, which are exactly the
 * ones this phase exists to stay usable on.
 */
export function describeGraphShape(graph: ApplicationKnowledgeGraphDto): GraphShape {
  const subjectIds = graph.subjects.map((subject) => subject.id);
  const known = new Set(subjectIds);

  const touched = new Set<string>();
  const outgoing = new Map<string, string[]>();

  let unresolvedCount = 0;
  let brokenCount = 0;

  for (const relationship of graph.relationships) {
    if (known.has(relationship.sourceId)) touched.add(relationship.sourceId);

    if (relationship.targetId !== undefined) {
      if (known.has(relationship.targetId)) touched.add(relationship.targetId);

      const edges = outgoing.get(relationship.sourceId);
      if (edges) edges.push(relationship.targetId);
      else outgoing.set(relationship.sourceId, [relationship.targetId]);
    }

    if (relationship.derivation === 'BROKEN') brokenCount += 1;
    else if (relationship.targetId === undefined) unresolvedCount += 1;
  }

  const orphanSubjectIds = subjectIds.filter((id) => !touched.has(id)).sort();

  return {
    subjectCount: graph.subjects.length,
    relationshipCount: graph.relationships.length,
    orphanSubjectIds,
    orphanCount: orphanSubjectIds.length,
    ...cyclesIn(subjectIds, outgoing),
    unresolvedCount,
    brokenCount,
  };
}

/**
 * Every subject on a cycle, found iteratively.
 *
 * Tarjan's strongly-connected components, with the recursion unrolled onto an
 * explicit stack. A component with more than one member is a cycle; a
 * single-member component is one only when it links to itself, which is the
 * case a plainer "did I come back to a node I am still visiting" walk misses
 * and which shows up in real component trees.
 */
function cyclesIn(
  subjectIds: readonly string[],
  outgoing: ReadonlyMap<string, readonly string[]>,
): { cyclic: boolean; cycleSubjectIds: readonly string[] } {
  const index = new Map<string, number>();
  const lowLink = new Map<string, number>();
  const onStack = new Set<string>();
  const component: string[] = [];
  const cyclic = new Set<string>();

  let nextIndex = 0;

  // Iterated in the graph's own order, and the answer is sorted before it is
  // returned, so the set of cyclic subjects does not depend on traversal order.
  for (const root of subjectIds) {
    if (index.has(root)) continue;

    const work: { id: string; edge: number }[] = [{ id: root, edge: 0 }];
    index.set(root, nextIndex);
    lowLink.set(root, nextIndex);
    nextIndex += 1;
    component.push(root);
    onStack.add(root);

    while (work.length > 0) {
      const frame = work[work.length - 1]!;
      const edges = outgoing.get(frame.id) ?? [];

      if (frame.edge < edges.length) {
        const next = edges[frame.edge]!;
        frame.edge += 1;

        if (!index.has(next)) {
          index.set(next, nextIndex);
          lowLink.set(next, nextIndex);
          nextIndex += 1;
          component.push(next);
          onStack.add(next);
          work.push({ id: next, edge: 0 });
        } else if (onStack.has(next)) {
          lowLink.set(frame.id, Math.min(lowLink.get(frame.id)!, index.get(next)!));
        }

        continue;
      }

      work.pop();

      const parent = work[work.length - 1];
      if (parent) {
        lowLink.set(parent.id, Math.min(lowLink.get(parent.id)!, lowLink.get(frame.id)!));
      }

      if (lowLink.get(frame.id) === index.get(frame.id)) {
        const members: string[] = [];
        for (;;) {
          const member = component.pop()!;
          onStack.delete(member);
          members.push(member);
          if (member === frame.id) break;
        }

        const selfReferencing =
          members.length === 1 && (outgoing.get(members[0]!) ?? []).includes(members[0]!);

        if (members.length > 1 || selfReferencing) {
          for (const member of members) cyclic.add(member);
        }
      }
    }
  }

  const cycleSubjectIds = [...cyclic].sort();

  return { cyclic: cycleSubjectIds.length > 0, cycleSubjectIds };
}

/** Whether a list is already in ascending order by one key. */
function isSortedBy<T>(items: readonly T[], keyOf: (item: T) => string): boolean {
  for (let position = 1; position < items.length; position += 1) {
    if (keyOf(items[position - 1]!) > keyOf(items[position]!)) return false;
  }
  return true;
}
