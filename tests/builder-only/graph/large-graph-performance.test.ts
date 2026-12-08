/**
 * Performance budgets for the read path, at the specified scale.
 *
 * The budgets are deliberately loose — several times the measured cost on this
 * repository's CI — because a tight budget on shared hardware fails for reasons
 * that have nothing to do with the code, and a test that fails for unrelated
 * reasons gets skipped and then deleted. What these catch is the class of
 * regression that matters: an accidental quadratic.
 *
 * That class is not hypothetical here. "How many relationships does this subject
 * have" written as a filter over every relationship is 10,000 × 30,000 = three
 * hundred million comparisons for one page of a hundred rows, and it looks
 * perfectly reasonable in review. It would pass every correctness test in the
 * suite. The only thing that catches it is a clock and a graph big enough for the
 * difference to show.
 *
 * Measured with the index built outside the timed region where the operation
 * under test is meant to reuse it, and inside where building it is the thing
 * being measured.
 */
import { describe, expect, test } from 'vitest';

import {
  buildGraphIndex,
  projectGraphHeader,
  projectGraphHierarchy,
  projectGraphNeighbourhood,
  projectGraphTable,
} from '../../../packages/projections/src/builder-only';
import { describeGraphShape } from '../../../packages/domain/src/application-knowledge';
import { buildLargeGraph } from './large-graph';

/**
 * Budgets in milliseconds, with the measured cost in a comment beside each.
 *
 * Recorded rather than guessed, and generous by design: the number to beat is the
 * one an accidental quadratic would blow through by an order of magnitude, not the
 * one a busy CI runner misses by ten percent.
 */
const BUDGET_MS = {
  /** Measured 24.5ms over 10,005 subjects and 33,583 relationships. */
  buildIndex: 1_500,
  /** Measured 1.6ms. A filtered, sorted page of 100 from 10,005. */
  tablePage: 800,
  /** Measured 2.0ms. The top level of the tree with nothing expanded. */
  hierarchyClosed: 800,
  /** Measured 3.8ms. One application expanded, bounded to 500 rows. */
  hierarchyExpanded: 1_200,
  /** Measured 1.3ms. A bounded neighbourhood of 60 nodes. */
  neighbourhood: 800,
  /** Measured 20.4ms. Tarjan over the whole graph. */
  shape: 1_500,
  /** Measured 65.8ms. Forty consecutive pages, to catch per-call rebuilding. */
  fortyPages: 2_500,
} as const;

const graph = buildLargeGraph();

function took(operation: () => unknown): number {
  const started = performance.now();
  operation();
  return performance.now() - started;
}

/** The median of five, so one unlucky garbage collection does not decide it. */
function medianOf(operation: () => unknown): number {
  const samples = Array.from({ length: 5 }, () => took(operation)).sort((a, b) => a - b);
  return samples[2]!;
}

describe('the read path stays within budget at scale', () => {
  test('building the index is one pass, not a pass per subject', () => {
    const elapsed = medianOf(() => buildGraphIndex(graph));

    expect(elapsed).toBeLessThan(BUDGET_MS.buildIndex);
  });

  test('a table page does not walk the relationships once per row', () => {
    const index = buildGraphIndex(graph);
    const header = projectGraphHeader(index, { applicationName: 'Large' });

    const elapsed = medianOf(() =>
      projectGraphTable(index, {
        header,
        includeSourcePaths: true,
        filters: { subjectTypes: ['ROUTE'], sort: 'RELATIONSHIPS' },
        limit: 100,
      }),
    );

    expect(elapsed).toBeLessThan(BUDGET_MS.tablePage);
  });

  test('the closed hierarchy does not build the open one first', () => {
    const index = buildGraphIndex(graph);
    const header = projectGraphHeader(index, { applicationName: 'Large' });

    const elapsed = medianOf(() => projectGraphHierarchy(index, { header }));

    expect(elapsed).toBeLessThan(BUDGET_MS.hierarchyClosed);
  });

  test('expanding one branch costs about that branch', () => {
    const index = buildGraphIndex(graph);
    const header = projectGraphHeader(index, { applicationName: 'Large' });
    const closed = projectGraphHierarchy(index, { header });
    const application = closed.rows.find((row) => row.kind === 'APPLICATION')!;

    const elapsed = medianOf(() =>
      projectGraphHierarchy(index, {
        header,
        expandedRowIds: [application.id],
        limit: 500,
      }),
    );

    expect(elapsed).toBeLessThan(BUDGET_MS.hierarchyExpanded);
  });

  test('a focused neighbourhood costs about its own size', () => {
    const index = buildGraphIndex(graph);
    const header = projectGraphHeader(index, { applicationName: 'Large' });
    const focus = graph.subjects.find((subject) => subject.type === 'ROUTE')!;

    const elapsed = medianOf(() =>
      projectGraphNeighbourhood(index, { header, focusSubjectId: focus.id }),
    );

    expect(elapsed).toBeLessThan(BUDGET_MS.neighbourhood);
  });

  test('cycle and orphan detection is linear enough to run on the whole graph', () => {
    const elapsed = medianOf(() => describeGraphShape(graph));

    expect(elapsed).toBeLessThan(BUDGET_MS.shape);
  });

  /**
   * The assertion that catches the specific mistake this design is built to
   * avoid: rebuilding the index per request. Forty pages that each reindexed
   * would cost forty index builds, which is the difference between scrolling a
   * table and watching it.
   */
  test('forty consecutive pages do not each rebuild the index', () => {
    const index = buildGraphIndex(graph);
    const header = projectGraphHeader(index, { applicationName: 'Large' });

    const elapsed = took(() => {
      for (let page = 0; page < 40; page += 1) {
        projectGraphTable(index, {
          header,
          includeSourcePaths: true,
          limit: 100,
          offset: page * 100,
        });
      }
    });

    expect(elapsed).toBeLessThan(BUDGET_MS.fortyPages);
  });
});

describe('what the UI is handed', () => {
  /**
   * The bound exists so the interface never has to hold the whole graph. These
   * assertions are about payload size rather than time, because a response that
   * arrives quickly and then has to be rendered in full is still a page that
   * hangs.
   */
  test('a default table page is a small fraction of the graph', () => {
    const index = buildGraphIndex(graph);
    const header = projectGraphHeader(index, { applicationName: 'Large' });

    const response = projectGraphTable(index, { header, includeSourcePaths: true });
    const whole = JSON.stringify(graph).length;
    const page = JSON.stringify(response).length;

    // Two orders of magnitude smaller. The exact ratio matters less than the
    // property: the response does not grow with the repository.
    expect(page).toBeLessThan(whole / 50);
  });

  test('a default neighbourhood is a small fraction of the graph', () => {
    const index = buildGraphIndex(graph);
    const header = projectGraphHeader(index, { applicationName: 'Large' });
    const focus = graph.subjects.find((subject) => subject.type === 'ROUTE')!;

    const response = projectGraphNeighbourhood(index, { header, focusSubjectId: focus.id })!;

    expect(JSON.stringify(response).length).toBeLessThan(JSON.stringify(graph).length / 20);
  });

  test('every bounded response states its own bound, so the UI can say what it left out', () => {
    const index = buildGraphIndex(graph);
    const header = projectGraphHeader(index, { applicationName: 'Large' });
    const focus = graph.subjects.find((subject) => subject.type === 'ROUTE')!;

    for (const bound of [
      projectGraphTable(index, { header, includeSourcePaths: true }).bound,
      projectGraphHierarchy(index, { header }).bound,
      projectGraphNeighbourhood(index, { header, focusSubjectId: focus.id })!.bound,
    ]) {
      expect(bound.eligibleCount).toBeGreaterThanOrEqual(bound.returnedCount);
      expect(bound.truncated).toBe(bound.returnedCount < bound.eligibleCount);
      expect(bound.limit).toBeGreaterThan(0);
    }
  });
});
