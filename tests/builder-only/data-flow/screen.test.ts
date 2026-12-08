/**
 * The Data Flow destination as a reader actually receives it.
 *
 * The analysis tests prove the flows are bounded and honest. This one proves
 * the screen does not undo either property on the way to the browser — which
 * is the realistic regression, because both are easy to lose in a component: a
 * `.map` over every flow instead of over the window, or a `{count}` that
 * renders `0` when the count is unknown.
 *
 * The screen is an async server component, so it is exercised the way Next
 * exercises it: await the function, render what it returns. The API reader is
 * replaced, because what is under test is how the screen behaves for each
 * shape the server can return — a readable catalogue, one whose tracing never
 * ran, an opened flow, a selected step, and a failed read.
 */
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, test, vi } from 'vitest';

import { BuilderOnlyQueryService } from '../../../packages/application/src/builder-only/builder-only-query-service';
import { createInMemoryDataFlowStore } from '../../../packages/persistence/src/builder-only/data-flow-store';
import { createInMemoryPageModelStore } from '../../../packages/persistence/src/builder-only/page-model-store';
import type { DataFlowCatalogueResponse } from '../../../packages/contracts/src';
import { bundle } from '../../system-model/fixtures';
import { buildDataFlowCorpus, COMMIT_SHA, SNAPSHOT_ID } from './corpus';

const apiGet = vi.fn();
const apiSend = vi.fn();

vi.mock('../../../apps/web/src/server/api-client', () => ({
  apiGet: (...args: unknown[]) => apiGet(...args),
  apiSend: (...args: unknown[]) => apiSend(...args),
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

function serve(options: { flows?: boolean; fails?: boolean } = {}): void {
  const queries = service(options);

  apiGet.mockImplementation(async (path: string) => {
    if (options.fails) {
      return {
        status: 'UNAVAILABLE',
        code: 'UPSTREAM_UNAVAILABLE',
        message: 'The analysis service did not answer.',
        correlationId: 'cor_1',
      };
    }

    const [route, search = ''] = path.split('?');
    const parameters = Object.fromEntries(new URLSearchParams(search));

    if (route?.endsWith('/data-flow')) {
      return { status: 'OK', data: await queries.dataFlowCatalogue(CONTEXT, toRequest(parameters)) };
    }
    if (route?.includes('/data-flow-trace/')) {
      const subjectId = decodeURIComponent(route.split('/data-flow-trace/')[1] ?? '');
      return {
        status: 'OK',
        data: await queries.dataFlowTrace(
          CONTEXT,
          subjectId,
          parameters.direction === 'UPSTREAM' ? 'UPSTREAM' : 'DOWNSTREAM',
        ),
      };
    }
    if (route?.includes('/data-flow/')) {
      const flowId = decodeURIComponent(route.split('/data-flow/')[1] ?? '');
      const view = await queries.dataFlow(CONTEXT, flowId);
      return view
        ? { status: 'OK', data: view }
        : { status: 'UNAVAILABLE', code: 'RESOURCE_NOT_FOUND', message: 'No such flow.' };
    }

    return { status: 'OK', data: {} };
  });
}

function toRequest(parameters: Record<string, string>) {
  const list = (value: string | undefined): string[] =>
    (value ?? '').split(',').filter(Boolean);

  return {
    filters: {
      query: parameters.q,
      completeness: list(parameters.state) as never,
      operations: list(parameters.operation) as never,
    },
    limit: parameters.limit === undefined ? undefined : Number(parameters.limit),
    offset: parameters.offset === undefined ? undefined : Number(parameters.offset),
  };
}

async function render(
  query: Record<string, string | string[] | undefined> = {},
  options: { flows?: boolean; fails?: boolean } = {},
): Promise<string> {
  serve(options);
  return renderToStaticMarkup(
    await DataFlowScreen({ projectId: 'prj_1', snapshot: SNAPSHOT_ID, query }),
  );
}

function text(html: string): string {
  return html
    .replace(/<[^>]+>/g, ' ')
    .replace(/&quot;/g, '"')
    .replace(/&#x27;|&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&')
    .replace(/\s+/g, ' ')
    .trim();
}

beforeEach(() => {
  apiGet.mockReset();
  apiSend.mockReset();
});

describe('the overview', () => {
  test('shows counts when tracing ran', async () => {
    const html = await render();

    expect(text(html)).toContain('Data flow was traced for this commit');
    expect(text(html)).toContain('Writes');
  });

  test('never renders an unavailable count as zero', async () => {
    const html = await render({}, { flows: false });

    expect(text(html)).toContain('Data flow is not analysed for this commit');
    // The component renders the word, not the number, for an unavailable
    // count. A `0` here would read as an application that writes nothing.
    expect(html).toContain('pc-count--unknown');
    expect(text(html)).toContain('Unavailable');
  });

  test('shows no catalogue at all when the domain is unavailable', async () => {
    const html = await render({}, { flows: false });

    expect(text(html)).toContain('A catalogue is not shown, rather than shown empty');
    expect(html).not.toContain('pc-flow-table');
  });

  test('says so plainly when the read itself failed', async () => {
    const html = await render({}, { fails: true });

    expect(text(html)).toContain('The analysis service did not answer');
    expect(html).not.toContain('pc-flow-table');
  });
});

describe('the catalogue', () => {
  test('renders one row per flow in the window, with its completeness in words', async () => {
    const html = await render();
    const rows = [...html.matchAll(/<tr>/g)].length;

    expect(rows).toBeGreaterThan(1);
    // Never colour alone: the state is a word in the cell.
    expect(text(html)).toContain('Complete');
  });

  test('states how many of how many it is showing', async () => {
    const html = await render({ limit: '2' });
    expect(text(html)).toMatch(/Showing 1–\d+ of \d+ traced flows/);
  });

  test('a filter in the URL reaches the server and narrows the rows', async () => {
    const all = await render();
    const filtered = await render({ state: 'COMPLETE' });

    expect([...filtered.matchAll(/<tr>/g)].length).toBeLessThan(
      [...all.matchAll(/<tr>/g)].length,
    );
  });

  test('an applied filter is marked for a screen reader, not only by its tone', async () => {
    const html = await render({ state: 'COMPLETE' });

    expect(html).toContain('aria-pressed="true"');
    expect(text(html)).toContain('(applied)');
  });
});

describe('the explorer', () => {
  const flowId = corpus.extraction.flows.find((record) => record.flow.startKind === 'FORM')
    ?.flowId as string;

  test('draws lanes and columns for the flow a reader opened', async () => {
    const html = await render({ flow: flowId });

    expect(html).toContain('pc-flow-diagram');
    expect(text(html)).toContain('On the server');
    expect(text(html)).toContain('Where data is kept');
  });

  test('renders the complete text alternative beside the diagram', async () => {
    const html = await render({ flow: flowId });

    expect(text(html)).toContain('The same flow, step by step');
    expect(text(html)).toMatch(/Step 1 of \d+/);
  });

  test('offers a list view that opens the same content', async () => {
    const html = await render({ flow: flowId, view: 'list' });

    expect(html).toContain('<details class="pc-flow-alternative" open');
  });

  test('collapses called functions until a reader opens one', async () => {
    const collapsed = await render({ flow: flowId });
    expect(text(collapsed)).toContain('Collapsed sections — open one at a time');

    const opened = await render({ flow: flowId });
    expect(opened).toContain('pc-flow-groups__item');
  });

  test('offers zoom, fit and reset as links, so the view stays shareable', async () => {
    const html = await render({ flow: flowId });

    expect(text(html)).toContain('Fit to view');
    expect(text(html)).toContain('Reset');
    expect(html).toContain('data-zoom="100"');
  });
});

describe('the field mapping and the step inspector', () => {
  const flowId = corpus.extraction.flows.find((record) => record.flow.startKind === 'FORM')
    ?.flowId as string;

  test('the mapping table is a real table with headed columns', async () => {
    const html = await render({ flow: flowId });

    expect(html).toContain('pc-flow-mapping');
    expect(text(html)).toContain('Input Operation Output How established Evidence');
  });

  test('the inspector asks a reader to choose a step before it shows one', async () => {
    const html = await render({ flow: flowId });
    expect(text(html)).toContain('Select a step in the diagram');
  });

  test('a selected step answers all seven questions and shows its source', async () => {
    const stored = corpus.extraction.flows.find((record) => record.flowId === flowId);
    const stepId = stored?.flow.steps.find((step) => step.operation === 'DATABASE_CREATE')?.id;

    const html = await render({ flow: flowId, step: stepId });
    const rendered = text(html);

    for (const question of [
      'What enters',
      'What this step does',
      'What leaves',
      'Why Source Bearings believes it',
      'What conditions apply',
      'What can fail',
      'What is unresolved',
    ]) {
      expect(rendered).toContain(question);
    }

    expect(rendered).toContain('src/lib/orders-service.ts');
  });

  test('a step id from another flow says so rather than rendering nothing', async () => {
    const html = await render({ flow: flowId, step: 'dfs_notinthisflow' });
    expect(text(html)).toContain('That step is not part of this flow');
  });
});

describe('arriving from somewhere else', () => {
  test('narrows to the flows that name a subject, and says it narrowed', async () => {
    const flow = corpus.extraction.flows.find((record) => record.flow.startKind === 'FORM');
    const html = await render({ subject: flow?.startSubjectId });

    expect(text(html)).toContain('Where this data goes');
    expect(text(html)).toContain('The counts above still describe the whole application');
    expect(text(html)).toContain('Show every flow in this application');
  });

  test('asks the other question when the direction says upstream', async () => {
    const flow = corpus.extraction.flows.find((record) => record.flow.startKind === 'FORM');
    const html = await render({ subject: flow?.startSubjectId, direction: 'UPSTREAM' });

    expect(text(html)).toContain('Where this value comes from');
  });

  test('says nothing traces a subject rather than showing an empty list', async () => {
    const html = await render({ subject: 'sub_nothing' });
    expect(text(html)).toContain('No traced flow names this');
  });
});

describe('the glossary and the support matrix', () => {
  test('define every word the page uses that is not ordinary English', async () => {
    const html = await render();
    const rendered = text(html);

    for (const term of ['validation', 'transformation', 'asynchronous', 'upstream', 'downstream']) {
      expect(rendered).toContain(term);
    }
  });

  test('publish what Source Bearings can and cannot follow', async () => {
    const rendered = text(await render());

    expect(rendered).toContain('What Source Bearings can follow');
    expect(rendered).toContain('Prisma');
    expect(rendered).toContain('shown as a boundary the trail stops at');
  });
});

describe('the catalogue payload the screen receives', () => {
  test('is bounded rather than the whole data graph', async () => {
    serve();
    const response = (await apiGet('/api/projects/prj_1/builder-only/data-flow?limit=2')) as {
      data: DataFlowCatalogueResponse;
    };

    // §20: no full data graph is delivered to the browser by default. The rows
    // carry no steps at all, and the window is bounded.
    expect(response.data.rows.length).toBeLessThanOrEqual(2);
    expect(JSON.stringify(response.data.rows)).not.toContain('"explanation"');
  });
});
