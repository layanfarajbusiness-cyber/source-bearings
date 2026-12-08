/**
 * The subject detail payload.
 *
 * This is where the workspace's promise — that every visible claim reaches its
 * evidence — is actually delivered. A reader who does not believe a row on the
 * routes page opens it here and sees the file, the line range, the extractor
 * that produced it and what could not be established.
 *
 * Two things shape the projection.
 *
 * A relationship reads the same way in both directions. "This route calls that
 * service" and "this service is called by that route" are one fact, and the
 * panel shows both sides rather than making a reader open the other subject to
 * discover the incoming half.
 *
 * Impact separates "affected" from "cannot tell". A subject reachable through
 * evidenced relationships is affected. A subject on a path with an unresolved
 * relationship is a review, not a clean bill — and it appears in its own list
 * rather than being dropped, because omitting it reads as "unaffected", which
 * is a claim the model cannot make.
 */
import type {
  EvidenceRef,
  SubjectImpact,
  SubjectRelationshipRow,
  SystemClaim,
  SystemSubjectDetailResponse,
  SystemSubjectRow,
} from '@procli/contracts';
import {
  projectEvidence,
  projectRelationships,
  projectSubjects,
  resolveClaim,
  type CanonicalSystemRelationship,
  type CanonicalSystemSubject,
  type RoleProjection,
  type SourceEvidenceRef,
  type SystemModelBundle,
} from '@procli/domain/system-model';

import { buildSystemContext, type SystemProjectionOptions } from './system-projection';

/** How far impact is followed. Beyond this, everything depends on everything. */
const MAX_IMPACT_DEPTH = 4;

/**
 * Builds the detail payload for one subject, or nothing when this reader may
 * not see it.
 *
 * Returning nothing rather than an empty payload matters: a payload that says
 * "this subject exists but you may not see it" confirms the subject exists,
 * which is itself information the reader was not entitled to.
 */
export function buildSubjectDetail(
  bundle: SystemModelBundle,
  subjectId: string,
  options: SystemProjectionOptions,
): SystemSubjectDetailResponse | undefined {
  const visibleSubjects = projectSubjects(bundle.subjects, options.role);
  const subject = visibleSubjects.find((candidate) => candidate.id === subjectId);
  if (!subject) return undefined;

  const visibleIds = new Set(visibleSubjects.map((candidate) => candidate.id));
  const relationships = projectRelationships(bundle.relationships, visibleIds, options.role);

  const byId = new Map(visibleSubjects.map((candidate) => [candidate.id, candidate]));
  const snapshotId = bundle.snapshot?.snapshotId;
  const resolution = resolveClaim(subject.evidence, snapshotId);

  const row: SystemSubjectRow = {
    id: subject.id,
    subjectType: subject.subjectType,
    humanName: subject.humanName,
    technicalName: subject.technicalName,
    purpose: subject.purpose,
    claimState: resolution.state,
    origin: resolution.origin,
    confidence: resolution.confidence,
    evidenceCount: subject.evidence.length,
    limitations: [...new Set([...subject.limitationCodes, ...resolution.limitations])],
    unresolved: subject.lifecycleState === 'UNRESOLVED',
    detail: subject.detail as SystemSubjectRow['detail'],
  };

  const claim: SystemClaim = {
    id: `subject:${subject.id}`,
    statement: subject.purpose ?? `${subject.humanName} is part of this system.`,
    state: resolution.state,
    origin: resolution.origin,
    confidence: resolution.confidence,
    evidence: subject.evidence.map((evidence) => toEvidenceRef(evidence, options.role)),
    limitations: [...resolution.limitations],
  };

  return {
    context: buildSystemContext(bundle, options),
    subject: row,
    claim,
    relationships: relationshipRows(subject, relationships, byId),
    evidence: evidenceFor(subject, relationships, options.role),
    impact: impactOf(subject.id, relationships, byId),
    history: historyFor(subject.id, bundle),
  };
}

function relationshipRows(
  subject: CanonicalSystemSubject,
  relationships: readonly CanonicalSystemRelationship[],
  byId: ReadonlyMap<string, CanonicalSystemSubject>,
): SubjectRelationshipRow[] {
  const rows: SubjectRelationshipRow[] = [];

  for (const relationship of relationships) {
    const outgoing = relationship.sourceSubjectId === subject.id;
    const incoming = relationship.targetSubjectId === subject.id;
    if (!outgoing && !incoming) continue;

    const otherId = outgoing ? relationship.targetSubjectId : relationship.sourceSubjectId;
    const other = otherId ? byId.get(otherId) : undefined;

    rows.push({
      id: relationship.id,
      direction: outgoing ? 'OUTGOING' : 'INCOMING',
      relationshipType: relationship.relationshipType,
      otherSubjectId: other?.id,
      otherSubjectName: other?.humanName,
      otherSubjectType: other?.subjectType,
      // Only ever on the outgoing side: an incoming relationship necessarily
      // has a resolved source, or it would not be pointing here.
      unresolvedTargetRef: outgoing ? relationship.unresolvedTargetRef : undefined,
      origin: relationship.origin,
      confidence: relationship.confidence,
      runtimeObserved: relationship.runtimeObserved,
      inferred: relationship.inferred,
      evidenceCount: relationship.evidence.length,
      limitations: relationship.limitationCodes.length > 0 ? [...relationship.limitationCodes] : undefined,
    });
  }

  return rows.sort(
    (left, right) =>
      left.direction.localeCompare(right.direction) ||
      left.relationshipType.localeCompare(right.relationshipType) ||
      (left.otherSubjectName ?? '').localeCompare(right.otherSubjectName ?? ''),
  );
}

/** Every distinct piece of evidence behind this subject and its relationships. */
function evidenceFor(
  subject: CanonicalSystemSubject,
  relationships: readonly CanonicalSystemRelationship[],
  role: RoleProjection,
): EvidenceRef[] {
  const byId = new Map<string, SourceEvidenceRef>();

  for (const evidence of subject.evidence) byId.set(evidence.id, evidence);

  for (const relationship of relationships) {
    if (relationship.sourceSubjectId !== subject.id && relationship.targetSubjectId !== subject.id) {
      continue;
    }
    for (const evidence of relationship.evidence) byId.set(evidence.id, evidence);
  }

  return [...byId.values()].map((evidence) => toEvidenceRef(evidence, role));
}

function toEvidenceRef(evidence: SourceEvidenceRef, role: RoleProjection): EvidenceRef {
  const projected = projectEvidence(evidence, role);

  return {
    id: projected.id,
    origin: projected.origin,
    label: projected.label,
    path: projected.path,
    startLine: projected.startLine,
    endLine: projected.endLine,
    symbolName: projected.symbolName,
    commitSha: projected.commitSha,
    snapshotId: projected.snapshotId,
    extractorId: projected.extractorId,
    extractorVersion: projected.extractorVersion,
    confidence: projected.confidence,
    limitationCodes: [...projected.limitationCodes],
  };
}

/**
 * What a change to this subject would reach.
 *
 * Walks *incoming* relationships: the things that depend on this one. Bounded
 * by depth, and the bound is reported by leaving `totalAffected` null rather
 * than returning a truncated number as though it were the total.
 */
function impactOf(
  subjectId: string,
  relationships: readonly CanonicalSystemRelationship[],
  byId: ReadonlyMap<string, CanonicalSystemSubject>,
): SubjectImpact {
  const dependents = new Map<string, CanonicalSystemRelationship[]>();
  const unresolvedSources = new Map<string, string>();

  for (const relationship of relationships) {
    if (!relationship.targetSubjectId) {
      unresolvedSources.set(
        relationship.sourceSubjectId,
        relationship.unresolvedTargetRef ?? 'an unresolved target',
      );
      continue;
    }

    const existing = dependents.get(relationship.targetSubjectId);
    if (existing) existing.push(relationship);
    else dependents.set(relationship.targetSubjectId, [relationship]);
  }

  const affected: SubjectImpact['affected'] = [];
  const seen = new Set<string>([subjectId]);
  let frontier = [subjectId];
  let depth = 0;
  let truncated = false;

  while (frontier.length > 0) {
    if (depth >= MAX_IMPACT_DEPTH) {
      truncated = frontier.some((id) => (dependents.get(id) ?? []).length > 0);
      break;
    }

    const next: string[] = [];

    for (const current of frontier) {
      for (const relationship of dependents.get(current) ?? []) {
        const dependent = byId.get(relationship.sourceSubjectId);
        if (!dependent || seen.has(dependent.id)) continue;

        seen.add(dependent.id);
        next.push(dependent.id);

        affected.push({
          id: dependent.id,
          humanName: dependent.humanName,
          subjectType: dependent.subjectType,
          via: relationship.relationshipType,
        });
      }
    }

    frontier = next;
    depth += 1;
  }

  const reviewRequired: SubjectImpact['reviewRequired'] = [];

  for (const [sourceId, literal] of unresolvedSources) {
    if (seen.has(sourceId)) continue;

    const subject = byId.get(sourceId);
    if (!subject) continue;

    reviewRequired.push({
      id: subject.id,
      humanName: subject.humanName,
      reason: `Reaches ${literal}, which could not be resolved, so whether this change affects it is unknown.`,
    });
  }

  return {
    subjectId,
    affected: affected.sort((left, right) => left.humanName.localeCompare(right.humanName)),
    reviewRequired: reviewRequired.sort((left, right) =>
      left.humanName.localeCompare(right.humanName),
    ),
    // Null when the walk stopped at the depth bound: a partial count presented
    // as a total understates the radius, which is the direction that matters.
    totalAffected: truncated ? null : affected.length,
  };
}

function historyFor(
  subjectId: string,
  bundle: SystemModelBundle,
): SystemSubjectDetailResponse['history'] {
  const history: SystemSubjectDetailResponse['history'] = [];

  for (const declaration of bundle.declarations) {
    if (declaration.subjectId !== subjectId) continue;

    history.push({
      id: declaration.id,
      kind: 'DECLARATION',
      statement: declaration.statement,
      actor: declaration.declaredBy,
      at: declaration.declaredAt,
    });
  }

  return history.sort((left, right) => left.at.localeCompare(right.at));
}
