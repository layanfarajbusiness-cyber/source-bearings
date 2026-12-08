/**
 * The System Canvas as a release gate: the domain, projection and command
 * rules behind it.
 *
 * These tests are adversarial on purpose. Each one is written from the position
 * of somebody trying to make the canvas claim more than it knows — or to see
 * something they should not — because those are the two failures that would
 * make this feature worse than not having it.
 *
 * Three families:
 *
 * 1. **Overclaiming.** An import presented as execution, missing access
 *    evidence presented as "public", an empty result presented as an absence,
 *    a truncated graph presented as complete.
 * 2. **Leaking.** A reader without source visibility receiving a technical
 *    name or evidence path, or another person's private saved view by its id.
 * 3. **Losing.** A malformed stored view taking the whole map down with it.
 */
import { describe, expect, it } from 'vitest';

import {
  answerSystemQuestion,
  assessChangeImpact,
  buildGraph,
  resolveCanvasView,
  traceSubject,
  type CanvasViewRecord,
} from '../../packages/domain/src/system-model';
import { buildSystemRoute } from '../../packages/projections/src/system/system-projection';
import { buildSystemTrace } from '../../packages/projections/src/system/trace-projection';
import { buildSystemQuestion } from '../../packages/projections/src/system/question-projection';
import { SystemQueryService } from '../../packages/application/src/system/system-query-service';
import { SystemCommandService } from '../../packages/application/src/system/system-command-service';
import { routeSystem, type SystemActor } from '../../packages/application/src/system/system-router';
import { createInMemorySystemModelStore } from '../../packages/persistence/src/system/system-model-store';
import type { SystemModelGateway } from '../../packages/domain/src/system-model';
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
    subject({ id: 'route', canonicalKey: 'route:/checkout', subjectType: 'ROUTE', humanName: 'Checkout' }),
    subject({ id: 'service', canonicalKey: 'service:orders', subjectType: 'SERVICE', humanName: 'Orders service' }),
    subject({
      id: 'secret',
      canonicalKey: 'component:internal',
      subjectType: 'COMPONENT',
      humanName: 'Internal pricing rules',
      technicalName: 'packages/pricing/src/rules.ts#applyMargin',
    }),
  ];

  const relationships = [
    // An import, and nothing else, between the route and the internal module.
    relationship({
      id: 'r_import',
      sourceSubjectId: 'route',
      targetSubjectId: 'secret',
      relationshipType: 'IMPORTS',
    }),
    relationship({
      id: 'r_call',
      sourceSubjectId: 'route',
      targetSubjectId: 'service',
      relationshipType: 'CALLS',
      evidence: [repositoryEvidence({ id: 'ev_call', limitationCodes: ['CALL_EXPRESSION'] })],
    }),
  ];

  return { subjects, relationships };
}

describe('overclaiming', () => {
  const { subjects, relationships } = model();

  it('never presents an import as execution, in any lens or any trace', () => {
    const runtime = buildGraph(subjects, relationships, [], { lens: 'RUNTIME' });
    const trace = traceSubject(subjects, relationships, { startSubjectId: 'route' });
    const impact = assessChangeImpact(subjects, relationships, { subjectId: 'route' });
    const question = answerSystemQuestion(subjects, relationships, {
      questionId: 'WHAT_DOES_THIS_CALL',
      subjectId: 'route',
    });

    expect(runtime.edges.some((edge) => edge.relationshipType === 'IMPORTS')).toBe(false);
    expect(trace.hops.some((hop) => hop.relationshipType === 'IMPORTS')).toBe(false);
    expect(impact.downstreamSubjectIds).not.toContain('secret');
    expect(question.rows.some((row) => row.otherSubjectId === 'secret')).toBe(false);
  });

  it('never reports a route with no access evidence as public or protected', () => {
    const answer = answerSystemQuestion(subjects, relationships, {
      questionId: 'WHERE_ACCESS_IS_ENFORCED',
      subjectId: 'route',
    });

    expect(answer.rows).toEqual([]);
    const wording = `${answer.emptyAnswer ?? ''}`.toLowerCase();
    expect(wording).toContain('not the same as the subject being open');
    expect(wording).not.toContain('public');
    expect(wording).not.toContain('unprotected');
  });

  it('an empty answer is never phrased as an absence', () => {
    const answer = answerSystemQuestion(subjects, relationships, {
      questionId: 'WHAT_CALLS_THIS',
      subjectId: 'route',
    });

    expect(answer.emptyAnswer).toBeTruthy();
    expect(answer.limitationCodes).toContain('NOT_ESTABLISHED_FROM_AVAILABLE_EVIDENCE');
  });

  it('a truncated graph says how much of it is missing', () => {
    const many = Array.from({ length: 12 }, (_unused, index) =>
      subject({
        id: `svc_${index}`,
        canonicalKey: `service:${index}`,
        subjectType: 'SERVICE',
        humanName: `Service ${index}`,
      }),
    );

    const payload = buildSystemRoute(bundle({ subjects: many, relationships: [] }), 'architecture', {
      role: 'BUILDER',
      now: NOW,
    });

    // The projection reports the whole eligible count, not just what it kept.
    expect(payload.graph?.eligibleNodeCount).toBe(12);
  });
});

describe('leaking', () => {
  const { subjects, relationships } = model();
  const source = bundle({ subjects, relationships });

  it('an observer sees every subject, without its technical name', () => {
    const rowsFor = (role: 'OBSERVER' | 'BUILDER') =>
      buildSystemRoute(source, 'shared-components', { role, now: NOW }).sections.flatMap(
        (section) => section.rows,
      );

    const observed = rowsFor('OBSERVER').find((row) => row.id === 'secret');
    expect(observed?.humanName).toBe('Internal pricing rules');
    expect(observed?.technicalName).toBeUndefined();
    expect(JSON.stringify(rowsFor('OBSERVER'))).not.toContain('applyMargin');

    expect(rowsFor('BUILDER').find((row) => row.id === 'secret')?.technicalName).toContain(
      'applyMargin',
    );
  });

  it('an observer can trace from any subject by its id, without source identity', () => {
    const trace = buildSystemTrace(source, {
      role: 'OBSERVER',
      now: NOW,
      startSubjectId: 'secret',
    });

    expect(trace.limitations).not.toContain('TRACE_START_SUBJECT_NOT_IN_THIS_MODEL');
    expect(JSON.stringify(trace)).not.toContain('applyMargin');
    expect(JSON.stringify(trace)).not.toContain('packages/pricing');
  });

  it('a technical path is withheld from the payload, not hidden by the interface', () => {
    const builder = buildSystemQuestion(source, {
      role: 'BUILDER',
      now: NOW,
      subjectId: 'route',
      questionId: 'WHAT_DOES_THIS_CALL',
    });
    const observer = buildSystemQuestion(source, {
      role: 'OBSERVER',
      now: NOW,
      subjectId: 'route',
      questionId: 'WHAT_DOES_THIS_CALL',
    });

    expect(builder.rows[0]?.evidence[0]?.path).toBeTruthy();
    // Not styled away: absent from the bytes that reach the browser.
    expect(JSON.stringify(observer)).not.toContain('src/');
    for (const row of observer.rows) {
      for (const item of row.evidence) expect(item.path).toBeUndefined();
    }
  });

  it('a private saved view is not readable by another person through its id', async () => {
    const store = createInMemorySystemModelStore();
    const gateway: SystemModelGateway = { async loadBundle() { return source; } };

    const deps = {
      queries: new SystemQueryService({
        gateway,
        now: () => NOW,
        readViews: (context) => store.listCanvasViews(context.projectId),
      }),
      commands: new SystemCommandService({ withStore: (_actor, work) => work(store), now: () => NOW }),
    };

    const created = await routeSystem(
      {
        method: 'POST',
        segments: ['views'],
        query: {},
        actor: ACTOR,
        idempotencyKey: 'k1',
        body: { title: 'My private reading', snapshotPolicy: 'FOLLOW_LATEST' },
      },
      deps,
    );

    const id = (created.body as { id: string }).id;

    const asAnother = await routeSystem(
      { method: 'GET', segments: ['views', id], query: {}, actor: { ...ACTOR, userId: 'usr_2' } },
      deps,
    );
    const listedForAnother = await routeSystem(
      { method: 'GET', segments: ['views'], query: {}, actor: { ...ACTOR, userId: 'usr_2' } },
      deps,
    );

    // Absent rather than forbidden: a distinct status would confirm it exists.
    expect(asAnother.status).toBe(404);
    expect((listedForAnother.body as { views: unknown[] }).views).toEqual([]);
  });
});

describe('losing work', () => {
  const { subjects, relationships } = model();

  it('a malformed stored view costs its own annotations and not the map', () => {
    const damaged = {
      id: 'vw_bad',
      tenantId: 'ten_1',
      projectId: 'prj_1',
      title: 'Damaged',
      snapshotPolicy: 'FOLLOW_LATEST',
      lens: 'architecture',
      hiddenSubjectTypes: [],
      // Everything an older or corrupted row could be missing.
      nodePositions: null,
      collapsedGroupIds: [],
      pinnedSubjectIds: [],
      notes: undefined,
      manualGroups: 'not-an-array',
      hypothesisLinks: null,
      visibility: 'PRIVATE',
      createdBy: 'usr_1',
      createdAt: NOW.toISOString(),
      updatedAt: NOW.toISOString(),
      revision: 1,
    } as unknown as CanvasViewRecord;

    const resolved = resolveCanvasView(damaged, subjects, relationships);

    expect(resolved.notes).toEqual([]);
    expect(resolved.manualGroups).toEqual([]);
    expect(resolved.hypothesisLinks).toEqual([]);
    expect(resolved.nodePositions).toEqual({});
  });
});
