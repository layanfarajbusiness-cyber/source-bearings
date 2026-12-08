/**
 * What each overlay says, and what it refuses to say.
 *
 * The parity suite next door proves the X-ray does not become a second
 * renderer. This one proves the annotations are worth drawing: that a
 * component boundary is drawn from a resolved declaration rather than from a
 * name, that an error branch is reported as something the source defines
 * rather than something that happens, and that a page with hundreds of
 * annotatable elements produces a bounded overlay which says how much it left
 * out instead of quietly showing a tenth of the page.
 */
import { describe, expect, test } from 'vitest';
import type { StaticPageModel, StaticPageNode } from '@procli/contracts';

import {
  MAX_ANNOTATED_NODES,
  XRAY_OVERLAYS,
  overlayAnnotations,
  overlayPlan,
} from '../../../apps/web/src/features/builder-only/page-view/xray';
import { findNode } from '../../../apps/web/src/features/builder-only/page-view/selection';
import { checkoutPageModel } from '../inspector/fixtures';

const model = checkoutPageModel();

function annotations(nodeId: string, overlay: Parameters<typeof overlayAnnotations>[2]) {
  const node = findNode(model, nodeId);
  if (!node) throw new Error(`no node ${nodeId}`);
  return overlayAnnotations(model, node, overlay, {});
}

describe('every overlay', () => {
  test('has a legend that explains its marks in words', () => {
    for (const overlay of XRAY_OVERLAYS) {
      expect(overlay.legend.length).toBeGreaterThan(1);
      for (const line of overlay.legend) expect(line).toContain('—');
    }
  });

  test('carries a derivation word on every annotation it draws', () => {
    // Confidence is never carried by a tint alone: the reader most likely to
    // be checking it is the one least able to see one.
    for (const overlay of XRAY_OVERLAYS) {
      for (const nodeId of ['n_form', 'n_submit', 'n_continue', 'n_email_error', 'n_widget']) {
        for (const annotation of annotations(nodeId, overlay.id)) {
          expect(annotation.derivation, `${overlay.id}/${nodeId}`).toBeTruthy();
        }
      }
    }
  });
});

describe('component boundaries', () => {
  test('name the declaration the source resolved, not only the call-site name', () => {
    const drawn = annotations('n_form', 'COMPONENT_BOUNDARIES');

    expect(drawn.find((line) => line.term === 'Declared in')?.detail).toContain(
      'src/components/checkout/CheckoutForm.tsx',
    );
  });

  test('report reuse only where two nodes resolve to one declaration', () => {
    const summary = annotations('n_summary', 'COMPONENT_BOUNDARIES');
    expect(summary.find((line) => line.term === 'Used more than once')?.detail).toContain('2 times');

    const form = annotations('n_form', 'COMPONENT_BOUNDARIES');
    expect(form.some((line) => line.term === 'Used more than once')).toBe(false);
  });

  test('mark a component that could not be followed as an unresolved boundary', () => {
    const widget = annotations('n_widget', 'COMPONENT_BOUNDARIES');

    expect(widget.find((line) => line.term === 'Unresolved boundary')?.derivation).toBe('UNKNOWN');
    expect(widget.some((line) => line.term === 'Declared in')).toBe(false);
  });
});

describe('layout inheritance', () => {
  test('marks a layout, and marks where the page’s own content starts', () => {
    expect(annotations('n_layout_shop', 'LAYOUT_INHERITANCE')[0]?.term).toBe('Layout');
    expect(annotations('n_page', 'LAYOUT_INHERITANCE')[0]?.term).toBe('Page content');
  });

  test('says which layout an inherited element came from', () => {
    const node = findNode(model, 'n_heading');
    if (!node) throw new Error('fixture changed');

    const drawn = overlayAnnotations(model, node, 'LAYOUT_INHERITANCE', {
      layoutName: 'ShopLayout',
    });

    expect(drawn[0]).toMatchObject({ term: 'Inherited from', detail: 'ShopLayout' });
  });
});

describe('conditions', () => {
  test('say plainly when nothing governs an element', () => {
    expect(annotations('n_heading', 'CONDITIONS')[0]?.term).toBe('Always shown');
  });

  test('keep the expression beside the plain reading, and name the alternatives', () => {
    const drawn = annotations('n_empty', 'CONDITIONS');

    expect(drawn[0]?.detail).toContain('cart.items.length === 0');
    expect(drawn.find((line) => line.term === 'Alternative')?.detail).toContain('Cart has items');
  });

  test('mark a branch that cannot be decided without running the application', () => {
    const drawn = annotations('n_banner', 'CONDITIONS');

    expect(drawn.find((line) => line.term === 'Runtime dependent')?.derivation).toBe('UNKNOWN');
  });
});

describe('errors and validation', () => {
  test('report a message as something the source defines, never as something observed', () => {
    const drawn = annotations('n_email_error', 'ERRORS_AND_VALIDATION');

    expect(drawn[0]?.term).toBe('Validation');
    expect(drawn[0]?.detail).toContain('The source defines the message "Email is required"');
    expect(drawn[0]?.detail).toContain('never ran it');
  });

  test('read a required field from the resolved properties rather than from its name', () => {
    const drawn = annotations('n_email', 'ERRORS_AND_VALIDATION');

    expect(drawn.some((line) => line.term === 'Validation')).toBe(true);
  });

  test('mark a destination the snapshot does not contain as broken', () => {
    const drawn = annotations('n_legacy', 'ERRORS_AND_VALIDATION');

    expect(drawn.find((line) => line.term.startsWith('Broken'))?.derivation).toBe('BROKEN');
  });

  test('say nothing at all about an element with no error branch', () => {
    expect(annotations('n_heading', 'ERRORS_AND_VALIDATION')).toEqual([]);
  });
});

describe('navigation targets', () => {
  test('never echo a scheme a browser would run back at the reader', () => {
    const hostile: StaticPageModel = {
      ...model,
      actions: [
        {
          id: 'ac_dynamic',
          kind: 'NAVIGATE',
          label: 'Continue',
          unresolvedTarget: 'javascript:alert(document.cookie)',
          derivation: 'UNKNOWN',
          evidence: [],
          limitationCodes: [],
        },
      ],
    };

    const node = findNode(hostile, 'n_continue');
    if (!node) throw new Error('fixture changed');
    const drawn = overlayAnnotations(hostile, node, 'NAVIGATION_TARGETS', {});

    expect(drawn[0]?.detail).not.toContain('alert');
    expect(drawn[0]?.detail).toContain('javascript');
  });
});

/* ------------------------------------------------------------------ density */

/** A page with more annotatable elements than any overlay should draw at once. */
function densePage(count: number): StaticPageModel {
  const children: StaticPageNode[] = Array.from({ length: count }, (_unused, index) => ({
    id: `n_row_${String(index)}`,
    kind: 'TEXT' as const,
    sourceName: 'Row',
    text: { literal: `Row ${String(index)}`, derivation: 'PROVEN' as const },
    styles: [],
    actionIds: [],
    stateIds: [],
    children: [],
    derivation: 'PROVEN' as const,
    evidence: [],
    limitationCodes: [],
  }));

  return {
    ...model,
    roots: [
      {
        id: 'n_dense_page',
        kind: 'PAGE',
        sourceName: 'DensePage',
        styles: [],
        actionIds: [],
        stateIds: [],
        derivation: 'PROVEN',
        evidence: [],
        limitationCodes: [],
        children: [
          {
            id: 'n_dense_region',
            kind: 'REGION',
            sourceName: 'Rows',
            styles: [],
            actionIds: [],
            stateIds: [],
            derivation: 'PROVEN',
            evidence: [],
            limitationCodes: [],
            children,
          },
        ],
      },
    ],
    states: [],
    actions: [],
  };
}

describe('dense pages', () => {
  test('draw every annotation while the page is small enough to read', () => {
    const plan = overlayPlan(model, 'COMPONENT_BOUNDARIES');

    expect(plan.summary).toBeUndefined();
    expect(plan.annotate.size).toBe(plan.total);
  });

  test('bound the overlay rather than labelling hundreds of elements', () => {
    const plan = overlayPlan(densePage(400), 'COMPONENT_BOUNDARIES');

    expect(plan.total).toBeGreaterThan(MAX_ANNOTATED_NODES);
    expect(plan.annotate.size).toBeLessThanOrEqual(MAX_ANNOTATED_NODES);
  });

  test('always say how much was left out, so a partial overlay is never mistaken for a complete one', () => {
    const plan = overlayPlan(densePage(400), 'COMPONENT_BOUNDARIES');

    expect(plan.summary).toContain(String(plan.total));
    expect(plan.summary).toContain('select');
  });

  test('narrow to the region around the selection rather than to the top of the page', () => {
    const dense = densePage(400);
    const plan = overlayPlan(dense, 'COMPONENT_BOUNDARIES', { selectedNodeId: 'n_row_390' });

    // A reader who selected something near the end of a long page is asking
    // about that, not about the first forty rows of chrome.
    expect(plan.annotate.has('n_row_390')).toBe(true);
    expect(plan.summary).toContain('around your selection');
  });

  test('count only the elements the chosen state actually draws', () => {
    const hidden = overlayPlan(model, 'CONDITIONS', { selectedStateId: 'st_empty_cart' });
    const shown = overlayPlan(model, 'CONDITIONS', { selectedStateId: 'st_has_items' });

    expect(hidden.annotate.has('n_empty')).toBe(true);
    expect(hidden.annotate.has('n_submit')).toBe(false);
    expect(shown.annotate.has('n_submit')).toBe(true);
  });
});
