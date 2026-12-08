/**
 * Every eligible route's reconstruction outcome is a stored fact.
 *
 * Before this, a route whose extraction failed or was deferred left no row,
 * and the interface inferred the reason from a 404. These tests hold the three
 * layers to one answer: the pass records an outcome for every route it decides
 * about, the store keeps it (upserting, so a continuation pass cannot erase an
 * earlier one), and the API answers 200 with that outcome for any route that
 * exists — keeping 404 for a route that does not.
 */
import { describe, expect, test } from 'vitest';

import { extractStaticPageModel as realExtract } from '../../packages/analysis/src/builder-only/page-model';
import { extractPageModelsForSnapshot } from '../../packages/analysis/src/builder-only/page-model/extract-page-models';
import { routeBuilderOnly } from '../../packages/application/src/builder-only/builder-only-router';
import { BuilderOnlyQueryService } from '../../packages/application/src/builder-only/builder-only-query-service';
import {
  createInMemoryPageModelStore,
  createInMemoryPageReconstructionStore,
} from '../../packages/persistence/src/builder-only/page-model-store';
import { createInMemoryDataFlowStore } from '../../packages/persistence/src/builder-only/data-flow-store';
import { classifyPageModel } from '../../packages/domain/src/application-knowledge';
import type { PageReconstructionResult, StaticPageModel } from '../../packages/contracts/src';
import type { CanonicalSystemSubject, SystemReadContext } from '../../packages/domain/src/system-model';
import { dashboardRepository, PAGE_FILE } from './page-model/fixture-repository';
import { bundle, repositoryEvidence, subject } from '../system-model/fixtures';

function routeSubject(id: string, path: string, routeKind = 'PAGE'): CanonicalSystemSubject {
  return subject({
    id,
    subjectType: 'ROUTE',
    canonicalKey: `route:app:next:GET:/${id}`,
    humanName: id,
    technicalName: `/${id}`,
    detail: { routeKind },
    evidence: [repositoryEvidence({ id: `ev_${id}`, path })],
  });
}

const BASE = {
  tenantId: 'ten_1',
  projectId: 'prj_1',
  snapshotId: 'snp_1',
  commitSha: 'abc1234',
  now: () => new Date('2026-09-19T10:00:00.000Z'),
};

const CONTEXT: SystemReadContext = {
  tenantId: 'ten_1',
  projectId: 'prj_1',
  userId: 'usr_1',
  role: 'BUILDER',
  snapshotId: 'snp_1',
  correlationId: 'cor_1',
};

describe('the extraction pass records an outcome per eligible route', () => {
  const subjects = [
    routeSubject('dashboard', PAGE_FILE),
    routeSubject('ghost', 'app/ghost/page.tsx'),
    routeSubject('broken', 'app/(marketing)/dashboard/page.tsx'),
    routeSubject('shell', 'app/layout.tsx', 'LAYOUT'),
  ];

  const result = extractPageModelsForSnapshot({
    ...BASE,
    subjects,
    files: dashboardRepository(),
    extract: (request) => {
      if (request.routeSubjectId === 'broken') throw new Error('secret/path/in/customer/code.tsx');
      return realExtract(request);
    },
  });

  const byRoute = new Map(result.reconstructions.map((record) => [record.routeSubjectId, record]));

  test('one record for each eligible route and none for a layout', () => {
    expect([...byRoute.keys()].sort()).toEqual(['broken', 'dashboard', 'ghost']);
  });

  test('a built page carries its classified status', () => {
    const record = byRoute.get('dashboard')!;
    expect(['RECONSTRUCTED', 'PARTIAL']).toContain(record.status);
    expect(record.attempted).toBe(true);
    expect(record.extractorVersion).toBe('2.0.0');
  });

  test('a missing page file and a failed extraction are unavailable, each with its own reason', () => {
    expect(byRoute.get('ghost')).toMatchObject({ status: 'UNAVAILABLE', reason: 'PAGE_FILE_MISSING' });
    expect(byRoute.get('broken')).toMatchObject({
      status: 'UNAVAILABLE',
      reason: 'EXTRACTION_FAILED',
      retryable: false,
    });
  });

  test('never stores the exception message', () => {
    expect(JSON.stringify(result.reconstructions)).not.toContain('secret/path');
  });

  test('a route deferred by the budget is recorded as retryable, not lost', () => {
    const deferred = extractPageModelsForSnapshot({
      ...BASE,
      subjects: ['a', 'b', 'c'].map((id) => routeSubject(id, PAGE_FILE)),
      files: dashboardRepository(),
      routeBudget: 2,
    });

    const pending = deferred.reconstructions.filter((record) => record.deferred);
    expect(pending).toHaveLength(1);
    expect(pending[0]).toMatchObject({
      status: 'UNAVAILABLE',
      reason: 'EXTRACTION_DEFERRED',
      attempted: false,
      retryable: true,
    });
  });
});

describe('classifying a built page', () => {
  const base = (overrides: Partial<StaticPageModel>): StaticPageModel => ({
    version: '1.0.0',
    routeSubjectId: 'r',
    snapshotId: 's',
    derivation: 'PROVEN',
    roots: [
      {
        id: 'n1',
        kind: 'PAGE',
        styles: [],
        actionIds: [],
        stateIds: [],
        children: [],
        derivation: 'PROVEN',
        evidence: [],
        limitationCodes: [],
      },
    ],
    states: [],
    limitations: [],
    ...overrides,
  });

  test('variant limitations every page carries do not make a page partial', () => {
    expect(
      classifyPageModel(
        base({ limitations: ['RESPONSIVE_VARIANTS_NOT_ESTABLISHED', 'THEME_VARIANTS_NOT_ESTABLISHED'] }),
      ),
    ).toEqual({ status: 'RECONSTRUCTED', reason: 'COMPLETE' });
  });

  test('an unresolved component and an unparsed page file are partial with their own reason', () => {
    expect(classifyPageModel(base({ limitations: ['COMPONENT_NOT_RESOLVED'] })).reason).toBe(
      'COMPONENT_UNRESOLVED',
    );
    expect(classifyPageModel(base({ limitations: ['PAGE_FILE_DID_NOT_PARSE'] }))).toEqual({
      status: 'PARTIAL',
      reason: 'PARSE_FAILED',
    });
  });

  test('a page with nothing drawable is unavailable', () => {
    expect(classifyPageModel(base({ roots: [] }))).toEqual({
      status: 'UNAVAILABLE',
      reason: 'NO_VISUAL_OUTPUT',
    });
  });
});

describe('the reconstruction store', () => {
  test('upserts by route, so a continuation pass settles deferred routes without erasing the rest', async () => {
    const store = createInMemoryPageReconstructionStore();
    const first = extractPageModelsForSnapshot({
      ...BASE,
      subjects: ['a', 'b'].map((id) => routeSubject(id, PAGE_FILE)),
      files: dashboardRepository(),
      routeBudget: 1,
    });
    await store.savePageReconstructions(first.reconstructions);

    const second = extractPageModelsForSnapshot({
      ...BASE,
      subjects: ['a', 'b'].map((id) => routeSubject(id, PAGE_FILE)),
      files: dashboardRepository(),
      alreadyExtractedRouteIds: ['a'],
    });
    await store.savePageReconstructions(second.reconstructions);

    const records = await store.listPageReconstructions(BASE);
    expect(records.map((record) => record.routeSubjectId)).toEqual(['a', 'b']);
    expect(records.every((record) => !record.deferred)).toBe(true);
  });
});

describe('the page-reconstruction endpoint', () => {
  async function serviceFor(subjects: CanonicalSystemSubject[]) {
    const extraction = extractPageModelsForSnapshot({
      ...BASE,
      subjects,
      files: dashboardRepository(),
      extract: (request) => {
        if (request.routeSubjectId === 'broken') throw new Error('boom');
        return realExtract(request);
      },
    });
    const pages = createInMemoryPageModelStore();
    const reconstructions = createInMemoryPageReconstructionStore();
    await pages.savePageModels(extraction.models);
    await reconstructions.savePageReconstructions(extraction.reconstructions);

    return new BuilderOnlyQueryService({
      gateway: { loadBundle: async () => bundle({ subjects }) },
      pages,
      reconstructions,
      dataFlows: createInMemoryDataFlowStore(),
    });
  }

  const subjects = [
    routeSubject('dashboard', PAGE_FILE),
    routeSubject('broken', PAGE_FILE),
    routeSubject('shell', 'app/layout.tsx', 'LAYOUT'),
  ];

  async function get(id: string) {
    return routeBuilderOnly(
      { method: 'GET', segments: ['page-reconstruction', id], query: {}, actor: CONTEXT },
      { queries: await serviceFor(subjects) },
    );
  }

  test('serves the page with its outcome', async () => {
    const response = await get('dashboard');
    expect(response.status).toBe(200);
    const body = response.body as PageReconstructionResult;
    expect(body.page?.model.routeSubjectId).toBe('dashboard');
    expect(body.legacyExtractor).toBe(false);
  });

  test('answers 200 with the stored reason for a route that failed', async () => {
    const response = await get('broken');
    expect(response.status).toBe(200);
    expect(response.body).toMatchObject({
      status: 'UNAVAILABLE',
      reason: 'EXTRACTION_FAILED',
      page: null,
    });
  });

  test('says a layout is not a standalone page rather than 404', async () => {
    const response = await get('shell');
    expect(response.status).toBe(200);
    expect(response.body).toMatchObject({ status: 'UNAVAILABLE', reason: 'NOT_RENDERABLE_ROUTE' });
  });

  test('keeps 404 for a route the analysed model does not contain', async () => {
    expect((await get('nowhere')).status).toBe(404);
  });
});
