/**
 * The trusted fixture application for gaps, reconciliation and duplication.
 *
 * One application rather than a set of snippets, and every awkward case in it
 * is planted on purpose and labelled in a comment. That is the only way this
 * corpus can measure the thing that matters: not whether the analyzers find
 * problems, but whether they leave alone the seventeen things that look like
 * problems and are not.
 *
 * The planted cases, in the order a reader meets them below:
 *
 *  1. A link to `/chekout`, a route that does not exist — a confirmed defect.
 *  2. A link whose destination is computed — unknown, never a defect.
 *  3. `/internal/audit-log`, a real page nothing links to — unreachable.
 *  4. A journey that stops at a step which is not there.
 *  5. `/checkout/confirmation`, an intentional terminal page with no way out.
 *  6. A form field the backend does not accept.
 *  7. A backend field the frontend never sends, which the backend requires.
 *  8. A rename the data flow carries across (`coupon` → `couponCode`).
 *  9. A webhook: a backend with no frontend caller, and correctly so.
 * 10. `/api/exports`, an endpoint nothing in this snapshot calls.
 * 11. Two validation schemas that are byte-for-byte the same rules.
 * 12. Two schemas that look alike and state different rules.
 * 13. One shared component rendered on two pages — reuse, not duplication.
 * 14. A copied component with meaningful changes.
 * 15. A generated file that must be excluded from comparison entirely.
 * 16. One missing server action that breaks a button, a journey and two routes.
 * 17. A submit whose page has no error state to show a failure in.
 */
import { buildSystemModel } from '../../../packages/analysis/src/system-model';
import { extractPageModelsForSnapshot } from '../../../packages/analysis/src/builder-only/page-model';
import { extractDataFlowsForSnapshot } from '../../../packages/analysis/src/builder-only/data-flow';
import { analyseGapsForSnapshot } from '../../../packages/analysis/src/builder-only/gaps';
import type { GapAnalysisResult } from '../../../packages/analysis/src/builder-only/gaps';
import {
  buildBuilderOnlyExperience,
  countPageRoutes,
  projectDomainCoverage,
} from '../../../packages/domain/src/application-knowledge';
import type { ExperienceModelDto } from '../../../packages/contracts/src';
import type { SourceFile } from '../../../packages/analysis/src/workspace/extract/shared';
import type {
  CanonicalSystemRelationship,
  CanonicalSystemSubject,
} from '../../../packages/domain/src/system-model';

export const SNAPSHOT_ID = 'snap_gaps_1';
export const PREVIOUS_SNAPSHOT_ID = 'snap_gaps_0';
export const COMMIT_SHA = 'beef1234567890abcdef0987654321deadc0ffee';
export const NOW = new Date('2026-09-20T09:00:00.000Z');

export function file(path: string, lines: readonly string[]): SourceFile {
  return { path, content: lines.join('\n') };
}

function scaffold(): SourceFile[] {
  return [
    {
      path: 'package.json',
      content: JSON.stringify({
        name: 'storefront',
        dependencies: {
          next: '15.0.0',
          react: '19.0.0',
          zod: '3.23.0',
          '@prisma/client': '5.0.0',
        },
      }),
    },
    {
      path: 'tsconfig.json',
      content: JSON.stringify({
        compilerOptions: { baseUrl: '.', paths: { '@/*': ['src/*'] } },
      }),
    },
  ];
}

/* ------------------------------------------------------------- the library */

const DB = file('src/lib/db.ts', [
  "import { PrismaClient } from '@prisma/client';",
  '',
  'export const db = new PrismaClient();',
]);

/**
 * Case 11: the first of two identical rule sets.
 *
 * Written out separately from `src/lib/admin-schema.ts` below rather than
 * imported, which is exactly what makes it duplication instead of reuse.
 */
const ORDER_SCHEMA = file('src/lib/order-schema.ts', [
  "import { z } from 'zod';",
  '',
  'export const OrderSchema = z.object({',
  "  email: z.string().email('Enter a valid email address').min(1),",
  '  amount: z.number().int().positive(),',
  '  couponCode: z.string().max(40).optional(),',
  // Case 18: the server accepts forty characters here and the form accepts
  // eighty, so the form takes something the server will refuse.
  '  note: z.string().max(40).optional(),',
  // Case 19: the accepted set, written down. The form offers one more.
  "  deliverySlot: z.enum(['morning', 'evening']),",
  '});',
]);

/** Case 11: the second copy. Same fields, same rules, different file. */
const ADMIN_SCHEMA = file('src/lib/admin-schema.ts', [
  "import { z } from 'zod';",
  '',
  'export const AdminOrderSchema = z.object({',
  "  email: z.string().email('Enter a valid email address').min(1),",
  '  amount: z.number().int().positive(),',
  '  couponCode: z.string().max(40).optional(),',
  // Case 18: the server accepts forty characters here and the form accepts
  // eighty, so the form takes something the server will refuse.
  '  note: z.string().max(40).optional(),',
  // Case 19: the accepted set, written down. The form offers one more.
  "  deliverySlot: z.enum(['morning', 'evening']),",
  '});',
]);

/**
 * Case 12: a schema that resembles the two above and is not the same.
 *
 * Same field names, different rules — a different maximum and a required
 * coupon. Anything matching on names alone calls this a duplicate; anything
 * comparing the rules it states does not.
 */
const REFUND_SCHEMA = file('src/lib/refund-schema.ts', [
  "import { z } from 'zod';",
  '',
  'export const RefundSchema = z.object({',
  "  email: z.string().email('Enter a valid email address').min(1),",
  '  amount: z.number().int().min(100),',
  '  couponCode: z.string().max(12),',
  '});',
]);

/** Case 13: one component, rendered on two pages. Reuse, never duplication. */
const PRICE_TAG = file('src/components/PriceTag.tsx', [
  'export function PriceTag({ amount }) {',
  '  return <span className="price">{amount}</span>;',
  '}',
]);

/** Case 14: the same idea copied and then changed in a way that matters. */
const DISCOUNT_TAG = file('src/components/DiscountTag.tsx', [
  'export function DiscountTag({ amount, percent }) {',
  '  const reduced = amount - amount * percent;',
  '  return <span className="price price--discount">{reduced}</span>;',
  '}',
]);

/** Case 15: generated output. Excluded before anything is compared. */
const GENERATED = file('src/lib/__generated__/routes.generated.ts', [
  '// This file is generated. Do not edit.',
  "export const ROUTES = ['/', '/checkout', '/orders'];",
  "export const ROUTES_COPY = ['/', '/checkout', '/orders'];",
]);

/* ------------------------------------------------------------ the services */

const ORDERS_SERVICE = file('src/lib/orders-service.ts', [
  "import { db } from '@/lib/db';",
  '',
  'export async function createOrderRecord(input) {',
  '  const customerEmail = input.email;',
  // Case 8: the rename a traced flow carries across the boundary.
  '  const couponCode = input.coupon;',
  '',
  '  return db.orders.create({',
  '    data: {',
  '      customer_email: customerEmail,',
  '      amount_cents: input.amount * 100,',
  '      coupon_code: couponCode,',
  '    },',
  '  });',
  '}',
]);

/* ------------------------------------------------------------ the checkout */

/**
 * Case 16: the root cause.
 *
 * `submitOrder` is imported and bound to the form and nothing exports it. One
 * missing action, and it breaks the button, the journey through checkout and
 * the flow the form starts.
 */
const CHECKOUT_PAGE = file('src/app/checkout/page.tsx', [
  "import { submitOrder } from './missing-actions';",
  "import { PriceTag } from '@/components/PriceTag';",
  '',
  'export default function CheckoutPage() {',
  '  return (',
  '    <main>',
  '      <h1>Checkout</h1>',
  '      <PriceTag amount={1200} />',
  '      <form action={submitOrder}>',
  '        <label htmlFor="email">Email address</label>',
  '        <input id="email" name="email" type="email" required />',
  '        <label htmlFor="amount">Amount</label>',
  '        <input id="amount" name="amount" type="number" min="1" required />',
  '        <label htmlFor="coupon">Coupon</label>',
  '        <input id="coupon" name="coupon" type="text" />',
  // Case 6: a field the backend contract does not declare.
  '        <label htmlFor="giftNote">Gift note</label>',
  '        <input id="giftNote" name="giftNote" type="text" />',
  '        <button type="submit">Place order</button>',
  '      </form>',
  // Case 1: a link to a route that does not exist.
  '      <a href="/chekout/review">Review your order</a>',
  '    </main>',
  '  );',
  '}',
]);

/** Case 5: an intentional terminal page. No outgoing control, and correct. */
const CONFIRMATION_PAGE = file('src/app/checkout/confirmation/page.tsx', [
  'export default function ConfirmationPage() {',
  '  return (',
  '    <main>',
  '      <h1>Thank you</h1>',
  '      <p>Your order is on its way.</p>',
  '    </main>',
  '  );',
  '}',
]);

/** Case 2: a destination computed at run time. Unknown, and not a defect. */
const HOME_PAGE = file('src/app/page.tsx', [
  "import Link from 'next/link';",
  "import { PriceTag } from '@/components/PriceTag';",
  '',
  'export default function HomePage({ nextStep }) {',
  '  return (',
  '    <main>',
  '      <h1>Storefront</h1>',
  '      <PriceTag amount={0} />',
  '      <Link href="/checkout">Start checkout</Link>',
  '      <Link href="/orders">Your orders</Link>',
  '      <Link href="/quick-order">Order again</Link>',
  '      <Link href="/receipt">Your receipt</Link>',
  // Case 2: a destination computed at run time. Unknown, never a defect — and
  // the one thing that stops any "unreachable" verdict in this application
  // being provable, which is exactly what the resolved variant removes.
  '      <Link href={nextStep}>Continue where you left off</Link>',
  '    </main>',
  '  );',
  '}',
]);

/** Case 3: a real page nothing in the application links to. */
const AUDIT_LOG_PAGE = file('src/app/internal/audit-log/page.tsx', [
  "import { db } from '@/lib/db';",
  '',
  'export default async function AuditLogPage() {',
  '  const entries = await db.auditEntries.findMany({});',
  '  return (',
  '    <main>',
  '      <h1>Audit log</h1>',
  '      <ul>{entries.map((entry) => <li key={entry.id}>{entry.action}</li>)}</ul>',
  '    </main>',
  '  );',
  '}',
]);

const ORDERS_PAGE = file('src/app/orders/page.tsx', [
  "import Link from 'next/link';",
  "import { DiscountTag } from '@/components/DiscountTag';",
  '',
  'export default function OrdersPage() {',
  '  return (',
  '    <main>',
  '      <h1>Your orders</h1>',
  '      <DiscountTag amount={1200} percent={0.1} />',
  '      <Link href="/checkout">Order again</Link>',
  '      <Link href="/checkout/confirmation">Your latest confirmation</Link>',
  '    </main>',
  '  );',
  '}',
]);

/**
 * The page that exercises reconciliation.
 *
 * It sends `email` and `giftNote` to `POST /api/orders`, which declares
 * `email`, `amount` and `couponCode` and returns `id`. Three of the planted
 * cases live in that one mismatch: a field the back end does not accept, a
 * field the back end requires and the page never sends, and a response field
 * the page reads that the handler does not return.
 */
const QUICK_ORDER_PAGE = file('src/app/quick-order/page.tsx', [
  "'use client';",
  '',
  'export default function QuickOrderPage() {',
  '  async function send(formData) {',
  "    const email = formData.get('email');",
  "    const giftNote = formData.get('giftNote');",
  "    const note = formData.get('note');",
  "    const deliverySlot = formData.get('deliverySlot');",
  '',
  "    const response = await fetch('/api/orders', {",
  "      method: 'POST',",
  '      body: JSON.stringify({ email, giftNote, note, deliverySlot }),',
  '    });',
  '',
  '    const result = await response.json();',
  '    return result.orderId;',
  '  }',
  '',
  '  return (',
  '    <main>',
  '      <h1>Order again</h1>',
  '      <form action={send}>',
  '        <label htmlFor="email">Email address</label>',
  '        <input id="email" name="email" type="email" required />',
  '        <label htmlFor="giftNote">Gift note</label>',
  '        <input id="giftNote" name="giftNote" type="text" />',
  // Case 18: the form takes eighty characters, the schema takes forty. Only
  // this direction is a broken experience — a form stricter than the server
  // rejects early, which somebody may have meant.
  '        <label htmlFor="note">Note</label>',
  '        <input id="note" name="note" type="text" maxLength="80" />',
  // Case 19: a third choice the server's stated list does not hold.
  '        <label htmlFor="deliverySlot">Delivery slot</label>',
  '        <select id="deliverySlot" name="deliverySlot">',
  '          <option value="morning">Morning</option>',
  '          <option value="evening">Evening</option>',
  '          <option value="overnight">Overnight</option>',
  '        </select>',
  '        <button type="submit">Send</button>',
  '      </form>',
  '    </main>',
  '  );',
  '}',
]);

/**
 * A page that reads a field out of a response the handler does not return.
 *
 * Server-rendered, so the tracer follows it: the call, the answer and the
 * property read off the answer are all in one flow. `POST /api/orders` returns
 * `id`; this page reads `orderId`.
 */
const RECEIPT_PAGE = file('src/app/receipt/page.tsx', [
  'export default async function ReceiptPage() {',
  "  const response = await fetch('/api/orders', { method: 'POST' });",
  '  const data = await response.json();',
  '  const orderId = data.orderId;',
  '',
  '  return (',
  '    <main>',
  '      <h1>Receipt</h1>',
  '      <p>{orderId}</p>',
  '    </main>',
  '  );',
  '}',
]);

/* ----------------------------------------------------------- the API routes */

/**
 * Case 7: `amount` is required here and the schema is the one the page's form
 * does not fully satisfy.
 */
const ORDERS_ROUTE = file('src/app/api/orders/route.ts', [
  "import { OrderSchema } from '@/lib/order-schema';",
  "import { createOrderRecord } from '@/lib/orders-service';",
  '',
  'export async function POST(request) {',
  '  const body = await request.json();',
  '  const parsed = OrderSchema.parse(body);',
  '  const order = await createOrderRecord(parsed);',
  '  return Response.json({ id: order.id });',
  '}',
]);

/** Case 11 again, from the other side: the same rules, a second handler. */
const ADMIN_ORDERS_ROUTE = file('src/app/api/admin/orders/route.ts', [
  "import { AdminOrderSchema } from '@/lib/admin-schema';",
  "import { createOrderRecord } from '@/lib/orders-service';",
  '',
  'export async function POST(request) {',
  '  const body = await request.json();',
  '  const parsed = AdminOrderSchema.parse(body);',
  '  const order = await createOrderRecord(parsed);',
  '  return Response.json({ id: order.id });',
  '}',
]);

/** Case 10: an endpoint no frontend in this snapshot calls. */
const EXPORTS_ROUTE = file('src/app/api/exports/route.ts', [
  "import { db } from '@/lib/db';",
  '',
  'export async function GET() {',
  '  const rows = await db.orders.findMany({});',
  '  return Response.json(rows);',
  '}',
]);

/** Case 9: a webhook. Called by somebody else's server, and correctly so. */
const WEBHOOK_ROUTE = file('src/app/api/webhooks/payments/route.ts', [
  "import { db } from '@/lib/db';",
  '',
  'export async function POST(request) {',
  '  const event = await request.json();',
  '  await db.payments.update({ where: { id: event.id }, data: { status: event.status } });',
  "  return Response.json({ received: true });",
  '}',
]);

/** Case 12 again: the refund handler, whose schema only resembles the others. */
const REFUNDS_ROUTE = file('src/app/api/refunds/route.ts', [
  "import { RefundSchema } from '@/lib/refund-schema';",
  "import { db } from '@/lib/db';",
  '',
  'export async function POST(request) {',
  '  const body = await request.json();',
  '  const parsed = RefundSchema.parse(body);',
  '  const refund = await db.refunds.create({ data: parsed });',
  '  return Response.json({ id: refund.id });',
  '}',
]);

const ROOT_LAYOUT = file('src/app/layout.tsx', [
  'export default function RootLayout({ children }) {',
  '  return (',
  '    <html>',
  '      <body>{children}</body>',
  '    </html>',
  '  );',
  '}',
]);

/**
 * The same application with the one computed destination removed.
 *
 * The corpus needs both worlds, because a single unfollowable link makes every
 * "unreachable" verdict in an application unsound and that is the rule this
 * phase enforces. In the default files a page with no inbound link is only a
 * question; here it is a proof. Testing one of those tests half the rule.
 */
export function fullyResolvedSourceFiles(): SourceFile[] {
  return sourceFiles()
    .map((entry) =>
      entry.path === 'src/app/page.tsx'
        ? {
            ...entry,
            content: entry.content
              .split('\n')
              .filter((line) => !line.includes('{nextStep}'))
              .join('\n'),
          }
        : entry,
    )
    .map((entry) =>
      // The checkout form's action is defined here rather than imported from a
      // module that does not exist, so nothing on the page is unfollowable.
      // The broken link beside it stays: a reference Procli followed and found
      // missing reaches no screen, so it must not block a proof — and leaving
      // it in is what asserts that.
      entry.path === 'src/app/checkout/page.tsx'
        ? {
            ...entry,
            content: entry.content.replace(
              "import { submitOrder } from './missing-actions';",
              'function submitOrder() {}',
            ),
          }
        : entry,
    );
}

export function sourceFiles(): SourceFile[] {
  return [
    ...scaffold(),
    ROOT_LAYOUT,
    DB,
    ORDER_SCHEMA,
    ADMIN_SCHEMA,
    REFUND_SCHEMA,
    PRICE_TAG,
    DISCOUNT_TAG,
    GENERATED,
    ORDERS_SERVICE,
    HOME_PAGE,
    QUICK_ORDER_PAGE,
    RECEIPT_PAGE,
    CHECKOUT_PAGE,
    CONFIRMATION_PAGE,
    AUDIT_LOG_PAGE,
    ORDERS_PAGE,
    ORDERS_ROUTE,
    ADMIN_ORDERS_ROUTE,
    EXPORTS_ROUTE,
    WEBHOOK_ROUTE,
    REFUNDS_ROUTE,
  ];
}

export interface GapCorpus {
  readonly subjects: readonly CanonicalSystemSubject[];
  readonly relationships: readonly CanonicalSystemRelationship[];
  readonly experience: ExperienceModelDto;
  readonly pages: readonly { readonly routeSubjectId: string; readonly model: unknown }[];
  readonly analysis: GapAnalysisResult;
}

/** The corpus, built once per call through the real extractors end to end. */
export function buildGapCorpus(
  files: readonly SourceFile[] = sourceFiles(),
  options: {
    readonly snapshotId?: string;
    /**
     * Tighter bounds than the defaults.
     *
     * The corpus fits comfortably inside the real limits, which is what makes
     * it a corpus — so the only way to exercise what happens at a bound is to
     * lower the bound rather than to grow the fixture until it hits one.
     */
    readonly limits?: Parameters<typeof analyseGapsForSnapshot>[0]['limits'];
  } = {},
): GapCorpus {
  const snapshotId = options.snapshotId ?? SNAPSHOT_ID;

  const built = buildSystemModel({
    tenantId: 'ten_1',
    projectId: 'prj_1',
    snapshotId,
    files: [...files],
    repositoryName: 'storefront/web',
    branch: 'main',
    commitSha: COMMIT_SHA,
    now: () => NOW,
  });

  const pages = extractPageModelsForSnapshot({
    tenantId: 'ten_1',
    projectId: 'prj_1',
    snapshotId,
    commitSha: COMMIT_SHA,
    subjects: built.subjects,
    files: [...files],
    now: () => NOW,
  });

  const dataFlows = extractDataFlowsForSnapshot({
    tenantId: 'ten_1',
    projectId: 'prj_1',
    snapshotId,
    commitSha: COMMIT_SHA,
    subjects: built.subjects,
    relationships: built.relationships,
    files: [...files],
    pages: pages.models.map((model) => ({
      routeSubjectId: model.routeSubjectId,
      model: model.model,
    })),
    now: () => NOW,
  });

  const bundle = {
    tenantId: 'ten_1',
    projectId: 'prj_1',
    snapshot: { snapshotId, commitSha: COMMIT_SHA, branch: 'main' },
    subjects: built.subjects,
    relationships: built.relationships,
    declarations: [],
    extractors: [],
    findings: [],
    domains: built.build.domains,
    calculatedAt: NOW.toISOString(),
  };

  const experience = buildBuilderOnlyExperience(bundle, {
    pages: new Map(pages.models.map((model) => [model.routeSubjectId, model.model])),
  });

  const analysis = analyseGapsForSnapshot({
    tenantId: 'ten_1',
    projectId: 'prj_1',
    snapshotId,
    commitSha: COMMIT_SHA,
    subjects: built.subjects,
    relationships: built.relationships,
    experience,
    dataFlows: dataFlows.flows.map((record) => record.flow),
    pages: pages.models.map((model) => ({
      routeSubjectId: model.routeSubjectId,
      model: model.model,
    })),
    baseCoverage: projectDomainCoverage(bundle, {
      pageExtraction: {
        eligible: countPageRoutes(built.subjects),
        extracted: pages.models.length,
      },
      dataFlowExtraction: {
        eligible: dataFlows.flows[0]?.snapshotEligibleEntryCount ?? dataFlows.flows.length,
        extracted: dataFlows.flows.length,
      },
    }),
    limits: options.limits,
    now: () => NOW,
  });

  return {
    subjects: built.subjects,
    relationships: built.relationships,
    experience,
    pages: pages.models.map((model) => ({
      routeSubjectId: model.routeSubjectId,
      model: model.model,
    })),
    analysis,
  };
}
