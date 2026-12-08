/**
 * Where a reconstructed page is kept.
 *
 * Page models are derived during the workspace run, while repository source is
 * still in memory, and this is what survives the run. Two things about that
 * shape matter enough to pin here.
 *
 * The first is what is stored: the derived model and bounded redacted
 * excerpts, never repository source. Procli reads source at an authorized
 * commit and does not keep it; a store that quietly accumulated whole files
 * would turn an analysis product into a code host.
 *
 * The second is `listExtractedRouteIds`. A repository can have thousands of
 * routes, and the catalogue needs to mark which ones have a page without
 * loading any of them. Without a listing that returns ids alone, the honest
 * catalogue is the one that loads everything, and that is the catalogue that
 * falls over.
 */
import { describe, expect, test } from 'vitest';

import { createInMemoryPageModelStore } from '../../packages/persistence/src/builder-only/page-model-store';
import type { StoredPageModel } from '../../packages/domain/src/application-knowledge/page';
import { MAX_PAGE_EXCERPT_CHARS } from '../../packages/domain/src/application-knowledge/page';
import type { StaticPageModel } from '../../packages/contracts/src';

function model(routeSubjectId: string, overrides: Partial<StoredPageModel> = {}): StoredPageModel {
  const page: StaticPageModel = {
    version: '1.0.0',
    routeSubjectId,
    snapshotId: 'snp_1',
    derivation: 'PROVEN',
    roots: [],
    states: [],
    limitations: [],
  };

  return {
    tenantId: 'ten_1',
    projectId: 'prj_1',
    snapshotId: 'snp_1',
    routeSubjectId,
    model: page,
    excerpts: [],
    extractorId: 'builder-only.page-model',
    extractorVersion: '1.0.0',
    extractedAt: '2026-09-19T10:00:00.000Z',
    ...overrides,
  };
}

describe('the page-model store', () => {
  test('stores and returns a page model for one route', async () => {
    const store = createInMemoryPageModelStore();
    await store.savePageModels([model('route:home')]);

    const loaded = await store.loadPageModel({
      tenantId: 'ten_1',
      projectId: 'prj_1',
      snapshotId: 'snp_1',
      routeSubjectId: 'route:home',
    });

    expect(loaded?.model.routeSubjectId).toBe('route:home');
    expect(loaded?.extractorVersion).toBe('1.0.0');
  });

  test('returns null for a route that was never extracted, rather than an empty page', async () => {
    const store = createInMemoryPageModelStore();
    await store.savePageModels([model('route:home')]);

    const loaded = await store.loadPageModel({
      tenantId: 'ten_1',
      projectId: 'prj_1',
      snapshotId: 'snp_1',
      routeSubjectId: 'route:settings',
    });

    // Null, not an empty StaticPageModel. An empty model renders as a page
    // with nothing on it, which is a claim about the application; null lets
    // the caller say "not extracted" instead.
    expect(loaded).toBeNull();
  });

  test('lists extracted route ids without loading any model', async () => {
    const store = createInMemoryPageModelStore();
    await store.savePageModels([model('route:b'), model('route:a')]);

    const ids = await store.listExtractedRouteIds({ tenantId: 'ten_1', projectId: 'prj_1', snapshotId: 'snp_1' });

    // Sorted, so a catalogue comparing two snapshots does not see reordering
    // as change.
    expect(ids).toEqual(['route:a', 'route:b']);
  });

  test('replaces the models for a snapshot rather than accumulating them', async () => {
    const store = createInMemoryPageModelStore();
    await store.savePageModels([model('route:a'), model('route:b')]);
    await store.savePageModels([model('route:a')]);

    expect(await store.listExtractedRouteIds({ tenantId: 'ten_1', projectId: 'prj_1', snapshotId: 'snp_1' })).toEqual([
      'route:a',
    ]);
  });

  test('an empty save leaves a snapshot alone instead of erasing it', async () => {
    const store = createInMemoryPageModelStore();
    await store.savePageModels([model('route:a')]);
    await store.savePageModels([]);

    // A run that extracted nothing must not delete what an earlier run proved.
    expect(await store.listExtractedRouteIds({ tenantId: 'ten_1', projectId: 'prj_1', snapshotId: 'snp_1' })).toEqual([
      'route:a',
    ]);
  });

  test('keeps snapshots separate, so rebuilding one does not rewrite another', async () => {
    const store = createInMemoryPageModelStore();
    await store.savePageModels([model('route:a')]);
    await store.savePageModels([
      model('route:z', { snapshotId: 'snp_2', model: { ...model('route:z').model, snapshotId: 'snp_2' } }),
    ]);

    expect(await store.listExtractedRouteIds({ tenantId: 'ten_1', projectId: 'prj_1', snapshotId: 'snp_1' })).toEqual([
      'route:a',
    ]);
    expect(await store.listExtractedRouteIds({ tenantId: 'ten_1', projectId: 'prj_1', snapshotId: 'snp_2' })).toEqual([
      'route:z',
    ]);
  });

  test('copies on the way in and out, so a later mutation cannot rewrite history', async () => {
    const store = createInMemoryPageModelStore();
    const saved = model('route:home');
    await store.savePageModels([saved]);

    const first = await store.loadPageModel({
      tenantId: 'ten_1',
      projectId: 'prj_1',
      snapshotId: 'snp_1',
      routeSubjectId: 'route:home',
    });
    (first as { extractorVersion: string }).extractorVersion = 'tampered';

    const second = await store.loadPageModel({
      tenantId: 'ten_1',
      projectId: 'prj_1',
      snapshotId: 'snp_1',
      routeSubjectId: 'route:home',
    });
    expect(second?.extractorVersion).toBe('1.0.0');
  });

  test('carries a source excerpt with its range and its limitations', async () => {
    const store = createInMemoryPageModelStore();
    await store.savePageModels([
      model('route:home', {
        excerpts: [
          {
            evidenceId: 'ev_1',
            path: 'app/page.tsx',
            startLine: 12,
            endLine: 18,
            excerptStartLine: 7,
            text: 'export default function Page() {}',
            language: 'typescript',
            limitationCodes: ['EXCERPT_TRUNCATED'],
          },
        ],
      }),
    ]);

    const loaded = await store.loadPageModel({
      tenantId: 'ten_1',
      projectId: 'prj_1',
      snapshotId: 'snp_1',
      routeSubjectId: 'route:home',
    });

    expect(loaded?.excerpts[0]?.evidenceId).toBe('ev_1');
    // The excerpt starts above the range it explains, so a reader sees the
    // lines around the evidence rather than the evidence alone.
    expect(loaded?.excerpts[0]?.excerptStartLine).toBe(7);
    expect(loaded?.excerpts[0]?.limitationCodes).toContain('EXCERPT_TRUNCATED');
  });

  test('an excerpt withheld for key material is stored as withheld, not as empty', async () => {
    const store = createInMemoryPageModelStore();
    await store.savePageModels([
      model('route:home', {
        excerpts: [
          {
            evidenceId: 'ev_2',
            path: 'app/secret.ts',
            startLine: 1,
            endLine: 4,
            excerptStartLine: 1,
            limitationCodes: ['EXCERPT_WITHHELD_KEY_MATERIAL'],
          },
        ],
      }),
    ]);

    const loaded = await store.loadPageModel({
      tenantId: 'ten_1',
      projectId: 'prj_1',
      snapshotId: 'snp_1',
      routeSubjectId: 'route:home',
    });

    expect(loaded?.excerpts[0]?.text).toBeUndefined();
    expect(loaded?.excerpts[0]?.limitationCodes).toContain('EXCERPT_WITHHELD_KEY_MATERIAL');
  });

  test('bounds an excerpt, so the store cannot grow into a copy of the repository', () => {
    // The cap is the store's contract with the rest of the platform: source is
    // read at an authorized commit and not kept. A bounded excerpt is evidence;
    // an unbounded one is a file.
    expect(MAX_PAGE_EXCERPT_CHARS).toBeLessThanOrEqual(4000);
    expect(MAX_PAGE_EXCERPT_CHARS).toBeGreaterThan(0);
  });
});
