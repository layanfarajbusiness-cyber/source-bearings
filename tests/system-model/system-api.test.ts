import { describe, expect, it } from 'vitest';

import type {
  SystemExperienceResponse,
  SystemOverviewResponse,
  SystemRouteResponse,
} from '../../packages/contracts/src/system';
import type { SystemModelBundle, SystemModelGateway } from '../../packages/domain/src/system-model';
import {
  buildSystemOverview,
  buildSystemRoute,
} from '../../packages/projections/src/system';
import { SystemQueryService } from '../../packages/application/src/system/system-query-service';
import { routeSystem, type SystemActor } from '../../packages/application/src/system/system-router';
import { createInMemorySystemReadStore } from '../../packages/persistence/src/system/system-read-store';

import { bundle, relationship, repositoryEvidence, subject } from './fixtures';

const NOW = new Date('2026-07-31T12:00:00.000Z');

function gatewayFor(source: SystemModelBundle): SystemModelGateway {
  return { async loadBundle() { return source; } };
}

const ACTOR: SystemActor = {
  tenantId: 'ten_1',
  projectId: 'prj_1',
  userId: 'usr_1',
  role: 'BUILDER',
  correlationId: 'corr_1',
};

function service(source: SystemModelBundle): SystemQueryService {
  return new SystemQueryService({ gateway: gatewayFor(source), now: () => NOW });
}

describe('overview projection', () => {
  const source = bundle({
    subjects: [
      subject({ id: 'sys', subjectType: 'SYSTEM', humanName: 'Northwind', purpose: 'Sells things.' }),
      subject({ id: 'r1' }),
      subject({ id: 'cap', subjectType: 'CAPABILITY', humanName: 'Checkout' }),
    ],
    relationships: [relationship({ targetSubjectId: undefined, unresolvedTargetRef: './providers/${p}' })],
  });

  it('states which snapshot the model describes', () => {
    const overview = buildSystemOverview(source, { role: 'BUILDER', now: NOW });

    expect(overview.context.snapshotId).toBe('snp_1');
    expect(overview.context.modelState).toBe('CURRENT');
  });

  it('lists what the model could not establish as content, not silence', () => {
    const overview = buildSystemOverview(source, { role: 'BUILDER', now: NOW });

    expect(overview.unknowns.some((claim) => claim.id.startsWith('unresolved:'))).toBe(true);
  });

  it('never reports a count for a domain that could not be read', () => {
    const degraded: SystemModelBundle = {
      ...source,
      domains: {
        ...source.domains,
        DEPENDENCIES: { availability: 'UNAVAILABLE', limitation: 'No lockfile was read.' },
      },
    };

    const entry = buildSystemOverview(degraded, { role: 'BUILDER', now: NOW }).inventory.find(
      (item) => item.key === 'dependencies',
    );

    expect(entry?.count).toBeNull();
    expect(entry?.countState).toBe('UNAVAILABLE');
  });

  it('keeps a builder declaration beside extraction rather than replacing it', () => {
    const withDeclaration: SystemModelBundle = {
      ...source,
      declarations: [
        {
          id: 'decl_1',
          field: 'PURPOSE',
          statement: 'It also handles wholesale orders.',
          declaredBy: 'usr_1',
          declaredAt: '2026-07-30T00:00:00.000Z',
        },
      ],
    };

    const overview = buildSystemOverview(withDeclaration, { role: 'BUILDER', now: NOW });
    const declared = overview.brief.find((claim) => claim.id === 'decl_1');
    const extracted = overview.brief.find((claim) => claim.id === 'sys');

    expect(declared?.state).toBe('DECLARED');
    expect(extracted?.state).toBe('SUPPORTED');
  });
});

describe('route payloads', () => {
  it('keeps unresolved edges on the architecture payload', () => {
    const source = bundle({
      subjects: [subject({ id: 'r1' })],
      relationships: [
        relationship({
          sourceSubjectId: 'r1',
          targetSubjectId: undefined,
          unresolvedTargetRef: './providers/${p}',
          relationshipType: 'NAVIGATES',
        }),
      ],
    });

    const payload = buildSystemRoute(source, 'architecture', { role: 'BUILDER', now: NOW });

    expect(payload.graph?.edges.some((edge) => edge.unresolvedTargetRef)).toBe(true);
    expect(payload.sections[0]?.rows).toHaveLength(1);
  });

  it('separates paths that authenticate without authorizing', () => {
    const source = bundle({
      subjects: [subject({ id: 'r1' }), subject({ id: 'auth', subjectType: 'AUTH_PROVIDER', humanName: 'Session' })],
      relationships: [
        relationship({
          sourceSubjectId: 'r1',
          targetSubjectId: 'auth',
          relationshipType: 'AUTHENTICATES_WITH',
          evidence: [repositoryEvidence({ limitationCodes: ['MIDDLEWARE_BINDING'] })],
        }),
      ],
    });

    const payload = buildSystemRoute(source, 'access', { role: 'BUILDER', now: NOW });
    const authenticatedOnly = payload.sections.find((s) => s.key === 'authenticated-only');

    expect(authenticatedOnly?.rows.map((row) => row.id)).toContain('r1');
  });

  it('shows an unresolved dependency version rather than the declared range', () => {
    const source = bundle({
      subjects: [
        subject({
          id: 'dep',
          subjectType: 'DEPENDENCY',
          humanName: 'legacy-card-sdk',
          detail: { declaredRange: '^2.1.0', direct: true },
        }),
      ],
    });

    const payload = buildSystemRoute(source, 'dependencies', { role: 'BUILDER', now: NOW });
    const unresolved = payload.sections.find((s) => s.key === 'unresolved');

    expect(unresolved?.rows[0]?.detail?.resolvedVersion).toBeNull();
    expect(unresolved?.rows[0]?.detail?.declaredRange).toBe('^2.1.0');
  });

  it('answers every one of the thirteen routes', async () => {
    const source = bundle({ subjects: [subject()] });
    const segments = [
      'overview',
      'architecture',
      'journeys',
      'routes',
      'services',
      'server-entry-points',
      'data-stores',
      'integrations',
      'access',
      'shared-components',
      'dependencies',
      'async-work',
      'evidence',
    ];

    for (const segment of segments) {
      const response = await routeSystem(
        { method: 'GET', segments: [segment], query: {}, actor: ACTOR },
        { queries: service(source) },
      );

      expect(response.status, segment).toBe(200);
    }
  });
});

describe('role projections', () => {
  const source = bundle({
    subjects: [
      subject({ id: 'r_public' }),
      subject({
        id: 'r_internal',
        canonicalKey: 'route:app:next:GET:/internal/debug',
        humanName: 'Internal debug route',
        technicalName: '/internal/debug',
      }),
    ],
  });

  it('sends an observer every subject, without its technical name', () => {
    const observerView = buildSystemRoute(source, 'routes', { role: 'OBSERVER', now: NOW });
    const serialized = JSON.stringify(observerView);

    expect(serialized).toContain('Internal debug route');
    expect(serialized).not.toContain('/internal/debug');
  });

  it('does not send source paths in an observer payload', () => {
    const observerView = buildSystemRoute(source, 'evidence', { role: 'OBSERVER', now: NOW });

    expect(JSON.stringify(observerView)).not.toContain('apps/web/src/app/checkout/page.tsx');
  });

  it('gives builders the source location', () => {
    const builderView = buildSystemRoute(source, 'evidence', { role: 'BUILDER', now: NOW });

    expect(JSON.stringify(builderView)).toContain('apps/web/src/app/checkout/page.tsx');
  });
});

describe('router', () => {
  const source = bundle({ subjects: [subject()] });

  it('treats a bare /system as the overview', async () => {
    const response = await routeSystem(
      { method: 'GET', segments: [], query: {}, actor: ACTOR },
      { queries: service(source) },
    );

    expect(response.status).toBe(200);
    expect((response.body as SystemOverviewResponse).context.projectId).toBe('prj_1');
  });

  it('answers an unknown route with a safe not-found', async () => {
    const response = await routeSystem(
      { method: 'GET', segments: ['not-a-route'], query: {}, actor: ACTOR },
      { queries: service(source) },
    );

    expect(response.status).toBe(404);
    expect(JSON.stringify(response.body)).not.toContain('prj_1');
  });

  it('refuses writes on a read-only workspace', async () => {
    const response = await routeSystem(
      { method: 'POST', segments: ['routes'], query: {}, actor: ACTOR },
      { queries: service(source) },
    );

    expect(response.status).toBe(404);
  });

  it('restricts the graph to a focused neighbourhood, at the requested depth', async () => {
    const focused = bundle({
      subjects: [
        subject({ id: 'a', subjectType: 'ROUTE' }),
        subject({ id: 'b', subjectType: 'API_ENDPOINT' }),
        subject({ id: 'c', subjectType: 'SERVICE' }),
        subject({ id: 'far', subjectType: 'DATA_STORE' }),
      ],
      relationships: [
        relationship({ id: 'r1', sourceSubjectId: 'a', targetSubjectId: 'b' }),
        relationship({ id: 'r2', sourceSubjectId: 'b', targetSubjectId: 'c' }),
      ],
    });

    const oneHop = await routeSystem(
      { method: 'GET', segments: ['architecture'], query: { focus: 'a' }, actor: ACTOR },
      { queries: service(focused) },
    );
    const twoHops = await routeSystem(
      { method: 'GET', segments: ['architecture'], query: { focus: 'a', depth: '2' }, actor: ACTOR },
      { queries: service(focused) },
    );

    const oneHopGraph = (oneHop.body as SystemRouteResponse).graph;
    const twoHopGraph = (twoHops.body as SystemRouteResponse).graph;

    expect(oneHopGraph?.nodes.map((node) => node.id).sort()).toEqual(['a', 'b']);
    expect(twoHopGraph?.nodes.map((node) => node.id).sort()).toEqual(['a', 'b', 'c']);

    // The payload says what it was restricted to, so the screen can state the
    // restriction rather than presenting a slice as the whole system.
    expect(oneHopGraph?.focusSubjectId).toBe('a');
    expect(oneHopGraph?.neighbourDepth).toBe(1);
    expect(twoHopGraph?.neighbourDepth).toBe(2);
  });

  it('falls back to one hop rather than honouring an unparseable depth', async () => {
    const response = await routeSystem(
      {
        method: 'GET',
        segments: ['architecture'],
        query: { focus: 'sub_route', depth: '99' },
        actor: ACTOR,
      },
      { queries: service(source) },
    );

    expect((response.body as SystemRouteResponse).graph?.neighbourDepth).toBe(1);
  });

  it('serves the experience model on its own path', async () => {
    const response = await routeSystem(
      { method: 'GET', segments: ['experience'], query: {}, actor: ACTOR },
      { queries: service(source) },
    );

    expect(response.status).toBe(200);
    const body = response.body as SystemExperienceResponse;
    expect(body.context).toBeDefined();
    expect(Array.isArray(body.screens)).toBe(true);
    // What it could not establish is stated, so an empty list is never read as
    // a system with nothing in it.
    expect(body.limitations.length).toBeGreaterThan(0);
  });

  it('does not answer a sub-path under the experience model', async () => {
    const response = await routeSystem(
      { method: 'GET', segments: ['experience', 'screens'], query: {}, actor: ACTOR },
      { queries: service(source) },
    );

    expect(response.status).toBe(404);
  });

  it('serves a trace from one subject', async () => {
    const response = await routeSystem(
      {
        method: 'GET',
        segments: ['trace'],
        query: { subject: 'sub_route', intent: 'TO_DATA' },
        actor: ACTOR,
      },
      { queries: service(source) },
    );

    expect(response.status).toBe(200);
    const body = response.body as { startSubjectId: string; intent: string; limitations: string[] };
    expect(body.startSubjectId).toBe('sub_route');
    expect(body.intent).toBe('TO_DATA');
    expect(Array.isArray(body.limitations)).toBe(true);
  });

  it('refuses a trace with no subject rather than tracing something arbitrary', async () => {
    const response = await routeSystem(
      { method: 'GET', segments: ['trace'], query: {}, actor: ACTOR },
      { queries: service(source) },
    );

    expect(response.status).toBe(404);
  });

  it('filters the graph to the requested lens', async () => {
    const response = await routeSystem(
      { method: 'GET', segments: ['architecture'], query: { lens: 'RUNTIME' }, actor: ACTOR },
      { queries: service(source) },
    );

    const graph = (response.body as SystemRouteResponse).graph;
    expect(graph?.lens).toBe('RUNTIME');
    // An import is structure, not behaviour, and the runtime lens does not
    // draw it however convenient the extra line would be.
    expect(graph?.edges.some((edge) => edge.relationshipType === 'IMPORTS')).toBe(false);
  });

  it('passes an overlay through to the graph', async () => {
    const response = await routeSystem(
      { method: 'GET', segments: ['architecture'], query: { overlay: 'SECURITY' }, actor: ACTOR },
      { queries: service(source) },
    );

    expect((response.body as SystemRouteResponse).graph?.overlay).toBe('SECURITY');
  });
});

describe('read model caching', () => {
  it('serves a stored projection built by the current logic version', async () => {
    const readModels = createInMemorySystemReadStore();
    let reads = 0;

    const gateway: SystemModelGateway = {
      async loadBundle() {
        reads += 1;
        return bundle({ subjects: [subject()] });
      },
    };

    const queries = new SystemQueryService({ gateway, readModels, now: () => NOW });
    const context = {
      tenantId: 'ten_1',
      projectId: 'prj_1',
      userId: 'usr_1',
      role: 'BUILDER' as const,
      correlationId: 'c1',
    };

    await queries.route(context, 'routes');
    await queries.route(context, 'routes');

    expect(reads).toBe(1);
  });

  it('ignores a projection built by older logic', async () => {
    const readModels = createInMemorySystemReadStore();
    await readModels.save({
      tenantId: 'ten_1',
      projectId: 'prj_1',
      role: 'BUILDER',
      routeKey: 'routes',
      projectionVersion: 'system-0.0.1',
      projectedAt: '2026-01-01T00:00:00.000Z',
      payload: { stale: true },
    });

    const queries = new SystemQueryService({
      gateway: gatewayFor(bundle()),
      readModels,
      now: () => NOW,
    });

    const payload = await queries.route(
      { tenantId: 'ten_1', projectId: 'prj_1', userId: 'usr_1', role: 'BUILDER', correlationId: 'c1' },
      'routes',
    );

    expect(payload).not.toHaveProperty('stale');
    expect(payload.route).toBe('routes');
  });
});

describe('determinism', () => {
  it('produces the same payload when run twice on the same model', () => {
    const source = bundle({ subjects: [subject()], relationships: [relationship()] });

    const first = buildSystemRoute(source, 'architecture', { role: 'BUILDER', now: NOW });
    const second = buildSystemRoute(source, 'architecture', { role: 'BUILDER', now: NOW });

    expect(JSON.stringify(first)).toBe(JSON.stringify(second));
  });
});
