/**
 * The one read every Builder Only surface goes through.
 *
 * Routes, Page View, journeys, data flow and gaps all need the same thing: the
 * application knowledge graph for a project and snapshot. Five workstreams
 * each writing their own reader would be five places for the role rules to be
 * applied slightly differently, and the one that got it wrong would leak
 * source paths to a reader not entitled to them. So there is one endpoint.
 *
 * The role assertions below are the point of the file. Builder Only is a
 * builder's product, but a project can have observers who may not see
 * source, and the graph carries file paths and line ranges on every claim. A reader who may not see source must still be able to see that
 * a claim is evidenced — the reference survives, the location does not.
 */
import { describe, expect, test } from 'vitest';

import { buildApplicationKnowledgeGraph } from '../../packages/projections/src/builder-only';
import { routeBuilderOnly } from '../../packages/application/src/builder-only/builder-only-router';
import type { SystemReadContext } from '../../packages/domain/src/system-model';
import { bundle, relationship, subject } from '../system-model/fixtures';

const CONTEXT = (role: SystemReadContext['role'] = 'BUILDER'): SystemReadContext => ({
  tenantId: 'ten_1',
  projectId: 'prj_1',
  userId: 'usr_1',
  role,
  snapshotId: 'snp_1',
  correlationId: 'cor_1',
});

function populated() {
  return bundle({
    subjects: [subject(), subject({ id: 'sub_service', subjectType: 'SERVICE', humanName: 'Payments' })],
    relationships: [relationship()],
  });
}

describe('the application knowledge graph projection', () => {
  test('gives a builder the evidence location', () => {
    const graph = buildApplicationKnowledgeGraph(populated(), { role: 'BUILDER' });

    expect(graph.subjects).toHaveLength(2);
    expect(graph.subjects[0]?.evidence[0]?.path).toBe('apps/web/src/app/checkout/page.tsx');
    expect(graph.subjects[0]?.evidence[0]?.startLine).toBe(12);
  });

  test('keeps the evidence reference but drops its location for an observer', () => {
    const graph = buildApplicationKnowledgeGraph(populated(), { role: 'OBSERVER' });

    const evidence = graph.subjects[0]?.evidence[0];
    expect(evidence).toBeDefined();
    expect(evidence?.path).toBeUndefined();
    expect(evidence?.startLine).toBeUndefined();
    // Still evidenced — a reader who may not see where must not be told the
    // claim rests on nothing.
    expect(evidence?.id).toBe('ev_1');
  });

  test('never serialises a repository path for a reader who may not see source', () => {
    const serialized = JSON.stringify(
      buildApplicationKnowledgeGraph(populated(), { role: 'OBSERVER' }),
    );

    expect(serialized).not.toContain('apps/web/src/app/checkout/page.tsx');
  });

  test('carries the extractor detail a reader needs to tell a redirect from a link', () => {
    const graph = buildApplicationKnowledgeGraph(
      bundle({
        subjects: [
          subject({ detail: { sourcePath: 'app/(marketing)/pricing/page.tsx', routeKind: 'PAGE' } }),
          subject({ id: 'sub_service', subjectType: 'SERVICE', humanName: 'Payments' }),
        ],
        relationships: [
          relationship({ relationshipType: 'ROUTES_TO', detail: { navigationKind: 'REDIRECT' } }),
        ],
      }),
      { role: 'BUILDER' },
    );

    expect(graph.subjects[0]?.detail?.routeKind).toBe('PAGE');
    // Without this, a redirect and a link are the same edge on screen, and the
    // difference is the whole point of showing either.
    expect(graph.relationships[0]?.detail?.navigationKind).toBe('REDIRECT');
  });

  test('redacts a source path out of detail for a reader who may not see source', () => {
    const graph = buildApplicationKnowledgeGraph(
      bundle({
        subjects: [
          subject({ detail: { sourcePath: 'app/(marketing)/pricing/page.tsx', routeKind: 'PAGE' } }),
        ],
        relationships: [],
      }),
      { role: 'OBSERVER' },
    );

    expect(graph.subjects[0]?.detail?.sourcePath).toBeUndefined();
    // The safe half survives: an observer may know it is a page.
    expect(graph.subjects[0]?.detail?.routeKind).toBe('PAGE');
    expect(JSON.stringify(graph)).not.toContain('(marketing)');
  });

  test('carries coverage through so a domain nothing extracts stays unavailable', () => {
    const graph = buildApplicationKnowledgeGraph(populated(), { role: 'BUILDER' });

    expect(graph.coverage).toHaveLength(9);
    expect(graph.coverage.find((entry) => entry.domain === 'DATA_FLOW')?.state).toBe('UNAVAILABLE');
  });
});

describe('the Builder Only router', () => {
  const deps = {
    queries: {
      knowledgeGraph: async (context: SystemReadContext) =>
        buildApplicationKnowledgeGraph(populated(), { role: context.role }),
    },
  };

  test('serves the knowledge graph', async () => {
    const response = await routeBuilderOnly(
      {
        method: 'GET',
        segments: ['knowledge-graph'],
        query: {},
        actor: CONTEXT(),
      },
      deps,
    );

    expect(response.status).toBe(200);
    expect((response.body as { version: string }).version).toBe('1.0.0');
  });

  test('answers 404 for an unknown segment rather than guessing', async () => {
    const response = await routeBuilderOnly(
      {
        method: 'GET',
        segments: ['not-a-thing'],
        query: {},
        actor: CONTEXT(),
      },
      deps,
    );

    expect(response.status).toBe(404);
  });

  test('refuses every write — Builder Only reads, it does not edit the model', async () => {
    for (const method of ['POST', 'PUT', 'PATCH', 'DELETE']) {
      const response = await routeBuilderOnly(
        {
          method,
          segments: ['knowledge-graph'],
          query: {},
          actor: CONTEXT(),
        },
        deps,
      );

      expect(response.status).toBe(404);
    }
  });

  test('passes the requested snapshot through rather than answering from the latest', async () => {
    let seen: string | undefined;

    await routeBuilderOnly(
      {
        method: 'GET',
        segments: ['knowledge-graph'],
        query: { snapshot: 'snp_other' },
        actor: CONTEXT(),
      },
      {
        queries: {
          knowledgeGraph: async (context: SystemReadContext) => {
            seen = context.snapshotId;
            return buildApplicationKnowledgeGraph(populated(), { role: context.role });
          },
        },
      },
    );

    expect(seen).toBe('snp_other');
  });
});
