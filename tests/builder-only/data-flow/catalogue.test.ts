/**
 * The catalogue: what a filter is allowed to do, and what it must never do.
 *
 * The failure mode these guard against is one-sided. A filter that is too
 * narrow shows a reader fewer rows than they asked for, which they notice. A
 * filter that is quietly ignored shows them *more* rows than they asked for
 * with the chip still lit, and they read the extra rows as matches. So the
 * assertions are mostly about exactness rather than about presence.
 */
import { describe, expect, test } from 'vitest';
import { dataFlowFacets, selectDataFlowWindow } from '@procli/analysis/builder-only/data-flow';
import { dataFlowCatalogueRow, summarizeDataFlows } from '@procli/domain/application-knowledge';
import type { DataFlowCatalogueRowDto } from '@procli/contracts';

import { buildDataFlowCorpus } from './corpus';

const corpus = buildDataFlowCorpus();
const rows: DataFlowCatalogueRowDto[] = corpus.extraction.flows.map((record) =>
  dataFlowCatalogueRow(record.flow),
);

describe('rows', () => {
  test('every row describes the flow it links to', () => {
    for (const record of corpus.extraction.flows) {
      const row = rows.find((entry) => entry.flowId === record.flowId);

      expect(row).toBeDefined();
      expect(row?.stepCount).toBe(record.flow.steps.length);
      expect(row?.unresolvedCount).toBe(record.flow.unresolved.length);
      expect(row?.completeness).toBe(record.flow.completeness);
    }
  });

  test('a flow with no end point says so rather than showing a blank cell', () => {
    const none = rows.find((row) => row.terminalKinds.length === 0);
    if (none) expect(none.terminalLabel).toBe('No end point established');
  });
});

describe('filters', () => {
  test('search matches the name, the route and the entities', () => {
    const window = selectDataFlowWindow(rows, { filters: { query: 'orders' } });

    expect(window.total).toBeGreaterThan(0);
    for (const row of window.rows) {
      const haystack = [row.name, row.routePattern ?? '', ...row.storeNames].join(' ').toLowerCase();
      expect(haystack).toContain('orders');
    }
  });

  test('a completeness filter returns only that completeness', () => {
    const window = selectDataFlowWindow(rows, { filters: { completeness: ['PARTIAL'] } });

    expect(window.rows.every((row) => row.completeness === 'PARTIAL')).toBe(true);
    expect(window.total).toBe(rows.filter((row) => row.completeness === 'PARTIAL').length);
  });

  test('an operation filter returns only flows containing that operation', () => {
    const window = selectDataFlowWindow(rows, { filters: { operations: ['DATABASE_CREATE'] } });

    expect(window.total).toBeGreaterThan(0);
    expect(window.rows.every((row) => row.operations.includes('DATABASE_CREATE'))).toBe(true);
  });

  test('a store filter returns only flows touching that store', () => {
    const window = selectDataFlowWindow(rows, { filters: { stores: ['orders'] } });

    expect(window.total).toBeGreaterThan(0);
    expect(window.rows.every((row) => row.storeNames.includes('orders'))).toBe(true);
  });

  test('the external and asynchronous filters are exact', () => {
    const external = selectDataFlowWindow(rows, { filters: { onlyExternal: true } });
    expect(external.rows.every((row) => row.hasExternalBoundary)).toBe(true);

    const asynchronous = selectDataFlowWindow(rows, { filters: { onlyAsynchronous: true } });
    expect(asynchronous.rows.every((row) => row.hasAsynchronousBoundary)).toBe(true);
  });

  test('a filter matching nothing returns nothing rather than everything', () => {
    const window = selectDataFlowWindow(rows, { filters: { query: 'no-such-flow-anywhere' } });

    expect(window.rows).toEqual([]);
    expect(window.total).toBe(0);
  });

  test('two filters narrow together rather than widening', () => {
    const one = selectDataFlowWindow(rows, { filters: { operations: ['DATABASE_CREATE'] } });
    const both = selectDataFlowWindow(rows, {
      filters: { operations: ['DATABASE_CREATE'], onlyExternal: true },
    });

    expect(both.total).toBeLessThanOrEqual(one.total);
  });
});

describe('ordering and paging', () => {
  test('the default order puts complete traces first', () => {
    const window = selectDataFlowWindow(rows, { limit: 100 });
    const ranks = window.rows.map((row) =>
      row.completeness === 'COMPLETE' ? 0 : row.completeness === 'PARTIAL' ? 1 : 2,
    );

    expect(ranks).toEqual([...ranks].sort((left, right) => left - right));
  });

  test('order is stable: the same input sorts the same way twice', () => {
    const first = selectDataFlowWindow(rows, { sort: 'STEPS', limit: 100 });
    const again = selectDataFlowWindow([...rows].reverse(), { sort: 'STEPS', limit: 100 });

    expect(again.rows.map((row) => row.flowId)).toEqual(first.rows.map((row) => row.flowId));
  });

  test('the window is bounded and reports the total it came from', () => {
    const window = selectDataFlowWindow(rows, { limit: 2 });

    expect(window.rows.length).toBeLessThanOrEqual(2);
    expect(window.total).toBe(rows.length);
    expect(window.limit).toBe(2);
  });

  test('a limit past the maximum is clamped rather than refused', () => {
    const window = selectDataFlowWindow(rows, { limit: 100_000 });
    expect(window.limit).toBeLessThanOrEqual(100);
  });

  test('paging walks the whole set without repeating or skipping a row', () => {
    const seen: string[] = [];
    for (let offset = 0; offset < rows.length; offset += 2) {
      seen.push(
        ...selectDataFlowWindow(rows, { limit: 2, offset }).rows.map((row) => row.flowId),
      );
    }

    expect([...new Set(seen)].sort()).toEqual(rows.map((row) => row.flowId).sort());
  });
});

describe('facets', () => {
  test('offer only values that match something', () => {
    const facets = dataFlowFacets(rows);

    for (const operation of facets.operations) {
      expect(
        selectDataFlowWindow(rows, { filters: { operations: [operation] } }).total,
      ).toBeGreaterThan(0);
    }
    for (const kind of facets.startKinds) {
      expect(selectDataFlowWindow(rows, { filters: { startKinds: [kind] } }).total).toBeGreaterThan(
        0,
      );
    }
    for (const store of facets.stores) {
      expect(
        selectDataFlowWindow(rows, { filters: { stores: [store.name] } }).total,
      ).toBeGreaterThan(0);
    }
  });

  test('are sorted, so two reads present the controls in the same order', () => {
    const facets = dataFlowFacets(rows);

    expect(facets.operations).toEqual([...facets.operations].sort());
    expect(facets.routePatterns).toEqual([...facets.routePatterns].sort());
    expect(facets.stores.map((store) => store.name)).toEqual(
      [...facets.stores.map((store) => store.name)].sort(),
    );
  });
});

describe('what a count is allowed to claim', () => {
  const flows = corpus.extraction.flows.map((record) => record.flow);

  const AVAILABLE = {
    domain: 'DATA_FLOW',
    state: 'AVAILABLE',
    limitationCodes: [],
  } as const;
  const PAGES_UNAVAILABLE = {
    domain: 'DATA_FLOW',
    state: 'UNAVAILABLE',
    limitationCodes: ['PAGE_MODEL_EXTRACTED_NOTHING'],
  } as const;

  test('a form count of zero is withheld when pages could not be read', () => {
    // The dangerous number. With pages unread, "no forms were found" and
    // "this application has no forms" are the same `0`, and a reader who
    // believes the second stops looking.
    const summary = summarizeDataFlows([], AVAILABLE, { formCoverage: PAGES_UNAVAILABLE });

    expect(summary.forms.value).toBeNull();
    expect(summary.forms.state).toBe('UNAVAILABLE');
    expect(summary.forms.limitationCodes).toContain('PAGE_MODEL_EXTRACTED_NOTHING');
  });

  test('a form that was found is still reported when pages are incomplete', () => {
    // The other half of the rule. A traced form flow is itself proof that a
    // page was read, so withholding the count here would hide a number the
    // analysis demonstrably has.
    const summary = summarizeDataFlows(flows, AVAILABLE, { formCoverage: PAGES_UNAVAILABLE });

    expect(summary.forms.value).toBeGreaterThan(0);
    expect(summary.forms.state).toBe('PARTIAL');
  });

  test('a server function reached through a form is counted', () => {
    // A form flow starts at the function the form submits to, so counting
    // only flows whose start kind is SERVER_ACTION reported zero server
    // functions for an application whose server function is reached the
    // ordinary way - through a form.
    const summary = summarizeDataFlows(flows, AVAILABLE);

    expect(summary.serverActions.value).toBeGreaterThan(0);
  });

  test('no count is a plain zero when the domain is unavailable', () => {
    const summary = summarizeDataFlows([], PAGES_UNAVAILABLE);

    for (const [name, count] of Object.entries(summary)) {
      expect(count.value, `${name} reported a number for an unavailable domain`).toBeNull();
      expect(count.state).toBe('UNAVAILABLE');
    }
  });
});
