/**
 * Serving traced flows: the route, the request validation and the coverage.
 *
 * Two failures this guards against, both of which are invisible from inside a
 * component. A filter the server quietly ignores produces a screen showing
 * more rows than the reader asked for with the chip still lit — so every
 * parameter is either honoured or rejected, never dropped. And a catalogue
 * that reports coverage as available while serving nothing, or as unavailable
 * while serving flows, teaches a reader to ignore coverage — which is the one
 * signal the whole product's honesty rests on.
 */
import { describe, expect, test } from 'vitest';

import { BuilderOnlyQueryService } from '../../../packages/application/src/builder-only/builder-only-query-service';
import { routeBuilderOnly } from '../../../packages/application/src/builder-only/builder-only-router';
import { createInMemoryDataFlowStore } from '../../../packages/persistence/src/builder-only/data-flow-store';
import { createInMemoryPageModelStore } from '../../../packages/persistence/src/builder-only/page-model-store';
import type {
  DataFlowCatalogueResponse,
  DataFlowTraceResponse,
  DataFlowView,
} from '../../../packages/contracts/src';
import type { SystemReadContext } from '../../../packages/domain/src/system-model';
import { bundle } from '../../system-model/fixtures';
import { buildDataFlowCorpus, COMMIT_SHA, SNAPSHOT_ID } from './corpus';

const corpus = buildDataFlowCorpus();

const CONTEXT = (role: SystemReadContext['role'] = 'BUILDER') => ({
  tenantId: 'ten_1',
  projectId: 'prj_1',
  userId: 'usr_1',
  role,
  snapshotId: SNAPSHOT_ID,
  correlationId: 'cor_1',
});

function service(options: { flows?: boolean } = {}): BuilderOnlyQueryService {
  const dataFlows = createInMemoryDataFlowStore();
  const pages = createInMemoryPageModelStore();
  void pages.savePageModels(corpus.pages.models);
  if (options.flows !== false) void dataFlows.saveDataFlows(corpus.extraction.flows);

  return new BuilderOnlyQueryService({
    gateway: {
      loadBundle: async () =>
        bundle({
          snapshot: { snapshotId: SNAPSHOT_ID, commitSha: COMMIT_SHA, branch: 'main' },
          latestSnapshot: { snapshotId: SNAPSHOT_ID, commitSha: COMMIT_SHA, branch: 'main' },
          subjects: corpus.subjects,
          relationships: corpus.relationships,
        }),
    },
    pages,
    dataFlows,
  });
}

async function get(
  segments: readonly string[],
  query: Readonly<Record<string, string>> = {},
  options: { role?: SystemReadContext['role']; flows?: boolean } = {},
) {
  return routeBuilderOnly(
    { method: 'GET', segments, query, actor: CONTEXT(options.role) },
    { queries: service({ flows: options.flows }) },
  );
}

describe('the catalogue route', () => {
  test('serves the overview, the rows and the facets together', async () => {
    const response = await get(['data-flow']);
    const body = response.body as DataFlowCatalogueResponse;

    expect(response.status).toBe(200);
    expect(body.snapshotId).toBe(SNAPSHOT_ID);
    expect(body.rows.length).toBeGreaterThan(0);
    expect(body.facets.operations.length).toBeGreaterThan(0);
    expect(body.overview.writes.state).toBe('KNOWN');
  });

  test('reports coverage as available only when flows were traced', async () => {
    const withFlows = (await get(['data-flow'])).body as DataFlowCatalogueResponse;
    expect(withFlows.coverage[0]?.state).toBe('AVAILABLE');

    const without = (await get(['data-flow'], {}, { flows: false }))
      .body as DataFlowCatalogueResponse;

    expect(without.coverage[0]?.state).toBe('UNAVAILABLE');
    // Unavailable counts arrive as null, never as zero. A zero is a claim
    // about the application that nothing supports.
    expect(without.overview.writes.value).toBeNull();
    expect(without.overview.inputs.value).toBeNull();
  });

  test('honours a filter rather than ignoring it', async () => {
    const all = (await get(['data-flow'])).body as DataFlowCatalogueResponse;
    const filtered = (await get(['data-flow'], { state: 'COMPLETE' }))
      .body as DataFlowCatalogueResponse;

    expect(filtered.total).toBeLessThan(all.total);
    expect(filtered.rows.every((row) => row.completeness === 'COMPLETE')).toBe(true);
  });

  test('rejects a filter value the contract does not define', async () => {
    for (const [key, value] of [
      ['state', 'ALMOST'],
      ['operation', 'TELEPORTS'],
      ['start', 'SOMEWHERE'],
      ['terminal', 'NOWHERE'],
      ['sort', 'VIBES'],
    ] as const) {
      const response = await get(['data-flow'], { [key]: value });

      // Rejected, not silently dropped. A dropped filter widens the result set
      // while the interface still shows it as applied.
      expect(response.status).toBe(400);
      expect(JSON.stringify(response.body)).toContain(key);
    }
  });

  test('rejects a malformed number rather than correcting it', async () => {
    expect((await get(['data-flow'], { limit: '12abc' })).status).toBe(400);
    expect((await get(['data-flow'], { offset: '-1' })).status).toBe(400);
  });

  test('accepts one sort value and refuses two', async () => {
    expect((await get(['data-flow'], { sort: 'STEPS' })).status).toBe(200);
    expect((await get(['data-flow'], { sort: 'STEPS,NAME' })).status).toBe(400);
  });

  test('bounds the window and reports the total it came from', async () => {
    const body = (await get(['data-flow'], { limit: '2' })).body as DataFlowCatalogueResponse;

    expect(body.rows.length).toBeLessThanOrEqual(2);
    expect(body.total).toBeGreaterThan(body.rows.length);
    expect(body.limit).toBe(2);
  });
});

describe('the flow route', () => {
  test('serves one flow with its excerpts', async () => {
    const flowId = corpus.extraction.flows[0]?.flowId as string;
    const response = await get(['data-flow', flowId]);
    const body = response.body as DataFlowView;

    expect(response.status).toBe(200);
    expect(body.flow.flowId).toBe(flowId);
    expect(body.excerpts.length).toBeGreaterThan(0);
  });

  test('answers 404 for a flow this snapshot does not hold, not an empty flow', async () => {
    const response = await get(['data-flow', 'dff_nosuchflow']);

    // An empty flow renders as an input that goes nowhere, which is a claim
    // about the application rather than an admission that Procli has no trace.
    expect(response.status).toBe(404);
  });

  test('gives a reader who may not see source no excerpts', async () => {
    const flowId = corpus.extraction.flows[0]?.flowId as string;
    const response = await get(['data-flow', flowId], {}, { role: 'OBSERVER' });

    expect((response.body as DataFlowView).excerpts).toEqual([]);
  });
});

describe('the trace route', () => {
  test('answers "where does this data go" from a canonical subject', async () => {
    const flow = corpus.extraction.flows.find((record) => record.flow.startKind === 'FORM');
    const response = await get(['data-flow-trace', flow?.startSubjectId ?? ''], {
      direction: 'DOWNSTREAM',
    });
    const body = response.body as DataFlowTraceResponse;

    expect(response.status).toBe(200);
    expect(body.rows.map((row) => row.flowId)).toContain(flow?.flowId);
  });

  test('answers with a limitation rather than a 404 when nothing traces a subject', async () => {
    const response = await get(['data-flow-trace', 'sub_nothing_traces_this']);
    const body = response.body as DataFlowTraceResponse;

    // "This does not exist" and "no traced flow names this" are different
    // answers, and only the second is a fact about the analysis.
    expect(response.status).toBe(200);
    expect(body.rows).toEqual([]);
    expect(body.limitationCodes).toContain('NO_TRACED_FLOW_NAMES_THIS_SUBJECT');
  });

  test('rejects a direction the contract does not define', async () => {
    expect((await get(['data-flow-trace', 'sub_1'], { direction: 'SIDEWAYS' })).status).toBe(400);
  });

  test('requires a subject rather than answering with some default', async () => {
    expect((await get(['data-flow-trace'])).status).toBe(404);
  });
});

describe('the route surface', () => {
  test('refuses every write, as the rest of Builder Only does', async () => {
    for (const method of ['POST', 'PUT', 'PATCH', 'DELETE']) {
      const response = await routeBuilderOnly(
        { method, segments: ['data-flow'], query: {}, actor: CONTEXT() },
        { queries: service() },
      );

      // 404 rather than 405: a 405 advertises that the path takes other verbs
      // somewhere, and there is nothing here for a write to reach.
      expect(response.status).toBe(404);
    }
  });

  test('refuses a path with more segments than it defines', async () => {
    expect((await get(['data-flow', 'a', 'b'])).status).toBe(404);
  });

  test('answers from the snapshot the request names, not the latest', async () => {
    const body = (await get(['data-flow'], { snapshot: SNAPSHOT_ID }))
      .body as DataFlowCatalogueResponse;

    expect(body.snapshotId).toBe(SNAPSHOT_ID);
    expect(body.commitSha).toBe(COMMIT_SHA);
  });
});
