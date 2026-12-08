/**
 * Reaching the explanation without a mouse, and keeping it usable on a page
 * with thousands of elements.
 *
 * Both are the same kind of requirement: the inspector is only worth anything
 * if a reader can actually get to it. A panel that can be read only by
 * pointing at things excludes the readers most dependent on being told what a
 * page contains, and a panel that takes a second to open on a real page is one
 * people stop opening.
 *
 * The scale numbers here are generous on purpose. They are a regression fence
 * against work that grows with the square of the page — a walk inside a walk,
 * an ancestor search per node — not a benchmark. A machine ten times slower
 * than this one should still pass them.
 */
import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, test } from 'vitest';
import type { StaticPageModel, StaticPageNode } from '@procli/contracts';

import { InspectorPanel } from '../../../apps/web/src/features/builder-only/inspector/InspectorPanel';
import { buildInspectorView } from '../../../apps/web/src/features/builder-only/inspector/inspector-model';
import { overlayPlan } from '../../../apps/web/src/features/builder-only/page-view/xray';
import { moveSelection, visibleNodes } from '../../../apps/web/src/features/builder-only/page-view/selection';
import { CHECKOUT_COMMIT, CHECKOUT_ROUTE_NAMES, checkoutExcerpts, checkoutPageModel } from './fixtures';

const model = checkoutPageModel();

const html = renderToStaticMarkup(
  React.createElement(InspectorPanel, {
    model,
    selectedNodeId: 'n_submit',
    routeNames: CHECKOUT_ROUTE_NAMES,
    excerpts: checkoutExcerpts(),
    repository: 'acme/shop',
    commitSha: CHECKOUT_COMMIT,
  }),
);

describe('reaching the panel', () => {
  test('gives every section a heading a reader can move between', () => {
    expect([...html.matchAll(/<h4 class="pc-inspector__label"/g)]).toHaveLength(9);
  });

  test('makes the breadcrumb operable rather than decorative', () => {
    // Each ancestor is a button, so a keyboard reaches the containing element
    // without going back to the page and hunting for it.
    expect(html).toContain('pc-inspector__crumbbutton');
    expect(html).toContain('aria-current="true"');
  });

  test('names the evidence navigation and announces which reference is open', () => {
    expect(html).toContain('aria-label="Evidence navigation"');
    expect(html).toContain('aria-live="polite"');
  });

  test('reads each source line aloud with its number, which is hidden from sight', () => {
    // The number beside a line is decoration for a sighted reader and the only
    // way to place a line for a listening one, so it is both.
    expect(html).toContain('aria-hidden="true"');
    expect(html).toContain('pc-source__sr');
    expect(html).toContain('part of the cited range');
  });

  test('says every state in words as well as in styling', () => {
    // Nothing here is carried by colour: each derivation is a word, each
    // unanswered section is a word, each limitation is a sentence.
    const unanswered = [...html.matchAll(/data-availability="([A-Z_]+)"/g)].map((m) => m[1]);

    for (const availability of unanswered) {
      if (availability === 'ANSWERED') continue;
      expect(html).toContain('pc-inspector__flag');
      expect(html).toContain('pc-inspector__meaning');
    }
    expect(html).toContain('pc-inspector__derivationword');
  });

  test('offers no control that does nothing', () => {
    // Every button in the panel either moves the selection, steps through
    // evidence, or copies something that exists.
    const buttons = [...html.matchAll(/<button[^>]*class="([^"]+)"/g)].map((m) => m[1]);

    for (const className of buttons) {
      expect(
        ['pc-inspector__crumbbutton', 'pc-inspector__detailbutton', 'pc-evidence__step', 'pc-evidence__copy'].some(
          (known) => className?.includes(known),
        ),
      ).toBe(true);
    }
  });
});

/* -------------------------------------------------------------------- scale */

/** A page with `count` sibling rows inside a nesting `depth` levels deep. */
function largePage(count: number, depth: number): StaticPageModel {
  function nest(level: number, children: readonly StaticPageNode[]): StaticPageNode {
    const node: StaticPageNode = {
      id: `n_level_${String(level)}`,
      kind: 'REGION',
      sourceName: `Level${String(level)}`,
      styles: [],
      actionIds: [],
      stateIds: [],
      children,
      derivation: 'PROVEN',
      evidence: [
        {
          id: `ev_level_${String(level)}`,
          origin: 'REPOSITORY',
          label: 'level',
          path: `src/levels/Level${String(level)}.tsx`,
          startLine: 1,
          endLine: 2,
          symbolName: `Level${String(level)}`,
        },
      ],
      limitationCodes: [],
    };
    return level === 0 ? node : nest(level - 1, [node]);
  }

  const rows: StaticPageNode[] = Array.from({ length: count }, (_unused, index) => ({
    id: `n_row_${String(index)}`,
    kind: 'TEXT' as const,
    sourceName: 'Row',
    text: { literal: `Row ${String(index)}`, derivation: 'PROVEN' as const },
    styles: [],
    actionIds: [],
    stateIds: [],
    children: [],
    derivation: 'PROVEN' as const,
    evidence: [
      {
        id: `ev_row_${String(index)}`,
        origin: 'REPOSITORY' as const,
        label: 'row',
        path: 'src/Rows.tsx',
        startLine: index + 1,
        endLine: index + 1,
      },
    ],
    limitationCodes: [],
  }));

  return {
    ...model,
    roots: [
      {
        id: 'n_big_page',
        kind: 'PAGE',
        sourceName: 'BigPage',
        styles: [],
        actionIds: [],
        stateIds: [],
        derivation: 'PROVEN',
        evidence: [],
        limitationCodes: [],
        children: [nest(depth, rows)],
      },
    ],
    states: [],
    actions: [],
  };
}

function elapsed(work: () => void): number {
  const started = performance.now();
  work();
  return performance.now() - started;
}

describe('a page with thousands of elements', () => {
  const big = largePage(3000, 25);

  test('walks the page once to find what is on screen', () => {
    expect(elapsed(() => visibleNodes(big))).toBeLessThan(250);
  });

  test('builds an inspector for one element without reading the whole page repeatedly', () => {
    expect(
      elapsed(() => {
        buildInspectorView(big, 'n_row_2999', { routeNames: CHECKOUT_ROUTE_NAMES });
      }),
    ).toBeLessThan(500);
  });

  test('plans a bounded overlay rather than annotating everything', () => {
    let size = 0;
    const took = elapsed(() => {
      size = overlayPlan(big, 'COMPONENT_BOUNDARIES', { selectedNodeId: 'n_row_2999' }).annotate.size;
    });

    expect(size).toBeLessThanOrEqual(40);
    // Linear in the page, not quadratic: the first version of this walked the
    // ancestors of every node and took most of half a second here.
    expect(took).toBeLessThan(250);
  });

  test('moves the selection in constant-feeling time', () => {
    expect(
      elapsed(() => {
        moveSelection(big, 'n_row_1500', 'NEXT');
      }),
    ).toBeLessThan(250);
  });

  test('renders the panel for a deeply nested element', () => {
    expect(
      elapsed(() => {
        renderToStaticMarkup(
          React.createElement(InspectorPanel, { model: big, selectedNodeId: 'n_row_10' }),
        );
      }),
    ).toBeLessThan(1000);
  });
});
