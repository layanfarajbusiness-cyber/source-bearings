/**
 * The journey accuracy corpus: a real application, extracted by the real
 * pipeline.
 *
 * Hand-built graphs are the right fixture for windowing and sorting, and the
 * wrong one for journeys. The failures worth catching here are the ones where
 * the model looks right in isolation and describes something the repository
 * never said — a state invented from a boolean, a destination resolved from a
 * folder that sorts nearby, a submit that quietly reports success. None of
 * those can be provoked by a graph somebody wrote by hand to exercise them.
 *
 * So the source below is an ordinary Next.js App Router application, run
 * through `buildSystemModel` and the page-model extractor, and every
 * expectation in the tests is stated against the files here. Each construct
 * the phase promises appears exactly once, and the file it appears in is the
 * evidence a reviewer checks the claim against.
 */
import { buildSystemModel } from '@procli/analysis/system-model';
import { extractPageModelsForSnapshot } from '@procli/analysis/builder-only/page-model';
import type { SourceFile } from '../../../packages/analysis/src/workspace/extract/shared';
import type { StaticPageModel } from '@procli/contracts';
import type { SystemModelBundle } from '@procli/domain/system-model';

import { bundle as bundleOf } from '../../system-model/fixtures';

export const SNAPSHOT_ID = 'snp_journeys_1';
export const COMMIT_SHA = 'c0ffee1234567890';
const NOW = new Date('2026-09-01T10:00:00.000Z');

function file(path: string, lines: readonly string[]): SourceFile {
  return { path, content: lines.join('\n') };
}

/**
 * The application under analysis.
 *
 * What each part is here to prove:
 *
 * - `/` links to `/products`: direct navigation between two static routes.
 * - `/products` links to `/products/[productId]`: a literal that resolves
 *   through a dynamic segment rather than an exact match.
 * - `/products/[productId]` has a dialog behind a branch and a control that
 *   opens it: a same-screen state transition, bound by a shared identifier.
 * - `/cart` renders empty and populated branches and links out to `/checkout`.
 * - `/checkout` submits a form to a server action and renders pending,
 *   success and error branches: the submission lifecycle.
 * - `/checkout` also links to `https://stripe.com/legal`: an external boundary.
 * - `/checkout` has a "Retry" control and a "Cancel" control.
 * - `/orders/[orderId]` links to `/orders/nowhere-at-all`, which matches no
 *   route: an unresolved destination that must stay unresolved.
 * - `/orders/[orderId]` links back to `/products`: a loop.
 * - `/account` is linked from nowhere: no inbound path established.
 * - `app/checkout/loading.tsx` and `error.tsx`: framework state conventions.
 * - `app/api/orders/route.ts`: a route that is not a screen.
 */
export function sourceFiles(): SourceFile[] {
  return [
    file('package.json', [
      JSON.stringify({ name: 'storefront', dependencies: { next: '^15.0.0' } }),
    ]),
    file('app/layout.tsx', [
      'export default function RootLayout({ children }: { children: React.ReactNode }) {',
      '  return <div className="shell">{children}</div>;',
      '}',
    ]),

    file('app/page.tsx', [
      "import Link from 'next/link';",
      '',
      'export default function HomePage() {',
      '  return (',
      '    <main>',
      '      <h1>Storefront</h1>',
      '      <Link href="/products">Browse products</Link>',
      '    </main>',
      '  );',
      '}',
    ]),

    file('app/products/page.tsx', [
      "import Link from 'next/link';",
      '',
      'export default function ProductsPage({ items }: { items: string[] }) {',
      '  return (',
      '    <main>',
      '      {items.length === 0 ? <p>Nothing to show</p> : <ul><li>Item</li></ul>}',
      '      <Link href="/products/42">First product</Link>',
      '    </main>',
      '  );',
      '}',
    ]),

    file('app/products/[productId]/page.tsx', [
      "'use client';",
      "import Link from 'next/link';",
      "import { useState } from 'react';",
      '',
      'export default function ProductPage() {',
      '  const [isSizeGuideOpen, setIsSizeGuideOpen] = useState(false);',
      '  return (',
      '    <main>',
      '      <button onClick={() => setIsSizeGuideOpen(true)}>Size guide</button>',
      '      {isSizeGuideOpen ? <dialog><p>Sizes</p></dialog> : null}',
      '      <Link href="/cart">Go to cart</Link>',
      '    </main>',
      '  );',
      '}',
    ]),

    file('app/cart/page.tsx', [
      "import Link from 'next/link';",
      '',
      'export default function CartPage({ lines }: { lines: string[] }) {',
      '  return (',
      '    <main>',
      '      {lines.length === 0 ? <p>Your cart is empty</p> : <table><tr><td>Line</td></tr></table>}',
      '      <Link href="/checkout">Checkout</Link>',
      '    </main>',
      '  );',
      '}',
    ]),

    file('app/checkout/page.tsx', [
      "import Link from 'next/link';",
      "import { placeOrder } from './actions';",
      '',
      'export default function CheckoutPage({ isPending, isError, isSuccess }: {',
      '  isPending: boolean; isError: boolean; isSuccess: boolean;',
      '}) {',
      '  return (',
      '    <main>',
      '      <form action={placeOrder}>',
      '        <input name="card" />',
      '        <button type="submit">Pay now</button>',
      '      </form>',
      '      {isPending ? <p>Taking payment…</p> : null}',
      '      {isSuccess ? <p>Payment received</p> : null}',
      '      {isError ? <p>Payment failed</p> : null}',
      '      <button onClick={() => retryPayment()}>Retry</button>',
      '      <button onClick={() => cancelCheckout()}>Cancel</button>',
      '      <a href="https://stripe.com/legal">Payment terms</a>',
      '      <Link href="/orders/17">Your orders</Link>',
      '    </main>',
      '  );',
      '}',
    ]),
    file('app/checkout/loading.tsx', [
      'export default function Loading() { return <p>Loading checkout…</p>; }',
    ]),
    file('app/checkout/error.tsx', [
      "'use client';",
      'export default function Error() { return <p>Checkout broke</p>; }',
    ]),
    file('app/checkout/actions.ts', [
      "'use server';",
      '',
      'export async function placeOrder(data: FormData) {',
      '  return data;',
      '}',
    ]),

    file('app/orders/[orderId]/page.tsx', [
      "import Link from 'next/link';",
      '',
      'export default function OrderPage() {',
      '  return (',
      '    <main>',
      '      <Link href="/orders/nowhere-at-all/receipt">Receipt</Link>',
      '      <Link href="/products">Keep shopping</Link>',
      '    </main>',
      '  );',
      '}',
    ]),

    // Nothing links here. "No inbound path was established" is the claim, and
    // it is a claim about the analysis rather than about the application.
    file('app/account/page.tsx', [
      'export default function AccountPage() {',
      '  return <main><h1>Your account</h1></main>;',
      '}',
    ]),

    file('app/api/orders/route.ts', [
      'export async function POST(request: Request) {',
      '  return Response.json(await request.json());',
      '}',
    ]),
  ];
}

export interface Corpus {
  readonly bundle: SystemModelBundle;
  readonly pages: Map<string, StaticPageModel>;
}

/** The corpus, built once per call through the real extractors. */
export function buildCorpus(files: readonly SourceFile[] = sourceFiles()): Corpus {
  const built = buildSystemModel({
    tenantId: 'ten_1',
    projectId: 'prj_1',
    snapshotId: SNAPSHOT_ID,
    files: [...files],
    repositoryName: 'storefront/web',
    branch: 'main',
    commitSha: COMMIT_SHA,
    now: () => NOW,
  });

  const extraction = extractPageModelsForSnapshot({
    tenantId: 'ten_1',
    projectId: 'prj_1',
    snapshotId: SNAPSHOT_ID,
    commitSha: COMMIT_SHA,
    subjects: built.subjects,
    files: [...files],
    now: () => NOW,
  });

  return {
    bundle: bundleOf({
      snapshot: { snapshotId: SNAPSHOT_ID, commitSha: COMMIT_SHA, branch: 'main' },
      latestSnapshot: { snapshotId: SNAPSHOT_ID, commitSha: COMMIT_SHA, branch: 'main' },
      subjects: built.subjects,
      relationships: built.relationships,
    }),
    pages: new Map(extraction.models.map((model) => [model.routeSubjectId, model.model])),
  };
}

/** The screen whose route pattern is `pattern`, or a failing lookup. */
export function screenAt<T extends { routePattern?: string }>(
  screens: readonly T[],
  pattern: string,
): T {
  const found = screens.find((screen) => screen.routePattern === pattern);
  if (!found) {
    throw new Error(
      `No screen for ${pattern}. Available: ${screens.map((s) => s.routePattern).join(', ')}`,
    );
  }
  return found;
}
