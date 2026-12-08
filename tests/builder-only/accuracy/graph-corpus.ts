/**
 * What each fixture must yield, written as identities an owner can check.
 *
 * Every expectation here was arrived at by reading the fixture, deciding what a
 * correct answer would be, and then comparing — not by running the extractor and
 * writing down what it said. The difference matters: a corpus recorded from
 * output ratifies whatever the code currently does, including its bugs, and then
 * fails the moment somebody fixes one.
 *
 * The notation is `TYPE source -> target`, with `?` for a destination that must
 * stay unresolved and `!` for one that must be reported broken. A name shared by
 * more than one subject is qualified with its family, so `Orders (ROUTE)` and
 * `Orders (API_ENDPOINT)` cannot be confused for each other.
 *
 * Where the graph is currently wrong, the expectation says what is correct and
 * the scenario is listed in `KNOWN_GAPS` with the reason. A corpus that quietly
 * lowered its expectations to match the implementation would measure nothing.
 */
import type { GraphAccuracyScenario } from '../../../packages/analysis/src/builder-only/accuracy/graph-accuracy';

export const SCENARIOS: readonly GraphAccuracyScenario[] = [
  {
    id: 'nested-layouts',
    description:
      'Nested layouts and a route group. The group shapes the layout tree and contributes nothing to the URL, and each layout in the chain is its own subject.',
    expect: {
      subjects: [
        'Home',
        'Basket',
        'Checkout',
        // Three distinct layouts. They all serve a URL that another layout also
        // serves, which is precisely why keying them by URL lost one.
        'Layout for home',
        'Shop layout',
        'Layout for checkout',
      ],
      relationships: [
        // The nearest enclosing layout renders each page. `(shop)` is invisible
        // in the URL and decisive in the tree.
        'RENDERS Layout for home -> Home',
        'RENDERS Shop layout -> Basket',
        'RENDERS Layout for checkout -> Checkout',
      ],
      absentSubjects: [
        // A route group is not a route. `/(shop)` and `/(shop)/basket` are URLs
        // nobody can visit, and listing them would send a reader to a 404.
        '/(shop)',
        '/(shop)/basket',
      ],
      evidence: [
        { subject: 'Basket', path: 'src/app/(shop)/basket/page.tsx' },
        { subject: 'Shop layout', path: 'src/app/(shop)/layout.tsx' },
        { subject: 'Layout for checkout', path: 'src/app/(shop)/basket/checkout/layout.tsx' },
      ],
    },
  },

  {
    id: 'dynamic-routes',
    description:
      'A dynamic segment, a catch-all and an optional catch-all. The parameter keeps its meaning and the URL keeps its shape.',
    expect: {
      subjects: ['Orders', 'Docs', 'Shop'],
      relationships: [
        'RENDERS Layout for home -> Orders',
        'RENDERS Layout for home -> Docs',
        'RENDERS Layout for home -> Shop',
      ],
      evidence: [
        { subject: 'Orders', path: 'src/app/orders/[id]/page.tsx' },
        { subject: 'Docs', path: 'src/app/docs/[...slug]/page.tsx' },
        { subject: 'Shop', path: 'src/app/shop/[[...filters]]/page.tsx' },
      ],
    },
  },

  {
    id: 'parallel-and-intercepting',
    description:
      'A parallel slot and an intercepting route. The slot shares a URL with the page beside it and is a different thing on the screen; the intercepting route is addressed one level up from the folder it lives in.',
    expect: {
      subjects: [
        'Feed',
        // The slot, named for itself. Sharing the feed's URL, it used to share
        // the feed's identity too and replace it outright.
        'Sidebar slot in feed',
        'Photo',
        'Layout for feed',
      ],
      relationships: [
        'RENDERS Layout for feed -> Feed',
        'RENDERS Layout for feed -> Sidebar slot in feed',
      ],
      evidence: [
        { subject: 'Feed', path: 'src/app/feed/page.tsx' },
        { subject: 'Sidebar slot in feed', path: 'src/app/feed/@sidebar/page.tsx' },
        { subject: 'Photo', path: 'src/app/feed/(..)photo/[id]/page.tsx' },
      ],
    },
  },

  {
    id: 'client-navigation',
    description:
      'A link, a router push, a computed push and a link to a route that does not exist. Four destinations, four different answers.',
    expect: {
      subjects: ['Home (ROUTE)', 'Basket (ROUTE)', 'Checkout (ROUTE)'],
      relationships: [
        // A link the person clicks.
        'NAVIGATES Home (ROUTE) -> Basket (ROUTE)',
        // A push the code performs while the person is driving. Still a
        // navigation: they chose it by pressing the button.
        'NAVIGATES Basket (ROUTE) -> Checkout (ROUTE)',
      ],
      unresolved: [
        // Assembled at run time. The literal survives; the destination is not
        // guessed at, and it is not called broken either.
        'NAVIGATES Basket (ROUTE) -> ?/${nextStep}/confirm',
      ],
      broken: [
        // A concrete path nothing in this repository serves, and nothing here
        // rewrites paths. That is a defect in the application.
        'NAVIGATES Home (ROUTE) -> !/does-not-exist',
      ],
      derivations: [
        {
          relationship: 'NAVIGATES Home (ROUTE) -> Basket (ROUTE)',
          derivation: 'PROVEN',
        },
        {
          relationship: 'NAVIGATES Basket (ROUTE) -> ?/${nextStep}/confirm',
          derivation: 'UNKNOWN',
          limitationCode: 'RESOLUTION_UNKNOWN',
        },
        {
          relationship: 'NAVIGATES Home (ROUTE) -> !/does-not-exist',
          derivation: 'BROKEN',
          limitationCode: 'TARGET_NOT_FOUND',
        },
      ],
      evidence: [
        // The link is on line 6 of the page. An evidence range that does not
        // contain the line a reader is sent to is worse than no range at all.
        { subject: 'Home (ROUTE)', path: 'src/app/page.tsx' },
        { subject: 'Basket (ROUTE)', path: 'src/app/basket/page.tsx' },
      ],
    },
  },

  {
    id: 'redirects',
    description:
      'A server-side redirect. A person does not choose a redirect, and the graph must not describe it as a link they could follow back.',
    expect: {
      subjects: ['Account (ROUTE)', 'Sign in to page (ROUTE)'],
      relationships: ['REDIRECTS Account (ROUTE) -> Sign in to page (ROUTE)'],
      absentRelationships: [
        // Emphatically not a navigation. The difference between being sent
        // somewhere and choosing to go there is exactly what a non-coder came to
        // find out.
        'NAVIGATES Account (ROUTE) -> Sign in to page (ROUTE)',
      ],
      derivations: [
        {
          relationship: 'REDIRECTS Account (ROUTE) -> Sign in to page (ROUTE)',
          derivation: 'PROVEN',
        },
      ],
    },
  },

  {
    id: 'forms-and-server-actions',
    description:
      'A form bound to a server action, and the endpoint that action calls. One identity for the action, not one per extractor that found it.',
    expect: {
      subjects: ['Home', 'Subscribe', 'Create subscriber'],
      relationships: [
        // The form invokes the action. `INVOKES` rather than `CALLS`, because
        // running a named server-side operation on a person's behalf is not the
        // same fact as one function calling another.
        'INVOKES Subscribe form -> Subscribe',
      ],
      absentSubjects: [
        // The directive is not an action. A file-level node named after
        // `use server` sat beside the real action as though the application had
        // two.
        'Use server',
      ],
      evidence: [
        { subject: 'Subscribe', path: 'src/app/actions.ts' },
        { subject: 'Create subscriber', path: 'src/app/api/subscribers/route.ts' },
      ],
    },
  },

  {
    id: 'internal-api-calls',
    description:
      'A page fetching one of the application\'s own endpoints. Without this edge, nothing can say where a screen gets its data.',
    expect: {
      subjects: ['Orders (ROUTE)', 'Orders (API_ENDPOINT)'],
      relationships: ['CALLS Orders (ROUTE) -> Orders (API_ENDPOINT)'],
      derivations: [
        { relationship: 'CALLS Orders (ROUTE) -> Orders (API_ENDPOINT)', derivation: 'PROVEN' },
      ],
      evidence: [{ subject: 'Orders (API_ENDPOINT)', path: 'src/app/api/orders/route.ts' }],
    },
  },

  {
    id: 'aliased-components',
    description:
      'Components reached through a tsconfig alias, a barrel, a rename and a second barrel. The case that made pages report themselves as rendering nothing.',
    expect: {
      subjects: ['Home', 'Button', 'Banner', 'Search field'],
      relationships: [
        'RENDERS Home -> Button',
        // Imported as `PromoBanner` and defined as `Banner`. One component, its
        // own name, not two.
        'RENDERS Home -> Banner',
        // Behind two barrels, reached through a star re-export.
        'RENDERS Home -> Search field',
      ],
      absentRelationships: [
        // Imported and never rendered. It is in the file and not on the screen,
        // and showing it as rendered invents a visible element.
        'RENDERS Home -> Never used',
        // The barrel defines nothing. A render edge pointing at it would make
        // every component in the repository look like it lives in one file.
        'RENDERS Home -> Index',
      ],
      evidence: [
        { subject: 'Button', path: 'src/components/Button.tsx' },
        { subject: 'Banner', path: 'src/components/Banner.tsx' },
        { subject: 'Search field', path: 'src/components/forms/SearchField.tsx' },
      ],
    },
  },

  {
    id: 'conditional-elements',
    description:
      'A component behind a condition. Reported as a plain render, the graph tells every reader that every visitor sees the admin panel.',
    expect: {
      subjects: ['Home', 'Admin panel'],
      relationships: ['CONDITIONALLY_DISPLAYS Home -> Admin panel'],
      absentRelationships: ['RENDERS Home -> Admin panel'],
      derivations: [
        {
          relationship: 'CONDITIONALLY_DISPLAYS Home -> Admin panel',
          derivation: 'PROVEN',
          limitationCode: 'SHOWN_ONLY_WHEN_CONDITION_HOLDS',
        },
      ],
    },
  },

  {
    id: 'broken-references',
    description:
      'A link to a route that was deleted. The one case that must read as a defect in the application rather than a limit of the analysis.',
    expect: {
      subjects: ['Home (ROUTE)'],
      broken: ['NAVIGATES Home (ROUTE) -> !/deleted-page'],
      derivations: [
        {
          relationship: 'NAVIGATES Home (ROUTE) -> !/deleted-page',
          derivation: 'BROKEN',
          limitationCode: 'TARGET_NOT_FOUND',
        },
      ],
      unresolved: [
        // `<Link>` itself comes from `next/link`, which is outside the snapshot.
        // Not broken, and not silently dropped either: the reader is told what it
        // was and why it goes no further.
        'RENDERS Home (ROUTE) -> ?Link',
      ],
    },
  },
];

/**
 * Expectations the graph does not yet meet, with the reason.
 *
 * Listed rather than deleted. An expectation removed to make a gate pass is a
 * requirement quietly abandoned, and nobody reviewing the suite afterwards can
 * tell it ever existed. Listed here it stays visible, it stays measured in the
 * reported numbers, and closing one is a deletion from this list rather than an
 * archaeology exercise.
 */
export const KNOWN_GAPS: Readonly<Record<string, string>> = {
  'INHERITS between nested layouts':
    'The layout chain is expressed as RENDERS from the nearest layout to the page. Nothing yet emits INHERITS between an outer layout and an inner one, so a reader cannot see that the checkout layout sits inside the shop layout which sits inside the root layout.',
  'LAYOUT and SCREEN subject families':
    'Layouts are still ROUTE subjects carrying routeKind=LAYOUT rather than the LAYOUT family, and no SCREEN or SCREEN_STATE subject is emitted. The vocabulary carries all three; no extractor fills them yet.',
  'Route group as a subject':
    'ROUTE_GROUP exists in the vocabulary and nothing emits one, so a route group is visible only through the layout that lives in it.',
};
