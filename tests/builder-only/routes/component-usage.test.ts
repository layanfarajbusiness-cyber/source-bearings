/**
 * "Where else is this component used?", answered from the canonical graph.
 *
 * The temptation this test exists to block is matching on names. Two
 * components called `Card` in two directories are two components, and a reader
 * told otherwise will change one and expect the other to move. So the join is
 * keyed on the declaring file as well as the declared name, and a graph with
 * no component subjects reports itself unavailable rather than empty —
 * "used nowhere else" and "components were never extracted" are opposite
 * claims that an empty map cannot tell apart.
 */
import { describe, expect, test } from 'vitest';

import {
  COMPONENT_USAGE_UNAVAILABLE,
  buildComponentUsageIndex,
  usagesElsewhere,
} from '../../../apps/web/src/features/builder-only/routes/component-usage';
import { graphOf, relationshipOf, subjectOf } from './fixtures';

const CHECKOUT_ROUTE = subjectOf({
  id: 'route_checkout',
  type: 'ROUTE',
  humanName: 'Checkout',
  technicalName: '/checkout',
});

const CART_ROUTE = subjectOf({
  id: 'route_cart',
  type: 'ROUTE',
  humanName: 'Cart',
  technicalName: '/cart',
});

const TOTAL_ROW = subjectOf({
  id: 'component_total_row',
  type: 'SHARED_COMPONENT',
  humanName: 'TotalRow',
  evidence: [
    {
      id: 'ev_total_row',
      origin: 'REPOSITORY',
      label: 'TotalRow',
      path: 'src/components/checkout/TotalRow.tsx',
      startLine: 6,
      endLine: 21,
      symbolName: 'TotalRow',
    },
  ],
});

/** A different component that happens to share a name, in another directory. */
const OTHER_TOTAL_ROW = subjectOf({
  id: 'component_other_total_row',
  type: 'COMPONENT',
  humanName: 'TotalRow',
  evidence: [
    {
      id: 'ev_other_total_row',
      origin: 'REPOSITORY',
      label: 'TotalRow',
      path: 'src/components/invoices/TotalRow.tsx',
      startLine: 3,
      endLine: 18,
      symbolName: 'TotalRow',
    },
  ],
});

const graph = graphOf(
  [CHECKOUT_ROUTE, CART_ROUTE, TOTAL_ROW, OTHER_TOTAL_ROW],
  [
    relationshipOf({
      id: 'rel_checkout_renders',
      type: 'RENDERS',
      sourceId: 'route_checkout',
      targetId: 'component_total_row',
    }),
    relationshipOf({
      id: 'rel_cart_renders',
      type: 'RENDERS',
      sourceId: 'route_cart',
      targetId: 'component_total_row',
    }),
    relationshipOf({
      id: 'rel_invoices_renders',
      type: 'RENDERS',
      sourceId: 'route_cart',
      targetId: 'component_other_total_row',
    }),
  ],
);

describe('the component usage index', () => {
  test('keys a component on its declaring file and declared name', () => {
    const index = buildComponentUsageIndex(graph);

    expect(
      index.byComponentKey['src/components/checkout/TotalRow.tsx::TotalRow']?.map(
        (usage) => usage.routePath,
      ),
    ).toEqual(['/cart', '/checkout']);
  });

  test('never merges two components that only share a name', () => {
    const index = buildComponentUsageIndex(graph);
    const checkout = index.byComponentKey['src/components/checkout/TotalRow.tsx::TotalRow'] ?? [];
    const invoices = index.byComponentKey['src/components/invoices/TotalRow.tsx::TotalRow'] ?? [];

    expect(checkout.map((usage) => usage.routeSubjectId)).toEqual(['route_cart', 'route_checkout']);
    expect(invoices.map((usage) => usage.routeSubjectId)).toEqual(['route_cart']);
  });

  test('leaves the route being read out of "used elsewhere"', () => {
    const index = buildComponentUsageIndex(graph);

    expect(
      usagesElsewhere(index, 'src/components/checkout/TotalRow.tsx::TotalRow', 'route_checkout').map(
        (usage) => usage.routePath,
      ),
    ).toEqual(['/cart']);
  });

  test('carries the relationship’s own derivation rather than asserting one', () => {
    const index = buildComponentUsageIndex(graph);

    expect(index.byComponentKey['src/components/checkout/TotalRow.tsx::TotalRow']?.[0]?.derivation).toBe(
      'RESOLVED',
    );
  });

  test('keys a component on the file that declares it, never on one that uses it', () => {
    // A subject whose references include both the declaration and a call site.
    // Pairing every path with every name would key this component on
    // `CheckoutPage.tsx::TotalRow` as well, and a different `TotalRow` declared
    // in that page would then be reported as the same component.
    const withCallSite = subjectOf({
      id: 'component_total_row',
      type: 'SHARED_COMPONENT',
      humanName: 'TotalRow',
      evidence: [
        {
          id: 'ev_call',
          origin: 'REPOSITORY',
          label: 'used here',
          path: 'src/app/checkout/CheckoutPage.tsx',
          startLine: 30,
          endLine: 30,
        },
        {
          id: 'ev_decl',
          origin: 'REPOSITORY',
          label: 'declared here',
          path: 'src/components/checkout/TotalRow.tsx',
          startLine: 6,
          endLine: 21,
          symbolName: 'TotalRow',
        },
      ],
    });

    const index = buildComponentUsageIndex(
      graphOf(
        [CHECKOUT_ROUTE, withCallSite],
        [
          relationshipOf({
            id: 'rel',
            type: 'RENDERS',
            sourceId: 'route_checkout',
            targetId: 'component_total_row',
          }),
        ],
      ),
    );

    expect(Object.keys(index.byComponentKey)).toEqual([
      'src/components/checkout/TotalRow.tsx::TotalRow',
    ]);
  });

  test('indexes nothing at all when it cannot tell which file declares the component', () => {
    const ambiguous = subjectOf({
      id: 'component_ambiguous',
      type: 'COMPONENT',
      humanName: 'Card',
      evidence: [
        { id: 'ev_a', origin: 'REPOSITORY', label: 'a', path: 'src/a.tsx', startLine: 1, endLine: 1 },
        { id: 'ev_b', origin: 'REPOSITORY', label: 'b', path: 'src/b.tsx', startLine: 1, endLine: 1 },
      ],
    });

    const index = buildComponentUsageIndex(
      graphOf(
        [CHECKOUT_ROUTE, ambiguous],
        [
          relationshipOf({
            id: 'rel',
            type: 'RENDERS',
            sourceId: 'route_checkout',
            targetId: 'component_ambiguous',
          }),
        ],
      ),
    );

    // Two candidate files and no symbol: guessing one would be a reuse claim
    // built on a coin toss.
    expect(index.byComponentKey).toEqual({});
    expect(index.availability).toBe('AVAILABLE');
  });

  test('reports unavailable, not empty, when nothing extracted components', () => {
    const bare = buildComponentUsageIndex(graphOf([CHECKOUT_ROUTE], []));

    expect(bare.availability).toBe('UNAVAILABLE');
    expect(bare.limitationCodes).toEqual([COMPONENT_USAGE_UNAVAILABLE]);
  });

  test('ignores a relationship whose source is not a route', () => {
    const indirect = buildComponentUsageIndex(
      graphOf(
        [CHECKOUT_ROUTE, TOTAL_ROW],
        [
          relationshipOf({
            id: 'rel_component_renders',
            type: 'RENDERS',
            sourceId: 'component_total_row',
            targetId: 'component_total_row',
          }),
        ],
      ),
    );

    expect(indirect.byComponentKey).toEqual({});
  });

  test('lists a route once however many edges reach the same component', () => {
    const duplicated = buildComponentUsageIndex(
      graphOf(
        [CHECKOUT_ROUTE, TOTAL_ROW],
        [
          relationshipOf({
            id: 'rel_one',
            type: 'RENDERS',
            sourceId: 'route_checkout',
            targetId: 'component_total_row',
          }),
          relationshipOf({
            id: 'rel_two',
            type: 'CONTAINS',
            sourceId: 'route_checkout',
            targetId: 'component_total_row',
          }),
        ],
      ),
    );

    expect(duplicated.byComponentKey['src/components/checkout/TotalRow.tsx::TotalRow']).toHaveLength(
      1,
    );
  });
});
