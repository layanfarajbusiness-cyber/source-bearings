/**
 * The Application Knowledge Graph facade.
 *
 * Builder Only reads one shape. This is the test that it is a projection of
 * the canonical System Model rather than a second model beside it: the same
 * subject ids, the same relationship ids, the same evidence, the same snapshot
 * identity, with the product's vocabulary laid over the top.
 *
 * Two things here are worth more than the rest. Coverage: an extractor that
 * never ran must leave its domain `UNAVAILABLE`, not `AVAILABLE` with an empty
 * list, because those render identically and mean opposite things. And an
 * unresolved relationship: it stays `UNKNOWN` with its literal preserved
 * unless something explicitly says the reference is broken — guessing a target
 * away to tidy the graph is how a model starts lying.
 */
import { describe, expect, test } from 'vitest';

import {
  projectApplicationKnowledgeGraph,
  toKnowledgeDerivation,
} from '../../packages/domain/src/application-knowledge';
import { allSystemDomainsUnavailable } from '../../packages/domain/src/system-model';
import { bundle, relationship, repositoryEvidence, subject } from './fixtures';

describe('application knowledge graph facade', () => {
  test('preserves snapshot and project identity', () => {
    const graph = projectApplicationKnowledgeGraph(bundle());

    expect(graph.version).toBe('1.0.0');
    expect(graph.projectId).toBe('prj_1');
    expect(graph.snapshotId).toBe('snp_1');
  });

  test('carries no snapshot id when no snapshot has been captured', () => {
    const graph = projectApplicationKnowledgeGraph(bundle({ snapshot: undefined }));

    expect(graph.snapshotId).toBeUndefined();
  });

  test('maps a source-proven route to PROVEN and keeps its identity and evidence', () => {
    const graph = projectApplicationKnowledgeGraph(bundle({ subjects: [subject()] }));

    expect(graph.subjects).toHaveLength(1);
    const route = graph.subjects[0]!;
    expect(route.id).toBe('sub_route');
    expect(route.type).toBe('ROUTE');
    expect(route.humanName).toBe('Confirm payment');
    expect(route.derivation).toBe('PROVEN');
    expect(route.evidence[0]?.path).toBe('apps/web/src/app/checkout/page.tsx');
    expect(route.evidence[0]?.startLine).toBe(12);
  });

  test('keeps an unresolved relationship unknown, with the literal it was reaching for', () => {
    const graph = projectApplicationKnowledgeGraph(
      bundle({
        relationships: [
          relationship({
            targetSubjectId: undefined,
            unresolvedTargetRef: '/api/payments/confirm',
            evidence: [],
          }),
        ],
      }),
    );

    const edge = graph.relationships[0]!;
    expect(edge.targetId).toBeUndefined();
    expect(edge.unresolvedTarget).toBe('/api/payments/confirm');
    expect(edge.derivation).toBe('UNKNOWN');
  });

  test('calls an unresolved relationship BROKEN only when something says it is broken', () => {
    const graph = projectApplicationKnowledgeGraph(
      bundle({
        relationships: [
          relationship({
            targetSubjectId: undefined,
            unresolvedTargetRef: '/api/gone',
            limitationCodes: ['BROKEN_REFERENCE'],
            evidence: [],
          }),
        ],
      }),
    );

    expect(graph.relationships[0]!.derivation).toBe('BROKEN');
    expect(graph.relationships[0]!.unresolvedTarget).toBe('/api/gone');
  });

  test('reports journeys as unavailable rather than as an empty success', () => {
    const graph = projectApplicationKnowledgeGraph(
      bundle({ domains: allSystemDomainsUnavailable('Extraction has not run.') }),
    );

    const journeys = graph.coverage.find((entry) => entry.domain === 'JOURNEYS');
    expect(journeys?.state).toBe('UNAVAILABLE');
    expect(journeys?.limitationCodes.length).toBeGreaterThan(0);
  });

  test('starts every domain no extractor produces as unavailable and says so', () => {
    const graph = projectApplicationKnowledgeGraph(bundle());

    for (const domain of [
      'PAGE_STRUCTURE',
      'STYLES',
      'STATES',
      'DATA_FLOW',
      'RECONCILIATION',
      'DUPLICATION',
    ]) {
      const entry = graph.coverage.find((item) => item.domain === domain);
      expect(entry?.state).toBe('UNAVAILABLE');
      expect(entry?.limitationCodes).toContain('NOT_IMPLEMENTED_IN_MODEL_VERSION_1_0_0');
    }
  });

  test('reports a coverage entry for every knowledge domain', () => {
    const graph = projectApplicationKnowledgeGraph(bundle());

    expect(graph.coverage).toHaveLength(9);
    expect(new Set(graph.coverage.map((entry) => entry.domain)).size).toBe(9);
  });

  test('a contradicted claim is BROKEN and an unsupported one is UNKNOWN, never absent', () => {
    expect(toKnowledgeDerivation('SUPPORTED')).toBe('PROVEN');
    expect(toKnowledgeDerivation('RUNTIME_OBSERVED')).toBe('PROVEN');
    expect(toKnowledgeDerivation('SUPPORTED_WITH_LIMITATIONS')).toBe('RESOLVED');
    expect(toKnowledgeDerivation('DECLARED')).toBe('RESOLVED');
    expect(toKnowledgeDerivation('INFERRED')).toBe('INFERRED');
    expect(toKnowledgeDerivation('CONTRADICTED')).toBe('BROKEN');
    for (const state of [
      'UNRESOLVED',
      'STALE',
      'SUPERSEDED',
      'RESTRICTED',
      'UNAVAILABLE',
    ] as const) {
      expect(toKnowledgeDerivation(state)).toBe('UNKNOWN');
    }
  });

  test('a subject whose evidence belongs to another snapshot is not shown as proven', () => {
    const graph = projectApplicationKnowledgeGraph(
      bundle({
        subjects: [
          subject({
            evidence: [repositoryEvidence({ snapshotId: 'snp_old', foreignSnapshot: true })],
          }),
        ],
      }),
    );

    expect(graph.subjects[0]!.derivation).toBe('UNKNOWN');
  });

  test('is deterministic for the same bundle', () => {
    const input = bundle({ subjects: [subject()], relationships: [relationship()] });

    expect(JSON.stringify(projectApplicationKnowledgeGraph(input))).toBe(
      JSON.stringify(projectApplicationKnowledgeGraph(input)),
    );
  });
});
