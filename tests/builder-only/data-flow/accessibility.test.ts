/**
 * The Data Flow destination reached by keyboard and read aloud.
 *
 * A flow diagram is the most visual thing this phase draws, which makes it the
 * easiest place to build something that only works for people who can see it.
 * Four rules are asserted here, each because the opposite is the natural thing
 * to build.
 *
 * Every diagram has a complete text alternative, not a caption. Every step,
 * every connection, the fields each connection carries, every end point and
 * every place the trail stopped — the same things the picture carries.
 *
 * Nothing is reachable only by pointer. Every control is a link, a button or a
 * form field, so a reader with a keyboard gets to the same places in the same
 * order and nothing traps them there.
 *
 * No state is carried by colour alone. Derivation, completeness, asynchronous
 * boundaries and the selected step all appear as words in the markup; the data
 * attributes exist so a tone can follow the word, never so the word can be
 * dropped.
 *
 * And the tables are tables. A mapping rendered as a grid of divs reads as a
 * list of unrelated phrases to a screen reader, which is the one audience most
 * likely to be checking a claim row by row.
 */
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, test, vi } from 'vitest';

import { BuilderOnlyQueryService } from '../../../packages/application/src/builder-only/builder-only-query-service';
import { createInMemoryDataFlowStore } from '../../../packages/persistence/src/builder-only/data-flow-store';
import { createInMemoryPageModelStore } from '../../../packages/persistence/src/builder-only/page-model-store';
import { buildFlowDiagram } from '../../../packages/analysis/src/builder-only/data-flow';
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
const FORM_FLOW = corpus.extraction.flows.find((record) => record.flow.startKind === 'FORM')!;
/** A flow whose walk genuinely stopped, so the "trail stops" wording has a subject. */
const OPAQUE_FLOW = corpus.extraction.flows.find((record) =>
  record.flow.steps.some((step) => step.operation === 'EXTERNAL_BOUNDARY'),
)!;

const CONTEXT = {
  tenantId: 'ten_1',
  projectId: 'prj_1',
  userId: 'usr_1',
  role: 'BUILDER' as const,
  snapshotId: SNAPSHOT_ID,
  correlationId: 'cor_1',
};

function queries(): BuilderOnlyQueryService {
  const dataFlows = createInMemoryDataFlowStore();
  const pages = createInMemoryPageModelStore();
  void pages.savePageModels(corpus.pages.models);
  void dataFlows.saveDataFlows(corpus.extraction.flows);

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

async function render(
  query: Record<string, string | string[] | undefined> = {},
): Promise<string> {
  const service = queries();

  apiGet.mockImplementation(async (path: string) => {
    const [route] = String(path).split('?');
    if (route?.endsWith('/data-flow')) {
      return { status: 'OK', data: await service.dataFlowCatalogue(CONTEXT, {}) };
    }
    if (route?.includes('/data-flow-trace/')) {
      return {
        status: 'OK',
        data: await service.dataFlowTrace(CONTEXT, 'sub_none', 'DOWNSTREAM'),
      };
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

describe('the diagram has a complete text alternative', () => {
  test('every step in the picture appears in the words', async () => {
    const html = await render({ flow: FORM_FLOW.flowId });
    const rendered = text(html);

    // Built from the flow *as served*, not from the stored one. The two differ
    // wherever redaction applies, and comparing the picture a reader sees
    // against a model they do not receive would pass while the alternative
    // drifted from the diagram beside it.
    const served = await queries().dataFlow(CONTEXT, FORM_FLOW.flowId);
    const diagram = buildFlowDiagram(served!.flow);

    for (const line of diagram.textAlternative) {
      expect(rendered).toContain(line.trim().slice(0, 60));
    }
  });

  test('the diagram announces that a text alternative follows', async () => {
    const html = await render({ flow: FORM_FLOW.flowId });
    expect(html).toContain('A complete text alternative follows');
  });

  test('every connection is described, not merely drawn', async () => {
    const diagram = buildFlowDiagram(FORM_FLOW.flow);

    for (const edge of diagram.edges) {
      expect(edge.description.length).toBeGreaterThan(20);
    }
  });
});

describe('nothing is reachable only by pointer', () => {
  test('every control is a link, a button or a form field', async () => {
    const html = await render({ flow: FORM_FLOW.flowId });

    // Anything carrying an onClick would serialise as a bare element with no
    // href; the screen is server-rendered, so a control that is not one of
    // these is a control a keyboard cannot reach.
    const interactive = [...html.matchAll(/<(a|button|input|select|summary)\b/g)];
    expect(interactive.length).toBeGreaterThan(20);
    expect(html).not.toContain('onclick');
  });

  test('every node in the diagram is a link to its own inspector', async () => {
    const html = await render({ flow: FORM_FLOW.flowId });
    const nodes = [...html.matchAll(/class="pc-flow-node"/g)].length;
    const nodeLinks = [...html.matchAll(/class="pc-flow-node__link"/g)].length;

    expect(nodes).toBeGreaterThan(0);
    expect(nodeLinks).toBe(nodes);
  });

  test('every step is addressable, so a link to one is a link somebody can send', async () => {
    const html = await render({ flow: FORM_FLOW.flowId });
    expect(html).toContain('id="flow-step-');
  });
});

describe('no state is carried by colour alone', () => {
  test('a node states its derivation in words beside its border tone', async () => {
    const html = await render({ flow: FORM_FLOW.flowId });
    const rendered = text(html);

    expect(html).toContain('data-derivation=');
    expect(rendered).toContain('Proven from the source');
  });

  test('an unresolved step says the trail stops, not only in a dashed border', async () => {
    const html = await render({ flow: OPAQUE_FLOW.flowId });
    expect(text(html).toLowerCase()).toContain('the trail stops here');
  });

  test('an asynchronous boundary is named in words', async () => {
    const html = await render({ flow: FORM_FLOW.flowId });
    expect(text(html)).toContain('continues after the answer is sent');
  });

  test('a completeness chip carries its word', async () => {
    const rendered = text(await render());
    expect(rendered).toMatch(/Complete|Partial|No end point/);
  });
});

describe('tables are tables', () => {
  test('the catalogue has headed columns and a caption', async () => {
    const html = await render();

    expect(html).toContain('<caption');
    expect(html).toContain('<th scope="col">');
    expect(html).toContain('<th scope="row">');
  });

  test('the mapping table has headed columns and a caption', async () => {
    // An open flow is its own workspace — the catalogue table is not on it —
    // so the flow's mapping table is the caption this page must carry.
    const html = await render({ flow: FORM_FLOW.flowId });
    const captions = [...html.matchAll(/<caption/g)].length;

    expect(captions).toBeGreaterThanOrEqual(1);
    expect(text(html)).toContain('Field mappings for this flow');
    expect(html).toContain('<th scope="col">Input</th>');
  });

  test("a selected step's own mapping is a captioned table too", async () => {
    const stepId = FORM_FLOW.flow.steps.find((step) => step.mappings.length > 0)?.id;
    const html = await render({ flow: FORM_FLOW.flowId, step: stepId });
    const captions = [...html.matchAll(/<caption/g)].length;

    expect(captions).toBeGreaterThanOrEqual(2);
    expect(text(html)).toContain('What this step does to each value');
  });

  test('the overview is a description list rather than a grid of divs', async () => {
    const html = await render();
    expect(html).toContain('<dl class="pc-flow-figures">');
  });
});

describe('structure a screen reader can navigate', () => {
  test('lanes are labelled regions', async () => {
    const html = await render({ flow: FORM_FLOW.flowId });
    expect(html).toContain('aria-label="On the server"');
  });

  test('filter groups are fieldsets with legends', async () => {
    const html = await render();

    expect(html).toContain('<fieldset class="pc-flow-filters__group">');
    expect(html).toContain('<legend class="pc-flow-filters__legend">');
  });

  test('the coverage notice is announced as a status', async () => {
    const html = await render();
    expect(html).toContain('role="status"');
  });

  test('a count nobody can stand behind is a word, not a number', async () => {
    const html = await render();
    // Both states exist in the markup vocabulary; the unknown one renders a
    // word. This asserts the component never substitutes a digit for it.
    expect(html).not.toMatch(/pc-count--unknown[^<]*>\s*0\s*</);
  });
});
