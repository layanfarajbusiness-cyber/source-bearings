/**
 * The Experience Model, built from a real extraction.
 *
 * Every assertion here is about a specific line of the corpus, and most of
 * them are about something the model must *not* say. That bias is deliberate:
 * a journeys feature fails in one direction. It produces a plausible path
 * nobody can check, the reader believes it, and the product's one promise —
 * that you can always tell a proven claim from a guess — is gone.
 *
 * So the negative assertions come first in each group, and the positive ones
 * name the file the evidence is in.
 */
import { describe, expect, test } from 'vitest';

import { buildBuilderOnlyExperience } from '@procli/domain/application-knowledge';
import type { ExperienceModelDto } from '@procli/contracts';

import { buildCorpus, screenAt, sourceFiles } from './corpus';

function model(): ExperienceModelDto {
  const corpus = buildCorpus();
  return buildBuilderOnlyExperience(corpus.bundle, { pages: corpus.pages });
}

function statesOf(built: ExperienceModelDto, pattern: string) {
  const screen = screenAt(built.screens, pattern);
  return built.states.filter((state) => state.screenId === screen.id);
}

function interactionsOf(built: ExperienceModelDto, pattern: string) {
  const screen = screenAt(built.screens, pattern);
  return built.interactions.filter((interaction) => interaction.screenId === screen.id);
}

describe('screens', () => {
  const built = model();

  test('is one screen per page route, and none for the API route', () => {
    const patterns = built.screens.map((screen) => screen.routePattern).sort();

    expect(patterns).toEqual([
      '/',
      '/account',
      '/cart',
      '/checkout',
      '/orders/:orderId',
      '/products',
      '/products/:productId',
    ]);
  });

  test('carries the canonical route subject rather than a second identity', () => {
    for (const screen of built.screens) {
      expect(screen.routeSubjectId).toBeTruthy();
      expect(screen.id).toContain(screen.routeSubjectId);
    }
  });

  test('says which screens had a page reconstructed', () => {
    expect(screenAt(built.screens, '/checkout').reconstructed).toBe(true);
  });
});

describe('states', () => {
  const built = model();

  test('every screen has a default state and nothing else is assumed', () => {
    for (const screen of built.screens) {
      const states = built.states.filter((state) => state.screenId === screen.id);
      expect(states.filter((state) => state.kind === 'DEFAULT')).toHaveLength(1);
    }
  });

  test('reads empty and populated branches off the cart page', () => {
    const kinds = statesOf(built, '/cart').map((state) => state.kind);

    expect(kinds).toContain('EMPTY');
    expect(kinds).toContain('POPULATED');
  });

  test('reads the checkout submission states off its three branches', () => {
    const kinds = statesOf(built, '/checkout').map((state) => state.kind);

    expect(kinds).toContain('LOADING');
    expect(kinds).toContain('SUCCESS');
    expect(kinds).toContain('ERROR');
  });

  test('a branch that draws a dialog is a dialog-open state', () => {
    const modal = statesOf(built, '/products/:productId').find(
      (state) => state.kind === 'MODAL_OPEN',
    );

    expect(modal).toBeDefined();
    // Structural, not naming: the branch draws a DIALOG node.
    expect(modal!.nodeIds.length).toBeGreaterThan(0);
  });

  test('a state read from a condition says the classification came from it', () => {
    const empty = statesOf(built, '/cart').find((state) => state.kind === 'EMPTY')!;

    expect(empty.condition).toBeTruthy();
    expect(empty.limitationCodes).toContain('STATE_KIND_READ_FROM_THE_CONDITION_EXPRESSION');
  });

  test('a screen with no branches has only its default state', () => {
    expect(statesOf(built, '/account').map((state) => state.kind)).toEqual(['DEFAULT']);
  });

  test('exclusive states list each other as siblings, and overlays do not', () => {
    const product = statesOf(built, '/products/:productId');
    const modal = product.find((state) => state.kind === 'MODAL_OPEN')!;
    const fallback = product.find((state) => state.kind === 'DEFAULT')!;

    expect(modal.siblingStateIds).toEqual([]);
    expect(fallback.siblingStateIds).not.toContain(modal.id);
  });

  test('says out loud that runtime-only states cannot be read from source', () => {
    expect(built.limitationCodes).toContain('RUNTIME_ONLY_UI_STATES_NOT_PROVABLE_FROM_SOURCE');
  });
});

describe('interactions', () => {
  const built = model();

  test('a link resolves to the screen its URL matches', () => {
    const products = screenAt(built.screens, '/products');
    const link = interactionsOf(built, '/').find((entry) => entry.label === 'Browse products');

    expect(link?.targetKind).toBe('INTERNAL_SCREEN');
    expect(link?.targetScreenId).toBe(products.id);
  });

  test('a literal resolves through a dynamic segment', () => {
    const product = screenAt(built.screens, '/products/:productId');
    const link = interactionsOf(built, '/products').find(
      (entry) => entry.label === 'First product',
    );

    // `/products/42` is not a route; `/products/:productId` matches it.
    expect(link?.targetScreenId).toBe(product.id);
  });

  test('a reference followed and found missing is broken, not merely unknown', () => {
    const receipt = interactionsOf(built, '/orders/:orderId').find(
      (entry) => entry.label === 'Receipt',
    );

    // The fact layer establishes that `/orders/nowhere-at-all/receipt` reaches
    // nothing — `TARGET_NOT_FOUND` — which is a defect in the application
    // rather than a limit of the analysis, and the two are not the same claim.
    expect(receipt?.targetKind).toBe('BROKEN');
    expect(receipt?.targetScreenId).toBeUndefined();
    expect(receipt?.unresolvedTarget).toBe('/orders/nowhere-at-all/receipt');
    expect(receipt?.limitationCodes).toContain('TARGET_NOT_FOUND');
    expect(receipt?.limitationCodes).toContain(
      'DESTINATION_MATCHES_NO_ROUTE_IN_THIS_SNAPSHOT',
    );
  });

  test('a destination the analysis simply could not follow stays unknown', () => {
    // The distinction the whole product rests on: "I followed this and it goes
    // nowhere" against "I could not follow this". Only the first is a bug.
    const retry = interactionsOf(built, '/checkout').find((entry) => entry.label === 'Retry');

    expect(retry?.targetKind).toBe('UNKNOWN');
    expect(retry?.limitationCodes).not.toContain('TARGET_NOT_FOUND');
  });

  test('an external link is an external boundary, not an unresolved one', () => {
    const external = interactionsOf(built, '/checkout').find(
      (entry) => entry.targetKind === 'EXTERNAL',
    );

    expect(external?.unresolvedTarget).toBe('https://stripe.com/legal');
  });

  test('a control that opens a branch it shares an identifier with is a state change', () => {
    const control = interactionsOf(built, '/products/:productId').find(
      (entry) => entry.label === 'Size guide',
    );

    expect(control?.kind).toBe('OPEN_STATE');
    expect(control?.targetKind).toBe('SAME_SCREEN_STATE');
    expect(control?.targetStateId).toBeTruthy();
  });

  test('a form action joins to the server action the canonical model resolved', () => {
    const submit = interactionsOf(built, '/checkout').find((entry) => entry.label === 'Pay now');

    expect(submit?.kind).toBe('SERVER_ACTION');
    expect(submit?.targetSubjectId).toBeTruthy();
  });

  test('the page label survives the join with the canonical binding', () => {
    // The canonical relationship calls this control `form`. The person using
    // the application reads "Pay now", and that is the label a journey shows.
    const labels = interactionsOf(built, '/checkout').map((entry) => entry.label);

    expect(labels).toContain('Pay now');
    expect(labels).not.toContain('form');
  });

  test('a handler whose body is not followed says so, and resolves nothing', () => {
    const retry = interactionsOf(built, '/checkout').find((entry) => entry.label === 'Retry');

    expect(retry?.targetKind).toBe('UNKNOWN');
    expect(retry?.limitationCodes).toContain('HANDLER_BODY_NOT_FOLLOWED_TO_ITS_EFFECT');
  });

  test('a control narrowed by its label says the classification came from it', () => {
    const cancel = interactionsOf(built, '/checkout').find((entry) => entry.label === 'Cancel');

    expect(cancel?.kind).toBe('CANCEL');
    expect(cancel?.limitationCodes).toContain('INTERACTION_KIND_READ_FROM_THE_VISIBLE_LABEL');
  });

  test('no interaction is produced for a screen with no evidenced binding', () => {
    expect(interactionsOf(built, '/account')).toEqual([]);
  });

  test('every interaction carries evidence', () => {
    for (const interaction of built.interactions) {
      expect(interaction.evidence.length).toBeGreaterThan(0);
    }
  });

  test('a resolved destination no longer says it could not be resolved', () => {
    // The page walker records the literal and states, correctly, that it
    // cannot say which route it is. Once this layer has resolved it, carrying
    // that forward would contradict the destination shown beside it.
    const link = interactionsOf(built, '/').find((entry) => entry.label === 'Browse products')!;

    expect(link.targetKind).toBe('INTERNAL_SCREEN');
    expect(link.limitationCodes).not.toContain('ROUTE_SUBJECT_RESOLUTION_NOT_AVAILABLE');
  });

  test('a destination that stayed unresolved keeps every limitation it had', () => {
    const receipt = interactionsOf(built, '/orders/:orderId').find(
      (entry) => entry.label === 'Receipt',
    )!;

    expect(receipt.limitationCodes).toContain('ROUTE_SUBJECT_RESOLUTION_NOT_AVAILABLE');
  });

  test('the same movement is listed once, not twice', () => {
    const byTarget = interactionsOf(built, '/checkout').filter(
      (entry) => entry.targetKind === 'EXTERNAL',
    );

    expect(byTarget).toHaveLength(1);
  });
});

describe('transitions', () => {
  const built = model();

  test('a resolved link produces a transition into the destination screen', () => {
    const home = screenAt(built.screens, '/');
    const products = screenAt(built.screens, '/products');
    const homeStateIds = new Set(
      built.states.filter((state) => state.screenId === home.id).map((state) => state.id),
    );

    const nav = built.transitions.find(
      (entry) => entry.toScreenId === products.id && homeStateIds.has(entry.fromStateId),
    );

    expect(nav).toBeDefined();
    expect(nav!.sameScreen).toBe(false);
    expect(nav!.toStateId).toBeTruthy();
  });

  test('a submission waits, then lands in each evidenced result branch', () => {
    const checkout = screenAt(built.screens, '/checkout');
    const own = built.transitions.filter((entry) => entry.toScreenId === checkout.id);

    const kinds = own
      .map((entry) => built.states.find((state) => state.id === entry.toStateId)?.kind)
      .filter(Boolean);

    expect(kinds).toContain('LOADING');
    expect(kinds).toContain('SUCCESS');
    expect(kinds).toContain('ERROR');
  });

  test('every submission-lifecycle transition says it needs a running application', () => {
    const checkout = screenAt(built.screens, '/checkout');
    const lifecycle = built.transitions.filter(
      (entry) => entry.toScreenId === checkout.id && entry.sameScreen,
    );

    expect(lifecycle.length).toBeGreaterThan(0);
    for (const transition of lifecycle) {
      expect(transition.runtimeRequired).toBe(true);
      expect(transition.limitationCodes).toContain('TRANSITION_REQUIRES_RUNTIME_TO_CONFIRM');
    }
  });

  test('an unresolved destination becomes a transition that reaches nothing', () => {
    const stub = built.transitions.find(
      (entry) => entry.unresolvedTarget === '/orders/nowhere-at-all/receipt',
    );

    expect(stub).toBeDefined();
    expect(stub!.toStateId).toBeUndefined();
    expect(stub!.limitationCodes).toContain('TRANSITION_TARGET_COULD_NOT_BE_RESOLVED');
  });

  test('an empty screen that can fill says the move needs runtime', () => {
    const cart = screenAt(built.screens, '/cart');
    const fill = built.transitions.find((entry) => entry.id === `exp_transition:fill:${cart.id}`);

    expect(fill?.runtimeRequired).toBe(true);
  });
});

describe('entry points and terminals', () => {
  const built = model();

  test('the root route is an entry point, and it is proven', () => {
    const root = screenAt(built.screens, '/');
    const entry = built.entryPoints.find((point) => point.screenId === root.id);

    expect(entry?.reason).toBe('ROOT_ROUTE');
    expect(entry?.derivation).toBe('PROVEN');
  });

  test('a screen nothing links to is inferred, and says why', () => {
    const account = screenAt(built.screens, '/account');
    const entry = built.entryPoints.find((point) => point.screenId === account.id);

    expect(entry?.reason).toBe('NO_INBOUND_NAVIGATION');
    // Never "unreachable". Nothing here proves that claim.
    expect(entry?.derivation).toBe('INFERRED');
    expect(entry?.limitationCodes).toContain('NO_INBOUND_PATH_WAS_ESTABLISHED_FOR_THIS_SCREEN');
  });

  test('a screen that is linked to is not reported as an entry point', () => {
    const cart = screenAt(built.screens, '/cart');

    expect(built.entryPoints.some((point) => point.screenId === cart.id)).toBe(false);
  });

  test('a success state is recorded as an outcome a path can end at', () => {
    const checkout = screenAt(built.screens, '/checkout');
    const terminal = built.terminals.find(
      (entry) => entry.screenId === checkout.id && entry.reason === 'SUCCESS_STATE',
    );

    expect(terminal).toBeDefined();
  });

  test('an external destination is recorded as a boundary', () => {
    const checkout = screenAt(built.screens, '/checkout');

    expect(
      built.terminals.some(
        (entry) => entry.screenId === checkout.id && entry.reason === 'EXTERNAL_BOUNDARY',
      ),
    ).toBe(true);
  });
});

describe('declared journeys', () => {
  const built = model();

  test('a journey chained from route names is not presented as a declaration', () => {
    // The workspace engine assembles a `Home → Orders` journey subject by
    // reading route names. That is a sentence about a directory listing, and
    // showing it beside a journey a person wrote down would make the one claim
    // on this page that is genuinely about intent indistinguishable from a
    // guess at it.
    expect(built.declaredJourneys).toEqual([]);
    expect(built.limitationCodes).toContain(
      'JOURNEY_SUBJECTS_INFERRED_FROM_ROUTE_NAMES_ARE_NOT_PRESENTED_AS_DECLARED',
    );
  });
});

describe('an application nothing could be read from', () => {
  test('produces no screens and says why, rather than an empty model', () => {
    const corpus = buildCorpus([
      { path: 'package.json', content: JSON.stringify({ name: 'empty' }) },
    ]);
    const built = buildBuilderOnlyExperience(corpus.bundle, { pages: corpus.pages });

    expect(built.screens).toEqual([]);
    expect(built.limitationCodes).toContain('NO_ROUTES_EXTRACTED_SO_NO_SCREENS_COULD_BE_BUILT');
    expect(built.limitationCodes).toContain('NO_EVIDENCED_INTERACTIONS_WERE_FOUND');
  });
});

describe('determinism', () => {
  test('two runs over one snapshot produce byte-identical models', () => {
    const first = buildCorpus(sourceFiles());
    const second = buildCorpus([...sourceFiles()].reverse());

    expect(
      JSON.stringify(buildBuilderOnlyExperience(first.bundle, { pages: first.pages })),
    ).toEqual(
      JSON.stringify(buildBuilderOnlyExperience(second.bundle, { pages: second.pages })),
    );
  });
});
