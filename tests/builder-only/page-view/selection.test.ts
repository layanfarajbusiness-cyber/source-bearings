/**
 * One selection, reachable from a keyboard and survivable across commits.
 *
 * Two properties are asserted here and both are about trust rather than
 * convenience. Movement follows the order the page is drawn in, so the
 * keyboard and the mouse reach the same elements in the same sequence — a
 * keyboard order that disagrees with the visual one is a different page for
 * the reader who cannot use a mouse. And a selection that arrives from outside
 * is resolved rather than assumed: a shared link outlives the commit it was
 * made on, and an element hidden by the current state is a different problem
 * from one that no longer exists.
 */
import { describe, expect, test } from 'vitest';

import {
  ancestorsOf,
  breadcrumbOf,
  findNode,
  moveSelection,
  resolveSelection,
  visibleNodes,
} from '../../../apps/web/src/features/builder-only/page-view/selection';
import { checkoutPageModel } from '../inspector/fixtures';

const model = checkoutPageModel();

describe('what is on screen', () => {
  test('lists the drawn nodes in the order the page draws them', () => {
    const order = visibleNodes(model).map((node) => node.id);

    expect(order.slice(0, 4)).toEqual(['n_layout_root', 'n_layout_shop', 'n_page', 'n_heading']);
  });

  test('leaves out what the chosen state does not draw', () => {
    const empty = visibleNodes(model, 'st_empty_cart').map((node) => node.id);

    expect(empty).toContain('n_empty');
    expect(empty).not.toContain('n_form');
    expect(empty).not.toContain('n_submit');
  });
});

describe('moving the selection', () => {
  test('goes to the next and previous element in drawing order', () => {
    expect(moveSelection(model, 'n_heading', 'NEXT', 'st_has_items')).toBe('n_form');
    expect(moveSelection(model, 'n_heading', 'PREVIOUS', 'st_has_items')).toBe('n_page');
  });

  test('goes out to the containing element and in to the first child', () => {
    expect(moveSelection(model, 'n_submit', 'PARENT', 'st_has_items')).toBe('n_form');
    expect(moveSelection(model, 'n_form', 'FIRST_CHILD', 'st_has_items')).toBe('n_email');
  });

  test('stays put at the ends rather than wrapping around', () => {
    const order = visibleNodes(model).map((node) => node.id);
    const last = order[order.length - 1] as string;

    expect(moveSelection(model, last, 'NEXT')).toBeUndefined();
    expect(moveSelection(model, 'n_layout_root', 'PREVIOUS')).toBeUndefined();
    expect(moveSelection(model, 'n_heading', 'FIRST_CHILD')).toBeUndefined();
    // A selection the state does not draw does not move at all.
    expect(moveSelection(model, 'n_submit', 'NEXT', 'st_empty_cart')).toBeUndefined();
  });

  test('never moves to an element the chosen state does not draw', () => {
    // The parent of the form's submit button is the form, and in the empty-cart
    // state the form is not on screen. Moving there would make the highlight
    // vanish with no explanation.
    expect(moveSelection(model, 'n_submit', 'PARENT', 'st_empty_cart')).toBeUndefined();
  });

  test('starts somewhere sensible when nothing is selected yet', () => {
    expect(moveSelection(model, undefined, 'NEXT')).toBe('n_layout_root');
  });
});

describe('where an element sits', () => {
  test('gives the containing chain outermost first', () => {
    expect(ancestorsOf(model, 'n_submit').map((node) => node.id)).toEqual([
      'n_layout_root',
      'n_layout_shop',
      'n_page',
      'n_form',
    ]);
  });

  test('ends a breadcrumb with the element itself', () => {
    const crumbs = breadcrumbOf(model, 'n_submit').map((node) => node.id);

    expect(crumbs[crumbs.length - 1]).toBe('n_submit');
  });

  test('gives no breadcrumb for an element that is not there', () => {
    expect(breadcrumbOf(model, 'n_gone')).toEqual([]);
    expect(findNode(model, 'n_gone')).toBeUndefined();
  });
});

describe('a selection that arrived from a URL', () => {
  test('is used when it names something drawn right now', () => {
    expect(resolveSelection(model, 'n_heading')).toEqual({
      status: 'SELECTED',
      nodeId: 'n_heading',
    });
  });

  test('is reported as stale rather than quietly dropped', () => {
    expect(resolveSelection(model, 'n_from_last_week')).toEqual({
      status: 'NOT_IN_THIS_PAGE',
      requestedNodeId: 'n_from_last_week',
    });
  });

  test('says when the element exists but this state does not draw it, and which state does', () => {
    expect(resolveSelection(model, 'n_submit', 'st_empty_cart')).toEqual({
      status: 'HIDDEN_IN_THIS_STATE',
      requestedNodeId: 'n_submit',
      shownInStateId: 'st_has_items',
    });
  });

  test('reports nothing selected as nothing selected', () => {
    expect(resolveSelection(model, undefined)).toEqual({ status: 'NONE' });
  });
});
