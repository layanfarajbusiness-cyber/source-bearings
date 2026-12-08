/**
 * The cases the corpus does not contain, and the bugs that hid behind them.
 *
 * Every test here was written after a review found the model wrong on a shape
 * the accuracy corpus happens not to have: a screen with two links to one
 * route, a dialog with an else arm, a screen with two forms. The suite was
 * green through all three, which is the point — a corpus is only as good as
 * the shapes somebody thought to put in it, and these are the shapes that were
 * missing.
 *
 * Each one is a variant of the real corpus, run through the real pipeline, so
 * what is asserted is what the product does rather than what a hand-built
 * fixture was arranged to show.
 */
import { describe, expect, test } from 'vitest';

import { buildBuilderOnlyExperience } from '@procli/domain/application-knowledge';
import { buildJourneyIndex, discoverJourneys } from '@procli/analysis/builder-only/journeys';
import type { ExperienceModelDto } from '@procli/contracts';

import { buildCorpus, screenAt, sourceFiles } from './corpus';

/** The corpus with some files replaced, run through the real extractors. */
function variant(
  replacements: Readonly<Record<string, readonly string[]>>,
): ExperienceModelDto {
  const files = sourceFiles().map((file) =>
    replacements[file.path] ? { path: file.path, content: replacements[file.path]!.join('\n') } : file,
  );

  const corpus = buildCorpus(files);
  return buildBuilderOnlyExperience(corpus.bundle, { pages: corpus.pages });
}

function interactionsOn(model: ExperienceModelDto, pattern: string) {
  const screen = screenAt(model.screens, pattern);
  return model.interactions.filter((interaction) => interaction.screenId === screen.id);
}

describe('two controls heading for the same screen', () => {
  const model = variant({
    'app/page.tsx': [
    "import Link from 'next/link';",
    '',
    'export default function HomePage() {',
    '  return (',
    '    <main>',
    '      <h1>Storefront</h1>',
    '      <Link href="/products">Browse products</Link>',
    '      <Link href="/products">All products</Link>',
    '    </main>',
    '  );',
    '}',
    ],
  });

  test('are two interactions, not one', () => {
    // A join that merged them on the shared destination deleted the first,
    // and the label of the survivor was whichever came last. A control the
    // application has was absent from a model whose contract is that an
    // evidenced control is never dropped.
    const labels = interactionsOn(model, '/').map((interaction) => interaction.label);

    expect(labels).toContain('Browse products');
    expect(labels).toContain('All products');
  });

  test('both resolve to the screen they name', () => {
    const products = screenAt(model.screens, '/products');

    for (const interaction of interactionsOn(model, '/')) {
      expect(interaction.targetScreenId).toBe(products.id);
    }
  });
});

describe('a dialog with an else arm', () => {
  const model = variant({
    'app/products/[productId]/page.tsx': [
    "'use client';",
    "import Link from 'next/link';",
    "import { useState } from 'react';",
    '',
    'export default function ProductPage() {',
    '  const [isSizeGuideOpen, setIsSizeGuideOpen] = useState(false);',
    '  return (',
    '    <main>',
    '      <button onClick={() => setIsSizeGuideOpen(true)}>Size guide</button>',
    '      <button onClick={() => setIsSizeGuideOpen(false)}>Close size guide</button>',
    '      {isSizeGuideOpen ? <dialog><p>Sizes</p></dialog> : <p>Size guide hidden</p>}',
    '      <Link href="/cart">Go to cart</Link>',
    '    </main>',
    '  );',
    '}',
    ],
  });

  const screen = screenAt(model.screens, '/products/:productId');
  const states = model.states.filter((state) => state.screenId === screen.id);
  const controls = interactionsOn(model, '/products/:productId');

  test('is two states, because the two arms draw different screens', () => {
    // Both arms carry the same expression, so a group key made of the
    // expression alone folded them into one state showing both at once.
    expect(states.filter((state) => state.condition !== undefined)).toHaveLength(2);
  });

  test('records which arm each state is', () => {
    const open = states.find((state) => state.kind === 'MODAL_OPEN');
    const closed = states.find((state) => state.conditionNegated === true);

    expect(open?.conditionNegated ?? false).toBe(false);
    expect(closed).toBeDefined();
  });

  test('sends the opening control to the arm where the dialog is drawn', () => {
    const open = controls.find((interaction) => interaction.label === 'Size guide')!;
    const modal = states.find((state) => state.kind === 'MODAL_OPEN')!;

    // Matching on the identifier alone bound this to whichever arm sorted
    // first — half the time the one where the dialog is hidden.
    expect(open.kind).toBe('OPEN_STATE');
    expect(open.targetStateId).toBe(modal.id);
  });

  test('sends the closing control somewhere else', () => {
    const close = controls.find((interaction) => interaction.label === 'Close size guide')!;
    const open = controls.find((interaction) => interaction.label === 'Size guide')!;

    expect(close.kind).toBe('CLOSE_STATE');
    expect(close.targetStateId).not.toBe(open.targetStateId);
  });
});

describe('a screen with two submissions', () => {
  const model = variant({
    // Both actions have to exist, or the second form's destination is
    // genuinely unresolvable and the test would be about something else.
    'app/checkout/actions.ts': [
      "'use server';",
      '',
      'export async function placeOrder(data: FormData) {',
      '  return data;',
      '}',
      '',
      'export async function saveDraft(data: FormData) {',
      '  return data;',
      '}',
    ],
    'app/checkout/page.tsx': [
    "import { placeOrder, saveDraft } from './actions';",
    '',
    'export default function CheckoutPage({ isPending, isError, isSuccess }: {',
    '  isPending: boolean; isError: boolean; isSuccess: boolean;',
    '}) {',
    '  return (',
    '    <main>',
    '      <form action={placeOrder}>',
    '        <button type="submit">Pay now</button>',
    '      </form>',
    '      <form action={saveDraft}>',
    '        <button type="submit">Save draft</button>',
    '      </form>',
    '      {isPending ? <p>Taking payment…</p> : null}',
    '      {isSuccess ? <p>Payment received</p> : null}',
    '      {isError ? <p>Payment failed</p> : null}',
    '    </main>',
    '  );',
    '}',
    ],
  });

  const screen = screenAt(model.screens, '/checkout');
  const own = model.transitions.filter((transition) => transition.toScreenId === screen.id);

  test('each submission leads into the waiting state', () => {
    // The move *into* waiting belongs to the control: two forms are two
    // things a person can submit.
    const waits = own.filter((transition) => transition.id.includes('submit-wait'));

    expect(waits).toHaveLength(2);
    expect(new Set(waits.map((transition) => transition.interactionId)).size).toBe(2);
  });

  test('where a submission lands is emitted once, not once per form', () => {
    // Per-interaction result edges gave this screen four identical paths
    // through it, and spent the discovery budget on the copies.
    const results = own.filter(
      (transition) =>
        transition.id.includes('submit-success') || transition.id.includes('submit-error'),
    );

    expect(results).toHaveLength(2);
  });

  test('neither form is claimed to be the one that succeeds', () => {
    const success = own.find((transition) => transition.id.includes('submit-success'))!;

    // Attributing the success branch to one of two forms would assert
    // something the source does not say.
    expect(success.interactionId).toBeUndefined();
    expect(success.limitationCodes).toContain(
      'SEVERAL_SUBMISSIONS_ON_THIS_SCREEN_SHARE_THIS_RESULT_STATE',
    );
  });

  test('and the paths through it are one per submission, not one per copy', () => {
    const journeys = discoverJourneys(buildJourneyIndex(model)).journeys;

    // Every path is a distinct sequence — the ids are derived from the
    // transitions taken, so two identical paths would collide here. Two
    // submissions give two paths to the success state, which is what the
    // screen has; the four the duplicated result edges produced were not.
    expect(new Set(journeys.map((journey) => journey.id)).size).toBe(journeys.length);

    // From the root, one path per submission — two, not the four the
    // duplicated result edges produced. (This variant drops the link from
    // checkout to orders, so orders becomes an entry point of its own and
    // contributes its own two; scoping to the root keeps the count readable.)
    const home = screenAt(model.screens, '/');
    const toSuccess = journeys.filter(
      (journey) => journey.ending === 'OUTCOME_REACHED' && journey.startScreenId === home.id,
    );
    expect(toSuccess).toHaveLength(2);
  });
});

describe('what a reader without source entitlement is told', () => {
  test('a path that leaves the application says so for every role', async () => {
    const { buildBuilderOnlyExperienceModel } = await import(
      '../../../packages/projections/src/builder-only'
    );
    const corpus = buildCorpus();

    const endings = (role: 'BUILDER' | 'OBSERVER'): string[] =>
      discoverJourneys(
        buildJourneyIndex(
          buildBuilderOnlyExperienceModel(corpus.bundle, { role, pages: corpus.pages }),
        ),
      ).journeys.map((journey) => journey.ending);

    // Classifying the boundary by regexing the destination literal made this
    // depend on the reader: the literal is redacted, so the same path ended
    // "leaves this application" for one person and "could not be resolved"
    // for another — a claim about the application changing with a permission.
    expect(endings('OBSERVER').filter((ending) => ending === 'EXTERNAL_BOUNDARY').length).toBe(
      endings('BUILDER').filter((ending) => ending === 'EXTERNAL_BOUNDARY').length,
    );
  });
});
