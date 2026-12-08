/**
 * The declared support matrix, as data.
 *
 * Every library this pass claims to understand is listed here with the call
 * shapes it recognises, and nothing outside this file decides whether
 * something is supported. That matters for one reason above all others: the
 * product's answer to "is this an unsupported library or a library we support
 * that had nothing to find?" has to come from somewhere checkable, and a rule
 * spread across six `if` statements is not checkable.
 *
 * A library not listed here is not wrong and not absent — it is opaque. The
 * walk records an external or unresolved boundary naming the specifier, which
 * is an honest statement about the analysis rather than a claim about the
 * repository.
 *
 * Detection is by *call shape*, never by name alone. `db.user.create({…})` is
 * a Prisma create because it is a two-level member call whose leaf is a
 * recognised Prisma verb, not because a variable happened to be called `db` —
 * and `user.create` on a variable holding something else produces an
 * unresolved call, not an invented database write.
 */
import type { DataFlowOperation } from '@procli/contracts';

/** What a supported library is for. */
export type AdapterKind = 'VALIDATION' | 'DATABASE' | 'CACHE' | 'QUEUE' | 'HTTP' | 'FORM';

export interface AdapterEntry {
  /** Stable id used in evidence, limitation text and the published matrix. */
  readonly id: string;
  readonly kind: AdapterKind;
  readonly label: string;
  /** Package specifiers that identify it, matched as a prefix on the specifier. */
  readonly specifiers: readonly string[];
  /** What this pass can and cannot establish for it, in one sentence. */
  readonly coverage: string;
}

/**
 * Every library this pass understands.
 *
 * Sorted by id, and read by the published matrix as well as by the walk, so
 * the documentation and the behaviour cannot drift apart.
 */
const ADAPTER_ENTRIES: readonly AdapterEntry[] = [
  {
    id: 'drizzle',
    kind: 'DATABASE',
    label: 'Drizzle ORM',
    specifiers: ['drizzle-orm'],
    coverage:
      'Reads `insert`/`select`/`update`/`delete` builder chains, the table they name, and the fields in a literal `values` or `set` argument.',
  },
  {
    id: 'ioredis',
    kind: 'CACHE',
    label: 'Redis (ioredis / node-redis)',
    specifiers: ['ioredis', 'redis', '@upstash/redis'],
    coverage: 'Reads `get`, `set`, `del` and `setex` calls and the key argument where it is a literal or a template.',
  },
  {
    id: 'knex',
    kind: 'DATABASE',
    label: 'Knex',
    specifiers: ['knex'],
    coverage: 'Reads `insert`, `select`, `update` and `del` on a table named by a string literal.',
  },
  {
    id: 'mongoose',
    kind: 'DATABASE',
    label: 'Mongoose',
    specifiers: ['mongoose'],
    coverage:
      'Reads model-level `find`, `findOne`, `create`, `updateOne`, `deleteOne` and `deleteMany`, and the fields in a literal document argument.',
  },
  {
    id: 'next-cache',
    kind: 'CACHE',
    label: 'Next.js data cache',
    specifiers: ['next/cache'],
    coverage: 'Recognises `revalidatePath` and `revalidateTag` as cache invalidation, not as a data write.',
  },
  {
    id: 'prisma',
    kind: 'DATABASE',
    label: 'Prisma',
    specifiers: ['@prisma/client', 'prisma', '.prisma/client'],
    coverage:
      'Reads `<model>.<verb>(…)` calls, the model they name, the fields in a literal `data` argument, and the keys in a literal `where` argument.',
  },
  {
    id: 'supabase',
    kind: 'DATABASE',
    label: 'Supabase',
    specifiers: ['@supabase/supabase-js', '@supabase/ssr'],
    coverage:
      'Reads `from(<table>)` chains ending in `select`, `insert`, `update`, `upsert` or `delete`, and the fields in a literal argument.',
  },
  {
    id: 'valibot',
    kind: 'VALIDATION',
    label: 'Valibot',
    specifiers: ['valibot'],
    coverage: 'Recognises `parse` and `safeParse` as validation and names the schema.',
  },
  {
    id: 'yup',
    kind: 'VALIDATION',
    label: 'Yup',
    specifiers: ['yup'],
    coverage: 'Recognises `validate` and `validateSync` as validation and names the schema.',
  },
  {
    id: 'zod',
    kind: 'VALIDATION',
    label: 'Zod',
    specifiers: ['zod', 'zod/v4'],
    coverage:
      'Recognises `parse` and `safeParse` as validation, names the schema, and reads the field rules of an object schema declared in the snapshot.',
  },
  {
    id: 'bullmq',
    kind: 'QUEUE',
    label: 'BullMQ',
    specifiers: ['bullmq', 'bull'],
    coverage: 'Recognises `add` on a queue as publishing work that continues after the request.',
  },
  {
    id: 'react-hook-form',
    kind: 'FORM',
    label: 'React Hook Form',
    specifiers: ['react-hook-form', '@hookform/resolvers'],
    coverage: 'Recognises `register(<name>)` as binding a form field, and a resolver as delegating validation to a schema.',
  },
  {
    id: 'web-fetch',
    kind: 'HTTP',
    label: 'fetch',
    specifiers: [],
    coverage:
      'Reads `fetch(…)` calls, classifies a relative or same-origin URL as internal and an absolute one as external, and names the host.',
  },
];

export const SUPPORTED_ADAPTERS: readonly AdapterEntry[] = [...ADAPTER_ENTRIES].sort(
  (left, right) => left.id.localeCompare(right.id),
);

const ADAPTER_BY_SPECIFIER = new Map<string, AdapterEntry>();
for (const adapter of SUPPORTED_ADAPTERS) {
  for (const specifier of adapter.specifiers) ADAPTER_BY_SPECIFIER.set(specifier, adapter);
}

/**
 * The adapter a package specifier belongs to, if any.
 *
 * Prefix-matched on a path boundary, so `@prisma/client/edge` resolves to
 * Prisma while `prismatic` does not resolve to anything. A specifier that
 * matches nothing returns nothing, which is how an unsupported library stays
 * visible as opaque instead of being quietly folded into a supported one.
 */
export function adapterForSpecifier(specifier: string): AdapterEntry | undefined {
  const exact = ADAPTER_BY_SPECIFIER.get(specifier);
  if (exact) return exact;

  for (const [prefix, adapter] of ADAPTER_BY_SPECIFIER) {
    if (specifier.startsWith(`${prefix}/`)) return adapter;
  }
  return undefined;
}

/* ------------------------------------------------------- database verbs */

/**
 * Prisma's model verbs, and what each one does to the data.
 *
 * `findX` is a read, `create` is a create, `upsert` is an upsert. They are
 * listed rather than pattern-matched because `deleteMany` and `findMany` share
 * a suffix and mean opposite things, and a prefix rule that got one wrong
 * would report a delete as a read.
 */
export const PRISMA_VERBS: Readonly<Record<string, DataFlowOperation>> = {
  findUnique: 'DATABASE_READ',
  findUniqueOrThrow: 'DATABASE_READ',
  findFirst: 'DATABASE_READ',
  findFirstOrThrow: 'DATABASE_READ',
  findMany: 'DATABASE_READ',
  count: 'DATABASE_READ',
  aggregate: 'DATABASE_READ',
  groupBy: 'DATABASE_READ',
  create: 'DATABASE_CREATE',
  createMany: 'DATABASE_CREATE',
  update: 'DATABASE_UPDATE',
  updateMany: 'DATABASE_UPDATE',
  upsert: 'DATABASE_UPSERT',
  delete: 'DATABASE_DELETE',
  deleteMany: 'DATABASE_DELETE',
};

export const MONGOOSE_VERBS: Readonly<Record<string, DataFlowOperation>> = {
  find: 'DATABASE_READ',
  findOne: 'DATABASE_READ',
  findById: 'DATABASE_READ',
  countDocuments: 'DATABASE_READ',
  create: 'DATABASE_CREATE',
  insertMany: 'DATABASE_CREATE',
  updateOne: 'DATABASE_UPDATE',
  updateMany: 'DATABASE_UPDATE',
  findOneAndUpdate: 'DATABASE_UPDATE',
  findByIdAndUpdate: 'DATABASE_UPDATE',
  deleteOne: 'DATABASE_DELETE',
  deleteMany: 'DATABASE_DELETE',
  findByIdAndDelete: 'DATABASE_DELETE',
};

export const SUPABASE_VERBS: Readonly<Record<string, DataFlowOperation>> = {
  select: 'DATABASE_READ',
  insert: 'DATABASE_CREATE',
  update: 'DATABASE_UPDATE',
  upsert: 'DATABASE_UPSERT',
  delete: 'DATABASE_DELETE',
};

export const DRIZZLE_VERBS: Readonly<Record<string, DataFlowOperation>> = {
  select: 'DATABASE_READ',
  insert: 'DATABASE_CREATE',
  update: 'DATABASE_UPDATE',
  delete: 'DATABASE_DELETE',
};

export const KNEX_VERBS: Readonly<Record<string, DataFlowOperation>> = {
  select: 'DATABASE_READ',
  first: 'DATABASE_READ',
  insert: 'DATABASE_CREATE',
  update: 'DATABASE_UPDATE',
  del: 'DATABASE_DELETE',
  delete: 'DATABASE_DELETE',
};

export const CACHE_VERBS: Readonly<Record<string, DataFlowOperation>> = {
  get: 'CACHE_READ',
  mget: 'CACHE_READ',
  set: 'CACHE_WRITE',
  setex: 'CACHE_WRITE',
  mset: 'CACHE_WRITE',
  del: 'CACHE_DELETE',
  unlink: 'CACHE_DELETE',
};

/** Validation entry points, by library family. */
export const VALIDATION_METHODS: readonly string[] = [
  'parse',
  'safeParse',
  'parseAsync',
  'safeParseAsync',
  'validate',
  'validateSync',
];

/** Queue and event publishers, by method name on a recognised client. */
export const QUEUE_METHODS: readonly string[] = ['add', 'enqueue', 'publish', 'send', 'dispatch'];
export const EVENT_METHODS: readonly string[] = ['emit', 'dispatchEvent', 'track'];

/**
 * The matrix as the interface publishes it.
 *
 * One list, grouped, so the Data Flow page can state what it does and does not
 * understand without a second hand-maintained table that would drift.
 */
export function supportMatrix(): readonly {
  readonly kind: AdapterKind;
  readonly adapters: readonly AdapterEntry[];
}[] {
  const kinds: AdapterKind[] = ['FORM', 'VALIDATION', 'DATABASE', 'CACHE', 'QUEUE', 'HTTP'];
  return kinds.map((kind) => ({
    kind,
    adapters: SUPPORTED_ADAPTERS.filter((adapter) => adapter.kind === kind),
  }));
}
