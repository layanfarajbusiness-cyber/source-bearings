/**
 * Relationship eligibility.
 *
 * The rule this module exists to enforce: **an import is not execution.**
 *
 * A file importing a payments client proves a build-time reference. It does not
 * prove the route calls the payment provider, that data is written, that
 * authorization is enforced, or that the integration is used in production.
 * Promoting imports to calls is how an architecture map ends up confidently
 * describing a system that does not exist.
 */
import type {
  CanonicalSystemRelationship,
  SourceEvidenceRef,
  SystemRelationshipType,
} from './source.types';
import { isDirectRepositoryEvidence, isDirectRuntimeEvidence } from './claims';

export type RelationshipEligibility =
  | { readonly eligible: true; readonly downgradedTo?: SystemRelationshipType }
  | { readonly eligible: false; readonly reason: string };

/** What an `IMPORTS` edge alone can never be promoted to. */
export const NOT_PROVEN_BY_IMPORT: readonly SystemRelationshipType[] = [
  'RENDERS',
  'CALLS',
  'NAVIGATES',
  'REDIRECTS',
  'SUBMITS',
  'INVOKES',
  'HANDLES',
  'TRIGGERS',
  'READS',
  'WRITES',
  'DELETES',
  'AUTHORIZES',
  'ENFORCES',
  'RECEIVES_WEBHOOK',
  'SENDS_WEBHOOK',
  'PUBLISHES',
  'CONSUMES',
];

/** Evidence kinds each relationship type needs before it may be asserted. */
interface RequirementSpec {
  /** At least one piece of evidence carrying one of these markers. */
  readonly requiresAnyMarker?: readonly string[];
  /** The relationship needs a direct source range or a runtime observation. */
  readonly requiresDirectEvidence: boolean;
  /** Where the requirement is unmet, downgrade rather than drop. */
  readonly downgradeTo?: SystemRelationshipType;
}

const REQUIREMENTS: Partial<Record<SystemRelationshipType, RequirementSpec>> = {
  IMPORTS: { requiresDirectEvidence: true },
  RENDERS: {
    requiresDirectEvidence: true,
    requiresAnyMarker: ['JSX_USAGE', 'COMPONENT_INVOCATION', 'RUNTIME_RENDER'],
    downgradeTo: 'IMPORTS',
  },
  CALLS: {
    requiresDirectEvidence: true,
    requiresAnyMarker: ['CALL_EXPRESSION', 'REQUEST_DISPATCH', 'RUNTIME_CALL'],
    downgradeTo: 'IMPORTS',
  },
  READS: {
    requiresDirectEvidence: true,
    requiresAnyMarker: ['QUERY_OPERATION', 'ORM_READ', 'RUNTIME_QUERY'],
    downgradeTo: 'USES',
  },
  WRITES: {
    requiresDirectEvidence: true,
    requiresAnyMarker: ['MUTATION_OPERATION', 'ORM_WRITE', 'RUNTIME_MUTATION'],
    downgradeTo: 'USES',
  },
  DELETES: {
    requiresDirectEvidence: true,
    requiresAnyMarker: ['DELETE_OPERATION', 'ORM_DELETE', 'RUNTIME_DELETE'],
    downgradeTo: 'USES',
  },
  AUTHORIZES: {
    requiresDirectEvidence: true,
    // Authorization has to be enforced on the path, not merely imported or
    // configured somewhere in the repository.
    requiresAnyMarker: ['GUARD_INVOCATION', 'MIDDLEWARE_BINDING', 'POLICY_CHECK', 'RUNTIME_DENIAL'],
    downgradeTo: 'USES',
  },
  ENFORCES: {
    requiresDirectEvidence: true,
    requiresAnyMarker: ['GUARD_INVOCATION', 'MIDDLEWARE_BINDING', 'POLICY_CHECK'],
    downgradeTo: 'USES',
  },
  TRIGGERS: {
    requiresDirectEvidence: true,
    requiresAnyMarker: ['ENQUEUE', 'SCHEDULE_BINDING', 'EVENT_EMIT', 'RUNTIME_TRIGGER'],
    downgradeTo: 'USES',
  },
  RECEIVES_WEBHOOK: {
    requiresDirectEvidence: true,
    requiresAnyMarker: ['WEBHOOK_HANDLER', 'PROVIDER_CONFIG', 'RUNTIME_DELIVERY'],
    downgradeTo: 'USES',
  },
  SENDS_WEBHOOK: {
    requiresDirectEvidence: true,
    requiresAnyMarker: ['WEBHOOK_DISPATCH', 'RUNTIME_DELIVERY'],
    downgradeTo: 'USES',
  },
  DEPENDS_ON: {
    requiresDirectEvidence: false,
    requiresAnyMarker: ['MANIFEST_ENTRY', 'LOCKFILE_ENTRY', 'WORKSPACE_LINK'],
  },
};

function hasMarker(evidence: readonly SourceEvidenceRef[], markers: readonly string[]): boolean {
  return evidence.some((item) => item.limitationCodes.some((code) => markers.includes(code)));
}

function hasDirect(evidence: readonly SourceEvidenceRef[]): boolean {
  return evidence.some((item) => isDirectRepositoryEvidence(item) || isDirectRuntimeEvidence(item));
}

/**
 * Whether a relationship may be asserted as claimed.
 *
 * When the stronger claim is unsupported the edge is downgraded, not deleted —
 * "these two files are connected somehow" is true and useful; "this route calls
 * the payments API" is a different claim that needs its own evidence.
 */
export function relationshipEligibility(
  relationship: Pick<
    CanonicalSystemRelationship,
    'relationshipType' | 'evidence' | 'runtimeObserved' | 'inferred'
  >,
): RelationshipEligibility {
  const spec = REQUIREMENTS[relationship.relationshipType];

  if (relationship.evidence.length === 0 && !relationship.inferred) {
    return { eligible: false, reason: 'No evidence supports this relationship.' };
  }

  if (!spec) return { eligible: true };

  if (spec.requiresDirectEvidence && !hasDirect(relationship.evidence)) {
    return spec.downgradeTo
      ? { eligible: true, downgradedTo: spec.downgradeTo }
      : { eligible: false, reason: 'No direct source range or runtime observation.' };
  }

  if (spec.requiresAnyMarker && !hasMarker(relationship.evidence, spec.requiresAnyMarker)) {
    return spec.downgradeTo
      ? { eligible: true, downgradedTo: spec.downgradeTo }
      : { eligible: false, reason: 'Evidence does not show this kind of relationship.' };
  }

  return { eligible: true };
}

/**
 * Applies eligibility, downgrading where the stronger claim is unsupported.
 *
 * A downgraded edge keeps a limitation code saying what was not proven, so the
 * reason survives into the interface instead of the edge quietly changing type.
 */
export function normalizeRelationship(
  relationship: CanonicalSystemRelationship,
): CanonicalSystemRelationship | undefined {
  const eligibility = relationshipEligibility(relationship);

  if (!eligibility.eligible) return undefined;
  if (!eligibility.downgradedTo) return relationship;

  return {
    ...relationship,
    relationshipType: eligibility.downgradedTo,
    confidence: 'LOW',
    limitationCodes: [
      ...new Set([
        ...relationship.limitationCodes,
        `DOWNGRADED_FROM_${relationship.relationshipType}`,
      ]),
    ],
  };
}

export function normalizeRelationships(
  relationships: readonly CanonicalSystemRelationship[],
): CanonicalSystemRelationship[] {
  return relationships
    .map(normalizeRelationship)
    .filter((relationship): relationship is CanonicalSystemRelationship => relationship !== undefined);
}

/**
 * Relationships whose target could not be resolved.
 *
 * Dynamic imports, string route targets, plugin registries and
 * environment-selected providers all land here. They stay visible with the
 * literal that was not resolvable, because a graph that silently omits them
 * looks more complete than the system actually is.
 */
export function unresolvedRelationships(
  relationships: readonly CanonicalSystemRelationship[],
): CanonicalSystemRelationship[] {
  return relationships.filter(
    (relationship) => !relationship.targetSubjectId && Boolean(relationship.unresolvedTargetRef),
  );
}

/** Deduplicates edges that mean the same thing between the same two subjects. */
export function dedupeRelationships(
  relationships: readonly CanonicalSystemRelationship[],
): CanonicalSystemRelationship[] {
  const byKey = new Map<string, CanonicalSystemRelationship>();

  for (const relationship of relationships) {
    const key = [
      relationship.sourceSubjectId,
      relationship.targetSubjectId ?? `unresolved:${relationship.unresolvedTargetRef ?? ''}`,
      relationship.relationshipType,
    ].join('::');

    const existing = byKey.get(key);
    if (!existing) {
      byKey.set(key, relationship);
      continue;
    }

    // Keep the better-evidenced instance, and carry the union of evidence so
    // merging never loses a source range.
    const merged: CanonicalSystemRelationship = {
      ...(strongerRelationship(existing, relationship)),
      evidence: [...existing.evidence, ...relationship.evidence],
      limitationCodes: [
        ...new Set([...existing.limitationCodes, ...relationship.limitationCodes]),
      ],
      runtimeObserved: existing.runtimeObserved || relationship.runtimeObserved,
      inferred: existing.inferred && relationship.inferred,
    };

    byKey.set(key, merged);
  }

  return [...byKey.values()];
}

const CONFIDENCE_RANK = { UNKNOWN: 0, LOW: 1, MEDIUM: 2, HIGH: 3 } as const;

function strongerRelationship(
  left: CanonicalSystemRelationship,
  right: CanonicalSystemRelationship,
): CanonicalSystemRelationship {
  return CONFIDENCE_RANK[right.confidence] > CONFIDENCE_RANK[left.confidence] ? right : left;
}
