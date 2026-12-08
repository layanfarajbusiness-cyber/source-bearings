/**
 * Saved views, notes and hand-drawn links — and the boundary they must not
 * cross.
 *
 * This is the one part of the system model whose content is written by people,
 * so these tests are about containment: nothing authored here may end up in a
 * canonical subject or relationship, in a trace, in a graph, or attached to
 * something it was not written about.
 *
 * The subtlest of those is the last one. A follow-latest view opened against a
 * newer snapshot loses subjects, and the tempting repair — reattach the note to
 * the subject with the same name — is exactly what puts somebody's words
 * against the wrong thing.
 */
import { describe, expect, it } from 'vitest';

import {
  buildGraph,
  placementForNewSubjects,
  resolveCanvasView,
  traceSubject,
  validateCanvasView,
  type CanvasViewRecord,
} from '../../packages/domain/src/system-model';
import { buildCanvasView } from '../../packages/projections/src/system/canvas-view-projection';
import { SystemCommandService } from '../../packages/application/src/system/system-command-service';
import { SystemQueryService } from '../../packages/application/src/system/system-query-service';
import { routeSystem, type SystemActor } from '../../packages/application/src/system/system-router';
import { createInMemorySystemModelStore } from '../../packages/persistence/src/system/system-model-store';
import type { SystemModelGateway } from '../../packages/domain/src/system-model';
import { bundle, relationship, subject } from './fixtures';

const NOW = new Date('2026-08-01T09:00:00.000Z');

const ACTOR: SystemActor = {
  tenantId: 'ten_1',
  projectId: 'prj_1',
  userId: 'usr_1',
  role: 'BUILDER',
  correlationId: 'cor_1',
};

function view(overrides: Partial<CanvasViewRecord> = {}): CanvasViewRecord {
  return {
    id: 'vw_1',
    tenantId: 'ten_1',
    projectId: 'prj_1',
    title: 'How checkout hangs together',
    snapshotPolicy: 'FOLLOW_LATEST',
    lens: 'architecture',
    hiddenSubjectTypes: [],
    nodePositions: { sub_route: { x: 100, y: 40 } },
    collapsedGroupIds: [],
    pinnedSubjectIds: [],
    notes: [
      {
        id: 'note_1',
        text: 'I think this is the slow one.',
        x: 10,
        y: 10,
        subjectId: 'sub_route',
        authorId: 'usr_1',
        createdAt: NOW.toISOString(),
      },
    ],
    manualGroups: [
      {
        id: 'grp_1',
        label: 'Payment area',
        subjectIds: ['sub_route', 'sub_service'],
        authorId: 'usr_1',
        createdAt: NOW.toISOString(),
      },
    ],
    hypothesisLinks: [
      {
        id: 'hyp_1',
        fromSubjectId: 'sub_route',
        toSubjectId: 'sub_service',
        note: 'Probably talks to this directly.',
        authorId: 'usr_1',
        createdAt: NOW.toISOString(),
      },
    ],
    visibility: 'PRIVATE',
    createdBy: 'usr_1',
    createdAt: NOW.toISOString(),
    updatedAt: NOW.toISOString(),
    revision: 1,
    ...overrides,
  };
}

function model() {
  const subjects = [
    subject({ id: 'sub_route', subjectType: 'ROUTE', humanName: 'Checkout' }),
    subject({ id: 'sub_service', subjectType: 'SERVICE', humanName: 'Orders service' }),
  ];

  const relationships = [
    relationship({
      id: 'rel_1',
      sourceSubjectId: 'sub_route',
      targetSubjectId: 'sub_service',
      relationshipType: 'CALLS',
    }),
  ];

  return { subjects, relationships };
}

describe('the truth boundary', () => {
  const { subjects, relationships } = model();

  it('a hand-drawn link is not a relationship, and no trace can follow one', () => {
    const saved = view();
    const trace = traceSubject(subjects, relationships, { startSubjectId: 'sub_route' });

    // The trace walks the canonical relationships and knows nothing about the
    // view: a hypothesis link is a different type entirely, with no
    // relationship type, no evidence and no confidence to offer.
    expect(trace.hops.map((hop) => hop.relationshipId)).toEqual(['rel_1']);
    expect(JSON.stringify(trace)).not.toContain('hyp_1');
    expect(saved.hypothesisLinks[0]).not.toHaveProperty('relationshipType');
    expect(saved.hypothesisLinks[0]).not.toHaveProperty('evidence');
    expect(saved.hypothesisLinks[0]).not.toHaveProperty('confidence');
  });

  it('a manual group creates no containment in the model', () => {
    const graph = buildGraph(subjects, relationships, []);

    expect(graph.edges.some((edge) => edge.relationshipType === 'CONTAINS')).toBe(false);
    for (const node of graph.nodes) {
      expect(node.groupId).toBeUndefined();
    }
  });

  it('positions are never written into a subject', () => {
    const saved = view();

    for (const canonical of subjects) {
      expect(canonical).not.toHaveProperty('x');
      expect(canonical).not.toHaveProperty('y');
      expect(JSON.stringify(canonical)).not.toContain('note_1');
    }

    // They live in the view, keyed by subject id, and nowhere else.
    expect(saved.nodePositions.sub_route).toEqual({ x: 100, y: 40 });
  });
});

describe('resolving a view against the model being read', () => {
  const { subjects, relationships } = model();

  it('keeps annotations whose anchors are still here', () => {
    const resolved = resolveCanvasView(view(), subjects, relationships);

    expect(resolved.notes[0]?.orphaned).toBe(false);
    expect(resolved.hypothesisLinks[0]?.orphaned).toBe(false);
    expect(resolved.limitationCodes).toEqual([]);
  });

  it('orphans an annotation rather than reattaching it by name', () => {
    // A newer snapshot: the same human name, a different canonical identity.
    const renamed = [
      subject({ id: 'sub_route_v2', subjectType: 'ROUTE', humanName: 'Checkout' }),
      subject({ id: 'sub_service', subjectType: 'SERVICE', humanName: 'Orders service' }),
    ];

    const resolved = resolveCanvasView(view(), renamed, relationships);

    expect(resolved.notes[0]?.orphaned).toBe(true);
    expect(resolved.notes[0]?.orphanReason).toContain('not reattached');
    // The note is still the note it was: nobody's words were moved.
    expect(resolved.notes[0]?.annotation.text).toBe('I think this is the slow one.');
    expect(resolved.limitationCodes).toContain('ANNOTATION_ANCHOR_NOT_IN_THIS_SNAPSHOT');
  });

  it('keeps a position for a subject that is gone rather than discarding it', () => {
    const resolved = resolveCanvasView(
      view(),
      [subject({ id: 'sub_service', subjectType: 'SERVICE' })],
      relationships,
    );

    expect(resolved.nodePositions.sub_route).toBeUndefined();
    expect(resolved.strandedPositionSubjectIds).toEqual(['sub_route']);
    expect(resolved.limitationCodes).toContain(
      'SAVED_POSITIONS_FOR_SUBJECTS_NOT_IN_THIS_SNAPSHOT',
    );
  });

  it('places a newly appearing subject below the arrangement rather than inside it', () => {
    const placement = placementForNewSubjects(view(), ['sub_new']);

    expect(placement.sub_new?.y).toBeGreaterThan(40);
  });

  it('refuses a pinned view with no snapshot, which would silently follow latest', () => {
    const violations = validateCanvasView({
      title: 'A view',
      snapshotPolicy: 'PINNED',
      snapshotId: undefined,
      notes: [],
      hypothesisLinks: [],
    });

    expect(violations.map((violation) => violation.code)).toContain('PINNED_VIEW_NEEDS_A_SNAPSHOT');
  });

  it('refuses an empty title and an empty note', () => {
    const violations = validateCanvasView({
      title: '   ',
      snapshotPolicy: 'FOLLOW_LATEST',
      notes: [
        {
          id: 'n',
          text: '  ',
          x: 0,
          y: 0,
          authorId: 'usr_1',
          createdAt: NOW.toISOString(),
        },
      ],
      hypothesisLinks: [],
    });

    expect(violations.map((violation) => violation.code)).toEqual([
      'VIEW_TITLE_REQUIRED',
      'EMPTY_NOTE',
    ]);
  });
});

describe('projecting a view for a reader', () => {
  const { subjects, relationships } = model();
  const source = bundle({ subjects, relationships });

  it('an orphaned note does not disclose what it used to point at', () => {
    const payload = buildCanvasView(
      source,
      { role: 'BUILDER', now: NOW },
      view({
        notes: [
          {
            id: 'note_2',
            text: 'About something that is gone.',
            x: 0,
            y: 0,
            subjectId: 'sub_deleted',
            authorId: 'usr_1',
            createdAt: NOW.toISOString(),
          },
        ],
      }),
    );

    const note = payload.view.notes[0];
    expect(note?.orphaned).toBe(true);
    expect(note?.subjectId).toBeUndefined();
    expect(note?.text).toBe('About something that is gone.');
  });
});

describe('saving a view', () => {
  const { subjects, relationships } = model();
  const source = bundle({ subjects, relationships });

  function services() {
    const store = createInMemorySystemModelStore();
    const gateway: SystemModelGateway = { async loadBundle() { return source; } };

    return {
      queries: new SystemQueryService({
        gateway,
        now: () => NOW,
        readViews: (context) => store.listCanvasViews(context.projectId),
      }),
      commands: new SystemCommandService({
        withStore: (_actor, work) => work(store),
        now: () => NOW,
      }),
    };
  }

  it('stores a view and answers with what was stored', async () => {
    const deps = services();

    const created = await routeSystem(
      {
        method: 'POST',
        segments: ['views'],
        query: {},
        actor: ACTOR,
        idempotencyKey: 'key_1',
        body: {
          title: 'My reading of checkout',
          snapshotPolicy: 'FOLLOW_LATEST',
          nodePositions: { sub_route: { x: 10, y: 20 } },
          notes: [{ id: 'n1', text: 'Slow?', x: 0, y: 0, subjectId: 'sub_route' }],
        },
      },
      deps,
    );

    expect(created.status).toBe(200);
    const saved = created.body as { id: string; revision: number; notes: { authorId: string }[] };
    expect(saved.revision).toBe(1);
    // The author is set by the server from the actor, never taken from the
    // client: whose words a note is is not the client's to assert.
    expect(saved.notes[0]?.authorId).toBe('usr_1');

    const listed = await routeSystem(
      { method: 'GET', segments: ['views'], query: {}, actor: ACTOR },
      deps,
    );

    expect((listed.body as { views: unknown[] }).views).toHaveLength(1);
  });

  it('refuses a save that would land on top of somebody else’s', async () => {
    const deps = services();

    const first = await routeSystem(
      {
        method: 'POST',
        segments: ['views'],
        query: {},
        actor: ACTOR,
        idempotencyKey: 'key_1',
        // Shared with the project, so a second person may edit it — which is
        // the only way two saves can race in the first place.
        body: { title: 'Mine', snapshotPolicy: 'FOLLOW_LATEST', visibility: 'PROJECT' },
      },
      deps,
    );

    const id = (first.body as { id: string }).id;

    // Someone else saves, taking the view to revision 2.
    await routeSystem(
      {
        method: 'POST',
        segments: ['views'],
        query: {},
        actor: { ...ACTOR, userId: 'usr_2' },
        idempotencyKey: 'key_2',
        body: {
          id,
          title: 'Theirs',
          snapshotPolicy: 'FOLLOW_LATEST',
          visibility: 'PROJECT',
          expectedRevision: 1,
        },
      },
      deps,
    );

    // The first person saves the version they were editing.
    const conflicted = await routeSystem(
      {
        method: 'POST',
        segments: ['views'],
        query: {},
        actor: ACTOR,
        idempotencyKey: 'key_3',
        body: {
          id,
          title: 'Mine again',
          snapshotPolicy: 'FOLLOW_LATEST',
          visibility: 'PROJECT',
          expectedRevision: 1,
        },
      },
      deps,
    );

    expect(conflicted.status).toBe(409);
    // And they are shown what is stored rather than having replaced it.
    expect((conflicted.body as { conflict: { title: string } }).conflict.title).toBe('Theirs');
  });

  it('a private view belongs to whoever made it', async () => {
    const deps = services();

    const created = await routeSystem(
      {
        method: 'POST',
        segments: ['views'],
        query: {},
        actor: ACTOR,
        idempotencyKey: 'key_1',
        body: { title: 'Mine alone', snapshotPolicy: 'FOLLOW_LATEST' },
      },
      deps,
    );

    const id = (created.body as { id: string }).id;

    const byAnother = await routeSystem(
      {
        method: 'POST',
        segments: ['views'],
        query: {},
        actor: { ...ACTOR, userId: 'usr_2' },
        idempotencyKey: 'key_2',
        body: { id, title: 'Not theirs to change', snapshotPolicy: 'FOLLOW_LATEST', expectedRevision: 1 },
      },
      deps,
    );

    expect(byAnother.status).toBe(403);
  });

  it('deletes a view, and reports an unknown one as absent', async () => {
    const deps = services();

    const created = await routeSystem(
      {
        method: 'POST',
        segments: ['views'],
        query: {},
        actor: ACTOR,
        idempotencyKey: 'key_1',
        body: { title: 'Temporary', snapshotPolicy: 'FOLLOW_LATEST' },
      },
      deps,
    );

    const id = (created.body as { id: string }).id;

    const deleted = await routeSystem(
      { method: 'DELETE', segments: ['views', id], query: {}, actor: ACTOR },
      deps,
    );
    const missing = await routeSystem(
      { method: 'DELETE', segments: ['views', 'vw_nope'], query: {}, actor: ACTOR },
      deps,
    );

    expect(deleted.status).toBe(200);
    expect(missing.status).toBe(404);
  });

  it('an observer may read views and may not save one', async () => {
    const deps = services();

    await expect(
      routeSystem(
        {
          method: 'POST',
          segments: ['views'],
          query: {},
          actor: { ...ACTOR, role: 'OBSERVER' },
          idempotencyKey: 'key_1',
          body: { title: 'Not mine to make', snapshotPolicy: 'FOLLOW_LATEST' },
        },
        deps,
      ),
    ).resolves.toMatchObject({ status: 403 });
  });

  it('refuses a view that would be stored with no title', async () => {
    const deps = services();

    const response = await routeSystem(
      {
        method: 'POST',
        segments: ['views'],
        query: {},
        actor: ACTOR,
        idempotencyKey: 'key_1',
        body: { title: '   ', snapshotPolicy: 'FOLLOW_LATEST' },
      },
      deps,
    );

    expect(response.status).toBe(422);
  });
});
