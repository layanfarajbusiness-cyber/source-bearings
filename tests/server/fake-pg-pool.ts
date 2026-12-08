/**
 * A fake `PgPool` that supports `connect()` and records what happened on each
 * checked-out client.
 *
 * This exists to make one specific bug class testable without a live database:
 * `set_config('app.tenant_id', …, true)` is transaction-scoped, so tenant-scoped
 * work issued through `pool.query()` instead of a checked-out client silently
 * runs with no tenant bound. The transcripts here let a test assert the exact
 * statement order — BEGIN, both set_config calls, the work, COMMIT — and that
 * `release()` happened on every path.
 *
 * Extends the harness pattern already used by
 * `tests/workspace/postgres-workspace-store.test.ts`, which keeps CI free of a
 * database dependency.
 */
import type { PgClient, PgPool, PgQueryResult } from "@procli/persistence/database/pg-pool";

export interface RecordedStatement {
  readonly text: string;
  readonly values: unknown[];
}

/** Returns rows for a statement, or undefined to fall through to an empty result. */
export type FakeQueryHandler = (
  text: string,
  values: unknown[],
) => Record<string, unknown>[] | undefined;

export interface FakeClientTranscript {
  readonly statements: RecordedStatement[];
  released: boolean;
}

export interface FakePgPool extends PgPool {
  /** One transcript per checked-out client, in checkout order. */
  readonly transcripts: FakeClientTranscript[];
  /** Statements issued directly on the pool, bypassing a client. */
  readonly poolStatements: RecordedStatement[];
  /** Every statement seen, pool and clients alike, in issue order. */
  allStatements(): RecordedStatement[];
  /** Statement text from the most recently checked-out client. */
  lastTranscript(): string[];
}

export interface CreateFakePgPoolOptions {
  readonly handler?: FakeQueryHandler;
  /** Statement text that should throw, to exercise rollback and release paths. */
  readonly failOn?: (text: string, values: unknown[]) => Error | undefined;
}

export function createFakePgPool(options: CreateFakePgPoolOptions = {}): FakePgPool {
  const transcripts: FakeClientTranscript[] = [];
  const poolStatements: RecordedStatement[] = [];
  const order: RecordedStatement[] = [];

  function run(
    record: (statement: RecordedStatement) => void,
    text: string,
    values: unknown[],
  ): Promise<PgQueryResult<never>> {
    const statement: RecordedStatement = { text, values };
    record(statement);
    order.push(statement);

    const failure = options.failOn?.(text, values);
    if (failure) {
      return Promise.reject(failure);
    }

    const rows = options.handler?.(text, values) ?? [];
    return Promise.resolve({ rows: rows as never[], rowCount: rows.length });
  }

  return {
    transcripts,
    poolStatements,

    allStatements() {
      return [...order];
    },

    lastTranscript() {
      const transcript = transcripts[transcripts.length - 1];
      return transcript ? transcript.statements.map((statement) => statement.text) : [];
    },

    query<Row = Record<string, unknown>>(text: string, values: unknown[] = []) {
      return run((statement) => poolStatements.push(statement), text, values) as Promise<
        PgQueryResult<Row>
      >;
    },

    async connect(): Promise<PgClient> {
      const transcript: FakeClientTranscript = { statements: [], released: false };
      transcripts.push(transcript);

      return {
        query<Row = Record<string, unknown>>(text: string, values: unknown[] = []) {
          if (transcript.released) {
            return Promise.reject(new Error("query issued on a released client"));
          }
          return run((statement) => transcript.statements.push(statement), text, values) as Promise<
            PgQueryResult<Row>
          >;
        },
        release() {
          transcript.released = true;
        },
      };
    },
  };
}

/** True when every client checked out from this pool was released. */
export function allClientsReleased(pool: FakePgPool): boolean {
  return pool.transcripts.every((transcript) => transcript.released);
}

/** Normalizes statement text for order assertions: collapses whitespace, lowercases. */
export function normalizeStatement(text: string): string {
  return text.replace(/\s+/g, " ").trim().toLowerCase();
}
