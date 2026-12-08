/**
 * The whole walk, end to end: click an element, read why it is there, open the
 * exact lines, and follow it to the route it leads to.
 *
 * Each of the pieces has its own file. This one exists because the pieces
 * passing separately has never been the hard part — the product's claim is
 * that a non-coder can start at something they can see and finish at the code
 * that produced it without being told where to look, and that claim is only
 * testable across the seams.
 *
 * It also checks the two things a reader would notice immediately and no unit
 * test would: that the plain answer comes before the technical detail in the
 * rendered panel, and that a destination opens a route inside Source Bearings rather
 * than navigating the application being analysed.
 */
import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, test } from 'vitest';

import { InspectorPanel } from '../../../apps/web/src/features/builder-only/inspector/InspectorPanel';
import { buildInspectorView } from '../../../apps/web/src/features/builder-only/inspector/inspector-model';
import { routeWorkspaceHref } from '../../../apps/web/src/features/builder-only/routes/workspace-url';
import {
  CHECKOUT_COMMIT,
  CHECKOUT_ROUTE_NAMES,
  checkoutExcerpts,
  checkoutPageModel,
} from './fixtures';

const model = checkoutPageModel();
const BASE = '/understand/workspace/p_shop/routes';

function panel(selectedNodeId: string, selectedEvidenceId?: string): string {
  return renderToStaticMarkup(
    React.createElement(InspectorPanel, {
      model,
      selectedNodeId,
      selectedEvidenceId,
      routeNames: CHECKOUT_ROUTE_NAMES,
      excerpts: checkoutExcerpts(),
      repository: 'acme/shop',
      commitSha: CHECKOUT_COMMIT,
      routeHref: (routeSubjectId: string) => routeWorkspaceHref(BASE, routeSubjectId),
    }),
  );
}

describe('from a control to the code behind it', () => {
  const html = panel('n_submit');

  test('says what it is in a sentence before it says anything technical', () => {
    const answer = html.indexOf('This is a control reading');
    const technical = html.indexOf('Written in the source as');

    expect(answer).toBeGreaterThan(-1);
    expect(answer).toBeLessThan(technical);
  });

  test('says when it appears, with the condition as written', () => {
    expect(html).toContain('When the cart contains at least one item');
    expect(html).toContain('cart.items.length &gt; 0');
  });

  test('says what the source wires to it', () => {
    expect(html).toContain('Place the order');
    expect(html).toContain('server action');
  });

  test('shows the chain from the element to the declaration and the action', () => {
    expect(html).toContain('is rendered by');
    expect(html).toContain('src/components/checkout/CheckoutForm.tsx');
  });

  test('opens on the element’s own lines and offers the rest', () => {
    expect(html).toContain('Reference 1 of');
    expect(html).toContain('Next reference');
  });

  test('can be pointed at the server action’s own file', () => {
    const atAction = panel('n_submit', 'ev_submit_action');

    expect(atAction).toContain('src/app/actions/orders.ts');
    expect(atAction).toContain('export async function submitOrder');
  });

  test('defines the words it uses rather than assuming them', () => {
    expect(html).toContain('A function the source marks as running on the server');
  });
});

describe('from a link to the route it leads to', () => {
  const html = panel('n_back');

  test('names the destination route and offers to open it inside Source Bearings', () => {
    expect(html).toContain('/cart');
    expect(html).toContain('Open this route in Source Bearings');
    expect(html).toContain(`href="${BASE}?route=route_cart"`);
  });

  test('never turns the replica into the application being analysed', () => {
    // Nothing in the panel links off to the customer's own site, and nothing
    // in it links to an unresolved literal.
    expect(html).not.toContain('href="/cart"');
    expect(html).not.toContain('href="/old-checkout"');
  });
});

describe('an element whose answers are mostly absences', () => {
  const html = panel('n_widget');

  test('still answers all nine questions, each saying which kind of absence it is', () => {
    const keys = [...html.matchAll(/data-section="([A-Z_]+)"/g)].map((match) => match[1]);

    expect(keys).toHaveLength(9);
    expect(html).toContain('Not analysed');
    expect(html).toContain('Nothing found');
  });

  test('explains the limitation in words and keeps its code', () => {
    expect(html).toContain('could not follow it to a definition it can read');
    expect(html).toContain('COMPONENT_NOT_RESOLVED');
  });
});

describe('the panel and the model it is built from', () => {
  test('never changes the model it was handed', () => {
    const before = JSON.stringify(model);
    panel('n_submit');
    buildInspectorView(model, 'n_form', { routeNames: CHECKOUT_ROUTE_NAMES });

    expect(JSON.stringify(model)).toBe(before);
  });

  test('renders the same panel twice for the same selection', () => {
    expect(panel('n_form')).toBe(panel('n_form'));
  });
});
