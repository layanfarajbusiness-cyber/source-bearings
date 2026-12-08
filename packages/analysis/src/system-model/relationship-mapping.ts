/**
 * Assurance-graph edges become canonical relationships.
 *
 * This module is where the workspace's central claim — that nothing is shown as
 * stronger than its evidence — is either kept or lost, because a relationship
 * is exactly a claim that two things are connected in a particular way.
 *
 * Three rules do most of the work.
 *
 * An import is not a render, and neither is a call. The fact layer already
 * separates `imports` from `renders`, so the mapping table only has to refuse
 * to promote: an `imports` edge becomes IMPORTS and nothing else, forever, no
 * matter how obvious the render looks. A file that imports a modal and never
 * mounts it is a real and common shape, and reporting it as rendered puts a
 * component on a route it never appears on.
 *
 * An unresolved target stays unresolved. When the fact layer could not resolve
 * an edge's target it says so, with the literal it was working from and a
 * reason. That literal is carried through as `unresolvedTargetRef` rather than
 * matched to the nearest plausible subject. A graph with a guessed edge looks
 * more complete and is less true, and the guess is invisible once drawn.
 *
 * Direction is preserved, including where the source vocabulary reverses it.
 * `X tested-by Y` means Y tests X, so the canonical edge runs Y → X. Getting
 * this wrong makes a test suite look like it is called by the code it covers.
 */
import type {
  CanonicalSystemRelationship,
  Confidence,
  EvidenceOrigin,
  SourceEvidenceRef,
  SystemRelationshipType,
} from '@procli/domain/system-model';

import { safeExcerpt } from '@procli/shared/redaction';

import type { ConnStatus, EdgeType, GEdge } from '../workspace/substrate/edge.types';
import { evidenceFromProvenance } from './evidence';
import { relationshipId } from './identity';

interface RelationshipRule {
  readonly type: SystemRelationshipType;
  /** True when the source vocabulary states the relationship backwards. */
  readonly reversed?: boolean;
  /** Codes attached to every relationship built from this edge type. */
  readonly limitationCodes?: readonly string[];
  /**
   * How a person reaches the other end, where the edge type says.
   *
   * `ROUTES_TO` and `CALLS` each cover several distinct movements. A link is a
   * choice the user makes; a redirect happens to them; a form submission is an
   * action with a payload. The type stays one type — nothing downstream has to
   * learn a new vocabulary — and the distinction rides along as a fact read
   * from the source rather than being thrown away.
   */
  readonly navigationKind?: 'LINK' | 'REDIRECT' | 'FORM_SUBMIT' | 'SERVER_ACTION' | 'ROUTE_HANDLER';
}

/**
 * The relationship each edge type becomes, or null where it becomes nothing.
 *
 * The nulls are assurance-layer edges — claims, exceptions, approvals,
 * findings. They describe governance around the system rather than the system's
 * own structure, and the pages that own them are not these thirteen.
 */
const RULE_BY_EDGE_TYPE: Readonly<Record<EdgeType, RelationshipRule | null>> = {
  contains: { type: 'CONTAINS' },
  'instance-of': { type: 'RENDERS', reversed: true },

  // Structural presence in the tree. Proven by a JSX or template use, not by
  // the import that made the symbol available.
  renders: { type: 'RENDERS' },
  wraps: { type: 'RENDERS' },

  imports: { type: 'IMPORTS' },
  're-exports': { type: 'IMPORTS' },
  'depends-on': { type: 'DEPENDS_ON' },

  triggers: { type: 'TRIGGERS' },
  // Answering a request at an address, which is a different fact from a person
  // moving to that address.
  handles: { type: 'HANDLES', reversed: true, navigationKind: 'ROUTE_HANDLER' },
  navigatesTo: { type: 'NAVIGATES', navigationKind: 'LINK' },
  'navigates-to': { type: 'NAVIGATES', navigationKind: 'LINK' },
  // A redirect is not a link. The user did not choose it, and a map that draws
  // the two the same way tells them they can go back the way they came.
  'redirects-to': { type: 'REDIRECTS', navigationKind: 'REDIRECT' },
  // A submit is not a call either: it carries what a person typed, and that is
  // the fact somebody tracing where their data went is looking for.
  'submits-to': { type: 'SUBMITS', navigationKind: 'FORM_SUBMIT' },
  calls: { type: 'CALLS' },
  'invokes-server-action': { type: 'INVOKES', navigationKind: 'SERVER_ACTION' },

  authenticatesThrough: { type: 'AUTHENTICATES_WITH' },
  'authenticated-by': { type: 'AUTHENTICATES_WITH' },
  authorizes: { type: 'AUTHORIZES' },
  'authorized-by': { type: 'AUTHORIZES' },
  'ownership-checked-by': { type: 'AUTHORIZES' },
  validates: { type: 'VALIDATES' },
  'validated-by': { type: 'VALIDATES' },

  // Defences that constrain a request without deciding who may make it. They
  // are enforcement, not authorization: a rate limit slows an attacker down
  // and never establishes that the caller was allowed to call.
  'sanitized-by': { type: 'ENFORCES' },
  'rate-limited-by': { type: 'ENFORCES' },
  'idempotency-protected-by': { type: 'ENFORCES' },
  'feature-gated-by': { type: 'ENFORCES' },

  reads: { type: 'READS' },
  retrieves: { type: 'READS' },
  downloads: { type: 'READS' },
  caches: { type: 'WRITES' },
  writes: { type: 'WRITES' },
  creates: { type: 'WRITES' },
  updates: { type: 'WRITES' },
  stores: { type: 'WRITES' },
  uploads: { type: 'WRITES' },
  invalidates: { type: 'WRITES' },
  deletes: { type: 'DELETES' },

  publishes: { type: 'PUBLISHES' },
  enqueues: { type: 'PUBLISHES' },
  consumes: { type: 'CONSUMES' },
  subscribes: { type: 'CONSUMES' },

  // Retry and dead-lettering are relationships between a process and its
  // failure handling. They affect the process rather than invoking it, and
  // calling them TRIGGERS would put a dead-letter queue on the happy path.
  retries: { type: 'AFFECTS', limitationCodes: ['RETRY_BEHAVIOUR_NOT_VERIFIED'] },
  'dead-letters': { type: 'AFFECTS' },

  testedBy: { type: 'TESTS', reversed: true },
  'tested-by': { type: 'TESTS', reversed: true },
  implementsRequirement: { type: 'IMPLEMENTS' },
  'implements-requirement': { type: 'IMPLEMENTS' },
  'satisfies-criterion': { type: 'SATISFIES' },
  'affected-by-finding': { type: 'AFFECTS', reversed: true },

  'supports-claim': null,
  contradictsClaim: null,
  'contradicts-claim': null,
  'covered-by-exception': null,
  'approved-by': null,
  violatesControl: null,
};

export function relationshipRuleFor(edgeType: EdgeType): RelationshipRule | null {
  return RULE_BY_EDGE_TYPE[edgeType] ?? null;
}

/**
 * Confidence from the resolver's own verdict.
 *
 * `broken` is HIGH: a connection the resolver proved does not reach anything is
 * a fact about the system, and a broken link reported at low confidence is a
 * broken link nobody acts on.
 */
export function confidenceForStatus(status: ConnStatus): Confidence {
  switch (status) {
    case 'runtime-verified':
    case 'structurally-verified':
    case 'broken':
      return 'HIGH';
    case 'partially-resolved':
    case 'external':
      return 'MEDIUM';
    case 'ambiguous':
      return 'LOW';
    case 'unknown':
    case 'suppressed':
    default:
      return 'UNKNOWN';
  }
}

/** Limitation codes implied by a resolver verdict, in the reader's words. */
export function limitationsForStatus(status: ConnStatus): string[] {
  switch (status) {
    case 'partially-resolved':
      return ['TARGET_PARTIALLY_RESOLVED'];
    case 'ambiguous':
      return ['TARGET_AMBIGUOUS'];
    case 'external':
      return ['TARGET_OUTSIDE_ANALYSED_SCOPE'];
    case 'broken':
      return ['TARGET_NOT_FOUND'];
    case 'unknown':
      return ['RESOLUTION_UNKNOWN'];
    default:
      return [];
  }
}

export interface RelationshipMappingInput {
  readonly snapshotId: string;
  readonly edge: GEdge;
  /** Assurance-graph node id → canonical subject id. */
  readonly subjectIdByNodeId: ReadonlyMap<string, string>;
  /**
   * Node id → the subject a non-subject node stands for.
   *
   * A component instance is the clearest case: `<Button />` in a page is not a
   * thing beside `Button`, it is `Button` used in a place. The instance is not a
   * subject of its own — that would count every button in the inventory twice —
   * but an edge pointing at it means the component, and without this map every
   * such edge arrived unresolved.
   */
  readonly standInSubjectIdByNodeId?: ReadonlyMap<string, string>;
  /**
   * Assurance-graph node id → that node's human label.
   *
   * Supplied so that an edge whose target node exists in the fact layer but did
   * not become a canonical subject can still say what it was pointing at. The
   * name of the thing is a fact a reader can act on; the alternative was a
   * relationship that reached nothing and could not say what it wanted.
   */
  readonly nodeLabelById?: ReadonlyMap<string, string>;
  readonly repositoryId?: string;
  readonly sources?: ReadonlyMap<string, string>;
}

/**
 * Maps one edge to a canonical relationship.
 *
 * Returns nothing when the edge type is not part of the system model, when it
 * is suppressed, or when its source node did not become a subject — an edge
 * whose source is not on the map cannot be drawn on it.
 */
export function toCanonicalRelationship(
  input: RelationshipMappingInput,
): CanonicalSystemRelationship | undefined {
  const { edge, snapshotId, subjectIdByNodeId } = input;

  const rule = relationshipRuleFor(edge.type);
  if (!rule) return undefined;
  if (edge.status === 'suppressed') return undefined;

  const standIn = input.standInSubjectIdByNodeId;

  // The subject itself, or the subject this node stands for. Direct first: a
  // node that is a subject is never reinterpreted as standing for another one.
  const subjectFor = (nodeId: string | null): string | undefined =>
    nodeId === null ? undefined : (subjectIdByNodeId.get(nodeId) ?? standIn?.get(nodeId));

  const fromSubject = subjectFor(edge.from);
  const toSubject = subjectFor(edge.to);

  // Reversal happens after subject lookup so it applies to canonical ids, not
  // to the fact layer's node ids.
  const sourceSubjectId = rule.reversed ? toSubject : fromSubject;
  const targetSubjectId = rule.reversed ? fromSubject : toSubject;

  if (!sourceSubjectId) return undefined;

  // Two distinct nodes that collapse into one subject. The edge between them was
  // saying "this instance is that component", which is now expressed by them
  // being the same subject, so as a relationship it says only that a component
  // renders itself. Kept, it would put a self-loop on every component in the
  // graph. A genuine self-reference — a recursive component — has the same node
  // at both ends and is not caught here.
  if (targetSubjectId === sourceSubjectId && edge.from !== edge.to) return undefined;

  const runtimeObserved = edge.status === 'runtime-verified' || edge.evidence === 'runtime';
  const inferred = edge.evidence === 'inferred';

  const origin: EvidenceOrigin = runtimeObserved
    ? 'RUNTIME'
    : inferred
      ? 'INFERENCE'
      : 'REPOSITORY';

  const evidence: SourceEvidenceRef[] = [
    evidenceFromProvenance({
      snapshotId,
      provenance: edge.provenance,
      level: edge.evidence,
      label: labelForRelationship(rule.type, edge),
      repositoryId: input.repositoryId,
      sources: input.sources,
      discriminator: `${edge.type}:${edge.from}:${edge.to ?? ''}`,
    }),
  ];

  const limitations = new Set<string>([
    ...limitationsForStatus(edge.status),
    ...(rule.limitationCodes ?? []),
  ]);

  // A target the fact layer resolved to a node that did not become a subject is
  // as unresolved as one it never resolved at all — from the model's point of
  // view there is nothing at the other end to point at.
  const unresolvedTargetRef =
    targetSubjectId === undefined
      ? (unresolvedLiteralFor(edge, rule.reversed === true) ??
        labelOfMissingTarget(edge, rule.reversed === true, input.nodeLabelById) ??
        undefined)
      : undefined;

  if (targetSubjectId === undefined && !unresolvedTargetRef) {
    limitations.add('TARGET_NOT_RECORDED');
  }

  const candidateTargetIds = (edge.candidateTargetIds ?? [])
    .map((nodeId) => subjectIdByNodeId.get(nodeId))
    .filter((id): id is string => id !== undefined);

  // A render guarded by a condition is a different claim from a render, and the
  // difference is the whole answer to "does everybody see this?". Reported as a
  // plain RENDERS, an admin panel behind `{isAdmin && ...}` told every reader
  // that every visitor sees it. The guard itself travels in `detail` so the
  // inspector can quote the condition rather than merely flagging that there is
  // one.
  const guard = typeof edge.meta.conditional === 'string' ? edge.meta.conditional : undefined;
  const relationshipType =
    guard !== undefined && rule.type === 'RENDERS' ? 'CONDITIONALLY_DISPLAYS' : rule.type;

  if (guard !== undefined && relationshipType === 'CONDITIONALLY_DISPLAYS') {
    limitations.add('SHOWN_ONLY_WHEN_CONDITION_HOLDS');
  }

  return {
    id: relationshipId({
      snapshotId,
      sourceSubjectId,
      targetSubjectId,
      unresolvedTargetRef,
      relationshipType,
    }),
    sourceSubjectId,
    targetSubjectId,
    unresolvedTargetRef,
    candidateTargetIds: candidateTargetIds.length > 0 ? candidateTargetIds : undefined,
    relationshipType,
    origin,
    confidence: inferred ? 'LOW' : confidenceForStatus(edge.status),
    evidence,
    direction: 'DIRECTED',
    runtimeObserved,
    inferred,
    limitationCodes: [...limitations],
    detail:
      rule.navigationKind !== undefined || guard !== undefined
        ? {
            ...(rule.navigationKind !== undefined ? { navigationKind: rule.navigationKind } : {}),
            ...(guard !== undefined ? { condition: guard } : {}),
          }
        : undefined,
  };
}

/**
 * The literal an unresolved edge was working from.
 *
 * Prefers the resolver's recorded target — the URL, the specifier, the queue
 * name — over its prose reason, because a reader can act on `"/api/orders"` and
 * cannot act on "could not resolve dynamic target".
 *
 * Redacted on the way through, because these literals are source text. A URL
 * written as `https://api.example.com/v1?key=sk_live_…` becomes a stored
 * `unresolvedTargetRef` that travels into the database, the relationship panel
 * and every export — the same journey a source excerpt makes, and it goes
 * through the same filter for the same reason.
 */
function unresolvedLiteralFor(edge: GEdge, reversed: boolean): string | null {
  if (reversed) {
    // The unresolved end of a reversed edge is its source, which the fact layer
    // always has, so there is no literal to carry.
    return null;
  }

  const meta = edge.meta;
  // `componentTag` comes first for a reason. A render edge whose far end is not a
  // subject used to fall through to the node's label — "Link instance", which is
  // Procli's own phrasing appearing where a destination belongs. The tag is what
  // the author wrote.
  for (const key of ['componentTag', 'rawRequestTarget', 'requestUrl', 'rawNavigationTarget', 'navigationTarget', 'specifier', 'table', 'queue']) {
    const value = meta[key];
    if (typeof value === 'string' && value.trim().length > 0) {
      return safeExcerpt(value.trim(), { maxLength: 200 }).text ?? null;
    }
  }

  // Deliberately not `edge.reason`. The reason is a sentence written for a
  // reader — "Component render relationship observed in JSX." — and putting it
  // here made the interface print "Procli could not resolve
  // `Component render relationship observed in JSX.`", which reads as though the
  // application contained a destination by that name. The reason belongs in the
  // evidence label; this field is for the literal the source actually wrote.
  return null;
}

/**
 * The name of a target that exists in the fact layer but is not a subject.
 *
 * A component-instance node, for example, is real and labelled and has no place
 * in the canonical model. An edge pointing at one used to come through with no
 * target and nothing to say about what it wanted, which is an arrow to nowhere
 * with no caption. Carrying the node's label gives the reader the one thing they
 * can act on — what it was — while the limitation codes say why it is not a
 * subject in its own right.
 */
function labelOfMissingTarget(
  edge: GEdge,
  reversed: boolean,
  nodeLabelById: ReadonlyMap<string, string> | undefined,
): string | null {
  if (!nodeLabelById) return null;

  // The unresolved end is the target, unless the rule reversed the edge, in
  // which case it is the edge's own source.
  const missingNodeId = reversed ? edge.from : edge.to;
  if (!missingNodeId) return null;

  const label = nodeLabelById.get(missingNodeId);
  if (!label || label.trim().length === 0) return null;

  return safeExcerpt(label.trim(), { maxLength: 200 }).text ?? null;
}

function labelForRelationship(type: SystemRelationshipType, edge: GEdge): string {
  switch (type) {
    case 'IMPORTS':
      return 'Import statement in source';
    case 'RENDERS':
      return 'Component used in a template';
    case 'CALLS':
      return 'Call expression in source';
    case 'NAVIGATES':
      return 'Navigation target in source';
    case 'REDIRECTS':
      return 'Redirect target in source';
    case 'SUBMITS':
      return 'Submission target in source';
    case 'INVOKES':
      return 'Server-side operation referenced in source';
    case 'HANDLES':
      return 'Request handler bound to an address in source';
    case 'READS':
      return 'Read operation in source';
    case 'WRITES':
      return 'Write operation in source';
    case 'DELETES':
      return 'Delete operation in source';
    case 'AUTHENTICATES_WITH':
      return 'Authentication check in source';
    case 'AUTHORIZES':
      return 'Authorization check in source';
    case 'ENFORCES':
      return 'Request-level control in source';
    case 'VALIDATES':
      return 'Input validation in source';
    case 'PUBLISHES':
      return 'Message published in source';
    case 'CONSUMES':
      return 'Message consumed in source';
    case 'TESTS':
      return 'Test covering this subject';
    default:
      return `${edge.type} relationship found in source`;
  }
}

/**
 * Merges relationships that describe the same connection.
 *
 * Two extractors finding the same edge is corroboration, not two edges. The
 * merged relationship keeps the *strongest* claim on each axis — runtime
 * observation wins over static, resolved wins over inferred — and accumulates
 * both sets of evidence, so the merge never loses a citation.
 */
export function mergeRelationships(
  relationships: readonly CanonicalSystemRelationship[],
): CanonicalSystemRelationship[] {
  const byId = new Map<string, CanonicalSystemRelationship>();

  for (const relationship of relationships) {
    const existing = byId.get(relationship.id);

    if (!existing) {
      byId.set(relationship.id, relationship);
      continue;
    }

    const evidence = [...existing.evidence];
    const seen = new Set(evidence.map((item) => item.id));
    for (const item of relationship.evidence) {
      if (!seen.has(item.id)) {
        evidence.push(item);
        seen.add(item.id);
      }
    }

    byId.set(relationship.id, {
      ...existing,
      evidence,
      runtimeObserved: existing.runtimeObserved || relationship.runtimeObserved,
      inferred: existing.inferred && relationship.inferred,
      confidence: strongerConfidence(existing.confidence, relationship.confidence),
      origin: existing.runtimeObserved || relationship.runtimeObserved ? 'RUNTIME' : existing.origin,
      limitationCodes: [
        ...new Set([...existing.limitationCodes, ...relationship.limitationCodes]),
      ],
      candidateTargetIds: [
        ...new Set([
          ...(existing.candidateTargetIds ?? []),
          ...(relationship.candidateTargetIds ?? []),
        ]),
      ],
      // Two extractors describing the same edge keep both sets of facts. The
      // first writer wins a genuine disagreement, because silently overwriting
      // one reading with another would make the merged edge claim something
      // neither extractor found.
      detail:
        existing.detail || relationship.detail
          ? { ...relationship.detail, ...existing.detail }
          : undefined,
    });
  }

  return [...byId.values()];
}

const CONFIDENCE_RANK: Readonly<Record<Confidence, number>> = {
  UNKNOWN: 0,
  LOW: 1,
  MEDIUM: 2,
  HIGH: 3,
};

function strongerConfidence(left: Confidence, right: Confidence): Confidence {
  return CONFIDENCE_RANK[right] > CONFIDENCE_RANK[left] ? right : left;
}
