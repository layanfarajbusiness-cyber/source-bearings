/**
 * Evidence: all of it, in the right groups, and joined into a chain that only
 * ever walks links Procli actually established.
 *
 * Three failures are guarded here, and each one has cost somebody something in
 * a product like this before.
 *
 * Showing one reference. A control carries the line it is written on, the line
 * its component is declared on, the condition that shows it, and the handler
 * it is wired to. A reader sent to the first and given paths for the rest is
 * being asked to do the joining themselves.
 *
 * Grouping by words. A grouping that reads the label and files anything
 * containing "declared" under declarations works until an extractor is
 * reworded, then quietly files handlers under styles.
 *
 * Chaining by name. `CheckoutForm` is not established as being declared in
 * `CheckoutForm.tsx` because the two strings look alike — it is established
 * because the extractor followed the import. Where it could not, the chain has
 * to stop rather than guess.
 */
import { describe, expect, test } from 'vitest';

import {
  evidenceForNode,
  evidenceLocation,
  groupEvidence,
} from '../../../apps/web/src/features/builder-only/inspector/evidence-roles';
import {
  canonicalComponentKey,
  componentIdentity,
  isSameComponent,
} from '../../../apps/web/src/features/builder-only/inspector/component-identity';
import { buildEvidenceChain } from '../../../apps/web/src/features/builder-only/inspector/evidence-chain';
import { findNode } from '../../../apps/web/src/features/builder-only/page-view/selection';
import { CHECKOUT_ROUTE_NAMES, EV, checkoutPageModel } from './fixtures';

const model = checkoutPageModel();

function nodeById(id: string) {
  const node = findNode(model, id);
  if (!node) throw new Error(`fixture has no node ${id}`);
  return node;
}

describe('every reference behind an element', () => {
  test('collects the call site, the declaration, the condition, the action and the styling', () => {
    const entries = evidenceForNode(model, nodeById('n_form'));

    expect(entries.map((entry) => [entry.role, entry.ref.id])).toEqual([
      ['COMPONENT_CALL_SITE', EV.formCall.id],
      ['COMPONENT_DEFINITION', EV.formDecl.id],
      ['CONDITION', EV.hasItems.id],
      ['STYLE', EV.style.id],
    ]);
  });

  test('says why each range is relevant, so a code window is never unexplained', () => {
    for (const entry of evidenceForNode(model, nodeById('n_submit'))) {
      expect(entry.relevance.length).toBeGreaterThan(20);
      expect(entry.relevance).toMatch(/\.$/);
    }
  });

  test('lists a range once even when two things point at it', () => {
    const entries = evidenceForNode(model, nodeById('n_submit'));
    const ids = entries.map((entry) => entry.ref.id);

    expect(new Set(ids).size).toBe(ids.length);
    // The button's own line is also where its action is bound; it is the
    // element's line, and the action group holds the action's other range.
    expect(ids).toContain(EV.submit.id);
    expect(ids).toContain(EV.submitAction.id);
  });

  test('classifies a plain element as an element rather than as a component', () => {
    const entries = evidenceForNode(model, nodeById('n_heading'));
    expect(entries.map((entry) => entry.role)).toEqual(['ELEMENT']);
  });

  test('groups references in a fixed order and leaves empty groups out', () => {
    const groups = groupEvidence(evidenceForNode(model, nodeById('n_form')));

    expect(groups.map((group) => group.role)).toEqual([
      'COMPONENT_CALL_SITE',
      'COMPONENT_DEFINITION',
      'CONDITION',
      'STYLE',
    ]);
    for (const group of groups) expect(group.entries.length).toBeGreaterThan(0);
  });

  test('quotes a location a reader can check, and none at all when it was redacted', () => {
    expect(evidenceLocation(EV.formDecl)).toBe('src/components/checkout/CheckoutForm.tsx:14-72');
    expect(evidenceLocation(EV.heading)).toBe('src/app/(shop)/checkout/page.tsx:18');
    expect(evidenceLocation(EV.redacted)).toBeUndefined();
  });
});

describe('component identity', () => {
  test('is the declaring file and symbol, not the name at the call site', () => {
    const identity = componentIdentity(nodeById('n_form'));

    expect(identity).not.toBeNull();
    expect(identity?.key).toBe(
      canonicalComponentKey('src/components/checkout/CheckoutForm.tsx', 'CheckoutForm'),
    );
    expect(identity?.evidenceId).toBe(EV.formDecl.id);
  });

  test('is nothing at all when the component was never resolved', () => {
    // `PaymentWidget` has a name and no declaration Procli could read. A key
    // invented from its name would let it match another `PaymentWidget`
    // somewhere else in the repository, which is the false reuse claim this
    // whole module exists to make impossible.
    expect(componentIdentity(nodeById('n_widget'))).toBeNull();
    expect(componentIdentity(nodeById('n_heading'))).toBeNull();
  });

  test('matches two uses of one component and refuses two look-alikes', () => {
    expect(isSameComponent(nodeById('n_summary'), nodeById('n_form_summary'))).toBe(true);
    expect(isSameComponent(nodeById('n_summary'), nodeById('n_form'))).toBe(false);
    // Same name, no declaration: never the same component.
    expect(isSameComponent(nodeById('n_widget'), nodeById('n_widget'))).toBe(false);
  });
});

describe('the evidence chain', () => {
  test('walks from the element to the component, its declaration, its action and its route', () => {
    const chain = buildEvidenceChain(model, nodeById('n_submit'), {
      routeNames: CHECKOUT_ROUTE_NAMES,
    });

    expect(chain.map((step) => step.kind)).toEqual([
      'SELECTED',
      'RENDERED_BY',
      'DEFINED_IN',
      'WIRED_TO',
    ]);
    expect(chain[1]?.text).toContain('CheckoutForm');
    expect(chain[2]?.text).toContain('src/components/checkout/CheckoutForm.tsx');
    expect(chain[3]?.text).toContain('Place the order');
  });

  test('gives every step the evidence that establishes it', () => {
    const chain = buildEvidenceChain(model, nodeById('n_back'), {
      routeNames: CHECKOUT_ROUTE_NAMES,
    });

    for (const step of chain) {
      if (step.kind === 'STOPS_HERE') expect(step.evidenceId).toBeUndefined();
      else expect(step.evidenceId).toBeTruthy();
    }
  });

  test('names the destination route a resolved action lands on', () => {
    const chain = buildEvidenceChain(model, nodeById('n_back'), {
      routeNames: CHECKOUT_ROUTE_NAMES,
    });

    expect(chain.find((step) => step.kind === 'LANDS_ON')?.text).toContain('/cart');
  });

  test('stops where the destination is built at runtime instead of inventing one', () => {
    const chain = buildEvidenceChain(model, nodeById('n_continue'), {
      routeNames: CHECKOUT_ROUTE_NAMES,
    });

    const stop = chain.find((step) => step.kind === 'STOPS_HERE');
    expect(stop?.text).toContain('${step}');
    expect(chain.some((step) => step.kind === 'LANDS_ON')).toBe(false);
  });

  test('stops where a component could not be followed to a declaration', () => {
    const chain = buildEvidenceChain(model, nodeById('n_widget'));

    expect(chain.some((step) => step.kind === 'DEFINED_IN')).toBe(false);
    expect(chain.find((step) => step.kind === 'STOPS_HERE')?.text).toContain('PaymentWidget');
  });

  test('never turns a scheme a browser would run into something that reads as a destination', () => {
    const hostile = {
      ...model,
      actions: [
        {
          id: 'ac_dynamic',
          kind: 'NAVIGATE' as const,
          label: 'Continue',
          unresolvedTarget: 'javascript:alert(1)',
          derivation: 'UNKNOWN' as const,
          evidence: [EV.dynamicLink],
          limitationCodes: [],
        },
      ],
    };

    const chain = buildEvidenceChain(hostile, nodeById('n_continue'));
    const stop = chain.find((step) => step.kind === 'STOPS_HERE');

    expect(stop?.text).not.toContain('alert(1)');
    expect(stop?.text).toContain('javascript');
  });
});
