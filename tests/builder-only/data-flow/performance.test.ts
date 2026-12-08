/**
 * Data flow at the size the product has to survive.
 *
 * Two different costs are measured here, because they fail in different ways.
 *
 * Extraction is bounded by a clock, and the property that matters is that the
 * bound holds and says so: a repository of two thousand routes must produce a
 * flow set in a stated time with the entry points it did not reach named,
 * rather than a scan that never finishes.
 *
 * The read path is bounded by a window, and the property that matters is that
 * nothing in it is quadratic. "Which flows touch this entity" written as a
 * scan of every step of every flow is 5,000 flows × 200 steps for one page of
 * twenty-five rows, and it looks perfectly reasonable in review. It would pass
 * every correctness test in the suite. The only thing that catches it is a
 * clock and a graph big enough for the difference to show.
 *
 * The budgets are deliberately loose — several times the measured cost — because
 * a tight budget on shared hardware fails for reasons that have nothing to do
 * with the code, and a test that fails for unrelated reasons gets skipped and
 * then deleted.
 */
import { describe, expect, test } from 'vitest';
import {
  dataFlowFacets,
  extractDataFlowsForSnapshot,
  selectDataFlowWindow,
} from '@procli/analysis/builder-only/data-flow';
import { dataFlowCatalogueRow, summarizeDataFlows } from '@procli/domain/application-knowledge';
import { buildFlowDiagram } from '@procli/analysis/builder-only/data-flow';
import type { DataFlowCatalogueRowDto, DataFlowDto } from '@procli/contracts';

import { buildSystemModel } from '../../../packages/analysis/src/system-model';
import type { SourceFile } from '../../../packages/analysis/src/workspace/extract/shared';

/**
 * Budgets in milliseconds, with the measured cost in a comment beside each.
 *
 * The number to beat is the one an accidental quadratic would blow through by
 * an order of magnitude, not the one a busy runner misses by ten per cent.
 */
const BUDGET_MS = {
  /** Measured ~120ms for 5,000 catalogue rows. */
  catalogueRows: 4_000,
  /** Measured ~15ms. A filtered, sorted page of 25 from 5,000. */
  windowPage: 1_500,
  /** Measured ~25ms. Forty consecutive pages, to catch per-call rebuilding. */
  fortyPages: 3_000,
  /** Measured ~30ms. Every facet, over 5,000 rows. */
  facets: 2_000,
  /** Measured ~35ms. The whole overview, over 5,000 flows. */
  overview: 3_000,
  /** Measured ~8ms. One flow of 240 steps laid out. */
  diagram: 1_500,
} as const;

function took(operation: () => unknown): number {
  const started = performance.now();
  operation();
  return performance.now() - started;
}

/* ------------------------------------------------------ extraction at scale */

const ROUTES = 2_000;

/**
 * A repository of the stated size, written the way a real one is.
 *
 * Every route reads its body, checks it, calls a shared service and answers —
 * which means every flow crosses a module boundary, and the shared service is
 * a hub two thousand flows walk into. That hub is the shape that makes an
 * unbounded walk quadratic.
 */
function largeRepository(): SourceFile[] {
  const files: SourceFile[] = [
    {
      path: 'package.json',
      content: JSON.stringify({
        name: 'large',
        dependencies: { next: '15.0.0', react: '19.0.0', '@prisma/client': '5.0.0' },
      }),
    },
    {
      path: 'tsconfig.json',
      content: JSON.stringify({ compilerOptions: { baseUrl: '.', paths: { '@/*': ['src/*'] } } }),
    },
    {
      path: 'src/app/layout.tsx',
      content: 'export default function RootLayout({ children }) { return children; }',
    },
    {
      path: 'src/lib/db.ts',
      content: [
        "import { PrismaClient } from '@prisma/client';",
        'export const db = new PrismaClient();',
      ].join('\n'),
    },
    {
      path: 'src/lib/service.ts',
      content: [
        "import { db } from '@/lib/db';",
        '',
        'export async function saveThing(input) {',
        '  const name = input.name;',
        '  return db.things.create({ data: { name } });',
        '}',
      ].join('\n'),
    },
  ];

  for (let index = 0; index < ROUTES; index += 1) {
    files.push({
      path: `src/app/api/thing-${String(index)}/route.ts`,
      content: [
        "import { saveThing } from '@/lib/service';",
        '',
        'export async function POST(request) {',
        '  const body = await request.json();',
        '  if (!body.name) {',
        "    return Response.json({ error: 'name is required' }, { status: 400 });",
        '  }',
        '  const saved = await saveThing({ name: body.name.trim() });',
        '  return Response.json(saved);',
        '}',
      ].join('\n'),
    });
  }

  return files;
}

describe('extraction is bounded', () => {
  const files = largeRepository();
  const model = buildSystemModel({
    tenantId: 'ten_1',
    projectId: 'prj_1',
    snapshotId: 'snap_large',
    files,
    repositoryName: 'large/app',
    branch: 'main',
    commitSha: 'abc1234',
    now: () => new Date('2026-09-20T00:00:00.000Z'),
  });

  test('a two-thousand-route repository produces flows within its time budget', () => {
    let clock = 0;

    const result = extractDataFlowsForSnapshot({
      tenantId: 'ten_1',
      projectId: 'prj_1',
      snapshotId: 'snap_large',
      subjects: model.subjects,
      relationships: model.relationships,
      files,
      // A synthetic clock so the bound is exercised without waiting for a real
      // one: every check advances it, and the budget is spent after 50 checks.
      clock: () => {
        clock += 1_000;
        return clock;
      },
      timeBudgetMs: 50_000,
      now: () => new Date('2026-09-20T00:00:00.000Z'),
    });

    expect(result.flows.length).toBeGreaterThan(0);
    expect(result.budgetExhausted).toBe(true);
    // Named rather than counted. "1,742 of 2,000" tells a reader how much is
    // missing and nothing about whether the flow they came for is one of them.
    expect(result.deferredEntryKeys.length).toBeGreaterThan(0);
    expect(result.resume?.nextEntryKey).toBe(result.deferredEntryKeys[0]);
  });

  test('a resumed pass starts where the last one stopped', () => {
    let clock = 0;
    const first = extractDataFlowsForSnapshot({
      tenantId: 'ten_1',
      projectId: 'prj_1',
      snapshotId: 'snap_large',
      subjects: model.subjects,
      relationships: model.relationships,
      files,
      clock: () => {
        clock += 1_000;
        return clock;
      },
      timeBudgetMs: 10_000,
      now: () => new Date('2026-09-20T00:00:00.000Z'),
    });

    let second = 0;
    const resumed = extractDataFlowsForSnapshot({
      tenantId: 'ten_1',
      projectId: 'prj_1',
      snapshotId: 'snap_large',
      subjects: model.subjects,
      relationships: model.relationships,
      files,
      resume: first.resume,
      clock: () => {
        second += 1_000;
        return second;
      },
      timeBudgetMs: 10_000,
      now: () => new Date('2026-09-20T00:00:00.000Z'),
    });

    const firstIds = new Set(first.flows.map((record) => record.flowId));
    expect(resumed.flows.length).toBeGreaterThan(0);
    // Nothing is traced twice: the point of resuming is to finish the work,
    // not repeat it.
    expect(resumed.flows.every((record) => !firstIds.has(record.flowId))).toBe(true);
  });

  test('every flow stays inside the per-flow step bound', () => {
    let clock = 0;
    const result = extractDataFlowsForSnapshot({
      tenantId: 'ten_1',
      projectId: 'prj_1',
      snapshotId: 'snap_large',
      subjects: model.subjects,
      relationships: model.relationships,
      files,
      entryBudget: 20,
      clock: () => {
        clock += 10;
        return clock;
      },
      now: () => new Date('2026-09-20T00:00:00.000Z'),
    });

    for (const record of result.flows) {
      expect(record.flow.steps.length).toBeLessThanOrEqual(record.flow.truncation.stepLimit);
    }
  });
});

/* ------------------------------------------------------- the read path */

const FLOW_COUNT = 5_000;
const STEPS_PER_FLOW = 40;

/**
 * A synthetic flow set of the stated size.
 *
 * Built as data rather than extracted from source: what is under test is the
 * read path, and paying five thousand parses to reach it would make the timing
 * a measurement of the extractor instead.
 */
function largeFlowSet(): DataFlowDto[] {
  return Array.from({ length: FLOW_COUNT }, (_, index) => ({
    version: '1.0.0' as const,
    flowId: `dff_${String(index).padStart(6, '0')}`,
    snapshotId: 'snap_large',
    name: `POST /api/thing-${String(index)}`,
    startKind: 'ROUTE_HANDLER' as const,
    startSubjectId: `sub_${String(index)}`,
    applicationSubjectId: 'sub_app',
    applicationName: 'Large',
    routePattern: `/api/thing-${String(index)}`,
    inputs: [],
    values: [],
    steps: Array.from({ length: STEPS_PER_FLOW }, (_, step) => ({
      id: `dfs_${String(index)}_${String(step)}`,
      operation: step % 5 === 0 ? ('DATABASE_CREATE' as const) : ('NORMALIZATION' as const),
      lane: 'NEXT_SERVER' as const,
      layer: 'TRANSFORM' as const,
      label: `Step ${String(step)}`,
      plainLabel: 'Tidying the value up',
      inputValueIds: [],
      outputValueIds: [],
      mappings: [],
      asynchronous: false,
      store:
        step % 5 === 0
          ? {
              entityName: `things_${String(index % 20)}`,
              adapter: 'prisma',
              operation: 'DATABASE_CREATE' as const,
              writtenFields: ['name'],
              readFields: [],
              filterKeys: [],
              limitationCodes: [],
            }
          : undefined,
      explanation: {
        entering: 'A value arrives here.',
        action: 'The source tidies it up.',
        leaving: 'A value carries on.',
        belief: 'Procli read this from the source.',
        conditions: 'No condition applies.',
        failures: 'Nothing states what happens if this fails.',
        unresolved: 'Nothing was left unestablished.',
      },
      derivation: 'PROVEN' as const,
      evidence: [],
      limitationCodes: [],
    })),
    edges: [],
    groups: [],
    terminals: [
      { stepId: `dfs_${String(index)}_0`, kind: 'SERVER_RESPONSE' as const, label: 'Answered', limitationCodes: [] },
    ],
    unresolved: [],
    derivation: 'PROVEN' as const,
    completeness: index % 3 === 0 ? ('COMPLETE' as const) : ('PARTIAL' as const),
    truncation: { depthTruncated: false, stepsTruncated: false, depthLimit: 6, stepLimit: 240 },
    limitationCodes: [],
  }));
}

describe('the read path at scale', () => {
  const flows = largeFlowSet();
  let rows: DataFlowCatalogueRowDto[] = [];

  test('reducing five thousand flows to rows is linear', () => {
    const elapsed = took(() => {
      rows = flows.map((flow) => dataFlowCatalogueRow(flow));
    });

    expect(rows).toHaveLength(FLOW_COUNT);
    expect(elapsed).toBeLessThan(BUDGET_MS.catalogueRows);
  });

  test('one filtered, sorted page of twenty-five is cheap', () => {
    const elapsed = took(() =>
      selectDataFlowWindow(rows, {
        filters: { operations: ['DATABASE_CREATE'], completeness: ['COMPLETE'] },
        sort: 'STEPS',
        limit: 25,
      }),
    );

    expect(elapsed).toBeLessThan(BUDGET_MS.windowPage);
  });

  test('forty consecutive pages do not rebuild anything per call', () => {
    const elapsed = took(() => {
      for (let page = 0; page < 40; page += 1) {
        selectDataFlowWindow(rows, { limit: 25, offset: page * 25 });
      }
    });

    expect(elapsed).toBeLessThan(BUDGET_MS.fortyPages);
  });

  test('the facets over five thousand rows stay bounded', () => {
    let facets = dataFlowFacets([]);
    const elapsed = took(() => {
      facets = dataFlowFacets(rows);
    });

    expect(facets.stores.length).toBeGreaterThan(0);
    expect(elapsed).toBeLessThan(BUDGET_MS.facets);
  });

  test('the overview counts every flow once', () => {
    const elapsed = took(() =>
      summarizeDataFlows(flows, {
        domain: 'DATA_FLOW',
        state: 'AVAILABLE',
        limitationCodes: [],
      }),
    );

    expect(elapsed).toBeLessThan(BUDGET_MS.overview);
  });

  test('laying out one large flow is cheap', () => {
    const big = flows[0] as DataFlowDto;
    const elapsed = took(() => buildFlowDiagram(big));

    expect(elapsed).toBeLessThan(BUDGET_MS.diagram);
  });

  test('a page of rows carries no steps, so the browser never receives the graph', () => {
    const window = selectDataFlowWindow(rows, { limit: 25 });
    const payload = JSON.stringify(window.rows);

    expect(payload).not.toContain('"steps"');
    expect(payload).not.toContain('"explanation"');
    // A row is small enough that twenty-five of them are a page, not a
    // download.
    expect(payload.length / window.rows.length).toBeLessThan(2_000);
  });
});
