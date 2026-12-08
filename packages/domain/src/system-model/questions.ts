/**
 * Questions about the model, answered from the model.
 *
 * Each question compiles to a graph query over canonical subjects and
 * relationships. None of them asks anything to *write* an answer: the answer is
 * the set of relationships that match, with their evidence attached, and where
 * nothing matches the answer says nothing was established rather than saying
 * there is nothing.
 *
 * That distinction is the whole point of this file. "What calls this?" with an
 * empty result means no evidenced call was found in this snapshot — it does not
 * mean the thing is unused, and an interface that renders it as "nothing calls
 * this" would be stating a fact the model never established.
 *
 * The questions also refuse the easy shortcut of treating an import as a call.
 * `WHAT_CALLS_THIS` returns `CALLS`; imports are a separate question with a
 * separate answer.
 */
import type {
  CanonicalSystemRelationship,
  CanonicalSystemSubject,
  SourceEvidenceRef,
  SystemRelationshipType,
} from './source.types';

export type SystemQuestionId =
  | 'WHAT_CALLS_THIS'
  | 'WHAT_DOES_THIS_CALL'
  | 'SCREENS_THAT_LEAD_HERE'
  | 'WHAT_THIS_SCREEN_USES'
  | 'HOW_THIS_REACHES_DATA'
  | 'WHAT_THIS_WRITES'
  | 'WHAT_DEPENDS_ON_THIS'
  | 'WHERE_ACCESS_IS_ENFORCED'
  | 'UNRESOLVED_AROUND_THIS';

export interface SystemQuestionDefinition {
  readonly id: SystemQuestionId;
  /** The question as a person would ask it. */
  readonly question: string;
  /** What an empty answer means. Never "there are none". */
  readonly emptyAnswer: string;
}

export const SYSTEM_QUESTIONS: readonly SystemQuestionDefinition[] = [
  {
    id: 'WHAT_CALLS_THIS',
    question: 'What calls this?',
    emptyAnswer:
      'No evidenced call into this subject was found in this snapshot. That does not establish that nothing calls it.',
  },
  {
    id: 'WHAT_DOES_THIS_CALL',
    question: 'What does this call?',
    emptyAnswer: 'No evidenced call out of this subject was found in this snapshot.',
  },
  {
    id: 'SCREENS_THAT_LEAD_HERE',
    question: 'What leads here?',
    emptyAnswer:
      'No evidenced navigation into this subject was found. A screen reached only by a link the extractor could not resolve would look the same.',
  },
  {
    id: 'WHAT_THIS_SCREEN_USES',
    question: 'What does this use?',
    emptyAnswer: 'No evidenced call, render or data access was found out of this subject.',
  },
  {
    id: 'HOW_THIS_REACHES_DATA',
    question: 'How does this reach data?',
    emptyAnswer:
      'No evidenced read, write or delete was found from this subject. Data reached through a call the extractor could not resolve would not appear here.',
  },
  {
    id: 'WHAT_THIS_WRITES',
    question: 'What does this write?',
    emptyAnswer: 'No evidenced write or delete was found from this subject.',
  },
  {
    id: 'WHAT_DEPENDS_ON_THIS',
    question: 'What depends on this?',
    emptyAnswer: 'Nothing in this snapshot was found to depend on this subject.',
  },
  {
    id: 'WHERE_ACCESS_IS_ENFORCED',
    question: 'Where is access enforced?',
    emptyAnswer:
      'No authentication or authorization was evidenced on this subject. That is not the same as the subject being open — it is what the extraction could establish.',
  },
  {
    id: 'UNRESOLVED_AROUND_THIS',
    question: 'What could not be resolved around this?',
    emptyAnswer: 'Every relationship found on this subject resolved to something.',
  },
];

interface QuestionRule {
  readonly direction: 'INCOMING' | 'OUTGOING' | 'BOTH';
  readonly relationshipTypes?: readonly SystemRelationshipType[];
  /** Answers only relationships whose target could not be resolved. */
  readonly unresolvedOnly?: boolean;
}

const QUESTION_RULES: Readonly<Record<SystemQuestionId, QuestionRule>> = {
  // A call is a call. An import made a symbol available and is not an answer
  // to this question, however much it would fill the list out.
  WHAT_CALLS_THIS: { direction: 'INCOMING', relationshipTypes: ['CALLS'] },
  WHAT_DOES_THIS_CALL: { direction: 'OUTGOING', relationshipTypes: ['CALLS'] },
  // Both ways of arriving count as leading here: one the person chose, one
  // that happened to them. Listing only the links would hide every screen that
  // sends somebody here without asking.
  SCREENS_THAT_LEAD_HERE: {
    direction: 'INCOMING',
    relationshipTypes: ['NAVIGATES', 'REDIRECTS'],
  },
  WHAT_THIS_SCREEN_USES: {
    direction: 'OUTGOING',
    relationshipTypes: ['CALLS', 'RENDERS', 'USES', 'READS', 'WRITES', 'DELETES', 'TRIGGERS'],
  },
  HOW_THIS_REACHES_DATA: {
    direction: 'OUTGOING',
    relationshipTypes: ['READS', 'WRITES', 'DELETES', 'STORES_IN'],
  },
  WHAT_THIS_WRITES: { direction: 'OUTGOING', relationshipTypes: ['WRITES', 'DELETES'] },
  WHAT_DEPENDS_ON_THIS: { direction: 'INCOMING' },
  WHERE_ACCESS_IS_ENFORCED: {
    direction: 'OUTGOING',
    relationshipTypes: ['AUTHENTICATES_WITH', 'AUTHORIZES', 'ENFORCES'],
  },
  UNRESOLVED_AROUND_THIS: { direction: 'BOTH', unresolvedOnly: true },
};

export function isSystemQuestion(value: string | undefined): value is SystemQuestionId {
  return value !== undefined && value in QUESTION_RULES;
}

export interface QuestionAnswerRow {
  readonly relationshipId: string;
  readonly relationshipType: SystemRelationshipType;
  readonly direction: 'INCOMING' | 'OUTGOING';
  /** The subject at the other end, when the relationship reached one. */
  readonly otherSubjectId?: string;
  /** What the extractor could not resolve. Present instead of a subject. */
  readonly unresolvedTargetRef?: string;
  readonly origin: CanonicalSystemRelationship['origin'];
  readonly confidence: CanonicalSystemRelationship['confidence'];
  readonly inferred: boolean;
  readonly runtimeObserved: boolean;
  readonly evidence: readonly SourceEvidenceRef[];
  readonly limitationCodes: readonly string[];
  /** The stronger claim the evidence did not support, where there was one. */
  readonly downgradedFrom?: string;
}

export interface QuestionAnswer {
  readonly questionId: SystemQuestionId;
  readonly question: string;
  readonly subjectId: string;
  readonly rows: readonly QuestionAnswerRow[];
  /** Present when there are no rows. Says what an empty answer means. */
  readonly emptyAnswer?: string;
  readonly limitationCodes: readonly string[];
}

export function answerSystemQuestion(
  subjects: readonly CanonicalSystemSubject[],
  relationships: readonly CanonicalSystemRelationship[],
  input: { readonly questionId: SystemQuestionId; readonly subjectId: string },
): QuestionAnswer {
  const definition = SYSTEM_QUESTIONS.find((candidate) => candidate.id === input.questionId)!;
  const rule = QUESTION_RULES[input.questionId];
  const known = new Set(subjects.map((subject) => subject.id));

  if (!known.has(input.subjectId)) {
    return {
      questionId: input.questionId,
      question: definition.question,
      subjectId: input.subjectId,
      rows: [],
      emptyAnswer:
        'This subject is not part of the model being read. Nothing about it is established here.',
      limitationCodes: ['QUESTION_SUBJECT_NOT_IN_THIS_MODEL'],
    };
  }

  const rows: QuestionAnswerRow[] = [];

  for (const relationship of relationships) {
    if (rule.relationshipTypes && !rule.relationshipTypes.includes(relationship.relationshipType)) {
      continue;
    }
    if (rule.unresolvedOnly && relationship.targetSubjectId) continue;

    const outgoing = relationship.sourceSubjectId === input.subjectId;
    const incoming = relationship.targetSubjectId === input.subjectId;

    if (rule.direction === 'OUTGOING' && !outgoing) continue;
    if (rule.direction === 'INCOMING' && !incoming) continue;
    if (rule.direction === 'BOTH' && !outgoing && !incoming) continue;

    rows.push({
      relationshipId: relationship.id,
      relationshipType: relationship.relationshipType,
      direction: outgoing ? 'OUTGOING' : 'INCOMING',
      otherSubjectId: outgoing ? relationship.targetSubjectId : relationship.sourceSubjectId,
      unresolvedTargetRef: relationship.unresolvedTargetRef,
      origin: relationship.origin,
      confidence: relationship.confidence,
      inferred: relationship.inferred,
      runtimeObserved: relationship.runtimeObserved,
      evidence: relationship.evidence,
      limitationCodes: relationship.limitationCodes,
      downgradedFrom: downgradedFrom(relationship.limitationCodes),
    });
  }

  return {
    questionId: input.questionId,
    question: definition.question,
    subjectId: input.subjectId,
    rows,
    // The sentence an empty list needs, so silence never reads as absence.
    emptyAnswer: rows.length === 0 ? definition.emptyAnswer : undefined,
    limitationCodes: rows.length === 0 ? ['NOT_ESTABLISHED_FROM_AVAILABLE_EVIDENCE'] : [],
  };
}

/* -------------------------------------------------- why are these connected */

export interface RelationshipExplanation {
  readonly relationshipId: string;
  readonly relationshipType: SystemRelationshipType;
  readonly sourceSubjectId: string;
  readonly targetSubjectId?: string;
  readonly unresolvedTargetRef?: string;
  readonly origin: CanonicalSystemRelationship['origin'];
  readonly confidence: CanonicalSystemRelationship['confidence'];
  readonly inferred: boolean;
  readonly runtimeObserved: boolean;
  readonly evidence: readonly SourceEvidenceRef[];
  readonly limitationCodes: readonly string[];
  /**
   * The stronger claim the evidence did not support.
   *
   * Present when the relationship was downgraded — a `CALLS` with no call
   * expression becomes an `IMPORTS` and says so, because an edge that quietly
   * changed type would be indistinguishable from one that was always weaker.
   */
  readonly downgradedFrom?: string;
  /**
   * True when the relationship rests on no source evidence at all.
   *
   * Only possible for an inferred relationship; it is the one case where the
   * answer to "why are these connected?" is "the model inferred it".
   */
  readonly evidenceless: boolean;
}

export function explainRelationship(
  relationship: CanonicalSystemRelationship,
): RelationshipExplanation {
  return {
    relationshipId: relationship.id,
    relationshipType: relationship.relationshipType,
    sourceSubjectId: relationship.sourceSubjectId,
    targetSubjectId: relationship.targetSubjectId,
    unresolvedTargetRef: relationship.unresolvedTargetRef,
    origin: relationship.origin,
    confidence: relationship.confidence,
    inferred: relationship.inferred,
    runtimeObserved: relationship.runtimeObserved,
    evidence: relationship.evidence,
    limitationCodes: relationship.limitationCodes,
    downgradedFrom: downgradedFrom(relationship.limitationCodes),
    evidenceless: relationship.evidence.length === 0,
  };
}

/** The claim a downgrade came from, read from the limitation code that says so. */
function downgradedFrom(limitationCodes: readonly string[]): string | undefined {
  const code = limitationCodes.find((candidate) => candidate.startsWith('DOWNGRADED_FROM_'));
  return code?.replace('DOWNGRADED_FROM_', '');
}
