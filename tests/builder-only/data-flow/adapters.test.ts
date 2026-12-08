/**
 * The declared support matrix, checked against what the walk actually does.
 *
 * One fixture per adapter, each written the way a repository writes it —
 * through a `lib/` module that holds the client, because that is how nearly
 * every application reaches its database and a walk that only recognised a
 * direct package import would leave every real repository's storage
 * unresolved.
 *
 * The negative cases matter as much as the positive ones. A variable called
 * `db` that resolves to nothing must not produce a database write, and a
 * library outside the matrix must stay visible as a boundary rather than being
 * folded into a supported one.
 */
import { describe, expect, test } from 'vitest';
import { SUPPORTED_ADAPTERS, supportMatrix } from '@procli/analysis/builder-only/data-flow';

import { buildDataFlowCorpus, file, flowNamed } from './corpus';
import { onlyStep, stepsOf } from './helpers';

function scaffold(name: string) {
  return [
    {
      path: 'package.json',
      content: JSON.stringify({ name, dependencies: { next: '15.0.0', react: '19.0.0' } }),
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

function flowFor(client: readonly string[], handler: readonly string[]) {
  const corpus = buildDataFlowCorpus([
    ...scaffold('adapter-fixture'),
    file('src/lib/store.ts', client),
    file('src/app/api/things/route.ts', handler),
  ]);

  return flowNamed(corpus, 'POST /api/things');
}

describe('the published matrix', () => {
  test('is sorted, unique and every entry says what it covers', () => {
    const ids = SUPPORTED_ADAPTERS.map((adapter) => adapter.id);

    expect(ids).toEqual([...ids].sort());
    expect(new Set(ids).size).toBe(ids.length);
    for (const adapter of SUPPORTED_ADAPTERS) {
      expect(adapter.coverage.length).toBeGreaterThan(20);
    }
  });

  test('groups every adapter under exactly one kind', () => {
    const grouped = supportMatrix().flatMap((group) => group.adapters.map((entry) => entry.id));
    expect(grouped.sort()).toEqual(SUPPORTED_ADAPTERS.map((adapter) => adapter.id).sort());
  });
});

describe('Prisma', () => {
  const flow = flowFor(
    ["import { PrismaClient } from '@prisma/client';", '', 'export const db = new PrismaClient();'],
    [
      "import { db } from '@/lib/store';",
      '',
      'export async function POST(request) {',
      '  const body = await request.json();',
      '  const created = await db.invoices.create({ data: { total: body.total } });',
      '  await db.invoices.update({ where: { id: created.id }, data: { sent: true } });',
      '  await db.invoices.deleteMany({ where: { draft: true } });',
      '  return Response.json(created);',
      '}',
    ],
  );

  test('tells a create, an update and a delete apart', () => {
    expect(stepsOf(flow, 'DATABASE_CREATE')).toHaveLength(1);
    expect(stepsOf(flow, 'DATABASE_UPDATE')).toHaveLength(1);
    expect(stepsOf(flow, 'DATABASE_DELETE')).toHaveLength(1);
  });

  test('reads the model, the written fields and the filter keys', () => {
    const create = onlyStep(flow, 'DATABASE_CREATE');
    expect(create.store?.entityName).toBe('invoices');
    expect(create.store?.writtenFields).toEqual(['total']);

    const update = onlyStep(flow, 'DATABASE_UPDATE');
    expect(update.store?.filterKeys).toEqual(['id']);
    expect(update.store?.writtenFields).toEqual(['sent']);
  });
});

describe('Drizzle', () => {
  const flow = flowFor(
    [
      "import { drizzle } from 'drizzle-orm';",
      '',
      'export const db = drizzle();',
      "export const invoices = 'invoices';",
    ],
    [
      "import { db, invoices } from '@/lib/store';",
      '',
      'export async function POST(request) {',
      '  const body = await request.json();',
      '  await db.insert(invoices).values({ total: body.total });',
      '  return Response.json({ ok: true });',
      '}',
    ],
  );

  test('reads the table the builder chain names', () => {
    const insert = onlyStep(flow, 'DATABASE_CREATE');
    expect(insert.store?.adapter).toBe('drizzle');
    expect(insert.store?.entityName).toBe('invoices');
  });
});

describe('Mongoose', () => {
  const flow = flowFor(
    [
      "import mongoose from 'mongoose';",
      '',
      "export const Invoice = mongoose.model('Invoice');",
    ],
    [
      "import { Invoice } from '@/lib/store';",
      '',
      'export async function POST(request) {',
      '  const body = await request.json();',
      '  await Invoice.create({ total: body.total });',
      '  const found = await Invoice.findOne({ reference: body.reference });',
      '  return Response.json(found);',
      '}',
    ],
  );

  test('tells a model create from a model read', () => {
    expect(onlyStep(flow, 'DATABASE_CREATE').store?.adapter).toBe('mongoose');
    expect(onlyStep(flow, 'DATABASE_READ').store?.entityName).toBe('Invoice');
  });
});

describe('Knex', () => {
  const flow = flowFor(
    ["import knexFactory from 'knex';", '', 'export const knex = knexFactory();'],
    [
      "import { knex } from '@/lib/store';",
      '',
      'export async function POST(request) {',
      '  const body = await request.json();',
      "  await knex('invoices').insert({ total: body.total });",
      '  return Response.json({ ok: true });',
      '}',
    ],
  );

  test('reads the table named by the call', () => {
    const insert = onlyStep(flow, 'DATABASE_CREATE');
    expect(insert.store?.adapter).toBe('knex');
    expect(insert.store?.entityName).toBe('invoices');
  });
});

describe('Supabase', () => {
  const flow = flowFor(
    [
      "import { createClient } from '@supabase/supabase-js';",
      '',
      'export const supabase = createClient();',
    ],
    [
      "import { supabase } from '@/lib/store';",
      '',
      'export async function POST(request) {',
      '  const body = await request.json();',
      "  await supabase.from('invoices').insert({ total: body.total });",
      '  return Response.json({ ok: true });',
      '}',
    ],
  );

  test('reads the table the `from` chain names', () => {
    const insert = onlyStep(flow, 'DATABASE_CREATE');
    expect(insert.store?.adapter).toBe('supabase');
    expect(insert.store?.entityName).toBe('invoices');
  });
});

describe('caches and queues', () => {
  const flow = flowFor(
    [
      "import Redis from 'ioredis';",
      "import { Queue } from 'bullmq';",
      '',
      'export const cache = new Redis();',
      "export const jobs = new Queue('jobs');",
    ],
    [
      "import { cache, jobs } from '@/lib/store';",
      '',
      'export async function POST(request) {',
      '  const body = await request.json();',
      "  const cached = await cache.get('invoices:latest');",
      "  await cache.set('invoices:latest', body.total);",
      "  await jobs.add('send-invoice', { total: body.total });",
      '  return Response.json(cached);',
      '}',
    ],
  );

  test('tells a cache read from a cache write', () => {
    expect(stepsOf(flow, 'CACHE_READ')).toHaveLength(1);
    expect(stepsOf(flow, 'CACHE_WRITE')).toHaveLength(1);
  });

  test('a queue publish is asynchronous and the continuation is not claimed', () => {
    const publish = onlyStep(flow, 'QUEUE_PUBLISH');

    expect(publish.asynchronous).toBe(true);
    expect(publish.limitationCodes).toContain(
      'DATA_FLOW_ASYNCHRONOUS_CONTINUATION_NOT_ESTABLISHED',
    );
  });
});

describe('what the matrix does not cover', () => {
  test('a client from an unlisted package is an external boundary, not a database write', () => {
    const flow = flowFor(
      ["import { Surreal } from 'surrealdb.js';", '', 'export const db = new Surreal();'],
      [
        "import { db } from '@/lib/store';",
        '',
        'export async function POST(request) {',
        '  const body = await request.json();',
        "  await db.create('invoices', body);",
        '  return Response.json({ ok: true });',
        '}',
      ],
    );

    expect(stepsOf(flow, 'DATABASE_CREATE')).toHaveLength(0);
    const boundary = onlyStep(flow, 'EXTERNAL_BOUNDARY');
    expect(boundary.unresolvedTarget).toBe('surrealdb.js');
    expect(boundary.limitationCodes).toContain('DATA_FLOW_ADAPTER_NOT_IN_SUPPORT_MATRIX');
  });

  test('a variable called `db` that resolves to nothing produces no database step', () => {
    const corpus = buildDataFlowCorpus([
      ...scaffold('no-client'),
      file('src/app/api/things/route.ts', [
        'export async function POST(request) {',
        '  const body = await request.json();',
        '  const db = body.connection;',
        '  await db.invoices.create({ data: body });',
        '  return Response.json({ ok: true });',
        '}',
      ]),
    ]);

    const flow = flowNamed(corpus, 'POST /api/things');

    // The name is not the evidence. Inferring a Prisma write from a variable
    // called `db` is exactly the "infer a database entity from a similar name"
    // error the accuracy rules forbid.
    expect(stepsOf(flow, 'DATABASE_CREATE')).toHaveLength(0);
    expect(stepsOf(flow, 'UNRESOLVED_TRANSFORMATION').length).toBeGreaterThan(0);
  });
});
