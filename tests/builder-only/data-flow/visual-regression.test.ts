/**
 * Serialised renderings of the Data Flow destination.
 *
 * Not a substitute for the assertions in the other files — a snapshot-only
 * suite proves that output did not change, not that it was ever right — so
 * every case asserts something load-bearing as well. What the serialised file
 * adds is the thing assertions are bad at: a diff a reviewer can read when a
 * change to one node, lane or mapping row quietly alters every flow on the
 * page.
 *
 * The six cases are the six shapes a reader actually meets: the page with
 * nothing open, a complete input-to-output trace, one with a rejection branch,
 * the field mapping, one step's evidence, and the page for a commit nothing
 * traced.
 */
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeAll, describe, expect, test, vi } from 'vitest';

import { BuilderOnlyQueryService } from '../../../packages/application/src/builder-only/builder-only-query-service';
import { createInMemoryDataFlowStore } from '../../../packages/persistence/src/builder-only/data-flow-store';
import { createInMemoryPageModelStore } from '../../../packages/persistence/src/builder-only/page-model-store';
import { bundle } from '../../system-model/fixtures';
import { buildDataFlowCorpus, COMMIT_SHA, SNAPSHOT_ID } from './corpus';

const apiGet = vi.fn();

vi.mock('../../../apps/web/src/server/api-client', () => ({
  apiGet: (...args: unknown[]) => apiGet(...args),
  apiSend: vi.fn(),
  fixturesEnabled: () => false,
}));

const { DataFlowScreen } = await import(
  '../../../apps/web/src/features/builder-only/data-flow/DataFlowScreen'
);

const corpus = buildDataFlowCorpus();

const CONTEXT = {
  tenantId: 'ten_1',
  projectId: 'prj_1',
  userId: 'usr_1',
  role: 'BUILDER' as const,
  snapshotId: SNAPSHOT_ID,
  correlationId: 'cor_1',
};

/** The flow a reader most often opens: a form all the way to a database write. */
const FORM_FLOW = corpus.extraction.flows.find((record) => record.flow.startKind === 'FORM')!;
/** The step whose inspector shows a write, chosen by what it does, not by position. */
const WRITE_STEP = FORM_FLOW.flow.steps.find((step) => step.operation === 'DATABASE_CREATE')!;

function queries(options: { flows?: boolean } = {}): BuilderOnlyQueryService {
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

function serve(options: { flows?: boolean } = {}): void {
  const service = queries(options);

  apiGet.mockImplementation(async (path: string) => {
    const [route] = String(path).split('?');

    if (route?.endsWith('/data-flow')) {
      return { status: 'OK', data: await service.dataFlowCatalogue(CONTEXT, {}) };
    }
    if (route?.includes('/data-flow-trace/')) {
      return { status: 'OK', data: await service.dataFlowTrace(CONTEXT, 'sub_x', 'DOWNSTREAM') };
    }
    if (route?.includes('/data-flow/')) {
      const flowId = decodeURIComponent(route.split('/data-flow/')[1] ?? '');
      const view = await service.dataFlow(CONTEXT, flowId);
      return view
        ? { status: 'OK', data: view }
        : { status: 'UNAVAILABLE', code: 'RESOURCE_NOT_FOUND', message: 'No such flow.' };
    }
    return { status: 'OK', data: {} };
  });
}

beforeAll(() => {
  serve();
});

/** One element per line, so a diff points at the element that changed. */
function readable(html: string): string {
  return `${html.replace(/></g, '>\n<')}\n`;
}

async function render(
  query: Record<string, string | string[] | undefined>,
): Promise<string> {
  return renderToStaticMarkup(
    await DataFlowScreen({ projectId: 'prj_1', snapshot: SNAPSHOT_ID, query }),
  );
}

const CASES = [
  {
    name: 'overview-and-catalogue',
    query: {} as Record<string, string | string[] | undefined>,
    assert: (html: string) => {
      expect(html).toContain('pc-flow-figures');
      expect(html).toContain('pc-flow-table');
    },
  },
  {
    name: 'flow-explorer',
    query: { flow: FORM_FLOW.flowId },
    assert: (html: string) => {
      expect(html).toContain('pc-flow-diagram');
      expect(html).toContain('The same flow, step by step');
    },
  },
  {
    name: 'flow-branches',
    query: { flow: FORM_FLOW.flowId, view: 'list' },
    assert: (html: string) => {
      // The rejection path, in the words rather than the picture: a guard with
      // a true arm that ends and a false arm that carries on. Both arms have
      // to be readable without the diagram.
      expect(html).toContain('If the check passes');
      expect(html).toContain('Otherwise');
      expect(html).toContain('The source checks this before going further');
    },
  },
  {
    name: 'field-mapping',
    query: { flow: FORM_FLOW.flowId },
    assert: (html: string) => {
      expect(html).toContain('pc-flow-mapping');
      expect(html).toContain('customer_email');
    },
  },
  {
    name: 'step-inspector',
    query: { flow: FORM_FLOW.flowId, step: WRITE_STEP.id },
    assert: (html: string) => {
      expect(html).toContain('pc-flow-step');
      expect(html).toContain('Why Source Bearings believes it');
    },
  },
] as const;

describe('visual regression fixtures', () => {
  test.each(CASES.map((testCase) => [testCase.name, testCase] as const))(
    '%s renders the same markup it did before',
    async (name, testCase) => {
      const html = await render(testCase.query);
      testCase.assert(html);
      await expect(readable(html)).toMatchFileSnapshot(`./visual/${name}.html`);
    },
  );

  test('the unavailable page renders the same markup it did before', async () => {
    serve({ flows: false });
    const html = await render({});

    expect(html).toContain('A catalogue is not shown, rather than shown empty');
    await expect(readable(html)).toMatchFileSnapshot('./visual/unavailable.html');

    serve();
  });

  test('the same query rendered twice produces identical markup', async () => {
    // Determinism at the boundary a reader actually sees. The analysis is
    // asserted deterministic elsewhere; this catches a component that sorts by
    // something unstable on its way out.
    for (const testCase of CASES) {
      expect(await render(testCase.query)).toEqual(await render(testCase.query));
    }
  });
});
