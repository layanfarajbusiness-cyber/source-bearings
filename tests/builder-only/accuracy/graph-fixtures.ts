/**
 * The golden corpus for the Canonical Application Graph.
 *
 * Each fixture is a small Next.js App Router application containing one awkward
 * thing, written the way a real repository writes it. They are deliberately
 * separate rather than combined into one large application: when a gate fails,
 * the scenario name has to say what broke, and "the big fixture regressed" says
 * nothing.
 *
 * Between them they cover the syntax the supported profile promises — nested
 * layouts, route groups, parallel and intercepting routes, dynamic and catch-all
 * segments, client navigation, redirects, forms and server actions, internal API
 * calls, aliased and re-exported components, conditional elements, destinations
 * that only exist at run time, and references that are genuinely broken.
 *
 * The expectations live beside the source in `graph-corpus.ts` so that an owner
 * reviewing one can read the fixture and the claim together.
 */
import type { SourceFile } from '../../../packages/analysis/src/workspace/extract/shared';

export function file(path: string, lines: readonly string[]): SourceFile {
  return { path, content: lines.join('\n') };
}

/** The manifest and tsconfig every fixture needs to be a Next.js application. */
export function scaffold(name: string): SourceFile[] {
  return [
    {
      path: 'package.json',
      content: JSON.stringify({ name, dependencies: { next: '15.0.0', react: '19.0.0' } }),
    },
    {
      path: 'tsconfig.json',
      content: JSON.stringify({
        compilerOptions: { baseUrl: '.', paths: { '@/*': ['src/*'] } },
      }),
    },
  ];
}

export const ROOT_LAYOUT = file('src/app/layout.tsx', [
  'export default function RootLayout({ children }) {',
  '  return (',
  '    <html>',
  '      <body>{children}</body>',
  '    </html>',
  '  );',
  '}',
]);

/* ------------------------------------------------- nested layouts and groups */

export function nestedLayouts(): SourceFile[] {
  return [
    ...scaffold('nested-layouts'),
    ROOT_LAYOUT,
    file('src/app/page.tsx', [
      'export default function Home() {',
      '  return <main>Home</main>;',
      '}',
    ]),
    // A route group: `(shop)` shapes the layout tree and contributes nothing to
    // the URL. A graph that put it in the path would show a route nobody can
    // visit.
    file('src/app/(shop)/layout.tsx', [
      'export default function ShopLayout({ children }) {',
      '  return <section className="shop">{children}</section>;',
      '}',
    ]),
    file('src/app/(shop)/basket/page.tsx', [
      'export default function Basket() {',
      '  return <main>Basket</main>;',
      '}',
    ]),
    // A layout nested two deep, so inheritance has more than one step to get
    // wrong.
    file('src/app/(shop)/basket/checkout/layout.tsx', [
      'export default function CheckoutLayout({ children }) {',
      '  return <div className="checkout">{children}</div>;',
      '}',
    ]),
    file('src/app/(shop)/basket/checkout/page.tsx', [
      'export default function Checkout() {',
      '  return <main>Checkout</main>;',
      '}',
    ]),
  ];
}

/* ------------------------------------------------------------ dynamic routes */

export function dynamicRoutes(): SourceFile[] {
  return [
    ...scaffold('dynamic-routes'),
    ROOT_LAYOUT,
    file('src/app/orders/[id]/page.tsx', [
      'export default function Order({ params }) {',
      '  return <main>Order {params.id}</main>;',
      '}',
    ]),
    file('src/app/docs/[...slug]/page.tsx', [
      'export default function Docs({ params }) {',
      '  return <main>Docs</main>;',
      '}',
    ]),
    file('src/app/shop/[[...filters]]/page.tsx', [
      'export default function Shop() {',
      '  return <main>Shop</main>;',
      '}',
    ]),
  ];
}

/* ---------------------------------------------- parallel and intercepting */

export function parallelAndIntercepting(): SourceFile[] {
  return [
    ...scaffold('parallel-routes'),
    ROOT_LAYOUT,
    file('src/app/feed/layout.tsx', [
      'export default function FeedLayout({ children, sidebar }) {',
      '  return (',
      '    <div>',
      '      {children}',
      '      {sidebar}',
      '    </div>',
      '  );',
      '}',
    ]),
    file('src/app/feed/page.tsx', [
      'export default function Feed() {',
      '  return <main>Feed</main>;',
      '}',
    ]),
    // A parallel route slot. It is a real, reachable part of the interface, and
    // dropping it makes a layout look like it renders one thing when it renders
    // two.
    file('src/app/feed/@sidebar/page.tsx', [
      'export default function Sidebar() {',
      '  return <aside>Sidebar</aside>;',
      '}',
    ]),
    // An intercepting route: the URL is `/feed/photo/[id]`, and the folder says
    // it renders in place of the feed rather than as its own page.
    file('src/app/feed/(..)photo/[id]/page.tsx', [
      'export default function PhotoModal({ params }) {',
      '  return <dialog>Photo {params.id}</dialog>;',
      '}',
    ]),
  ];
}

/* ------------------------------------------------------- client navigation */

export function clientNavigation(): SourceFile[] {
  return [
    ...scaffold('client-navigation'),
    ROOT_LAYOUT,
    file('src/app/page.tsx', [
      "import Link from 'next/link';",
      '',
      'export default function Home() {',
      '  return (',
      '    <main>',
      '      <Link href="/basket">Basket</Link>',
      '      <Link href="/does-not-exist">Nowhere</Link>',
      '    </main>',
      '  );',
      '}',
    ]),
    file('src/app/basket/page.tsx', [
      "'use client';",
      "import { useRouter } from 'next/navigation';",
      '',
      'export default function Basket({ nextStep }) {',
      '  const router = useRouter();',
      '  return (',
      '    <main>',
      '      <button onClick={() => router.push("/checkout")}>Continue</button>',
      // A destination assembled at run time. It must survive as the literal
      // that was written, never be resolved to whichever route looks closest.
      '      <button onClick={() => router.push(`/${nextStep}/confirm`)}>Next</button>',
      '    </main>',
      '  );',
      '}',
    ]),
    file('src/app/checkout/page.tsx', [
      'export default function Checkout() {',
      '  return <main>Checkout</main>;',
      '}',
    ]),
  ];
}

/* ----------------------------------------------------------------- redirects */

export function redirects(): SourceFile[] {
  return [
    ...scaffold('redirects'),
    ROOT_LAYOUT,
    file('src/app/account/page.tsx', [
      "import { redirect } from 'next/navigation';",
      '',
      'export default function Account({ signedIn }) {',
      '  if (!signedIn) {',
      '    redirect("/sign-in");',
      '  }',
      '  return <main>Account</main>;',
      '}',
    ]),
    file('src/app/sign-in/page.tsx', [
      'export default function SignIn() {',
      '  return <main>Sign in</main>;',
      '}',
    ]),
  ];
}

/* ---------------------------------------------- forms and server actions */

export function formsAndServerActions(): SourceFile[] {
  return [
    ...scaffold('server-actions'),
    ROOT_LAYOUT,
    file('src/app/actions.ts', [
      "'use server';",
      '',
      'export async function subscribe(formData) {',
      '  await fetch("/api/subscribers", { method: "POST", body: formData });',
      '}',
    ]),
    file('src/app/page.tsx', [
      "import { subscribe } from './actions';",
      '',
      'export default function Home() {',
      '  return (',
      '    <main>',
      '      <form action={subscribe}>',
      '        <input name="email" />',
      '        <button type="submit">Subscribe</button>',
      '      </form>',
      '    </main>',
      '  );',
      '}',
    ]),
    file('src/app/api/subscribers/route.ts', [
      'export async function POST(request) {',
      '  return Response.json({ ok: true });',
      '}',
    ]),
  ];
}

/* --------------------------------------------------- internal API calls */

export function internalApiCalls(): SourceFile[] {
  return [
    ...scaffold('internal-api'),
    ROOT_LAYOUT,
    file('src/app/orders/page.tsx', [
      'export default async function Orders() {',
      '  const response = await fetch("/api/orders");',
      '  const orders = await response.json();',
      '  return <main>{orders.length} orders</main>;',
      '}',
    ]),
    file('src/app/api/orders/route.ts', [
      'export async function GET() {',
      '  return Response.json([]);',
      '}',
    ]),
  ];
}

/* ------------------------------------- aliased and re-exported components */

export function aliasedComponents(): SourceFile[] {
  return [
    ...scaffold('aliased-components'),
    ROOT_LAYOUT,
    file('src/components/index.ts', [
      "export { Button } from './Button';",
      "export { Banner as PromoBanner } from './Banner';",
      "export * from './forms';",
    ]),
    file('src/components/Button.tsx', [
      'export function Button({ label }) {',
      '  return <button>{label}</button>;',
      '}',
    ]),
    file('src/components/Banner.tsx', [
      'export function Banner() {',
      '  return <aside>Promotion</aside>;',
      '}',
    ]),
    file('src/components/forms/index.ts', ["export { SearchField } from './SearchField';"]),
    file('src/components/forms/SearchField.tsx', [
      'export function SearchField() {',
      '  return <input aria-label="Search" />;',
      '}',
    ]),
    // Imported and never rendered. It is in the file and it is not on the
    // screen, and a graph that shows it has invented a visible element.
    file('src/components/NeverUsed.tsx', [
      'export function NeverUsed() {',
      '  return <div>Never</div>;',
      '}',
    ]),
    file('src/app/page.tsx', [
      "import { Button, PromoBanner, SearchField } from '@/components';",
      "import { NeverUsed } from '@/components/NeverUsed';",
      '',
      'export default function Home() {',
      '  return (',
      '    <main>',
      '      <PromoBanner />',
      '      <SearchField />',
      '      <Button label="Buy" />',
      '    </main>',
      '  );',
      '}',
    ]),
  ];
}

/* ---------------------------------------------------- conditional elements */

export function conditionalElements(): SourceFile[] {
  return [
    ...scaffold('conditional-elements'),
    ROOT_LAYOUT,
    file('src/components/AdminPanel.tsx', [
      'export function AdminPanel() {',
      '  return <section>Admin</section>;',
      '}',
    ]),
    file('src/app/page.tsx', [
      "import { AdminPanel } from '@/components/AdminPanel';",
      '',
      'export default function Home({ isAdmin }) {',
      '  return (',
      '    <main>',
      // Shown only when a condition holds. Presenting it as unconditionally
      // rendered tells a reader every visitor sees the admin panel.
      '      {isAdmin && <AdminPanel />}',
      '    </main>',
      '  );',
      '}',
    ]),
  ];
}

/* ------------------------------------------------------- broken references */

export function brokenReferences(): SourceFile[] {
  return [
    ...scaffold('broken-references'),
    ROOT_LAYOUT,
    file('src/app/page.tsx', [
      "import Link from 'next/link';",
      '',
      'export default function Home() {',
      '  return (',
      '    <main>',
      // A route that should exist and does not. This is a defect in the
      // application, and must read as broken rather than as unknown.
      '      <Link href="/deleted-page">Gone</Link>',
      '    </main>',
      '  );',
      '}',
    ]),
  ];
}

/** Every fixture, by scenario id. */
export const FIXTURES: Readonly<Record<string, () => SourceFile[]>> = {
  'nested-layouts': nestedLayouts,
  'dynamic-routes': dynamicRoutes,
  'parallel-and-intercepting': parallelAndIntercepting,
  'client-navigation': clientNavigation,
  redirects,
  'forms-and-server-actions': formsAndServerActions,
  'internal-api-calls': internalApiCalls,
  'aliased-components': aliasedComponents,
  'conditional-elements': conditionalElements,
  'broken-references': brokenReferences,
};
