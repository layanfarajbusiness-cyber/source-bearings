/**
 * The Application Knowledge Graph: one projection of the canonical model.
 *
 * Builder Only needed a stable shape to build eight workstreams against, and
 * there were two ways to give it one. Extract a new model beside the System
 * Model, or project the System Model into the product's vocabulary. The first
 * is faster to start and has already cost this repository twice: two models
 * over the same repository drift, and then they disagree in front of a user
 * who has no way to tell which one is wrong.
 *
 * This is the second. Ids, evidence and snapshot identity pass straight
 * through untouched, so a route here and the same route on a delivery page are
 * the same canonical subject. What the facade adds is the five-state
 * derivation vocabulary and per-domain coverage — the two things the product
 * promises and the System Model does not phrase.
 */
import { APPLICATION_KNOWLEDGE_GRAPH_VERSION } from '@procli/contracts';
import type {
  ApplicationKnowledgeGraphDto,
  EvidenceRef,
  KnowledgeDerivationState,
  KnowledgeRelationshipDto,
  KnowledgeSubjectDto,
} from '@procli/contracts';

import { resolveClaim } from '../system-model';
import type {
  CanonicalSystemRelationship,
  CanonicalSystemSubject,
  ClaimState,
  SourceEvidenceRef,
  SystemModelBundle,
} from '../system-model';
import { projectDomainCoverage } from './coverage';
import type { DomainCoverageOptions } from './coverage';

/**
 * Limitation codes that say a reference is known to be broken, rather than
 * merely unresolved.
 *
 * The distinction is the whole reason this list exists. "I followed this and
 * it goes nowhere" and "I could not follow this" are different claims: the
 * first is a defect in the application, the second is a limit of the analysis.
 * Reporting the second as the first would send a builder hunting a bug that is
 * really a gap in Procli.
 */
export const BROKEN_REFERENCE_CODES: readonly string[] = [
  'BROKEN_REFERENCE',
  'BROKEN_LINK',
  // The fact layer's own name for it. Its absence from this list was why a link
  // the extractor had already established leads nowhere still reached the screen
  // as "unknown" — Procli knew the reference was broken and said it could not
  // tell, which sends a builder looking for a limitation instead of a bug.
  'TARGET_NOT_FOUND',
  'TARGET_REMOVED',
  'CONFLICTS_WITH_SOURCE',
];

/**
 * The claim vocabulary, translated once.
 *
 * Exhaustive by construction: the switch has no default, so adding a
 * `ClaimState` without deciding what it means to a builder is a type error
 * rather than a silent fall-through to "unknown".
 */
export function toKnowledgeDerivation(state: ClaimState): KnowledgeDerivationState {
  switch (state) {
    case 'SUPPORTED':
    case 'RUNTIME_OBSERVED':
      return 'PROVEN';
    case 'SUPPORTED_WITH_LIMITATIONS':
    case 'DECLARED':
      return 'RESOLVED';
    case 'INFERRED':
      return 'INFERRED';
    case 'CONTRADICTED':
      return 'BROKEN';
    case 'UNRESOLVED':
    case 'STALE':
    case 'SUPERSEDED':
    case 'RESTRICTED':
    case 'UNAVAILABLE':
      return 'UNKNOWN';
  }
}

/**
 * Canonical evidence, narrowed to what a reference needs.
 *
 * The excerpt and content hash are deliberately dropped. Source text reaches
 * the browser through the on-demand source reader, which checks authorization
 * per request; baking it into a graph projection would hand it to anyone
 * allowed to see the graph.
 */
export function toKnowledgeEvidenceRef(evidence: SourceEvidenceRef): EvidenceRef {
  return {
    id: evidence.id,
    origin: evidence.origin,
    label: evidence.label,
    path: evidence.path,
    startLine: evidence.startLine,
    endLine: evidence.endLine,
    symbolName: evidence.symbolName,
    commitSha: evidence.commitSha,
    snapshotId: evidence.snapshotId,
    extractorId: evidence.extractorId,
    extractorVersion: evidence.extractorVersion,
    confidence: evidence.confidence,
    limitationCodes:
      evidence.limitationCodes.length > 0 ? [...evidence.limitationCodes] : undefined,
  };
}

function projectSubjectDto(
  subject: CanonicalSystemSubject,
  snapshotId: string | undefined,
): KnowledgeSubjectDto {
  const claim = resolveClaim(subject.evidence, snapshotId);

  return {
    id: subject.id,
    type: subject.subjectType,
    humanName: subject.humanName,
    technicalName: subject.technicalName,
    derivation: toKnowledgeDerivation(claim.state),
    evidence: subject.evidence.map(toKnowledgeEvidenceRef),
    limitationCodes: [...new Set([...subject.limitationCodes, ...claim.limitations])],
    detail: subject.detail,
  };
}

function projectRelationshipDto(
  relationship: CanonicalSystemRelationship,
  snapshotId: string | undefined,
): KnowledgeRelationshipDto {
  const claim = resolveClaim(relationship.evidence, snapshotId);
  const limitationCodes = [...new Set([...relationship.limitationCodes, ...claim.limitations])];

  const resolved = relationship.targetSubjectId !== undefined;
  const knownBroken = limitationCodes.some((code) => BROKEN_REFERENCE_CODES.includes(code));

  // An unresolved target is only "broken" when something says so. Otherwise it
  // is the honest answer: the extractor saw a reference and could not follow
  // it. Promoting every unfollowable reference to a defect would bury the real
  // ones in noise generated by Procli's own limits.
  //
  // `UNKNOWN` means one thing here and only one: the reference could not be
  // followed. A relationship whose target did resolve is therefore never
  // unknown, however weak the evidence behind it — when the claim resolves to
  // nothing stronger, the edge is `INFERRED`, which says "we have this from
  // structure rather than from a proven range" instead of "we do not know where
  // this goes" about an edge that plainly knows where it goes.
  //
  // Without that rule the interface showed a destination and the word
  // "unknown" side by side, and the reader's only honest conclusion was that
  // one of the two was wrong.
  const derivation: KnowledgeDerivationState = knownBroken
    ? 'BROKEN'
    : resolved
      ? atLeastInferred(toKnowledgeDerivation(claim.state))
      : 'UNKNOWN';

  return {
    id: relationship.id,
    type: relationship.relationshipType,
    sourceId: relationship.sourceSubjectId,
    targetId: relationship.targetSubjectId,
    unresolvedTarget: relationship.unresolvedTargetRef,
    derivation,
    evidence: relationship.evidence.map(toKnowledgeEvidenceRef),
    limitationCodes: explained(derivation, limitationCodes),
    detail: relationship.detail,
  };
}

/**
 * Floors a resolved relationship's derivation at `INFERRED`.
 *
 * `BROKEN` is left alone — a resolved target that something has contradicted is
 * still contradicted, and that is a claim about the application worth keeping.
 * Only `UNKNOWN` is lifted, because `UNKNOWN` beside a destination is a
 * contradiction rather than a weak claim.
 */
function atLeastInferred(derivation: KnowledgeDerivationState): KnowledgeDerivationState {
  return derivation === 'UNKNOWN' ? 'INFERRED' : derivation;
}

/**
 * Said when a relationship is unknown and nothing upstream said why.
 *
 * A bare `UNKNOWN` is the most dangerous state the graph can render, because it
 * looks like an answer. Without a code beside it the reader cannot tell whether
 * the destination depends on data that only exists at run time, whether the
 * syntax is beyond this extractor, or whether somebody forgot to fill a field
 * in — and those call for three different actions.
 */
export const UNKNOWN_REASON_NOT_RECORDED = 'REASON_NOT_RECORDED_BY_EXTRACTOR';

/**
 * Guarantees that the two states which make a claim about incompleteness carry
 * a reason.
 *
 * The fallback code is deliberately unflattering. It names a gap in Procli
 * rather than in the application, which is what an unexplained `UNKNOWN`
 * actually is, and it is specific enough to grep for when one shows up.
 */
function explained(
  derivation: KnowledgeDerivationState,
  limitationCodes: readonly string[],
): readonly string[] {
  if (derivation !== 'UNKNOWN' && derivation !== 'BROKEN') return limitationCodes;
  if (limitationCodes.length > 0) return limitationCodes;

  return [UNKNOWN_REASON_NOT_RECORDED];
}

/**
 * Project one system-model bundle into the Builder Only contract.
 *
 * Pure, and ordered by canonical id rather than by whatever order the bundle
 * arrived in. Ordering by id is what makes the output byte-identical for one
 * snapshot: the bundle is sorted by subject type and canonical key, which is a
 * fine order for a database read and the wrong one here, because two extractors
 * emitting the same subject under different types would reorder the whole list.
 * Canonical id is the key every consumer joins on, so it is the key the graph
 * is ordered by, and the `SUBJECTS_NOT_ORDERED` invariant holds it in place.
 *
 * The determinism gate depends on this, and so does snapshot comparison, which
 * would otherwise report reordering as change.
 */
export function projectApplicationKnowledgeGraph(
  bundle: SystemModelBundle,
  options: DomainCoverageOptions = {},
): ApplicationKnowledgeGraphDto {
  const snapshotId = bundle.snapshot?.snapshotId;

  const subjects = bundle.subjects
    .map((subject) => projectSubjectDto(subject, snapshotId))
    .sort((left, right) => (left.id < right.id ? -1 : left.id > right.id ? 1 : 0));

  const relationships = bundle.relationships
    .map((relationship) => projectRelationshipDto(relationship, snapshotId))
    .sort((left, right) => (left.id < right.id ? -1 : left.id > right.id ? 1 : 0));

  return {
    version: APPLICATION_KNOWLEDGE_GRAPH_VERSION,
    projectId: bundle.projectId,
    snapshotId,
    subjects,
    relationships,
    coverage: projectDomainCoverage(bundle, options),
  };
}
