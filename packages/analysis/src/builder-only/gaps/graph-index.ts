/**
 * The lookups every analyzer in this folder needs, built once.
 *
 * Not an optimisation. Six analyzers each walking the relationship list is six
 * places that can disagree about what "the relationships out of this subject"
 * means — whether an unresolved edge counts, whether a candidate set counts,
 * whether an edge to a missing subject counts. Building the indexes once makes those
 * decisions once.
 *
 * The one rule this file enforces on behalf of all of them: a relationship
 * either reaches a subject or names what it was reaching for. Both indexes
 * exist, they are separate, and no analyzer is able to conflate them by
 * accident.
 */
import { BROKEN_REFERENCE_CODES } from '@procli/domain/application-knowledge';
import type {
  CanonicalSystemRelationship,
  CanonicalSystemSubject,
} from '@procli/domain/system-model';
import type { SystemSubjectType } from '@procli/contracts';

export interface GapGraphIndex {
  readonly subjectsById: ReadonlyMap<string, CanonicalSystemSubject>;
  readonly subjectsByType: ReadonlyMap<SystemSubjectType, readonly CanonicalSystemSubject[]>;
  readonly outgoing: ReadonlyMap<string, readonly CanonicalSystemRelationship[]>;
  readonly incoming: ReadonlyMap<string, readonly CanonicalSystemRelationship[]>;
  /** Edges whose target resolved to nothing, by the subject they leave. */
  readonly unresolvedOut: ReadonlyMap<string, readonly CanonicalSystemRelationship[]>;
  /** The application that owns each subject, where containment is evidenced. */
  readonly ownerOf: ReadonlyMap<string, string>;
  /**
   * Edges that point at an id no subject in this snapshot carries.
   *
   * Distinct from an unresolved edge: the extractor did resolve this one, to
   * something that is not here. That is a contradiction inside the model
   * rather than a limit of the resolver, and it is the only case in the graph
   * where an absent target is somebody's bug rather than Procli's gap.
   */
  readonly danglingOut: ReadonlyMap<string, readonly CanonicalSystemRelationship[]>;
}

function push<K, V>(map: Map<K, V[]>, key: K, value: V): void {
  const existing = map.get(key);
  if (existing) existing.push(value);
  else map.set(key, [value]);
}

export function buildGapGraphIndex(input: {
  readonly subjects: readonly CanonicalSystemSubject[];
  readonly relationships: readonly CanonicalSystemRelationship[];
}): GapGraphIndex {
  const subjectsById = new Map(input.subjects.map((subject) => [subject.id, subject]));
  const subjectsByType = new Map<SystemSubjectType, CanonicalSystemSubject[]>();
  const ownerOf = new Map<string, string>();

  for (const subject of input.subjects) {
    push(subjectsByType, subject.subjectType, subject);
    if (subject.ownerApplicationId) ownerOf.set(subject.id, subject.ownerApplicationId);
  }

  const outgoing = new Map<string, CanonicalSystemRelationship[]>();
  const incoming = new Map<string, CanonicalSystemRelationship[]>();
  const unresolvedOut = new Map<string, CanonicalSystemRelationship[]>();
  const danglingOut = new Map<string, CanonicalSystemRelationship[]>();

  for (const relationship of input.relationships) {
    push(outgoing, relationship.sourceSubjectId, relationship);

    if (relationship.targetSubjectId === undefined) {
      push(unresolvedOut, relationship.sourceSubjectId, relationship);
      continue;
    }

    if (!subjectsById.has(relationship.targetSubjectId)) {
      push(danglingOut, relationship.sourceSubjectId, relationship);
      continue;
    }

    push(incoming, relationship.targetSubjectId, relationship);
  }

  // Containment is a relationship as well as a field. A subject whose owner was
  // recorded only as a CONTAINS edge from an application is owned by it just as
  // much as one carrying the field, and an analyzer asking "which application
  // is this in?" must not get two different answers depending on which
  // extractor wrote the subject.
  for (const relationship of input.relationships) {
    if (relationship.relationshipType !== 'CONTAINS') continue;
    const owner = subjectsById.get(relationship.sourceSubjectId);
    if (!owner || owner.subjectType !== 'APPLICATION') continue;
    if (relationship.targetSubjectId && !ownerOf.has(relationship.targetSubjectId)) {
      ownerOf.set(relationship.targetSubjectId, owner.id);
    }
  }

  return { subjectsById, subjectsByType, outgoing, incoming, unresolvedOut, ownerOf, danglingOut };
}

/** Whether something upstream established this reference as broken. */
export function isKnownBroken(relationship: CanonicalSystemRelationship): boolean {
  return relationship.limitationCodes.some((code) => BROKEN_REFERENCE_CODES.includes(code));
}

/**
 * A route pattern reduced to what makes two routes the same address.
 *
 * Parameter names are erased: `/orders/[id]` and `/orders/[orderId]` are one
 * address answered twice, and a comparison that kept the names would miss the
 * conflict that actually breaks the application. Case and trailing slashes go
 * for the same reason. Nothing else is touched — a segment is never dropped,
 * because `/orders` and `/orders/new` are different addresses.
 */
export function normalizeRoutePattern(pattern: string): string {
  const trimmed = pattern.trim().replace(/\/+$/, '');
  const withoutQuery = trimmed.split('?')[0] ?? trimmed;

  return (
    withoutQuery
      .toLowerCase()
      // Every framework's parameter syntax, collapsed to one marker.
      .replace(/\[\.\.\.[^\]]+\]/g, '{splat}')
      .replace(/\[\[?[^\]]+\]?\]/g, '{param}')
      .replace(/:[A-Za-z0-9_]+/g, '{param}')
      .replace(/\{[^}]*\}/g, (match) => (match === '{splat}' ? '{splat}' : '{param}'))
      .replace(/\*+/g, '{splat}') || '/'
  );
}

/**
 * Whether a subject answers an address.
 *
 * A layout is a route subject and it does not answer anything — it wraps the
 * routes beneath it. Two layouts sharing a pattern with the page inside them
 * is the framework working, and comparing them as competing addresses reports
 * every page in the application as a duplicate of its own layout.
 */
export function answersAnAddress(subject: CanonicalSystemSubject): boolean {
  if (subject.subjectType === 'API_ENDPOINT') return true;
  if (subject.subjectType !== 'ROUTE') return false;

  const kind = subject.detail?.routeKind;
  return kind !== 'LAYOUT' && kind !== 'GROUP' && kind !== 'app-layout' && kind !== 'app-state';
}

/** The route pattern a subject carries, where it carries one. */
export function routePatternOf(subject: CanonicalSystemSubject): string | undefined {
  const detail = subject.detail;
  const pattern = detail?.routePattern ?? detail?.pattern ?? detail?.path;
  if (typeof pattern === 'string' && pattern.length > 0) return pattern;

  // The canonical key is the framework route key for route subjects, which is
  // the pattern for every adapter that produces one. Read only for route-like
  // subjects, so a service whose key happens to start with a slash is not
  // mistaken for an address.
  if (subject.subjectType === 'ROUTE' || subject.subjectType === 'API_ENDPOINT') {
    const key = subject.canonicalKey;
    if (key.startsWith('/')) return key;
  }

  return undefined;
}

/** The HTTP methods a subject answers, where the source states any. */
export function methodsOf(subject: CanonicalSystemSubject): string[] {
  const detail = subject.detail;
  const single = detail?.method;
  const many = detail?.methods;

  const values = [
    ...(typeof single === 'string' ? [single] : []),
    ...(typeof many === 'string' ? many.split(',') : []),
  ]
    .map((value) => value.trim().toUpperCase())
    .filter((value) => value.length > 0);

  return [...new Set(values)].sort();
}
