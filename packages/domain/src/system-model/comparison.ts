/**
 * Comparing two snapshots of the system model.
 *
 * A new commit does not overwrite the old model — it produces a second one
 * beside it. This module answers what changed between them, and which claims
 * that change makes stale.
 *
 * The distinction that carries the most weight here is between a change and a
 * *material* change. A service moving to a different directory with identical
 * content changes its file path and nothing a reader cares about; a service
 * whose data operations changed alters what the system does with data. Treating
 * both as "changed" produces a staleness storm after every refactor, everything
 * gets re-reviewed, and within two sprints nobody reads the staleness flags at
 * all. So a move is detected and reported as a move, and only material change
 * stales the claims that depend on it.
 *
 * The second rule: uncertain impact is not no impact. Where the model cannot
 * establish whether something downstream is affected, it says
 * `IMPACT_REVIEW_REQUIRED` rather than quietly leaving a claim current. A false
 * "still valid" is the expensive direction of that error.
 */
import type {
  CanonicalSystemRelationship,
  CanonicalSystemSubject,
  SystemRelationshipType,
  SystemSubjectType,
} from './source.types';

export type SubjectChangeKind =
  | 'ADDED'
  | 'REMOVED'
  | 'CHANGED'
  | 'MOVED'
  | 'RENAMED'
  | 'EVIDENCE_CHANGED'
  | 'CONFIDENCE_CHANGED'
  | 'RESOLVED'
  | 'NEWLY_UNRESOLVED'
  | 'UNCHANGED';

export interface SubjectChange {
  readonly subjectId: string;
  /** The id in the earlier snapshot, where there was one. */
  readonly previousSubjectId?: string;
  readonly canonicalKey: string;
  readonly subjectType: SystemSubjectType;
  readonly humanName: string;
  readonly kind: SubjectChangeKind;
  /** Whether this change can alter what the system does. */
  readonly material: boolean;
  /** One sentence a reader can act on. */
  readonly summary: string;
}

export interface RelationshipChange {
  readonly relationshipId: string;
  readonly kind: 'ADDED' | 'REMOVED' | 'CHANGED' | 'RESOLVED' | 'NEWLY_UNRESOLVED';
  readonly relationshipType: string;
  readonly summary: string;
  readonly material: boolean;
}

export type StalenessVerdict = 'STALE' | 'IMPACT_REVIEW_REQUIRED' | 'UNAFFECTED';

export interface StalenessAssessment {
  readonly subjectId: string;
  readonly humanName: string;
  readonly verdict: StalenessVerdict;
  readonly reason: string;
  /** The changed subjects that reached this one. */
  readonly causedBy: readonly string[];
}

export interface SystemComparison {
  readonly baseSnapshotId?: string;
  readonly compareSnapshotId?: string;
  readonly subjectChanges: readonly SubjectChange[];
  readonly relationshipChanges: readonly RelationshipChange[];
  readonly staleness: readonly StalenessAssessment[];
  readonly summary: {
    readonly added: number;
    readonly removed: number;
    readonly changed: number;
    readonly moved: number;
    readonly materialChanges: number;
    readonly unchanged: number;
  };
}

export interface ComparisonInput {
  readonly base: {
    readonly snapshotId?: string;
    readonly subjects: readonly CanonicalSystemSubject[];
    readonly relationships: readonly CanonicalSystemRelationship[];
  };
  readonly compare: {
    readonly snapshotId?: string;
    readonly subjects: readonly CanonicalSystemSubject[];
    readonly relationships: readonly CanonicalSystemRelationship[];
  };
}

/**
 * Subject types whose change can alter what the system does for a user.
 *
 * A component moving is a refactor. A route disappearing is a delivery change.
 * The list is deliberately about externally observable behaviour rather than
 * about how interesting the subject is to an engineer.
 */
const MATERIAL_TYPES: ReadonlySet<SystemSubjectType> = new Set<SystemSubjectType>([
  'ROUTE',
  'API_ENDPOINT',
  'SERVER_ACTION',
  'RPC_PROCEDURE',
  'GRAPHQL_OPERATION',
  'SERVICE',
  'DATA_STORE',
  'DATA_ENTITY',
  'EXTERNAL_INTEGRATION',
  'AUTH_PROVIDER',
  'ACCESS_CONTROL',
  'ROLE',
  'PERMISSION',
  'BACKGROUND_JOB',
  'QUEUE',
  'SCHEDULE',
  'WEBHOOK',
]);

/** Relationship types whose appearance or loss changes system behaviour. */
/**
 * Typed rather than `ReadonlySet<string>`, deliberately.
 *
 * A set of bare strings compiles cleanly after the vocabulary changes under it
 * and then quietly stops matching anything — which here would mean a real
 * change between two snapshots being reported as no change at all. Typing the
 * set turns that into a build failure.
 */
const MATERIAL_RELATIONSHIPS: ReadonlySet<SystemRelationshipType> = new Set<SystemRelationshipType>([
  'AUTHORIZES',
  'AUTHENTICATES_WITH',
  'ENFORCES',
  'VALIDATES',
  'READS',
  'WRITES',
  'DELETES',
  'NAVIGATES',
  'REDIRECTS',
  'SUBMITS',
  'INVOKES',
  'HANDLES',
  'CALLS',
  'PUBLISHES',
  'CONSUMES',
  'RECEIVES_WEBHOOK',
  'SENDS_WEBHOOK',
]);

export function compareSystemModels(input: ComparisonInput): SystemComparison {
  const baseByKey = indexByKey(input.base.subjects);
  const compareByKey = indexByKey(input.compare.subjects);

  const subjectChanges: SubjectChange[] = [];

  for (const [key, subject] of compareByKey) {
    const previous = baseByKey.get(key);

    if (!previous) {
      subjectChanges.push({
        subjectId: subject.id,
        canonicalKey: key,
        subjectType: subject.subjectType,
        humanName: subject.humanName,
        kind: 'ADDED',
        material: MATERIAL_TYPES.has(subject.subjectType),
        summary: `${subject.humanName} did not exist in the earlier snapshot.`,
      });
      continue;
    }

    subjectChanges.push(assessSubject(previous, subject, key));
  }

  for (const [key, previous] of baseByKey) {
    if (compareByKey.has(key)) continue;

    subjectChanges.push({
      subjectId: previous.id,
      previousSubjectId: previous.id,
      canonicalKey: key,
      subjectType: previous.subjectType,
      humanName: previous.humanName,
      kind: 'REMOVED',
      material: MATERIAL_TYPES.has(previous.subjectType),
      summary: `${previous.humanName} is no longer present. Anything that depended on it needs review.`,
    });
  }

  const relationshipChanges = compareRelationships(input, baseByKey, compareByKey);

  const staleness = assessStaleness({
    subjectChanges,
    relationships: input.compare.relationships,
    subjects: input.compare.subjects,
  });

  return {
    baseSnapshotId: input.base.snapshotId,
    compareSnapshotId: input.compare.snapshotId,
    subjectChanges: subjectChanges.sort(bySubjectChange),
    relationshipChanges,
    staleness,
    summary: {
      added: subjectChanges.filter((change) => change.kind === 'ADDED').length,
      removed: subjectChanges.filter((change) => change.kind === 'REMOVED').length,
      changed: subjectChanges.filter((change) => change.kind === 'CHANGED').length,
      moved: subjectChanges.filter((change) => change.kind === 'MOVED').length,
      materialChanges: subjectChanges.filter((change) => change.material).length,
      unchanged: subjectChanges.filter((change) => change.kind === 'UNCHANGED').length,
    },
  };
}

/**
 * How one subject differs between snapshots.
 *
 * Move detection comes first: identical content at a different path is the most
 * common shape after a refactor, and classifying it as a change is what turns a
 * directory rename into a hundred stale claims.
 */
function assessSubject(
  previous: CanonicalSystemSubject,
  current: CanonicalSystemSubject,
  key: string,
): SubjectChange {
  const base = {
    subjectId: current.id,
    previousSubjectId: previous.id,
    canonicalKey: key,
    subjectType: current.subjectType,
    humanName: current.humanName,
  };

  const previousHash = contentHashesOf(previous);
  const currentHash = contentHashesOf(current);
  const previousPaths = pathsOf(previous);
  const currentPaths = pathsOf(current);

  const sameContent =
    previousHash.length > 0 &&
    previousHash.length === currentHash.length &&
    previousHash.every((hash, index) => hash === currentHash[index]);

  if (sameContent && !sameSet(previousPaths, currentPaths)) {
    return {
      ...base,
      kind: 'MOVED',
      // The file moved and its content did not. Nothing the system does
      // changed, so nothing downstream is stale.
      material: false,
      summary: `${current.humanName} moved from ${previousPaths.join(', ')} to ${currentPaths.join(', ')} without changing.`,
    };
  }

  if (previous.humanName !== current.humanName && sameContent) {
    return {
      ...base,
      kind: 'RENAMED',
      material: false,
      summary: `Renamed from "${previous.humanName}" to "${current.humanName}". Its identity is unchanged.`,
    };
  }

  if (previous.lifecycleState === 'UNRESOLVED' && current.lifecycleState !== 'UNRESOLVED') {
    return {
      ...base,
      kind: 'RESOLVED',
      material: true,
      summary: `${current.humanName} could not be resolved before and now can.`,
    };
  }

  if (previous.lifecycleState !== 'UNRESOLVED' && current.lifecycleState === 'UNRESOLVED') {
    return {
      ...base,
      kind: 'NEWLY_UNRESOLVED',
      material: true,
      summary: `${current.humanName} can no longer be resolved, so claims about it are no longer supported.`,
    };
  }

  if (!sameContent) {
    return {
      ...base,
      kind: 'CHANGED',
      material: MATERIAL_TYPES.has(current.subjectType),
      summary: `The source behind ${current.humanName} changed.`,
    };
  }

  if (previous.confidence !== current.confidence) {
    return {
      ...base,
      kind: 'CONFIDENCE_CHANGED',
      material: false,
      summary: `Confidence moved from ${previous.confidence} to ${current.confidence}.`,
    };
  }

  if (previous.evidence.length !== current.evidence.length) {
    return {
      ...base,
      kind: 'EVIDENCE_CHANGED',
      material: false,
      summary: 'The evidence behind this subject changed, but the subject did not.',
    };
  }

  return {
    ...base,
    kind: 'UNCHANGED',
    material: false,
    summary: 'No change.',
  };
}

function compareRelationships(
  input: ComparisonInput,
  baseByKey: ReadonlyMap<string, CanonicalSystemSubject>,
  compareByKey: ReadonlyMap<string, CanonicalSystemSubject>,
): RelationshipChange[] {
  // Relationships are compared by the canonical keys of their endpoints rather
  // than by id, because ids are snapshot-scoped and every id differs between
  // two snapshots even when nothing changed.
  const baseKeyById = keyById(baseByKey);
  const compareKeyById = keyById(compareByKey);

  const describe = (
    relationship: CanonicalSystemRelationship,
    keyById_: ReadonlyMap<string, string>,
  ): string =>
    [
      keyById_.get(relationship.sourceSubjectId) ?? relationship.sourceSubjectId,
      relationship.relationshipType,
      relationship.targetSubjectId
        ? (keyById_.get(relationship.targetSubjectId) ?? relationship.targetSubjectId)
        : `unresolved:${relationship.unresolvedTargetRef ?? ''}`,
    ].join('|');

  const before = new Map(
    input.base.relationships.map((relationship) => [describe(relationship, baseKeyById), relationship]),
  );
  const after = new Map(
    input.compare.relationships.map((relationship) => [
      describe(relationship, compareKeyById),
      relationship,
    ]),
  );

  const changes: RelationshipChange[] = [];

  for (const [signature, relationship] of after) {
    const previous = before.get(signature);

    if (!previous) {
      changes.push({
        relationshipId: relationship.id,
        kind: 'ADDED',
        relationshipType: relationship.relationshipType,
        material: MATERIAL_RELATIONSHIPS.has(relationship.relationshipType),
        summary: `A ${relationship.relationshipType} relationship appeared.`,
      });
      continue;
    }

    if (!previous.targetSubjectId && relationship.targetSubjectId) {
      changes.push({
        relationshipId: relationship.id,
        kind: 'RESOLVED',
        relationshipType: relationship.relationshipType,
        material: true,
        summary: 'A target that could not be resolved before now resolves.',
      });
      continue;
    }

    if (previous.targetSubjectId && !relationship.targetSubjectId) {
      changes.push({
        relationshipId: relationship.id,
        kind: 'NEWLY_UNRESOLVED',
        relationshipType: relationship.relationshipType,
        material: true,
        summary: 'A target that resolved before no longer does.',
      });
      continue;
    }

    if (
      previous.confidence !== relationship.confidence ||
      previous.runtimeObserved !== relationship.runtimeObserved
    ) {
      changes.push({
        relationshipId: relationship.id,
        kind: 'CHANGED',
        relationshipType: relationship.relationshipType,
        material: false,
        summary: 'The evidence behind this relationship changed.',
      });
    }
  }

  for (const [signature, relationship] of before) {
    if (after.has(signature)) continue;

    changes.push({
      relationshipId: relationship.id,
      kind: 'REMOVED',
      relationshipType: relationship.relationshipType,
      material: MATERIAL_RELATIONSHIPS.has(relationship.relationshipType),
      summary: `A ${relationship.relationshipType} relationship is no longer present.`,
    });
  }

  return changes;
}

/**
 * Which subjects a set of changes makes stale.
 *
 * Only evidenced dependents are stale. A subject the model cannot connect to a
 * change one way or the other gets `IMPACT_REVIEW_REQUIRED` — the honest middle
 * answer between "definitely affected" and the far more dangerous "definitely
 * fine", which is what silence would say.
 */
export function assessStaleness(input: {
  readonly subjectChanges: readonly SubjectChange[];
  readonly relationships: readonly CanonicalSystemRelationship[];
  readonly subjects: readonly CanonicalSystemSubject[];
}): StalenessAssessment[] {
  const materiallyChanged = new Set(
    input.subjectChanges.filter((change) => change.material).map((change) => change.subjectId),
  );

  if (materiallyChanged.size === 0) return [];

  const subjectsById = new Map(input.subjects.map((subject) => [subject.id, subject]));

  // Dependents: who points *at* the changed subject. A route that calls a
  // changed service is affected by it; the service is not affected by the route.
  const dependents = new Map<string, string[]>();
  const unresolvedEdgeSources = new Set<string>();

  for (const relationship of input.relationships) {
    if (!relationship.targetSubjectId) {
      unresolvedEdgeSources.add(relationship.sourceSubjectId);
      continue;
    }

    const existing = dependents.get(relationship.targetSubjectId);
    if (existing) existing.push(relationship.sourceSubjectId);
    else dependents.set(relationship.targetSubjectId, [relationship.sourceSubjectId]);
  }

  const causes = new Map<string, Set<string>>();
  const frontier = [...materiallyChanged];
  const seen = new Set<string>(materiallyChanged);

  while (frontier.length > 0) {
    const current = frontier.shift()!;

    for (const dependent of dependents.get(current) ?? []) {
      const existing = causes.get(dependent) ?? new Set<string>();
      existing.add(current);
      causes.set(dependent, existing);

      if (!seen.has(dependent)) {
        seen.add(dependent);
        frontier.push(dependent);
      }
    }
  }

  const assessments: StalenessAssessment[] = [];

  for (const [subjectId, causedBy] of causes) {
    const subject = subjectsById.get(subjectId);
    if (!subject) continue;
    if (materiallyChanged.has(subjectId)) continue;

    assessments.push({
      subjectId,
      humanName: subject.humanName,
      verdict: 'STALE',
      reason: `Depends on ${causedBy.size} subject${causedBy.size === 1 ? '' : 's'} that changed materially.`,
      causedBy: [...causedBy],
    });
  }

  // A subject with an unresolved outgoing edge might depend on something that
  // changed — the model cannot tell. That is a review, not a clean bill.
  for (const sourceId of unresolvedEdgeSources) {
    if (causes.has(sourceId) || materiallyChanged.has(sourceId)) continue;

    const subject = subjectsById.get(sourceId);
    if (!subject) continue;

    assessments.push({
      subjectId: sourceId,
      humanName: subject.humanName,
      verdict: 'IMPACT_REVIEW_REQUIRED',
      reason:
        'This subject has a relationship whose target could not be resolved, so whether the change reaches it is unknown.',
      causedBy: [],
    });
  }

  return assessments.sort((left, right) => left.humanName.localeCompare(right.humanName));
}

/* ------------------------------------------------------------------ helpers */

function indexByKey(
  subjects: readonly CanonicalSystemSubject[],
): Map<string, CanonicalSystemSubject> {
  return new Map(subjects.map((subject) => [subject.canonicalKey, subject]));
}

function keyById(byKey: ReadonlyMap<string, CanonicalSystemSubject>): Map<string, string> {
  return new Map([...byKey.entries()].map(([key, subject]) => [subject.id, key]));
}

function contentHashesOf(subject: CanonicalSystemSubject): string[] {
  return subject.evidence
    .map((evidence) => evidence.contentHash)
    .filter((hash): hash is string => Boolean(hash))
    .sort();
}

function pathsOf(subject: CanonicalSystemSubject): string[] {
  return [
    ...new Set(
      subject.evidence
        .map((evidence) => evidence.path)
        .filter((path): path is string => Boolean(path)),
    ),
  ].sort();
}

function sameSet(left: readonly string[], right: readonly string[]): boolean {
  return left.length === right.length && left.every((value, index) => value === right[index]);
}

/** Material first, then by kind, then by name: the reading order of a diff. */
function bySubjectChange(left: SubjectChange, right: SubjectChange): number {
  if (left.material !== right.material) return left.material ? -1 : 1;
  return left.kind.localeCompare(right.kind) || left.humanName.localeCompare(right.humanName);
}
