/**
 * The deterministic questions, and the answer to "why are these connected?".
 *
 * These two features are where a reader stops taking the map on trust, so the
 * rules they must not break are the ones about what an answer is allowed to
 * say. An import is never an answer to "what calls this". A downgraded edge
 * names the claim that was not proven. An empty answer says what empty means
 * for that question, and an observer gets the claim without the source.
 */
import { describe, expect, it } from 'vitest';

import {
  answerSystemQuestion,
  explainRelationship,
  isSystemQuestion,
  normalizeRelationships,
} from '../../packages/domain/src/system-model';
import {
  buildRelationshipExplanation,
  buildSystemQuestion,
} from '../../packages/projections/src/system/question-projection';
import { routeSystem, type SystemActor } from '../../packages/application/src/system/system-router';
import { SystemQueryService } from '../../packages/application/src/system/system-query-service';
import type { SystemModelBundle, SystemModelGateway } from '../../packages/domain/src/system-model';
import { bundle, relationship, repositoryEvidence, subject } from './fixtures';

const NOW = new Date('2026-08-01T09:00:00.000Z');

const ACTOR: SystemActor = {
  tenantId: 'ten_1',
  projectId: 'prj_1',
  userId: 'usr_1',
  role: 'BUILDER',
  correlationId: 'cor_1',
};

function model() {
  const subjects = [
    subject({ id: 'route', subjectType: 'ROUTE', humanName: 'Checkout' }),
    subject({ id: 'endpoint', subjectType: 'API_ENDPOINT', humanName: 'Create order' }),
    subject({ id: 'service', subjectType: 'SERVICE', humanName: 'Orders service' }),
    subject({ id: 'store', subjectType: 'DATA_STORE', humanName: 'Primary database' }),
    subject({
      id: 'helper',
      subjectType: 'COMPONENT',
      humanName: 'Money helper',
    }),
  ];

  const relationships = [
    relationship({
      id: 'r_call',
      sourceSubjectId: 'route',
      targetSubjectId: 'endpoint',
      relationshipType: 'CALLS',
      evidence: [
        repositoryEvidence({
          id: 'ev_call',
          label: 'Call expression in source',
          limitationCodes: ['CALL_EXPRESSION'],
        }),
      ],
    }),
    // An import from the same page. It must never answer "what calls this".
    relationship({
      id: 'r_import',
      sourceSubjectId: 'route',
      targetSubjectId: 'helper',
      relationshipType: 'IMPORTS',
    }),
    relationship({
      id: 'r_write',
      sourceSubjectId: 'service',
      targetSubjectId: 'store',
      relationshipType: 'WRITES',
      evidence: [repositoryEvidence({ id: 'ev_write', limitationCodes: ['ORM_WRITE'] })],
    }),
    // A call with no call evidence: the model downgrades it, and the
    // explanation has to say which claim was not supported.
    relationship({
      id: 'r_weak',
      sourceSubjectId: 'endpoint',
      targetSubjectId: 'service',
      relationshipType: 'CALLS',
      evidence: [repositoryEvidence({ id: 'ev_weak', limitationCodes: ['MODULE_REFERENCE'] })],
    }),
    relationship({
      id: 'r_unresolved',
      sourceSubjectId: 'service',
      targetSubjectId: undefined,
      unresolvedTargetRef: './providers/selected',
      relationshipType: 'CALLS',
    }),
  ];

  return { subjects, relationships: normalizeRelationships(relationships) };
}

describe('deterministic questions', () => {
  const { subjects, relationships } = model();

  it('answers "what calls this" with calls, never with imports', () => {
    const answer = answerSystemQuestion(subjects, relationships, {
      questionId: 'WHAT_CALLS_THIS',
      subjectId: 'endpoint',
    });

    expect(answer.rows.map((row) => row.relationshipId)).toEqual(['r_call']);
    expect(answer.rows.every((row) => row.relationshipType === 'CALLS')).toBe(true);
  });

  it('an import is not an answer, even when it is the only edge there is', () => {
    const answer = answerSystemQuestion(subjects, relationships, {
      questionId: 'WHAT_CALLS_THIS',
      subjectId: 'helper',
    });

    expect(answer.rows).toEqual([]);
    expect(answer.emptyAnswer).toContain('does not establish that nothing calls it');
    expect(answer.limitationCodes).toContain('NOT_ESTABLISHED_FROM_AVAILABLE_EVIDENCE');
  });

  it('says what an empty answer means rather than reporting an absence', () => {
    const answer = answerSystemQuestion(subjects, relationships, {
      questionId: 'WHERE_ACCESS_IS_ENFORCED',
      subjectId: 'route',
    });

    expect(answer.rows).toEqual([]);
    // The sentence that matters: nothing found is not the same as nothing there.
    expect(answer.emptyAnswer).toContain('not the same as the subject being open');
  });

  it('finds where data is written, from the write evidence', () => {
    const answer = answerSystemQuestion(subjects, relationships, {
      questionId: 'WHAT_THIS_WRITES',
      subjectId: 'service',
    });

    expect(answer.rows.map((row) => row.otherSubjectId)).toEqual(['store']);
  });

  it('reports the relationships around a subject that could not be resolved', () => {
    const answer = answerSystemQuestion(subjects, relationships, {
      questionId: 'UNRESOLVED_AROUND_THIS',
      subjectId: 'service',
    });

    expect(answer.rows).toHaveLength(1);
    expect(answer.rows[0]?.unresolvedTargetRef).toBe('./providers/selected');
    expect(answer.rows[0]?.otherSubjectId).toBeUndefined();
  });

  it('says plainly when the subject is not part of the model being read', () => {
    const answer = answerSystemQuestion(subjects, relationships, {
      questionId: 'WHAT_CALLS_THIS',
      subjectId: 'not_here',
    });

    expect(answer.limitationCodes).toEqual(['QUESTION_SUBJECT_NOT_IN_THIS_MODEL']);
  });

  it('accepts only the questions it defines', () => {
    expect(isSystemQuestion('WHAT_CALLS_THIS')).toBe(true);
    expect(isSystemQuestion('IS_THIS_GOOD')).toBe(false);
  });
});

describe('why are these connected', () => {
  const { subjects, relationships } = model();
  const source = bundle({ subjects, relationships });

  it('answers with the relationship evidence rather than with a description', () => {
    const explanation = buildRelationshipExplanation(source, {
      role: 'BUILDER',
      now: NOW,
      relationshipId: 'r_call',
    });

    expect(explanation?.sourceName).toBe('Checkout');
    expect(explanation?.targetName).toBe('Create order');
    expect(explanation?.relationshipType).toBe('CALLS');
    expect(explanation?.evidence[0]?.label).toBe('Call expression in source');
    expect(explanation?.evidence[0]?.path).toBeTruthy();
    expect(explanation?.evidenceless).toBe(false);
  });

  it('names the stronger claim that was not proven', () => {
    const weak = relationships.find((candidate) => candidate.id === 'r_weak')!;
    const explanation = explainRelationship(weak);

    // The stored edge is the weaker claim, and the explanation says where it
    // came from instead of presenting it as what the extractor found.
    expect(weak.relationshipType).toBe('IMPORTS');
    expect(explanation.downgradedFrom).toBe('CALLS');
  });

  it('keeps an unresolved target unresolved, with no invented other end', () => {
    const explanation = buildRelationshipExplanation(source, {
      role: 'BUILDER',
      now: NOW,
      relationshipId: 'r_unresolved',
    });

    expect(explanation?.targetSubjectId).toBeUndefined();
    expect(explanation?.targetName).toBeUndefined();
    expect(explanation?.unresolvedTargetRef).toBe('./providers/selected');
  });

  it('explains a relationship to an observer without the source behind it', () => {
    const explanation = buildRelationshipExplanation(source, {
      role: 'OBSERVER',
      now: NOW,
      relationshipId: 'r_import',
    });

    expect(explanation).toBeDefined();
    expect(JSON.stringify(explanation)).not.toContain('apps/web/src');
  });

  it('reports a relationship that does not exist as absent', () => {
    const explanation = buildRelationshipExplanation(source, {
      role: 'OBSERVER',
      now: NOW,
      relationshipId: 'r_does_not_exist',
    });

    expect(explanation).toBeUndefined();
  });

  it('gives an observer the claim without the source behind it', () => {
    const answer = buildSystemQuestion(source, {
      role: 'OBSERVER',
      now: NOW,
      subjectId: 'service',
      questionId: 'WHAT_THIS_WRITES',
    });

    expect(answer.rows.length).toBeGreaterThan(0);
    for (const row of answer.rows) {
      for (const item of row.evidence) {
        // The fact that a claim is evidenced survives; the path, the range and
        // the excerpt do not.
        expect(item.path).toBeUndefined();
        expect(item.startLine).toBeUndefined();
      }
    }
  });

  it('gives a builder the path and the line to check it against', () => {
    const answer = buildSystemQuestion(source, {
      role: 'BUILDER',
      now: NOW,
      subjectId: 'service',
      questionId: 'WHAT_THIS_WRITES',
    });

    expect(answer.rows[0]?.evidence[0]?.path).toBeTruthy();
  });
});

describe('the questions and explanation routes', () => {
  const { subjects, relationships } = model();
  const source = bundle({ subjects, relationships });

  function service(model: SystemModelBundle): SystemQueryService {
    const gateway: SystemModelGateway = { async loadBundle() { return model; } };
    return new SystemQueryService({ gateway, now: () => NOW });
  }

  it('answers a question about a subject', async () => {
    const response = await routeSystem(
      {
        method: 'GET',
        segments: ['questions'],
        query: { subject: 'endpoint', question: 'WHAT_CALLS_THIS' },
        actor: ACTOR,
      },
      { queries: service(source) },
    );

    expect(response.status).toBe(200);
    expect((response.body as { rows: unknown[] }).rows).toHaveLength(1);
  });

  it('refuses a question it does not define rather than guessing at one', async () => {
    const response = await routeSystem(
      {
        method: 'GET',
        segments: ['questions'],
        query: { subject: 'endpoint', question: 'IS_THIS_WELL_WRITTEN' },
        actor: ACTOR,
      },
      { queries: service(source) },
    );

    expect(response.status).toBe(404);
  });

  it('explains one relationship, and reports an unknown one as absent', async () => {
    const found = await routeSystem(
      {
        method: 'GET',
        segments: ['explain'],
        query: { relationship: 'r_call' },
        actor: ACTOR,
      },
      { queries: service(source) },
    );

    const missing = await routeSystem(
      {
        method: 'GET',
        segments: ['explain'],
        query: { relationship: 'r_nonexistent' },
        actor: ACTOR,
      },
      { queries: service(source) },
    );

    expect(found.status).toBe(200);
    expect(missing.status).toBe(404);
    expect(JSON.stringify(missing.body)).not.toContain('prj_1');
  });
});
