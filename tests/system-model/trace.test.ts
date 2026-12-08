/**
 * Tracing, and the lenses built on the same rules.
 *
 * The failure this file exists to prevent is a confident wrong chain: a trace
 * that walks an import and reports that a page writes to a database it never
 * touches at run time. Everything else here — depth limits, cycles, unresolved
 * endings, "no path found" — is about making the shape of the answer match the
 * shape of the evidence.
 */
import { describe, expect, it } from 'vitest';

import {
  ACCESS_RELATIONSHIPS,
  DATA_RELATIONSHIPS,
  LENS_DEFINITIONS,
  RUNTIME_RELATIONSHIPS,
  buildGraph,
  isSystemLens,
  isTraceIntent,
  traceSubject,
} from '../../packages/domain/src/system-model';
import { buildSystemTrace } from '../../packages/projections/src/system/trace-projection';
import { bundle, relationship, repositoryEvidence, subject } from './fixtures';

/**
 * A page that calls an endpoint, which calls a service, which writes to a
 * store and enqueues a job — plus an import from the page to a helper, which
 * must never be followed.
 */
function model() {
  const subjects = [
    subject({ id: 'route', subjectType: 'ROUTE', humanName: 'Checkout' }),
    subject({ id: 'endpoint', subjectType: 'API_ENDPOINT', humanName: 'Create order' }),
    subject({ id: 'service', subjectType: 'SERVICE', humanName: 'Orders service' }),
    subject({ id: 'store', subjectType: 'DATA_STORE', humanName: 'Primary database' }),
    subject({ id: 'queue', subjectType: 'QUEUE', humanName: 'Receipt queue' }),
    subject({ id: 'provider', subjectType: 'EXTERNAL_INTEGRATION', humanName: 'Card provider' }),
    subject({ id: 'helper', subjectType: 'COMPONENT', humanName: 'Money helper' }),
    subject({ id: 'auth', subjectType: 'AUTH_PROVIDER', humanName: 'Session' }),
  ];

  const relationships = [
    relationship({ id: 'r_call', sourceSubjectId: 'route', targetSubjectId: 'endpoint', relationshipType: 'CALLS' }),
    relationship({ id: 'r_svc', sourceSubjectId: 'endpoint', targetSubjectId: 'service', relationshipType: 'CALLS' }),
    // A write needs write evidence. With only a call marker the model would
    // downgrade it to a use, which is the behaviour the last case here pins.
    relationship({
      id: 'r_write',
      sourceSubjectId: 'service',
      targetSubjectId: 'store',
      relationshipType: 'WRITES',
      evidence: [repositoryEvidence({ limitationCodes: ['ORM_WRITE'] })],
    }),
    relationship({ id: 'r_queue', sourceSubjectId: 'service', targetSubjectId: 'queue', relationshipType: 'PUBLISHES' }),
    relationship({ id: 'r_uses', sourceSubjectId: 'service', targetSubjectId: 'provider', relationshipType: 'USES' }),
    // The trap: an import from the page to a helper that writes nothing.
    relationship({ id: 'r_import', sourceSubjectId: 'route', targetSubjectId: 'helper', relationshipType: 'IMPORTS' }),
    relationship({ id: 'r_auth', sourceSubjectId: 'route', targetSubjectId: 'auth', relationshipType: 'AUTHENTICATES_WITH' }),
    relationship({
      id: 'r_unresolved',
      sourceSubjectId: 'service',
      targetSubjectId: undefined,
      unresolvedTargetRef: './providers/selected',
      relationshipType: 'CALLS',
    }),
  ];

  return { subjects, relationships };
}

describe('tracing', () => {
  const { subjects, relationships } = model();

  it('never follows an import, whatever the question', () => {
    const trace = traceSubject(subjects, relationships, { startSubjectId: 'route' });

    expect(trace.hops.some((hop) => hop.relationshipType === 'IMPORTS')).toBe(false);
    expect(trace.subjectIds).not.toContain('helper');
  });

  it('follows evidenced behaviour from a screen to the data it reaches', () => {
    const trace = traceSubject(subjects, relationships, {
      startSubjectId: 'route',
      intent: 'TO_DATA',
    });

    expect(trace.terminalSubjectIds).toEqual(['store']);
    expect(trace.hops.map((hop) => hop.relationshipType)).toContain('WRITES');
  });

  it('reports asynchronous work as its own question', () => {
    const trace = traceSubject(subjects, relationships, {
      startSubjectId: 'route',
      intent: 'ASYNC_WORK',
    });

    expect(trace.terminalSubjectIds).toEqual(['queue']);
  });

  it('keeps a use as a use rather than upgrading it to a read or a write', () => {
    const trace = traceSubject(subjects, relationships, {
      startSubjectId: 'service',
      intent: 'TO_INTEGRATION',
    });

    const hop = trace.hops.find((candidate) => candidate.targetSubjectId === 'provider');
    expect(hop?.relationshipType).toBe('USES');
  });

  it('ends a branch at an unresolved target and says what it was reaching for', () => {
    const trace = traceSubject(subjects, relationships, { startSubjectId: 'service' });

    expect(trace.unresolvedTerminations).toEqual([
      {
        relationshipId: 'r_unresolved',
        sourceSubjectId: 'service',
        unresolvedTargetRef: './providers/selected',
      },
    ]);
    expect(trace.limitationCodes).toContain('TRACE_ENDED_AT_UNRESOLVED_TARGET');
  });

  it('says no evidenced path was found rather than implying no dependency', () => {
    const trace = traceSubject(subjects, relationships, { startSubjectId: 'store' });

    expect(trace.hops).toEqual([]);
    expect(trace.limitationCodes).toContain('NO_EVIDENCED_PATH_FOUND');
  });

  it('walks upstream when asked what reaches a subject', () => {
    const trace = traceSubject(subjects, relationships, {
      startSubjectId: 'store',
      intent: 'UPSTREAM',
    });

    expect(trace.subjectIds).toEqual(expect.arrayContaining(['service', 'endpoint', 'route']));
  });

  it('enforces the depth limit and says it was cut short', () => {
    const trace = traceSubject(subjects, relationships, {
      startSubjectId: 'route',
      maxDepth: 1,
    });

    expect(trace.subjectIds).toEqual(['route', 'endpoint']);
    expect(trace.truncated).toBe(true);
    expect(trace.limitationCodes).toContain('TRACE_TRUNCATED_AT_LIMIT');
  });

  it('settles on a cycle instead of walking it forever', () => {
    const cyclic = [
      ...relationships,
      relationship({ id: 'r_back', sourceSubjectId: 'service', targetSubjectId: 'route', relationshipType: 'NAVIGATES' }),
    ];

    const trace = traceSubject(subjects, cyclic, { startSubjectId: 'route' });

    expect(trace.subjectIds.length).toBeLessThanOrEqual(subjects.length);
    expect(new Set(trace.subjectIds).size).toBe(trace.subjectIds.length);
  });

  it('finds where access is evidenced, and says when it found none', () => {
    const withAccess = traceSubject(subjects, relationships, {
      startSubjectId: 'route',
      intent: 'ACCESS',
    });
    expect(withAccess.terminalSubjectIds).toEqual(['auth']);

    const withoutAccess = traceSubject(subjects, relationships, {
      startSubjectId: 'endpoint',
      intent: 'ACCESS',
    });
    // Something was walked, nothing enforcing was found. That is a different
    // statement from "this endpoint is protected" and from "nothing exists".
    expect(withoutAccess.terminalSubjectIds).toEqual([]);
    expect(withoutAccess.limitationCodes).toContain(
      'TRACE_FOUND_NO_SUBJECT_OF_THE_REQUESTED_KIND',
    );
  });

  it('keeps evidence and limitations on every hop', () => {
    const trace = traceSubject(subjects, relationships, { startSubjectId: 'route' });

    for (const hop of trace.hops) {
      expect(hop.relationshipId).toBeTruthy();
      expect(Array.isArray(hop.evidenceIds)).toBe(true);
      expect(hop.origin).toBeTruthy();
      expect(hop.confidence).toBeTruthy();
    }
  });

  it('says plainly when the start subject is not in this reader model', () => {
    const trace = traceSubject(subjects, relationships, { startSubjectId: 'not_here' });

    expect(trace.limitationCodes).toEqual(['TRACE_START_SUBJECT_NOT_IN_THIS_MODEL']);
    expect(trace.hops).toEqual([]);
  });

  it('accepts only the intents it defines', () => {
    expect(isTraceIntent('TO_DATA')).toBe(true);
    expect(isTraceIntent('EVERYTHING')).toBe(false);
  });
});

describe('lenses over the graph', () => {
  const { subjects, relationships } = model();

  it('the runtime lens draws behaviour and leaves imports out', () => {
    const graph = buildGraph(subjects, relationships, [], { lens: 'RUNTIME' });

    expect(graph.edges.some((edge) => edge.relationshipType === 'IMPORTS')).toBe(false);
    expect(graph.edges.some((edge) => edge.relationshipType === 'CALLS')).toBe(true);
    // Components are not runtime subjects; the lens does not draw them.
    expect(graph.nodes.some((node) => node.id === 'helper')).toBe(false);
  });

  it('the data lens keeps reads, writes and stores', () => {
    const graph = buildGraph(subjects, relationships, [], { lens: 'DATA' });

    expect(graph.nodes.some((node) => node.id === 'store')).toBe(true);
    expect(graph.edges.some((edge) => edge.relationshipType === 'WRITES')).toBe(true);
    // A publish is not a data operation, and the data lens does not imply it is.
    expect(graph.edges.some((edge) => edge.relationshipType === 'PUBLISHES')).toBe(false);
  });

  it('the access lens keeps guards and the paths they sit on', () => {
    const graph = buildGraph(subjects, relationships, [], { lens: 'ACCESS' });

    expect(graph.nodes.some((node) => node.id === 'auth')).toBe(true);
    expect(graph.edges.some((edge) => edge.relationshipType === 'AUTHENTICATES_WITH')).toBe(true);
    expect(graph.edges.some((edge) => edge.relationshipType === 'WRITES')).toBe(false);
  });

  it('a lens narrows the drawing and never changes what an edge means', () => {
    const architecture = buildGraph(subjects, relationships, []);
    const runtime = buildGraph(subjects, relationships, [], { lens: 'RUNTIME' });

    for (const edge of runtime.edges) {
      const same = architecture.edges.find((candidate) => candidate.id === edge.id);
      expect(same?.relationshipType).toBe(edge.relationshipType);
      expect(same?.confidence).toBe(edge.confidence);
      expect(same?.inferred).toBe(edge.inferred);
    }

    expect(runtime.lens).toBe('RUNTIME');
    expect(architecture.lens).toBe('ARCHITECTURE');
  });

  it('rejects a lens it does not define', () => {
    expect(isSystemLens('RUNTIME')).toBe(true);
    expect(isSystemLens('EVERYTHING')).toBe(false);
  });

  it('no preset walks structure as though it were behaviour', () => {
    for (const set of [RUNTIME_RELATIONSHIPS, DATA_RELATIONSHIPS, ACCESS_RELATIONSHIPS]) {
      expect(set).not.toContain('IMPORTS');
      expect(set).not.toContain('CONTAINS');
      expect(set).not.toContain('DEPENDS_ON');
    }

    for (const definition of Object.values(LENS_DEFINITIONS)) {
      expect(definition.relationshipTypes ?? []).not.toContain('IMPORTS');
    }
  });
});

describe('the trace payload', () => {
  const { subjects, relationships } = model();
  const source = bundle({ subjects, relationships });
  const NOW = new Date('2026-08-01T09:00:00.000Z');

  it('downgrades a write that only has call evidence, and never the other way', () => {
    const weak = bundle({
      subjects,
      relationships: [
        relationship({
          id: 'r_weak',
          sourceSubjectId: 'service',
          targetSubjectId: 'store',
          relationshipType: 'WRITES',
        }),
      ],
    });

    const payload = buildSystemTrace(weak, {
      role: 'BUILDER',
      now: NOW,
      startSubjectId: 'service',
    });

    const hop = payload.hops[0];
    expect(hop?.relationshipType).toBe('USES');
    expect(hop?.limitations).toContain('DOWNGRADED_FROM_WRITES');
  });

  it('names both ends of every hop so the path can be read as a sentence', () => {
    const payload = buildSystemTrace(source, {
      role: 'BUILDER',
      now: NOW,
      startSubjectId: 'route',
      intent: 'TO_DATA',
    });

    expect(payload.startName).toBe('Checkout');
    const hop = payload.hops.find((candidate) => candidate.relationshipId === 'r_write');
    expect(hop?.sourceName).toBe('Orders service');
    expect(hop?.targetName).toBe('Primary database');
  });

  it('carries evidence ids so every hop can be checked', () => {
    const payload = buildSystemTrace(source, {
      role: 'BUILDER',
      now: NOW,
      startSubjectId: 'route',
    });

    expect(payload.hops.every((hop) => Array.isArray(hop.evidenceIds))).toBe(true);
  });

  it('gives an observer the same trace without technical identity', () => {
    const observer = buildSystemTrace(source, {
      role: 'OBSERVER',
      now: NOW,
      startSubjectId: 'route',
    });
    const builder = buildSystemTrace(source, {
      role: 'BUILDER',
      now: NOW,
      startSubjectId: 'route',
    });

    expect(observer.hops.map((hop) => hop.relationshipId)).toEqual(
      builder.hops.map((hop) => hop.relationshipId),
    );
    expect(JSON.stringify(observer)).not.toContain('/checkout/confirm');
    expect(JSON.stringify(observer)).not.toContain('apps/web/src');
  });
});
