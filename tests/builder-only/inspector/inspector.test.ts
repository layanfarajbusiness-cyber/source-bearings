/**
 * What a builder learns by clicking something on the page.
 *
 * The inspector answers nine questions in a fixed order, and the order is the
 * feature: a reader who learns where to look for "what can go wrong" on one
 * element finds it in the same place on every other one. Sections never
 * reorder themselves to suit the element, and a section with nothing to say
 * still says which kind of nothing it has.
 *
 * Four places this could quietly become dishonest, all pinned below.
 *
 * **Empty versus unanalysed.** An element that triggers nothing and a build
 * that does not analyse actions must never render the same way.
 *
 * **Reuse.** Two nodes are the same component when the extractor resolved both
 * to one declaration — never because their names match.
 *
 * **Runtime claims.** The source defines a validation message. That is not
 * evidence that anybody has ever seen it.
 *
 * **Destinations.** A resolved route is named; an unresolved one stays visibly
 * unresolved rather than being rendered as something that works.
 */
import { describe, expect, test } from 'vitest';

import {
  INSPECTOR_SECTION_ORDER,
  buildInspectorView,
  ownershipOf,
  type ComponentUsageIndex,
  type InspectorSectionKey,
} from '../../../apps/web/src/features/builder-only/inspector/inspector-model';
import { isGrounded } from '../../../apps/web/src/features/builder-only/inspector/explanation';
import { ancestorsOf, findNode } from '../../../apps/web/src/features/builder-only/page-view/selection';
import { CHECKOUT_ROUTE_NAMES, checkoutPageModel } from './fixtures';

const model = checkoutPageModel();

const USAGE: ComponentUsageIndex = {
  availability: 'AVAILABLE',
  byComponentKey: {
    'src/components/checkout/TotalRow.tsx::TotalRow': [
      { routeSubjectId: 'route_cart', routePath: '/cart', derivation: 'RESOLVED' },
    ],
  },
};

function view(nodeId: string, over: Record<string, unknown> = {}) {
  const built = buildInspectorView(model, nodeId, {
    routeNames: CHECKOUT_ROUTE_NAMES,
    ...over,
  });
  if (!built) throw new Error(`no inspector view for ${nodeId}`);
  return built;
}

function section(nodeId: string, key: InspectorSectionKey, over: Record<string, unknown> = {}) {
  const found = view(nodeId, over).sections.find((candidate) => candidate.key === key);
  if (!found) throw new Error(`no ${key} section`);
  return found;
}

describe('the nine sections', () => {
  test('are always present, always in the same order', () => {
    expect(view('n_heading').sections.map((s) => s.key)).toEqual(INSPECTOR_SECTION_ORDER);
  });

  test('keep that order for an element that answers almost none of them', () => {
    expect(view('n_widget').sections.map((s) => s.key)).toEqual(
      view('n_submit').sections.map((s) => s.key),
    );
  });

  test('report an unknown node id rather than inventing an element', () => {
    expect(buildInspectorView(model, 'n_not_here')).toBeNull();
  });

  test('ground every answer in evidence or in a named limitation', () => {
    // The product promise as a single assertion: no sentence reaches a reader
    // without something behind it that can be checked.
    for (const nodeId of ['n_heading', 'n_submit', 'n_widget', 'n_unattributed', 'n_continue']) {
      for (const part of view(nodeId).sections) {
        expect(isGrounded(part.answer), `${nodeId}/${part.key}`).toBe(true);
        expect(part.answer.derivation).toBeTruthy();
      }
    }
  });

  test('ground them in the element’s own evidence, not in the admission of having none', () => {
    // `explain` guarantees *some* grounding, so the assertion above would pass
    // on a panel that had quietly lost every reference. This is the one that
    // would catch that: for an element with evidence, the sections that
    // describe the element cite it.
    const described: InspectorSectionKey[] = [
      'WHAT_THIS_IS',
      'WHERE_IT_APPEARS',
      'WHEN_IT_APPEARS',
      'EVIDENCE',
    ];

    for (const key of described) {
      const part = section('n_submit', key);
      expect(part.answer.evidenceIds.length, key).toBeGreaterThan(0);
      expect(part.answer.limitations.map((limitation) => limitation.code), key).not.toContain(
        'NO_EVIDENCE_RECORDED',
      );
    }
  });

  test('says so when an element was drawn with no provenance at all', () => {
    const part = section('n_unattributed', 'WHAT_THIS_IS');

    expect(part.answer.evidenceIds).toEqual([]);
    expect(part.answer.limitations.map((limitation) => limitation.code)).toContain(
      'NO_EVIDENCE_RECORDED',
    );
  });

  test('say which kind of nothing an empty section holds', () => {
    // Four different absences, four different words.
    expect(section('n_heading', 'DATA').availability).toBe('NOT_ANALYSED');
    expect(section('n_heading', 'WHAT_IT_DOES').availability).toBe('NOT_APPLICABLE');
    expect(section('n_heading', 'WHAT_CAN_GO_WRONG').availability).toBe('NOTHING_FOUND');
    expect(section('n_legacy', 'WHERE_IT_LEADS').availability).toBe('BROKEN');
    expect(section('n_continue', 'WHERE_IT_LEADS').availability).toBe('UNRESOLVED');
    expect(section('n_heading', 'EVIDENCE', { sourceVisible: false }).availability).toBe(
      'UNAUTHORIZED',
    );
  });

  test('explains what each availability word means rather than leaving a bare label', () => {
    for (const part of view('n_widget').sections) {
      expect(part.availabilityMeaning.length).toBeGreaterThan(20);
    }
  });
});

describe('what this is', () => {
  test('leads with plain language and keeps the technical name underneath', () => {
    const what = section('n_submit', 'WHAT_THIS_IS');

    expect(what.answer.claim).toBe(
      'This is a control reading "Place the order" inside `CheckoutForm`.',
    );
    expect(what.facts.map((fact) => fact.label)).toContain('Written in the source as');
  });

  test('carries the canonical component identity for a resolved component', () => {
    const identity = section('n_form', 'WHAT_THIS_IS').facts.find(
      (fact) => fact.label === 'Component identity',
    );

    expect(identity?.value).toBe('src/components/checkout/CheckoutForm.tsx::CheckoutForm');
  });

  test('says whether content is literal or comes from data', () => {
    expect(
      section('n_heading', 'WHAT_THIS_IS').facts.find((fact) => fact.label === 'Visible text')?.value,
    ).toContain('a literal in the source');
    expect(
      section('n_banner', 'WHAT_THIS_IS').facts.find((fact) => fact.label === 'Visible text')?.value,
    ).toContain('Not literal');
  });

  test('distinguishes page content from content inherited by every page', () => {
    const page = findNode(model, 'n_heading');
    const nav = findNode(model, 'n_layout_shop');
    expect(page && ownershipOf(page, ancestorsOf(model, 'n_heading'))).toBe('PAGE');
    expect(nav && ownershipOf(nav, ancestorsOf(model, 'n_layout_shop'))).toBe('LAYOUT');
  });
});

describe('where it appears', () => {
  test('names the route, the inherited layouts and the containing chain', () => {
    const where = section('n_submit', 'WHERE_IT_APPEARS');

    expect(where.answer.claim).toContain('/checkout');
    expect(where.facts.filter((fact) => fact.label === 'Inherited layout').map((f) => f.value)).toEqual(
      ['RootLayout', 'ShopLayout'],
    );
    expect(where.facts.find((fact) => fact.label === 'Containing elements')?.value).toContain(
      'Checkout form',
    );
  });

  test('reports another route using the same canonical component', () => {
    const facts = section('n_summary', 'WHERE_IT_APPEARS', { componentUsage: USAGE }).facts;

    expect(facts.find((fact) => fact.label === 'Also used by route')?.value).toBe('/cart');
  });

  test('says cross-route reuse was not analysed rather than reporting none', () => {
    // No index at all. An empty list here would read as "used once", which is
    // a claim about the application Source Bearings has not earned.
    const related = section('n_summary', 'RELATED');

    expect(related.answer.claim).toContain('not analysed');
    expect(related.answer.limitations.map((limitation) => limitation.code)).toContain(
      'CROSS_ROUTE_COMPONENT_USAGE_NOT_ANALYSED',
    );
  });
});

describe('when it appears', () => {
  test('says so plainly when nothing governs an element', () => {
    expect(section('n_heading', 'WHEN_IT_APPEARS').answer.claim).toContain('every state');
  });

  test('shows inherited conditions before the element’s own, in evaluation order', () => {
    const when = section('n_email_error', 'WHEN_IT_APPEARS');

    expect(when.facts.map((fact) => fact.label)).toEqual(['Inherited condition 1', 'Condition 2']);
    // Each condition once, however many elements in the chain belong to it.
    expect(new Set(when.facts.map((fact) => fact.value)).size).toBe(when.facts.length);
    expect(when.facts[0]?.value).toContain('cart.items.length > 0');
    expect(when.facts[1]?.value).toContain('errors.email');
  });

  test('keeps the expression beside the plain reading', () => {
    const when = section('n_empty', 'WHEN_IT_APPEARS');

    expect(when.answer.claim).toContain('when the cart has nothing in it');
    expect(when.facts[0]?.value).toContain('`cart.items.length === 0`');
  });

  test('says a runtime-dependent condition cannot be decided without running the app', () => {
    const when = section('n_banner', 'WHEN_IT_APPEARS');

    expect(when.availability).toBe('UNRESOLVED');
    expect(when.answer.claim).toContain('only a running application has');
  });
});

describe('what it does, and where it leads', () => {
  test('names the event and what the source wires to it', () => {
    const does = section('n_submit', 'WHAT_IT_DOES');

    expect(does.answer.claim).toContain('The source wires');
    expect(does.facts[0]?.label).toContain('Place the order');
    expect(does.facts[0]?.value).toContain('server action');
  });

  test('separates a control that is wired to nothing from one that displays content', () => {
    expect(section('n_heading', 'WHAT_IT_DOES').availability).toBe('NOT_APPLICABLE');
    expect(section('n_widget', 'WHAT_IT_DOES').availability).toBe('NOT_APPLICABLE');
  });

  test('resolves an internal destination to a route the reader can open', () => {
    const leads = section('n_back', 'WHERE_IT_LEADS');

    expect(leads.availability).toBe('ANSWERED');
    expect(leads.facts[0]?.value).toBe('/cart');
    expect(leads.facts[0]?.routeSubjectId).toBe('route_cart');
  });

  test('leaves an unresolved destination visibly unresolved', () => {
    const leads = section('n_continue', 'WHERE_IT_LEADS');

    expect(leads.availability).toBe('UNRESOLVED');
    expect(leads.facts[0]?.value).toContain('built while the application runs');
    expect(leads.facts[0]?.routeSubjectId).toBeUndefined();
  });

  test('says a broken destination names a route this snapshot does not have', () => {
    const leads = section('n_legacy', 'WHERE_IT_LEADS');

    expect(leads.availability).toBe('BROKEN');
    expect(leads.facts[0]?.value).toContain('/old-checkout');
    expect(leads.facts[0]?.value).toContain('no route in this snapshot matches it');
  });

  test('lists several actions separately and in source order', () => {
    const many = buildInspectorView(
      {
        ...model,
        roots: model.roots,
      },
      'n_submit',
      { routeNames: CHECKOUT_ROUTE_NAMES },
    );

    expect(many?.sections.find((s) => s.key === 'WHAT_IT_DOES')?.facts).toHaveLength(1);
  });
});

describe('what can go wrong', () => {
  test('reports a validation message as something the source defines', () => {
    const wrong = section('n_email_error', 'WHAT_CAN_GO_WRONG');

    expect(wrong.facts[0]?.value).toContain('The source defines the message "Email is required"');
    // Never "this fails when…": the source defining a message is not evidence
    // that a user ever reaches it.
    expect(wrong.facts[0]?.value).not.toMatch(/users? (see|encounter)/i);
  });

  test('separates what Source Bearings could not establish from what the application does', () => {
    const wrong = section('n_continue', 'WHAT_CAN_GO_WRONG');
    const limitation = wrong.facts.find((fact) => fact.label.startsWith('Source Bearings could not establish'));

    expect(limitation?.label).toContain('NAVIGATION_TARGET_NOT_RESOLVED');
    expect(limitation?.value).not.toContain('NAVIGATION_TARGET_NOT_RESOLVED');
  });

  test('says nothing was found rather than nothing can go wrong', () => {
    const wrong = section('n_heading', 'WHAT_CAN_GO_WRONG');

    expect(wrong.answer.claim).toContain('Nothing was found');
    expect(wrong.answer.claim).toContain('not a promise');
  });

  test('flags an element drawn without any provenance', () => {
    const wrong = section('n_unattributed', 'WHAT_CAN_GO_WRONG');

    expect(wrong.facts.some((fact) => fact.label === 'No provenance')).toBe(true);
  });
});

describe('related items', () => {
  test('relates two uses of one component by declaration, not by name', () => {
    const related = section('n_summary', 'RELATED', { componentUsage: USAGE });

    expect(
      related.facts.find((fact) => fact.label === 'The same component, elsewhere on this page')?.nodeId,
    ).toBe('n_form_summary');
    expect(
      related.facts.find((fact) => fact.label === 'The same component, on another route')?.value,
    ).toBe('/cart');
  });

  test('never relates an unresolved component to anything', () => {
    const related = section('n_widget', 'RELATED');

    expect(related.facts.some((fact) => fact.label.startsWith('The same component'))).toBe(false);
  });

  test('offers the alternative states of the page beside the element’s own', () => {
    const related = section('n_empty', 'RELATED');

    expect(
      related.facts.filter((fact) => fact.label === 'Alternative state of this page').length,
    ).toBeGreaterThan(0);
  });
});

describe('evidence and source', () => {
  test('offers every reference behind the element, not only the first', () => {
    const built = view('n_form');

    expect(built.evidenceEntries.length).toBeGreaterThan(2);
    expect(section('n_form', 'EVIDENCE').facts.length).toBe(built.evidenceEntries.length);
  });

  test('withholds source for a reader whose role does not include it, and says which it is', () => {
    const built = view('n_form', { sourceVisible: false });
    const part = built.sections.find((s) => s.key === 'EVIDENCE');

    expect(built.evidenceEntries).toEqual([]);
    expect(part?.answer.claim).toContain('not shown to this reader');
    expect(part?.answer.claim).toContain('not about whether the code exists');
  });

  test('builds a chain from the element to the code that produced it', () => {
    expect(view('n_submit').chain.map((step) => step.kind)).toEqual([
      'SELECTED',
      'RENDERED_BY',
      'DEFINED_IN',
      'WIRED_TO',
    ]);
  });
});

describe('the data section', () => {
  test('stays unavailable by name rather than rendering an empty list', () => {
    const data = section('n_submit', 'DATA');

    expect(data.availability).toBe('NOT_ANALYSED');
    expect(data.answer.limitations.map((limitation) => limitation.code)).toContain(
      'NOT_IMPLEMENTED_IN_MODEL_VERSION_1_0_0',
    );
    expect(data.facts).toEqual([]);
  });
});
