/**
 * Change impact, and the comparison it sits beside.
 *
 * Impact here means one thing: what a subject is connected to along evidenced
 * behaviour. These tests pin the two ways that could quietly become a
 * different, bigger claim — following an import as though it were a path
 * anything travels, and reporting counts without saying that whatever lies
 * past an unresolved edge is in none of them.
 */
import { describe, expect, it } from 'vitest';

import {
  assessChangeImpact,
  compareSystemModels,
} from '../../packages/domain/src/system-model';
import { buildSystemImpact } from '../../packages/projections/src/system/impact-projection';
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

/**
 * A screen that calls an endpoint, into a service, which writes to a store,
 * enqueues a job and calls something it could not resolve — plus an import
 * from the screen to a helper that must never count as exposure.
 */
function model() {
  // Each subject carries its own canonical key, which is what a comparison
  // matches on. Sharing one would make every subject look like the same thing
  // moving around.
  const subjects = [
    subject({ id: 'route', canonicalKey: 'route:/checkout', subjectType: 'ROUTE', humanName: 'Checkout' }),
    subject({ id: 'endpoint', canonicalKey: 'api:POST /orders', subjectType: 'API_ENDPOINT', humanName: 'Create order' }),
    subject({ id: 'service', canonicalKey: 'service:orders', subjectType: 'SERVICE', humanName: 'Orders service' }),
    subject({ id: 'store', canonicalKey: 'store:primary', subjectType: 'DATA_STORE', humanName: 'Primary database' }),
    subject({ id: 'queue', canonicalKey: 'queue:receipts', subjectType: 'QUEUE', humanName: 'Receipt queue' }),
    subject({ id: 'provider', canonicalKey: 'integration:cards', subjectType: 'EXTERNAL_INTEGRATION', humanName: 'Card provider' }),
    subject({ id: 'auth', canonicalKey: 'auth:session', subjectType: 'AUTH_PROVIDER', humanName: 'Session' }),
    subject({ id: 'helper', canonicalKey: 'component:money', subjectType: 'COMPONENT', humanName: 'Money helper' }),
  ];

  const relationships = [
    relationship({ id: 'r1', sourceSubjectId: 'route', targetSubjectId: 'endpoint', relationshipType: 'CALLS' }),
    relationship({ id: 'r2', sourceSubjectId: 'endpoint', targetSubjectId: 'service', relationshipType: 'CALLS' }),
    relationship({
      id: 'r3',
      sourceSubjectId: 'service',
      targetSubjectId: 'store',
      relationshipType: 'WRITES',
      evidence: [repositoryEvidence({ limitationCodes: ['ORM_WRITE'] })],
    }),
    relationship({ id: 'r4', sourceSubjectId: 'service', targetSubjectId: 'queue', relationshipType: 'PUBLISHES' }),
    relationship({ id: 'r5', sourceSubjectId: 'service', targetSubjectId: 'provider', relationshipType: 'USES' }),
    relationship({ id: 'r6', sourceSubjectId: 'route', targetSubjectId: 'auth', relationshipType: 'AUTHENTICATES_WITH' }),
    // Neither of these may count as exposure.
    relationship({ id: 'r7', sourceSubjectId: 'route', targetSubjectId: 'helper', relationshipType: 'IMPORTS' }),
    relationship({
      id: 'r8',
      sourceSubjectId: 'service',
      targetSubjectId: undefined,
      unresolvedTargetRef: './providers/selected',
      relationshipType: 'CALLS',
    }),
  ];

  return { subjects, relationships };
}

describe('what a change is connected to', () => {
  const { subjects, relationships } = model();

  it('counts each kind of exposure separately, and never as one score', () => {
    const impact = assessChangeImpact(subjects, relationships, { subjectId: 'service' });

    const byKey = new Map(impact.dimensions.map((dimension) => [dimension.key, dimension]));

    expect(byKey.get('SCREENS')?.subjectIds).toEqual(['route']);
    expect(byKey.get('RUNTIME_DEPENDENTS')?.subjectIds).toEqual(['endpoint']);
    expect(byKey.get('DATA')?.subjectIds).toEqual(['store']);
    expect(byKey.get('ASYNC_WORK')?.subjectIds).toEqual(['queue']);
    expect(byKey.get('INTEGRATIONS')?.subjectIds).toEqual(['provider']);

    // No single figure anywhere in the result.
    expect(impact).not.toHaveProperty('score');
    expect(impact).not.toHaveProperty('impactScore');
  });

  it('never counts an import as exposure', () => {
    const impact = assessChangeImpact(subjects, relationships, { subjectId: 'route' });

    expect(impact.downstreamSubjectIds).not.toContain('helper');
    for (const dimension of impact.dimensions) {
      expect(dimension.subjectIds).not.toContain('helper');
    }
  });

  it('reports connected paths that end unresolved, as the counterweight to the counts', () => {
    const impact = assessChangeImpact(subjects, relationships, { subjectId: 'service' });
    const unresolved = impact.dimensions.find((dimension) => dimension.key === 'UNRESOLVED_PATHS');

    expect(unresolved?.count).toBe(1);
    expect(impact.limitationCodes).toContain('SOME_CONNECTED_PATHS_ARE_UNRESOLVED');
  });

  it('says on every assessment that this is connectedness, not consequence', () => {
    const impact = assessChangeImpact(subjects, relationships, { subjectId: 'store' });

    expect(impact.limitationCodes).toContain('IMPACT_IS_CONNECTEDNESS_NOT_CONSEQUENCE');
  });

  it('honours a depth limit and says the walk was cut short', () => {
    const impact = assessChangeImpact(subjects, relationships, {
      subjectId: 'route',
      maxDepth: 1,
    });

    // One hop of runtime behaviour: the endpoint, and not the authentication
    // provider — a guard is not something a request travels through to reach
    // something else, and it is counted in its own dimension.
    expect(impact.downstreamSubjectIds).toEqual(['endpoint']);
    expect(impact.truncated).toBe(true);
  });

  it('is cycle-safe', () => {
    const cyclic = [
      ...relationships,
      relationship({ id: 'r9', sourceSubjectId: 'service', targetSubjectId: 'route', relationshipType: 'NAVIGATES' }),
    ];

    const impact = assessChangeImpact(subjects, cyclic, { subjectId: 'route' });

    expect(new Set(impact.downstreamSubjectIds).size).toBe(impact.downstreamSubjectIds.length);
  });

  it('follows a screen through to the data it reaches', () => {
    const impact = assessChangeImpact(subjects, relationships, { subjectId: 'route' });
    const data = impact.dimensions.find((dimension) => dimension.key === 'DATA');

    expect(data?.subjectIds).toEqual(['store']);
  });
});

describe('comparing two snapshots', () => {
  const { subjects, relationships } = model();

  it('matches a subject by canonical identity across snapshots', () => {
    const comparison = compareSystemModels({
      base: { subjects, relationships },
      compare: {
        subjects: subjects.map((entry) =>
          entry.id === 'route' ? { ...entry, id: 'route_v2' } : entry,
        ),
        relationships,
      },
    });

    // The id changed between builds; the canonical key did not, so this is one
    // subject and not a removal plus an addition.
    const kinds = comparison.subjectChanges
      .filter((change) => change.canonicalKey === 'route:/checkout')
      .map((change) => change.kind);

    expect(kinds).not.toContain('REMOVED');
    expect(kinds).not.toContain('ADDED');
  });

  it('does not treat two subjects with the same human name as the same thing', () => {
    const renamedIdentity = subjects.map((entry) =>
      entry.id === 'route'
        ? { ...entry, id: 'route_new', canonicalKey: 'route:/checkout-v2' }
        : entry,
    );

    const comparison = compareSystemModels({
      base: { subjects, relationships: [] },
      compare: { subjects: renamedIdentity, relationships: [] },
    });

    const kinds = comparison.subjectChanges.map((change) => change.kind);

    // Same name, different identity: reported as a removal and an addition
    // rather than as a rename nobody can prove.
    expect(kinds).toContain('ADDED');
    expect(kinds).toContain('REMOVED');
  });

  it('reports an added and a removed relationship', () => {
    const comparison = compareSystemModels({
      base: { subjects, relationships },
      compare: {
        subjects,
        relationships: relationships.filter((entry) => entry.id !== 'r4'),
      },
    });

    const kinds = comparison.relationshipChanges.map((change) => change.kind);
    expect(kinds).toContain('REMOVED');
  });
});

describe('the impact payload', () => {
  const { subjects, relationships } = model();
  const source = bundle({ subjects, relationships });

  function service(model: SystemModelBundle): SystemQueryService {
    const gateway: SystemModelGateway = { async loadBundle() { return model; } };
    return new SystemQueryService({ gateway, now: () => NOW });
  }

  it('names every connected subject so the counts can be checked', async () => {
    const response = await routeSystem(
      { method: 'GET', segments: ['impact'], query: { subject: 'service' }, actor: ACTOR },
      { queries: service(source) },
    );

    expect(response.status).toBe(200);
    const body = response.body as {
      subjectName: string;
      dimensions: { key: string; subjects: { humanName: string }[] }[];
      limitations: string[];
    };

    expect(body.subjectName).toBe('Orders service');
    expect(
      body.dimensions.find((dimension) => dimension.key === 'DATA')?.subjects[0]?.humanName,
    ).toBe('Primary database');
    expect(body.limitations).toContain('IMPACT_IS_CONNECTEDNESS_NOT_CONSEQUENCE');
  });

  it('refuses an impact read with no subject', async () => {
    const response = await routeSystem(
      { method: 'GET', segments: ['impact'], query: {}, actor: ACTOR },
      { queries: service(source) },
    );

    expect(response.status).toBe(404);
  });
});
