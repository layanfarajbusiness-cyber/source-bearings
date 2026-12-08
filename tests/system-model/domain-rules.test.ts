import { describe, expect, it } from 'vitest';

import {
  assessCompleteness,
  assessDependency,
  assessModelFreshness,
  assessSharedComponent,
  buildAccessPath,
  buildGraph,
  buildJourneys,
  countUnresolved,
  dedupeRelationships,
  dedupeSubjects,
  entryPointCanonicalKey,
  extractionCompleteness,
  findCycles,
  findPath,
  groupAsyncWork,
  integrationUsage,
  isNodeEligible,
  normalizeRelationship,
  normalizeRoutePath,
  projectEvidence,
  projectSubjects,
  relationshipEligibility,
  resolveClaim,
  routeCanonicalKey,
  unresolvedRelationships,
} from '../../packages/domain/src/system-model';

import { bundle, relationship, repositoryEvidence, runtimeEvidence, subject } from './fixtures';

describe('canonical identity', () => {
  it('gives the same key to the same route however its parameter is written', () => {
    expect(normalizeRoutePath('/users/[id]')).toBe(normalizeRoutePath('/users/:userId'));
    expect(normalizeRoutePath('/users/{id}/')).toBe('/users/:param');
  });

  it('keeps identity stable when a display label changes', () => {
    const before = routeCanonicalKey({ framework: 'next', method: 'GET', path: '/checkout/[step]' });
    const after = routeCanonicalKey({ framework: 'next', method: 'GET', path: '/checkout/[stage]' });

    expect(before).toBe(after);
  });

  it('identifies entry points by transport and operation, not handler file', () => {
    expect(entryPointCanonicalKey({ transport: 'HTTP', method: 'post', operation: '/api/orders' })).toBe(
      'entry:HTTP:POST:/api/orders',
    );
  });

  it('merges duplicates without losing evidence or limitations', () => {
    const first = subject({ id: 'a', evidence: [repositoryEvidence({ id: 'e1' })], limitationCodes: ['PARTIAL_PARSE'] });
    const second = subject({ id: 'b', evidence: [repositoryEvidence({ id: 'e2' })] });

    const [merged] = dedupeSubjects([first, second]);

    expect(merged?.evidence).toHaveLength(2);
    expect(merged?.limitationCodes).toContain('PARTIAL_PARSE');
  });
});

describe('claim resolution', () => {
  it('supports a claim with direct source evidence', () => {
    const resolution = resolveClaim([repositoryEvidence()], 'snp_1');

    expect(resolution.state).toBe('SUPPORTED');
    expect(resolution.origin).toBe('REPOSITORY');
  });

  it('raises confidence when source and runtime agree', () => {
    const resolution = resolveClaim([repositoryEvidence(), runtimeEvidence()], 'snp_1');

    expect(resolution.state).toBe('SUPPORTED');
    expect(resolution.confidence).toBe('HIGH');
  });

  it('marks runtime-only evidence as scenario bound', () => {
    const resolution = resolveClaim([runtimeEvidence()], 'snp_1');

    expect(resolution.state).toBe('RUNTIME_OBSERVED');
    expect(resolution.limitations).toContain('SCENARIO_BOUND');
  });

  it('does not let a declaration overwrite source evidence', () => {
    const resolution = resolveClaim(
      [
        repositoryEvidence(),
        repositoryEvidence({ id: 'ev_d', origin: 'DECLARATION', path: undefined, startLine: undefined }),
      ],
      'snp_1',
    );

    expect(resolution.state).toBe('SUPPORTED');
    expect(resolution.origin).toBe('REPOSITORY');
  });

  it('reports a contradiction instead of picking a side', () => {
    const resolution = resolveClaim(
      [
        repositoryEvidence(),
        repositoryEvidence({
          id: 'ev_conflict',
          origin: 'DECLARATION',
          path: undefined,
          startLine: undefined,
          limitationCodes: ['CONFLICTS_WITH_SOURCE'],
        }),
      ],
      'snp_1',
    );

    expect(resolution.state).toBe('CONTRADICTED');
  });

  it('resolves an empty evidence set to unresolved, not to a weak yes', () => {
    expect(resolveClaim([], 'snp_1').state).toBe('UNRESOLVED');
  });

  it('marks evidence from another snapshot as stale', () => {
    expect(resolveClaim([repositoryEvidence({ snapshotId: 'snp_old' })], 'snp_1').state).toBe('STALE');
  });
});

describe('relationship eligibility', () => {
  it('accepts a call backed by a call expression', () => {
    expect(relationshipEligibility(relationship()).eligible).toBe(true);
  });

  it('downgrades a call with only an import to prove it', () => {
    const importOnly = relationship({
      evidence: [repositoryEvidence({ limitationCodes: ['IMPORT_STATEMENT'] })],
    });

    const normalized = normalizeRelationship(importOnly);

    expect(normalized?.relationshipType).toBe('IMPORTS');
    expect(normalized?.limitationCodes).toContain('DOWNGRADED_FROM_CALLS');
  });

  it('never promotes an import to a data write', () => {
    const write = relationship({
      relationshipType: 'WRITES',
      evidence: [repositoryEvidence({ limitationCodes: ['IMPORT_STATEMENT'] })],
    });

    expect(normalizeRelationship(write)?.relationshipType).toBe('USES');
  });

  it('requires a guard on the path before claiming authorization', () => {
    const authorizes = relationship({
      relationshipType: 'AUTHORIZES',
      evidence: [repositoryEvidence({ limitationCodes: ['CONFIG_FILE'] })],
    });

    expect(normalizeRelationship(authorizes)?.relationshipType).toBe('USES');
  });

  it('keeps an unresolved target rather than dropping the edge', () => {
    const dynamic = relationship({
      targetSubjectId: undefined,
      unresolvedTargetRef: './providers/${provider}',
    });

    expect(unresolvedRelationships([dynamic])).toHaveLength(1);
  });

  it('merges duplicate edges without losing evidence', () => {
    const merged = dedupeRelationships([
      relationship({ id: 'a' }),
      relationship({ id: 'b', evidence: [repositoryEvidence({ id: 'ev_2' })] }),
    ]);

    expect(merged).toHaveLength(1);
    expect(merged[0]?.evidence).toHaveLength(2);
  });
});

describe('architecture graph', () => {
  it('refuses to draw a subject with no evidence at all', () => {
    expect(isNodeEligible(subject({ evidence: [], origin: 'INFERENCE' }))).toBe(false);
  });

  it('keeps orphans visible', () => {
    const graph = buildGraph([subject({ id: 'lonely', subjectType: 'SERVICE' })], [], []);

    expect(graph.orphanNodeIds).toEqual(['lonely']);
  });

  it('reports cycles rather than breaking them', () => {
    const cycles = findCycles(
      ['a', 'b'],
      [
        relationship({ id: 'r1', sourceSubjectId: 'a', targetSubjectId: 'b' }),
        relationship({ id: 'r2', sourceSubjectId: 'b', targetSubjectId: 'a' }),
      ],
    );

    expect(cycles).toHaveLength(1);
    expect(cycles[0]).toContain('a');
  });

  it('shows no finding overlay until an overlay is selected', () => {
    const findings = [{ subjectId: 'sub_route', kind: 'SECURITY' as const, count: 2 }];

    const plain = buildGraph([subject()], [], findings);
    const security = buildGraph([subject()], [], findings, { overlay: 'SECURITY' });

    expect(plain.nodes[0]?.overlays).toHaveLength(0);
    expect(security.nodes[0]?.overlays).toEqual([{ kind: 'SECURITY', count: 2 }]);
  });

  it('groups a subject only where an evidenced containment says so', () => {
    const graph = buildGraph(
      [
        subject({ id: 'app', subjectType: 'APPLICATION' }),
        subject({ id: 'page', subjectType: 'ROUTE' }),
        subject({ id: 'loose', subjectType: 'ROUTE' }),
      ],
      [
        relationship({
          id: 'r_contains',
          sourceSubjectId: 'app',
          targetSubjectId: 'page',
          relationshipType: 'CONTAINS',
        }),
      ],
      [],
    );

    expect(graph.nodes.find((node) => node.id === 'page')?.groupId).toBe('app');
    // Nothing contains this one, so it belongs to no group. A folder name is
    // not a boundary.
    expect(graph.nodes.find((node) => node.id === 'loose')?.groupId).toBeUndefined();
  });

  it('says how much of the graph a truncated map is showing', () => {
    const subjects = Array.from({ length: 5 }, (_unused, index) =>
      subject({ id: `sub_${index}`, subjectType: 'SERVICE' }),
    );

    const graph = buildGraph(subjects, [], [], { maxNodes: 2 });

    expect(graph.truncated).toBe(true);
    expect(graph.nodes).toHaveLength(2);
    expect(graph.eligibleNodeCount).toBe(5);
  });

  it('echoes the focus and depth a neighbourhood was built with', () => {
    const graph = buildGraph(
      [subject({ id: 'a', subjectType: 'SERVICE' }), subject({ id: 'b', subjectType: 'SERVICE' })],
      [relationship({ id: 'r1', sourceSubjectId: 'a', targetSubjectId: 'b' })],
      [],
      { focusSubjectId: 'a', neighbourDepth: 2 },
    );

    expect(graph.focusSubjectId).toBe('a');
    expect(graph.neighbourDepth).toBe(2);

    // Without a focus there is no depth to report, and claiming one would
    // describe the whole model as a neighbourhood.
    expect(buildGraph([subject()], [], []).neighbourDepth).toBeUndefined();
  });

  it('finds a path between two connected subjects', () => {
    const edges = [
      relationship({ id: 'r1', sourceSubjectId: 'a', targetSubjectId: 'b' }),
      relationship({ id: 'r2', sourceSubjectId: 'b', targetSubjectId: 'c' }),
    ];

    expect(findPath(edges, 'a', 'c')).toEqual(['a', 'b', 'c']);
    expect(findPath(edges, 'c', 'a')).toBeUndefined();
  });
});

describe('journeys', () => {
  it('marks a journey broken where a step is unresolved', () => {
    const steps = [
      { id: 's1', order: 1, humanName: 'A', actor: 'User', claimState: 'SUPPORTED' as const, origin: 'REPOSITORY' as const, confidence: 'HIGH' as const, branches: [], asynchronous: false },
      { id: 's2', order: 2, humanName: 'B', actor: 'User', claimState: 'UNRESOLVED' as const, origin: 'UNKNOWN' as const, confidence: 'UNKNOWN' as const, branches: [], asynchronous: false },
    ];

    expect(assessCompleteness(steps)).toBe('BROKEN');
  });

  it('builds ordered steps from journey relationships', () => {
    const journey = subject({ id: 'jny', subjectType: 'JOURNEY', humanName: 'Buy a basket' });
    const stepOne = subject({ id: 'st1', subjectType: 'JOURNEY_STEP', humanName: 'Review basket' });
    const stepTwo = subject({ id: 'st2', subjectType: 'JOURNEY_STEP', humanName: 'Pay' });

    const journeys = buildJourneys(
      [journey, stepOne, stepTwo],
      [
        relationship({ id: 'c2', sourceSubjectId: 'jny', targetSubjectId: 'st2', relationshipType: 'CONTAINS', limitationCodes: ['STEP_ORDER_2'] }),
        relationship({ id: 'c1', sourceSubjectId: 'jny', targetSubjectId: 'st1', relationshipType: 'CONTAINS', limitationCodes: ['STEP_ORDER_1'] }),
      ],
      'snp_1',
    );

    expect(journeys[0]?.steps.map((step) => step.humanName)).toEqual(['Review basket', 'Pay']);
  });
});

describe('inventory rules', () => {
  it('needs more than one consumer before calling a component shared', () => {
    const component = subject({ id: 'cmp', subjectType: 'COMPONENT' });
    const oneConsumer = [relationship({ id: 'u1', sourceSubjectId: 'page_a', targetSubjectId: 'cmp', relationshipType: 'RENDERS' })];
    const twoConsumers = [
      ...oneConsumer,
      relationship({ id: 'u2', sourceSubjectId: 'page_b', targetSubjectId: 'cmp', relationshipType: 'RENDERS' }),
    ];

    expect(assessSharedComponent(component, oneConsumer).shared).toBe(false);
    expect(assessSharedComponent(component, twoConsumers).shared).toBe(true);
  });

  it('never reports a declared range as the installed version', () => {
    const dependency = subject({
      subjectType: 'DEPENDENCY',
      detail: { declaredRange: '^2.1.0', direct: true },
    });

    const assessment = assessDependency(dependency);

    expect(assessment.resolvedVersion).toBeNull();
    expect(assessment.declaredRange).toBe('^2.1.0');
  });

  it('separates authentication from authorization', () => {
    const route = subject({ id: 'r' });
    const authOnly = [
      relationship({ id: 'a1', sourceSubjectId: 'r', targetSubjectId: 'auth', relationshipType: 'AUTHENTICATES_WITH' }),
    ];

    const path = buildAccessPath(route, authOnly);

    expect(path.authenticatedButUnauthorized).toBe(true);
    expect(path.unprotected).toBe(false);
    expect(path.reason).toContain('no permission check');
  });

  it('reports a path with no access evidence as unprotected', () => {
    expect(buildAccessPath(subject({ id: 'r' }), []).unprotected).toBe(true);
  });

  it('lists a queue with no evidenced consumer', () => {
    const queue = subject({ id: 'q', subjectType: 'QUEUE', humanName: 'Receipt queue' });

    expect(groupAsyncWork([queue], []).queuesWithoutConsumer).toHaveLength(1);
  });

  it('keeps configured and used as separate claims about an integration', () => {
    const integration = subject({ id: 'int', subjectType: 'EXTERNAL_INTEGRATION', detail: { configured: true } });

    const usage = integrationUsage(integration, []);

    expect(usage.configured).toBe(true);
    expect(usage.used).toBe(false);
    expect(usage.reason).toContain('no evidenced call');
  });
});

describe('model freshness', () => {
  it('is current when extraction completed for the selected snapshot', () => {
    expect(assessModelFreshness(bundle()).state).toBe('CURRENT');
  });

  it('is stale when the repository moved past the modelled snapshot', () => {
    const moved = bundle({ latestSnapshot: { snapshotId: 'snp_2', commitSha: 'def5678' } });

    expect(assessModelFreshness(moved).state).toBe('STALE_AFTER_CHANGE');
  });

  it('is partial when an extractor failed', () => {
    const failed = bundle({
      extractors: [
        {
          extractorId: 'prisma-schema',
          extractorVersion: '1.0.0',
          subjectTypes: ['DATA_STORE'],
          outcome: 'FAILED',
          limitation: 'The schema could not be parsed.',
        },
      ],
    });

    expect(assessModelFreshness(failed).state).toBe('PARTIAL');
  });

  it('reports completeness as unknown rather than inventing 100%', () => {
    const noEstimate = bundle({
      extractors: [
        {
          extractorId: 'x',
          extractorVersion: '1',
          subjectTypes: ['ROUTE'],
          outcome: 'SUCCEEDED',
        },
      ],
    });

    expect(extractionCompleteness(noEstimate)).toBeNull();
  });

  it('counts unresolved subjects and edges together', () => {
    const withGaps = bundle({
      subjects: [subject({ lifecycleState: 'UNRESOLVED' })],
      relationships: [relationship({ targetSubjectId: undefined, unresolvedTargetRef: './x' })],
    });

    expect(countUnresolved(withGaps)).toBe(2);
  });
});

describe('role projections', () => {
  it('shows an observer every subject, without its technical identity', () => {
    const projected = projectSubjects([subject()], 'OBSERVER');

    expect(projected).toHaveLength(1);
    expect(projected[0]?.humanName).toBe('Confirm payment');
    expect(projected[0]?.technicalName).toBeUndefined();
    expect(projected[0]?.evidence[0]?.path).toBeUndefined();
  });

  it('strips source locations from evidence for a reader without source visibility', () => {
    const projected = projectEvidence(repositoryEvidence(), 'OBSERVER');

    expect(projected.path).toBeUndefined();
    expect(projected.startLine).toBeUndefined();
    expect(projected.origin).toBe('REPOSITORY');
  });

  it('replaces an evidence label rather than letting it carry source', () => {
    // Extractors write what they found into the label — a branch expression, a
    // component and the module it came from, a class name. Those are the
    // identifiers `symbolName` is redacted to withhold, arriving through a
    // field that reads like prose. It is replaced at this boundary so a
    // producer written tomorrow cannot reopen the hole.
    const projected = projectEvidence(
      { ...repositoryEvidence(), label: "Conditional branch on `user.role === 'ADMIN'`" },
      'OBSERVER',
    );

    expect(projected.label).not.toContain('user.role');
    expect(projected.label).toBe('Read from the analysed source');
  });

  it('still says what kind of thing the evidence is', () => {
    const declared = projectEvidence(
      { ...repositoryEvidence(), origin: 'DECLARATION', label: '`CheckoutForm` declared here' },
      'OBSERVER',
    );

    // A reference with no description reads as a claim nobody can
    // characterise, which is a different lie from the one being prevented.
    expect(declared.label).toBe('Stated by the builder');
  });

  it('gives builders the full record', () => {
    const [projected] = projectSubjects([subject()], 'BUILDER');

    expect(projected?.technicalName).toBe('/checkout/confirm');
    expect(projected?.evidence[0]?.path).toContain('apps/web');
    // The label is the builder's, unchanged: they may see source.
    expect(projected?.evidence[0]?.label).toBe(repositoryEvidence().label);
  });
});
