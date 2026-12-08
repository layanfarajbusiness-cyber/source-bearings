/**
 * The rules that make a traced flow worth reading, each as the case that
 * breaks it.
 *
 * Every test here started as a defect found by reading the walker rather than
 * by running it, and each one is the smallest repository that shows the wrong
 * answer. They are gathered in one file because they share a property: all of
 * them pass a corpus-wide accuracy gate. A flow that quietly disappears scores
 * nothing, a database read reported as a list filter is not on any forbidden
 * list, and a value merged with another of the same name reaches the column
 * the corpus expected it to reach. Precision and recall over a fixed corpus
 * cannot see any of that — only a case written against the specific wrong
 * answer can.
 */
import { describe, expect, test } from 'vitest';

import { buildDataFlowCorpus, file, flowNamed } from './corpus';
import { stepsOf } from './helpers';

function scaffold(name: string) {
  return [
    {
      path: 'package.json',
      content: JSON.stringify({
        name,
        dependencies: { next: '15.0.0', react: '19.0.0', ioredis: '5.0.0', mongoose: '8.0.0' },
      }),
    },
    {
      path: 'tsconfig.json',
      content: JSON.stringify({ compilerOptions: { baseUrl: '.', paths: { '@/*': ['src/*'] } } }),
    },
    file('src/app/layout.tsx', [
      'export default function RootLayout({ children }) {',
      '  return (<html><body>{children}</body></html>);',
      '}',
    ]),
  ];
}

/** One handler, plus whatever modules it needs. */
function flowFor(handler: readonly string[], ...modules: { path: string; content: string }[]) {
  const corpus = buildDataFlowCorpus([
    ...scaffold('rules-fixture'),
    ...modules,
    file('src/app/api/things/route.ts', handler),
  ]);

  return flowNamed(corpus, 'POST /api/things');
}

describe('a method the walker does not know is not a method it half-knows', () => {
  test('a flow containing toString still exists', () => {
    // `STRING_BUILTINS['toString']` reaches Object.prototype and comes back
    // truthy, so the walker treated `toString` as a listed operation and built
    // a step with no operation, no label and no lane. The first sentence
    // composed from it threw, the per-entry catch recorded the entry as
    // failed, and the whole flow vanished — for a method that appears in
    // almost every repository.
    const flow = flowFor([
      'export async function POST(request) {',
      '  const body = await request.json();',
      '  const reference = body.orderId.toString();',
      '  return Response.json({ reference });',
      '}',
    ]);

    expect(flow).toBeDefined();
    expect(flow.steps.length).toBeGreaterThan(0);
    expect(flow.steps.every((step) => step.label.length > 0)).toBe(true);
    expect(flow.steps.every((step) => step.plainLabel.length > 0)).toBe(true);
  });

  test('valueOf and constructor do not produce steps either', () => {
    const flow = flowFor([
      'export async function POST(request) {',
      '  const body = await request.json();',
      '  const a = body.amount.valueOf();',
      '  const b = body.name.constructor;',
      '  return Response.json({ a, b });',
      '}',
    ]);

    expect(flow.steps.every((step) => step.operation.length > 0)).toBe(true);
  });
});

describe('a resolved client outranks a method name', () => {
  test('find on a Mongoose model is a database read, not a list filter', () => {
    // `find` is an array method and a query verb. Built-ins were dispatched
    // first, so the read was recorded as "picks one item out of this list",
    // the store was never resolved, and the flow reported no database access
    // at all.
    const flow = flowFor(
      [
        "import { Order } from '@/lib/models';",
        '',
        'export async function POST(request) {',
        '  const body = await request.json();',
        '  const orders = await Order.find({ email: body.email });',
        '  return Response.json({ orders });',
        '}',
      ],
      file('src/lib/models.ts', [
        "import mongoose from 'mongoose';",
        '',
        "export const Order = mongoose.model('Order', new mongoose.Schema({}));",
      ]),
    );

    expect(stepsOf(flow, 'DATABASE_READ')).toHaveLength(1);
    expect(stepsOf(flow, 'FILTERING')).toHaveLength(0);
  });
});

describe('an import is not a call', () => {
  test('a value built by a local factory is not attributed to the file’s import', () => {
    // `lib/flags.ts` imports exactly one package. The fallback that reads a
    // file's single import as "the package behind this value" applied even
    // when the declaration's own initializer said otherwise, so every
    // `flags.get(...)` was reported as a cache read against Redis — a store
    // operation, a store subject and a read in the overview counts, for a
    // plain object.
    const flow = flowFor(
      [
        "import { flags } from '@/lib/flags';",
        '',
        'export async function POST(request) {',
        '  const body = await request.json();',
        "  const theme = flags.get('theme');",
        '  return Response.json({ theme, id: body.id });',
        '}',
      ],
      file('src/lib/flags.ts', [
        "import Redis from 'ioredis';",
        '',
        'export const client = new Redis(process.env.REDIS_URL);',
        'export const flags = buildFlagStore();',
      ]),
    );

    expect(stepsOf(flow, 'CACHE_READ')).toHaveLength(0);
    expect(flow.steps.some((step) => step.store !== undefined)).toBe(false);
  });

  test('a client the same file really does construct is still resolved', () => {
    // The guard above must not cost the ordinary arrangement: a `lib/` module
    // that holds a client built from a package is how nearly every repository
    // reaches its store, and refusing to follow it would leave real
    // applications with no storage at all.
    const flow = flowFor(
      [
        "import { cache } from '@/lib/cache';",
        '',
        'export async function POST(request) {',
        '  const body = await request.json();',
        "  const hit = await cache.get('orders');",
        '  return Response.json({ hit, id: body.id });',
        '}',
      ],
      file('src/lib/cache.ts', [
        "import Redis from 'ioredis';",
        '',
        'export const cache = new Redis(process.env.REDIS_URL);',
      ]),
    );

    expect(stepsOf(flow, 'CACHE_READ')).toHaveLength(1);
  });
});

describe('a method call is not resolved by its leaf name', () => {
  test('a same-named function in the calling file is not walked as the callee', () => {
    // The walker looked up the *leaf* of the call chain as a top-level
    // declaration in the calling file. `helper.format(order)` found the local
    // `format`, walked it, and credited this flow with the database write
    // inside it — a write the handler never makes, reported with real
    // evidence lines.
    const flow = flowFor(
      [
        "import { makeHelper } from '@/lib/helper';",
        '',
        'function format(order) {',
        '  return db.auditEntry.create({ data: { orderId: order.id } });',
        '}',
        '',
        'export async function POST(request) {',
        '  const body = await request.json();',
        '  const helper = makeHelper();',
        '  const label = helper.format(body.order);',
        '  return Response.json({ label });',
        '}',
      ],
      file('src/lib/helper.ts', ['export function makeHelper() {', '  return {};', '}']),
    );

    expect(stepsOf(flow, 'DATABASE_CREATE')).toHaveLength(0);
    const entities = flow.steps.map((step) => step.store?.entityName).filter(Boolean);
    expect(entities).not.toContain('auditEntry');
  });

  test('a bare call to a function in the same file is still followed', () => {
    // The restriction applies to the receiver, not to local functions: a bare
    // `normalize(x)` is the call it looks like, and refusing to follow it
    // would make every helper in a route file opaque.
    const flow = flowFor([
      'function normalize(value) {',
      '  return value.trim().toLowerCase();',
      '}',
      '',
      'export async function POST(request) {',
      '  const body = await request.json();',
      '  const email = normalize(body.email);',
      '  return Response.json({ email });',
      '}',
    ]);

    expect(stepsOf(flow, 'NORMALIZATION').length).toBeGreaterThan(0);
  });
});

describe('a branch is described by its shape, never by its names', () => {
  test('a check against false is not reported as success', () => {
    // `\b(ok|success)\b` in the expression used to decide the sentence, so
    // `response.ok === false` - the failure case - was summarised as "If the
    // previous step succeeded". For a reader who cannot see the expression
    // that sentence is the only description of the branch, and it said the
    // opposite of what the source does.
    const flow = flowFor([
      'export async function POST(request) {',
      '  const body = await request.json();',
      "  const response = await fetch('https://example.test/v1/ping');",
      '  if (response.ok === false) {',
      "    return Response.json({ error: 'upstream' }, { status: 502 });",
      '  }',
      '  return Response.json({ id: body.id });',
      '}',
    ]);

    const summaries = flow.steps
      .map((step) => step.conditionSummary)
      .filter((summary): summary is string => summary !== undefined);

    expect(summaries.some((summary) => summary.includes('succeeded'))).toBe(false);
    expect(summaries).toContain('If the value is missing or false');
  });

  test('a permission-shaped name does not become a permission claim', () => {
    const flow = flowFor([
      'export async function POST(request) {',
      '  const body = await request.json();',
      '  if (isNotAllowed) {',
      "    return Response.json({ error: 'no' }, { status: 403 });",
      '  }',
      '  return Response.json({ id: body.id });',
      '}',
    ]);

    const summaries = flow.steps.map((step) => step.conditionSummary ?? '');
    expect(summaries.some((summary) => summary.includes('permission'))).toBe(false);
  });
});

describe('a check does not claim which arm stops', () => {
  test('the explanation does not assert that failing values stop', () => {
    // An `if` with no `else` whose body leaves is the same shape for a check
    // that rejects a bad value and for a shortcut that returns a good one
    // early. The sentence used to assert the first reading unconditionally,
    // so `if (cached) return cached` was described as "a value that does not
    // pass this check does not carry on" - the reverse of what it does, and a
    // claim about run time that the source does not establish. Which arm is
    // which is shown by the two labelled branches instead.
    const flow = flowFor([
      'export async function POST(request) {',
      '  const body = await request.json();',
      '  const cached = lookup(body.id);',
      '  if (cached) return Response.json(cached);',
      '  return Response.json({ id: body.id });',
      '}',
    ]);

    for (const step of stepsOf(flow, 'VALIDATION')) {
      expect(step.explanation.unresolved ?? '').not.toContain('does not carry on');
      expect(JSON.stringify(step.explanation)).not.toContain('does not pass this check does not');
    }
  });

  test('both arms of a guard are labelled, so the reader can tell them apart', () => {
    const flow = flowFor([
      'export async function POST(request) {',
      '  const body = await request.json();',
      '  if (!body.email) {',
      "    return Response.json({ error: 'email required' }, { status: 400 });",
      '  }',
      '  return Response.json({ email: body.email });',
      '}',
    ]);

    const kinds = flow.edges.map((edge) => edge.kind);
    expect(kinds).toContain('BRANCH_TRUE');
    expect(kinds).toContain('BRANCH_FALSE');
  });
});

describe('work after a return is not invisible', () => {
  test('a finally block is walked even when the try returned', () => {
    // `walkStatements` returns immediately on a terminated frame, so a
    // `finally` after a returning `try` produced no step at all - a database
    // write that is neither shown nor reported missing.
    const flow = flowFor(
      [
        "import { db } from '@/lib/db';",
        '',
        'export async function POST(request) {',
        '  const body = await request.json();',
        '  try {',
        '    return Response.json({ id: body.id });',
        '  } finally {',
        '    await db.lock.delete({ where: { id: body.id } });',
        '  }',
        '}',
      ],
      file('src/lib/db.ts', [
        "import { PrismaClient } from '@prisma/client';",
        '',
        'export const db = new PrismaClient();',
      ]),
    );

    expect(stepsOf(flow, 'DATABASE_DELETE')).toHaveLength(1);
  });
});

describe('a label is a label, not whatever text is nearby', () => {
  function payFlow(formMarkup: string) {
    const corpus = buildDataFlowCorpus([
      ...scaffold('label-fixture'),
      file('src/app/pay/actions.ts', [
        "'use server';",
        '',
        'export async function pay(formData) {',
        "  const cardNumber = formData.get('cardNumber');",
        "  const cvc = formData.get('cvc');",
        '  return { cardNumber, cvc };',
        '}',
      ]),
      file('src/app/pay/page.tsx', [
        "import { pay } from './actions';",
        '',
        'export default function PayPage() {',
        `  return (<main><form action={pay}>${formMarkup}<button type="submit">Pay</button></form></main>);`,
        '}',
      ]),
    ]);

    return flowNamed(corpus, 'Form on /pay');
  }

  test('a wrapping div does not name the controls inside it', () => {
    // The wrapped-label branch did not check that the wrapping element is a
    // label, which on its face meant any ancestor holding text would name
    // every control beneath it. In practice the page reconstruction does not
    // give a mixed-content `div` a text literal, so this case produces no
    // label either way and the check below passed before the guard existed.
    // Both are kept: the guard makes the documented rule true of the code
    // rather than true by accident of what the reconstruction happens to
    // record, and this test pins the behaviour if that ever changes. It is a
    // regression guard, not proof of a defect that was reachable.
    const flow = payFlow('<div>Card details<input name="cardNumber" /><input name="cvc" /></div>');

    expect(flow.inputs.length).toBeGreaterThan(0);
    for (const input of flow.inputs) expect(input.visibleLabel ?? '').not.toBe('Card details');
  });

  test('a wrapping label still names the control inside it', () => {
    const flow = payFlow('<label>Card number<input name="cardNumber" /></label>');
    const card = flow.inputs.find((input) => input.technicalName === 'cardNumber');

    expect(card?.visibleLabel).toBe('Card number');
  });
});
