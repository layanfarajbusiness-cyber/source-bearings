/**
 * The trusted fixture application for data flow.
 *
 * Deliberately one application rather than a dozen isolated snippets. The
 * things that break a data-flow trace are the interactions — a form whose
 * control names have to meet a `formData.get` inside an action in another
 * file, a schema declared in a third, a Prisma client reached through a
 * `lib/db` re-export, a service that both reads and writes, a queue publish
 * that must not be drawn as part of the request that scheduled it. A corpus of
 * four-line files exercises the constructs and misses every one of those.
 *
 * It is also written the way an ordinary repository is written, including the
 * awkward parts: a helper from a package nobody can open, a query built from a
 * variable rather than a literal, a computed property key, a spread, a
 * recursive helper, and a configuration value that must be described without
 * ever being shown.
 */
import { buildSystemModel } from '../../../packages/analysis/src/system-model';
import { extractPageModelsForSnapshot } from '../../../packages/analysis/src/builder-only/page-model';
import { extractDataFlowsForSnapshot } from '../../../packages/analysis/src/builder-only/data-flow';
import type { DataFlowExtractionResult } from '../../../packages/analysis/src/builder-only/data-flow';
import type { SourceFile } from '../../../packages/analysis/src/workspace/extract/shared';
import type {
  CanonicalSystemRelationship,
  CanonicalSystemSubject,
} from '../../../packages/domain/src/system-model';

export const SNAPSHOT_ID = 'snap_dataflow_1';
export const COMMIT_SHA = 'c0ffee1234567890abcdef0987654321deadbeef';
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
          ioredis: '5.0.0',
          bullmq: '5.0.0',
          'money-lib': '1.0.0',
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

const CACHE = file('src/lib/cache.ts', [
  "import Redis from 'ioredis';",
  '',
  'export const cache = new Redis(process.env.REDIS_URL);',
]);

const QUEUE = file('src/lib/queue.ts', [
  "import { Queue } from 'bullmq';",
  '',
  "export const receipts = new Queue('receipts');",
]);

const SCHEMA = file('src/lib/schema.ts', [
  "import { z } from 'zod';",
  '',
  'export const CheckoutSchema = z.object({',
  "  email: z.string().email('Enter a valid email address').min(1),",
  '  amount: z.number().int().positive(),',
  '  note: z.string().max(280).optional(),',
  '});',
]);

/* ------------------------------------------------------------ the services */

const ORDERS_SERVICE = file('src/lib/orders-service.ts', [
  "import { db } from '@/lib/db';",
  "import { cache } from '@/lib/cache';",
  '',
  'export async function createOrderRecord(input) {',
  '  const customerEmail = input.email;',
  '  const amountInCents = input.amount * 100;',
  '',
  '  const order = await db.orders.create({',
  '    data: {',
  '      customer_email: customerEmail,',
  '      amount_cents: amountInCents,',
  '      note: input.note,',
  '    },',
  '  });',
  '',
  "  await cache.del('orders:list');",
  '  return order;',
  '}',
  '',
  'export async function listOrders(customerEmail) {',
  '  return db.orders.findMany({',
  '    where: { customer_email: customerEmail },',
  '    select: { id: true, amount_cents: true, customer_email: true },',
  '  });',
  '}',
  '',
  'export async function removeOrder(id) {',
  '  await db.orders.delete({ where: { id } });',
  '}',
]);

const PAYMENTS = file('src/lib/payments.ts', [
  'export async function chargeCard(amountInCents, email) {',
  "  const response = await fetch('https://api.stripe.com/v1/charges', {",
  "    method: 'POST',",
  '    headers: { Authorization: `Bearer ${process.env.STRIPE_SECRET_KEY}` },',
  '    body: JSON.stringify({ amount: amountInCents, receipt_email: email }),',
  '  });',
  '  return response.json();',
  '}',
]);

/* ------------------------------------------------------------ the checkout */

const CHECKOUT_ACTION = file('src/app/checkout/actions.ts', [
  "'use server';",
  '',
  "import { redirect } from 'next/navigation';",
  "import { CheckoutSchema } from '@/lib/schema';",
  "import { createOrderRecord } from '@/lib/orders-service';",
  "import { chargeCard } from '@/lib/payments';",
  "import { receipts } from '@/lib/queue';",
  '',
  'export async function createOrder(formData) {',
  "  const rawEmail = formData.get('email');",
  "  const rawAmount = formData.get('amount');",
  "  const note = formData.get('note');",
  '',
  '  const email = rawEmail.trim().toLowerCase();',
  '  const amount = Number(rawAmount);',
  '',
  '  if (!email) {',
  "    return { error: 'Email address is required' };",
  '  }',
  '',
  '  const parsed = CheckoutSchema.parse({ email, amount, note });',
  '',
  '  const order = await createOrderRecord(parsed);',
  '  await chargeCard(parsed.amount, parsed.email);',
  "  await receipts.add('send-receipt', { orderId: order.id });",
  '',
  "  redirect('/checkout/confirmation');",
  '}',
]);

const CHECKOUT_PAGE = file('src/app/checkout/page.tsx', [
  "import { createOrder } from './actions';",
  '',
  'export default function CheckoutPage() {',
  '  return (',
  '    <main>',
  '      <h1>Checkout</h1>',
  '      <form action={createOrder}>',
  '        <label htmlFor="email">Email address</label>',
  '        <input id="email" name="email" type="email" required />',
  '        <label htmlFor="amount">Amount</label>',
  '        <input id="amount" name="amount" type="number" min="1" required />',
  '        <label htmlFor="note">Delivery note</label>',
  '        <textarea id="note" name="note" maxLength="280" />',
  // A hidden control whose literal is carried in the markup. It exists so the
  // redaction sweep has something real to assert on: `defaultValue` is the one
  // input field that carries a *value* out of the source rather than a name,
  // so nothing upstream redacts it by name and only the projection can.
  '        <input type="hidden" name="campaignToken" value="placeholder-token-not-a-real-credential" />',
  '        <button type="submit">Place order</button>',
  '      </form>',
  '    </main>',
  '  );',
  '}',
]);

const CONFIRMATION_PAGE = file('src/app/checkout/confirmation/page.tsx', [
  "import { listOrders } from '@/lib/orders-service';",
  '',
  'export default async function ConfirmationPage({ searchParams }) {',
  "  const email = searchParams.get('email');",
  '  const orders = await listOrders(email);',
  '',
  '  return (',
  '    <main>',
  '      <h1>Thank you</h1>',
  '      <p>Receipt sent to {email}</p>',
  '      <ul>',
  '        {orders.map((order) => (',
  '          <li key={order.id}>{order.amount_cents}</li>',
  '        ))}',
  '      </ul>',
  '    </main>',
  '  );',
  '}',
]);

/* ----------------------------------------------------------- the API route */

const ORDERS_ROUTE = file('src/app/api/orders/route.ts', [
  "import { CheckoutSchema } from '@/lib/schema';",
  "import { createOrderRecord, listOrders } from '@/lib/orders-service';",
  '',
  'export async function POST(request) {',
  '  const body = await request.json();',
  '',
  '  if (!body.email) {',
  "    return Response.json({ error: 'Email address is required' }, { status: 400 });",
  '  }',
  '',
  '  const parsed = CheckoutSchema.parse(body);',
  '  const order = await createOrderRecord(parsed);',
  '',
  '  return Response.json({ id: order.id, customerEmail: parsed.email });',
  '}',
  '',
  'export async function GET(request) {',
  "  const email = request.headers.get('x-customer-email');",
  '  const orders = await listOrders(email);',
  '  return Response.json(orders);',
  '}',
]);

/* --------------------------------------------------- the awkward fixtures */

const AWKWARD_ROUTE = file('src/app/api/reports/route.ts', [
  "import { formatMoney } from 'money-lib';",
  "import { db } from '@/lib/db';",
  '',
  'export async function POST(request) {',
  '  const body = await request.json();',
  '  const key = body.field;',
  '',
  '  // A computed key: which property this reads is a run-time fact.',
  '  const selected = body[key];',
  '  const display = formatMoney(selected);',
  '',
  '  const rows = await db.reports.findMany(body.filter);',
  '',
  '  return Response.json({ display, rows, ...body.extra });',
  '}',
]);

const RECURSIVE_ROUTE = file('src/app/api/tree/route.ts', [
  'function flatten(node) {',
  '  if (!node.children) return [node.id];',
  '  return node.children.flatMap((child) => flatten(child));',
  '}',
  '',
  'export async function POST(request) {',
  '  const body = await request.json();',
  '  return Response.json({ ids: flatten(body.root) });',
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

export function sourceFiles(): SourceFile[] {
  return [
    ...scaffold(),
    ROOT_LAYOUT,
    DB,
    CACHE,
    QUEUE,
    SCHEMA,
    ORDERS_SERVICE,
    PAYMENTS,
    CHECKOUT_ACTION,
    CHECKOUT_PAGE,
    CONFIRMATION_PAGE,
    ORDERS_ROUTE,
    AWKWARD_ROUTE,
    RECURSIVE_ROUTE,
  ];
}

export interface DataFlowCorpus {
  readonly subjects: readonly CanonicalSystemSubject[];
  readonly relationships: readonly CanonicalSystemRelationship[];
  readonly extraction: DataFlowExtractionResult;
}

/** The corpus, built once per call through the real extractors end to end. */
export function buildDataFlowCorpus(
  files: readonly SourceFile[] = sourceFiles(),
): DataFlowCorpus {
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

  const pages = extractPageModelsForSnapshot({
    tenantId: 'ten_1',
    projectId: 'prj_1',
    snapshotId: SNAPSHOT_ID,
    commitSha: COMMIT_SHA,
    subjects: built.subjects,
    files: [...files],
    now: () => NOW,
  });

  const extraction = extractDataFlowsForSnapshot({
    tenantId: 'ten_1',
    projectId: 'prj_1',
    snapshotId: SNAPSHOT_ID,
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

  // The page models go back with the flows. A harness that stores flows and
  // no pages is not the arrangement the run service produces - it saves both
  // in one transaction - and a fixture that omits them makes page coverage
  // unavailable, which is a property of the harness being read off the screen
  // as a property of the application.
  return { subjects: built.subjects, relationships: built.relationships, extraction, pages };
}

/** The flow whose name contains `needle`, or a failing lookup that says why. */
export function flowNamed(corpus: DataFlowCorpus, needle: string) {
  const found = corpus.extraction.flows.find((record) => record.flow.name.includes(needle));
  if (!found) {
    throw new Error(
      `No flow matching "${needle}". Available: ${corpus.extraction.flows
        .map((record) => record.flow.name)
        .join(' | ')}`,
    );
  }
  return found.flow;
}
