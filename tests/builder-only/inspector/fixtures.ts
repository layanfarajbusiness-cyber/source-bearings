/**
 * A realistic reconstructed checkout page, shaped the way the extractor shapes
 * one.
 *
 * Golden rather than minimal, on purpose. An inspector asserted only against
 * three-node objects passes while being useless on a real page: the cases that
 * break it are a component used twice, a node whose declaration is in another
 * file, an action whose destination did not resolve, a condition that governs
 * one child and not its sibling, and an excerpt that was withheld. All of
 * those are here.
 *
 * The one detail worth pointing at is how a resolved component is represented.
 * The extractor emits two references for it — the line where it is used, in
 * the file doing the using, and the line where it is declared, in the file it
 * was imported from, carrying the declared symbol's name. That second
 * reference is the only thing in the model that establishes component
 * identity, so a fixture that left it out would let an inspector pass its
 * reuse tests by matching names, which is exactly what must not work.
 */
import type {
  EvidenceRef,
  PageSourceExcerpt,
  StaticPageAction,
  StaticPageModel,
  StaticPageNode,
  StaticPageState,
  StaticStyleToken,
} from '@procli/contracts';
import { STATIC_PAGE_MODEL_VERSION } from '@procli/contracts';

const COMMIT = 'b7d41f2c9a03e5148f6d2b7c1e0a9f3d5c8b6a24';

function ref(
  id: string,
  path: string,
  startLine: number,
  endLine: number,
  over: Partial<EvidenceRef> = {},
): EvidenceRef {
  return {
    id,
    origin: 'REPOSITORY',
    label: `${path}:${String(startLine)}`,
    path,
    startLine,
    endLine,
    commitSha: COMMIT,
    snapshotId: 'snp_checkout',
    confidence: 'HIGH',
    limitationCodes: [],
    ...over,
  };
}

export const CHECKOUT_COMMIT = COMMIT;

/* ------------------------------------------------------------------ evidence */

export const EV = {
  layoutRoot: ref('ev_layout_root', 'src/app/layout.tsx', 1, 24),
  layoutShop: ref('ev_layout_shop', 'src/app/(shop)/layout.tsx', 1, 31),
  page: ref('ev_page', 'src/app/(shop)/checkout/page.tsx', 1, 96),
  heading: ref('ev_heading', 'src/app/(shop)/checkout/page.tsx', 18, 18),
  formCall: ref('ev_form_call', 'src/app/(shop)/checkout/page.tsx', 24, 28),
  formDecl: ref('ev_form_decl', 'src/components/checkout/CheckoutForm.tsx', 14, 72, {
    symbolName: 'CheckoutForm',
    label: '`CheckoutForm` declared here',
  }),
  summaryCall: ref('ev_summary_call', 'src/app/(shop)/checkout/page.tsx', 30, 30),
  summaryDecl: ref('ev_summary_decl', 'src/components/checkout/TotalRow.tsx', 6, 21, {
    symbolName: 'TotalRow',
    label: '`TotalRow` declared here',
  }),
  formSummaryCall: ref('ev_form_summary_call', 'src/components/checkout/CheckoutForm.tsx', 41, 41),
  submit: ref('ev_submit', 'src/components/checkout/CheckoutForm.tsx', 52, 58),
  submitAction: ref('ev_submit_action', 'src/app/actions/orders.ts', 12, 40, {
    symbolName: 'submitOrder',
  }),
  emailField: ref('ev_email_field', 'src/components/checkout/CheckoutForm.tsx', 33, 38),
  emailError: ref('ev_email_error', 'src/components/checkout/CheckoutForm.tsx', 60, 64),
  emptyState: ref('ev_empty_state', 'src/app/(shop)/checkout/page.tsx', 20, 22),
  backLink: ref('ev_back_link', 'src/app/(shop)/checkout/page.tsx', 88, 88),
  legacyLink: ref('ev_legacy_link', 'src/app/(shop)/checkout/page.tsx', 90, 90),
  dynamicLink: ref('ev_dynamic_link', 'src/app/(shop)/checkout/page.tsx', 92, 92),
  hasItems: ref('ev_has_items', 'src/app/(shop)/checkout/page.tsx', 23, 23),
  banner: ref('ev_banner', 'src/app/(shop)/checkout/page.tsx', 12, 12),
  style: ref('ev_style', 'src/components/checkout/checkout.module.css', 3, 9),
  /** A reference with no location: what a reader without source permission gets. */
  redacted: {
    id: 'ev_redacted',
    origin: 'REPOSITORY',
    label: 'A reference this reader may not see the location of',
    confidence: 'HIGH',
    limitationCodes: [],
  } satisfies EvidenceRef,
} as const;

/* -------------------------------------------------------------------- states */

export const CHECKOUT_STATES: readonly StaticPageState[] = [
  {
    id: 'st_default',
    kind: 'DEFAULT',
    label: 'Default',
    nodeIds: [],
    derivation: 'PROVEN',
    evidence: [EV.page],
    limitationCodes: [],
  },
  {
    id: 'st_empty_cart',
    kind: 'EMPTY',
    label: 'Empty cart',
    condition: 'cart.items.length === 0',
    conditionSummary: 'When the cart has nothing in it.',
    nodeIds: ['n_empty'],
    derivation: 'PROVEN',
    evidence: [EV.emptyState],
    limitationCodes: [],
  },
  {
    id: 'st_has_items',
    kind: 'POPULATED',
    label: 'Cart has items',
    condition: 'cart.items.length > 0',
    conditionSummary: 'When the cart contains at least one item.',
    nodeIds: ['n_form', 'n_form_summary', 'n_email', 'n_submit', 'n_email_error'],
    derivation: 'PROVEN',
    evidence: [EV.hasItems],
    limitationCodes: [],
  },
  {
    id: 'st_email_invalid',
    kind: 'VALIDATION_ERROR',
    label: 'Email rejected',
    condition: 'errors.email',
    conditionSummary: 'When the email field fails validation.',
    nodeIds: ['n_email_error'],
    derivation: 'RESOLVED',
    evidence: [EV.emailError],
    limitationCodes: [],
  },
  {
    id: 'st_flagged',
    kind: 'VARIANT',
    label: 'Promotion banner',
    condition: 'flags.promoBanner',
    nodeIds: ['n_banner'],
    derivation: 'UNKNOWN',
    evidence: [EV.banner],
    limitationCodes: ['DYNAMIC_TEXT_CONTENT'],
  },
];

/* ------------------------------------------------------------------- actions */

export const CHECKOUT_ACTIONS: readonly StaticPageAction[] = [
  {
    id: 'ac_submit',
    kind: 'SERVER_ACTION',
    label: 'Place the order',
    targetSubjectId: 'server_action:submitOrder',
    derivation: 'RESOLVED',
    evidence: [EV.submit, EV.submitAction],
    limitationCodes: [],
  },
  {
    id: 'ac_back',
    kind: 'NAVIGATE',
    label: 'Back to the cart',
    targetRouteSubjectId: 'route_cart',
    derivation: 'RESOLVED',
    evidence: [EV.backLink],
    limitationCodes: [],
  },
  {
    id: 'ac_legacy',
    kind: 'NAVIGATE',
    label: 'Old checkout',
    unresolvedTarget: '/old-checkout',
    derivation: 'BROKEN',
    evidence: [EV.legacyLink],
    limitationCodes: ['ROUTE_SUBJECT_RESOLUTION_NOT_AVAILABLE'],
  },
  {
    id: 'ac_dynamic',
    kind: 'NAVIGATE',
    label: 'Continue',
    unresolvedTarget: '`/checkout/${step}`',
    derivation: 'UNKNOWN',
    evidence: [EV.dynamicLink],
    limitationCodes: ['NAVIGATION_TARGET_NOT_RESOLVED'],
  },
];

/* --------------------------------------------------------------------- nodes */

function node(
  id: string,
  kind: StaticPageNode['kind'],
  over: Partial<StaticPageNode> & { readonly evidence: readonly EvidenceRef[] },
): StaticPageNode {
  return {
    id,
    kind,
    styles: [],
    actionIds: [],
    stateIds: [],
    children: [],
    derivation: 'PROVEN',
    limitationCodes: [],
    ...over,
  };
}

const STYLE: StaticStyleToken = {
  property: 'background-color',
  value: '#1f1147',
  source: 'CSS_MODULE',
  derivation: 'RESOLVED',
  evidence: EV.style,
};

/**
 * The page: two layouts, a page, a resolved form component, and the same
 * `TotalRow` component in two places.
 */
export function checkoutPageModel(): StaticPageModel {
  const summaryInForm = node('n_form_summary', 'REGION', {
    sourceName: 'TotalRow',
    label: '`TotalRow` from `src/components/checkout/TotalRow.tsx`',
    derivation: 'RESOLVED',
    stateIds: ['st_has_items'],
    evidence: [EV.formSummaryCall, EV.summaryDecl],
  });

  const form = node('n_form', 'FORM', {
    sourceName: 'CheckoutForm',
    label: 'Checkout form',
    derivation: 'RESOLVED',
    stateIds: ['st_has_items'],
    styles: [STYLE],
    evidence: [EV.formCall, EV.formDecl],
    children: [
      node('n_email', 'FIELD', {
        sourceName: 'input',
        label: 'Email',
        properties: { name: 'email', required: 'true', type: 'email' },
        stateIds: ['st_has_items'],
        evidence: [EV.emailField],
      }),
      node('n_email_error', 'TEXT', {
        sourceName: 'FieldError',
        text: { literal: 'Email is required', derivation: 'PROVEN' },
        stateIds: ['st_email_invalid'],
        derivation: 'RESOLVED',
        evidence: [EV.emailError],
      }),
      summaryInForm,
      node('n_submit', 'BUTTON', {
        sourceName: 'button',
        label: 'Place the order',
        text: { literal: 'Place the order', derivation: 'PROVEN' },
        actionIds: ['ac_submit'],
        stateIds: ['st_has_items'],
        evidence: [EV.submit],
      }),
    ],
  });

  const page = node('n_page', 'PAGE', {
    sourceName: 'CheckoutPage',
    label: 'Checkout',
    evidence: [EV.page],
    children: [
      node('n_banner', 'TEXT', {
        sourceName: 'PromoBanner',
        text: { dynamicDescription: 'Promotion copy from the `promotions` query', derivation: 'RESOLVED' },
        stateIds: ['st_flagged'],
        derivation: 'INFERRED',
        evidence: [EV.banner],
        limitationCodes: ['DYNAMIC_TEXT_CONTENT'],
      }),
      node('n_heading', 'HEADING', {
        sourceName: 'h1',
        text: { literal: 'Checkout', derivation: 'PROVEN' },
        properties: { level: '1' },
        evidence: [EV.heading],
      }),
      node('n_empty', 'TEXT', {
        sourceName: 'EmptyCart',
        text: { literal: 'Your cart is empty.', derivation: 'PROVEN' },
        stateIds: ['st_empty_cart'],
        evidence: [EV.emptyState],
      }),
      form,
      node('n_summary', 'REGION', {
        sourceName: 'TotalRow',
        label: '`TotalRow` from `src/components/checkout/TotalRow.tsx`',
        derivation: 'RESOLVED',
        evidence: [EV.summaryCall, EV.summaryDecl],
      }),
      node('n_back', 'LINK', {
        sourceName: 'Link',
        text: { literal: 'Back to the cart', derivation: 'PROVEN' },
        actionIds: ['ac_back'],
        evidence: [EV.backLink],
      }),
      node('n_legacy', 'LINK', {
        sourceName: 'a',
        text: { literal: 'Old checkout', derivation: 'PROVEN' },
        actionIds: ['ac_legacy'],
        derivation: 'BROKEN',
        evidence: [EV.legacyLink],
        limitationCodes: ['ROUTE_SUBJECT_RESOLUTION_NOT_AVAILABLE'],
      }),
      node('n_continue', 'LINK', {
        sourceName: 'Link',
        text: { literal: 'Continue', derivation: 'PROVEN' },
        actionIds: ['ac_dynamic'],
        derivation: 'UNKNOWN',
        evidence: [EV.dynamicLink],
        limitationCodes: ['NAVIGATION_TARGET_NOT_RESOLVED'],
      }),
      node('n_widget', 'COMPONENT', {
        sourceName: 'PaymentWidget',
        label: '`PaymentWidget`',
        derivation: 'INFERRED',
        evidence: [EV.page],
        unknownReason:
          '`PaymentWidget` resolves to a third-party package, so its internals were not reconstructed.',
        limitationCodes: ['COMPONENT_NOT_RESOLVED'],
      }),
      node('n_unattributed', 'TEXT', {
        sourceName: 'span',
        text: { literal: 'Prices include tax.', derivation: 'INFERRED' },
        derivation: 'INFERRED',
        evidence: [],
      }),
    ],
  });

  const shopLayout = node('n_layout_shop', 'LAYOUT', {
    sourceName: 'ShopLayout',
    label: 'Shop layout',
    evidence: [EV.layoutShop],
    children: [page],
  });

  return {
    version: STATIC_PAGE_MODEL_VERSION,
    routeSubjectId: 'route_checkout',
    snapshotId: 'snp_checkout',
    derivation: 'RESOLVED',
    roots: [
      node('n_layout_root', 'LAYOUT', {
        sourceName: 'RootLayout',
        label: 'Application shell',
        evidence: [EV.layoutRoot],
        children: [shopLayout],
      }),
    ],
    states: CHECKOUT_STATES,
    actions: CHECKOUT_ACTIONS,
    limitations: ['VIEWPORT_VARIANTS_NOT_EXTRACTED', 'THEME_VARIANTS_NOT_EXTRACTED'],
  };
}

/** Route subject ids to the paths a reader recognises. */
export const CHECKOUT_ROUTE_NAMES: Readonly<Record<string, string>> = {
  route_checkout: '/checkout',
  route_cart: '/cart',
};

/* ------------------------------------------------------------------ excerpts */

function excerpt(
  evidenceId: string,
  path: string,
  startLine: number,
  endLine: number,
  text: string | undefined,
  limitationCodes: readonly string[] = [],
): PageSourceExcerpt {
  return {
    evidenceId,
    path,
    startLine,
    endLine,
    excerptStartLine: Math.max(1, startLine - 2),
    text,
    language: path.endsWith('.css') ? 'css' : 'tsx',
    limitationCodes,
  };
}

export function checkoutExcerpts(): readonly PageSourceExcerpt[] {
  return [
    excerpt(
      EV.formCall.id,
      EV.formCall.path ?? '',
      24,
      28,
      [
        '  return (',
        '    <main>',
        '      <CheckoutForm',
        '        cart={cart}',
        '        onSubmit={submitOrder}',
        '      />',
        '    </main>',
      ].join('\n'),
    ),
    excerpt(
      EV.formDecl.id,
      EV.formDecl.path ?? '',
      14,
      18,
      [
        '',
        'type Props = { cart: Cart };',
        'export function CheckoutForm({ cart }: Props) {',
        '  const [errors, setErrors] = useState<Errors>({});',
        '  return <form action={submitOrder}>',
      ].join('\n'),
    ),
    excerpt(
      EV.submit.id,
      EV.submit.path ?? '',
      52,
      54,
      ['    </fieldset>', '', '    <button type="submit">Place the order</button>'].join('\n'),
    ),
    excerpt(
      EV.submitAction.id,
      EV.submitAction.path ?? '',
      12,
      14,
      ["'use server';", '', 'export async function submitOrder(form: FormData) {'].join('\n'),
    ),
    excerpt(
      EV.emailError.id,
      EV.emailError.path ?? '',
      60,
      62,
      [
        '  if (!email) {',
        "    errors.email = 'Email is required';",
        '  }',
      ].join('\n'),
    ),
    // Withheld: the range is named and the text is not shown.
    excerpt(EV.style.id, EV.style.path ?? '', 3, 9, undefined, ['EXCERPT_WITHHELD_KEY_MATERIAL']),
    // Truncated, and carrying markup a repository is perfectly entitled to hold.
    excerpt(
      EV.banner.id,
      EV.banner.path ?? '',
      12,
      12,
      '  const banner = `<script>alert(1)</script>`; // "><img src=x onerror=alert(1)>',
      ['EXCERPT_TRUNCATED'],
    ),
  ];
}
