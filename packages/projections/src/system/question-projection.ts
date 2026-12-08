/**
 * Deterministic questions and relationship explanations, projected for one
 * reader.
 *
 * Both run over the subjects and relationships this reader may see, and both
 * carry evidence through the same role filter every other system read uses: a
 * reader without source visibility learns that a claim is evidenced without receiving the path, the range
 * or the excerpt.
 *
 * Nothing here writes prose. The answer to "why are these connected?" is the
 * relationship's own evidence, laid out — which is the only kind of answer this
 * workspace is allowed to give.
 */
import type {
  EvidenceRef,
  SystemExplanationResponse,
  SystemQuestionResponse,
  SystemQuestionRow,
} from '@procli/contracts';
import {
  SYSTEM_QUESTIONS,
  answerSystemQuestion,
  explainRelationship,
  normalizeRelationships,
  projectEvidence,
  projectRelationships,
  projectSubjects,
  seesSource,
  type RoleProjection,
  type SourceEvidenceRef,
  type SystemModelBundle,
  type SystemQuestionId,
} from '@procli/domain/system-model';

import {
  buildSystemContext,
  toEvidenceRef,
  type SystemProjectionOptions,
} from './system-projection';

interface ReaderModel {
  readonly subjects: ReturnType<typeof projectSubjects>;
  readonly relationships: ReturnType<typeof projectRelationships>;
  readonly nameOf: (id: string | undefined) => string | undefined;
  readonly typeOf: (id: string | undefined) => ReturnType<typeof projectSubjects>[number]['subjectType'] | undefined;
  readonly evidence: (items: readonly SourceEvidenceRef[]) => EvidenceRef[];
}

function readerModel(bundle: SystemModelBundle, role: RoleProjection): ReaderModel {
  const subjects = projectSubjects(bundle.subjects, role);
  const visibleIds = new Set(subjects.map((subject) => subject.id));
  const relationships = projectRelationships(
    normalizeRelationships(bundle.relationships),
    visibleIds,
    role,
  );

  const byId = new Map(subjects.map((subject) => [subject.id, subject]));

  return {
    subjects,
    relationships,
    nameOf: (id) => (id ? byId.get(id)?.humanName : undefined),
    typeOf: (id) => (id ? byId.get(id)?.subjectType : undefined),
    // Evidence is filtered again here rather than trusted from upstream: this
    // payload carries paths and ranges, and it is the last place before they
    // reach a browser.
    evidence: (items) =>
      items.map((item) => toEvidenceRef(seesSource(role) ? item : projectEvidence(item, role))),
  };
}

export function buildSystemQuestion(
  bundle: SystemModelBundle,
  options: SystemProjectionOptions & {
    readonly subjectId: string;
    readonly questionId: SystemQuestionId;
  },
): SystemQuestionResponse {
  const context = buildSystemContext(bundle, options);
  const model = readerModel(bundle, options.role);

  const answer = answerSystemQuestion(model.subjects, model.relationships, {
    questionId: options.questionId,
    subjectId: options.subjectId,
  });

  const rows: SystemQuestionRow[] = answer.rows.map((row) => ({
    relationshipId: row.relationshipId,
    relationshipType: row.relationshipType,
    direction: row.direction,
    otherSubjectId: row.otherSubjectId,
    otherSubjectName: model.nameOf(row.otherSubjectId),
    otherSubjectType: model.typeOf(row.otherSubjectId),
    unresolvedTargetRef: seesSource(options.role) ? row.unresolvedTargetRef : undefined,
    origin: row.origin,
    confidence: row.confidence,
    inferred: row.inferred,
    runtimeObserved: row.runtimeObserved,
    evidence: model.evidence(row.evidence),
    limitations: row.limitationCodes.length > 0 ? [...row.limitationCodes] : undefined,
    downgradedFrom: row.downgradedFrom,
  }));

  return {
    context,
    subjectId: answer.subjectId,
    subjectName: model.nameOf(answer.subjectId) ?? answer.subjectId,
    questionId: answer.questionId,
    question: answer.question,
    rows,
    emptyAnswer: answer.emptyAnswer,
    limitations: [...answer.limitationCodes],
  };
}

/** The questions offered, so the interface does not keep its own copy. */
export const SYSTEM_QUESTION_LIST = SYSTEM_QUESTIONS;

export function buildRelationshipExplanation(
  bundle: SystemModelBundle,
  options: SystemProjectionOptions & { readonly relationshipId: string },
): SystemExplanationResponse | undefined {
  const context = buildSystemContext(bundle, options);
  const model = readerModel(bundle, options.role);

  const relationship = model.relationships.find(
    (candidate) => candidate.id === options.relationshipId,
  );

  // A relationship this reader may not see is reported as absent rather than
  // as forbidden: "you may not see this" confirms it exists.
  if (!relationship) return undefined;

  const explanation = explainRelationship(relationship);

  return {
    context,
    relationshipId: explanation.relationshipId,
    relationshipType: explanation.relationshipType,
    sourceSubjectId: explanation.sourceSubjectId,
    sourceName: model.nameOf(explanation.sourceSubjectId) ?? explanation.sourceSubjectId,
    targetSubjectId: explanation.targetSubjectId,
    targetName: model.nameOf(explanation.targetSubjectId),
    unresolvedTargetRef: seesSource(options.role) ? explanation.unresolvedTargetRef : undefined,
    origin: explanation.origin,
    confidence: explanation.confidence,
    inferred: explanation.inferred,
    runtimeObserved: explanation.runtimeObserved,
    evidence: model.evidence(explanation.evidence),
    limitations: [...explanation.limitationCodes],
    downgradedFrom: explanation.downgradedFrom,
    evidenceless: explanation.evidenceless,
  };
}
