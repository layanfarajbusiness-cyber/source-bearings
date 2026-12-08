/**
 * Migration runner — the I/O half. Planning lives in `migration-plan.ts`.
 *
 * Applies every unapplied file in `migrations/` in lexical order, each inside
 * its own transaction, and records it in a `procli_schema_migrations` ledger
 * with a content checksum. Safe to re-run: applied files are skipped.
 *
 * Run with `npm run db:migrate`.
 */
import { readdirSync, readFileSync } from "node:fs";
import { resolve, dirname, join } from "node:path";

import { getMigrationDatabaseUrl } from "./database-url";
import {
  checksumMigration,
  findSchemaMismatches,
  planMigrations,
  PRE_LEDGER_MIGRATIONS,
  type AppliedMigration,
  type MigrationFile,
  type MigrationPlan,
} from "./migration-plan";
import { parseCreateTables } from "./migration-sql";
import {
  loadPgPoolConstructor,
  withTransaction,
  type PgClient,
  type PgPool,
} from "./pg-pool";

const LEDGER_TABLE = "procli_schema_migrations";

const CREATE_LEDGER_SQL = `
create table if not exists ${LEDGER_TABLE} (
  filename text primary key,
  checksum text not null,
  applied_at timestamptz not null default now(),
  applied_by text
);
`;

/**
 * The fields a Postgres error carries beyond `message`.
 *
 * `could not create unique index "…"` alone does not say which row is
 * duplicated; DETAIL does, and `pg` puts it on a property the default `Error`
 * rendering never prints. Losing it turns a one-query diagnosis into guesswork.
 */
interface PostgresErrorFields {
  readonly message?: string;
  readonly detail?: string;
  readonly hint?: string;
  readonly constraint?: string;
  readonly table?: string;
}

function describeDatabaseError(error: unknown, filename: string): Error {
  if (!(error instanceof Error)) {
    return new Error(`${filename} failed: ${String(error)}`);
  }

  const fields = error as Error & PostgresErrorFields;
  const lines = [`${filename} failed: ${fields.message}`];

  if (fields.detail) {
    lines.push(`  detail: ${fields.detail}`);
  }
  if (fields.hint) {
    lines.push(`  hint: ${fields.hint}`);
  }
  if (fields.table && !fields.detail) {
    lines.push(`  table: ${fields.table}`);
  }

  const described = new Error(lines.join("\n"));
  described.stack = fields.stack;
  return described;
}

export function migrationsDirectory(): string {
  return resolve(dirname(__filename), "migrations");
}

export function readMigrationFiles(directory: string): MigrationFile[] {
  return readdirSync(directory)
    .filter((filename) => filename.endsWith(".sql"))
    .map((filename) => ({
      filename,
      sql: readFileSync(join(directory, filename), "utf8"),
    }));
}

async function readAppliedMigrations(client: PgClient): Promise<AppliedMigration[]> {
  const result = await client.query<{ filename: string; checksum: string }>(
    `select filename, checksum from ${LEDGER_TABLE}`,
  );

  return result.rows.map((row) => ({ filename: row.filename, checksum: row.checksum }));
}

/** Every table name the given migrations create. */
function tablesCreatedBy(files: MigrationFile[]): string[] {
  return files.flatMap((file) => parseCreateTables(file.sql).map((table) => table.name));
}

/** Table name to column names, for every table in the schema. */
async function readExistingColumns(client: PgClient): Promise<Map<string, Set<string>>> {
  const result = await client.query<{ table_name: string; column_name: string }>(
    `select table_name, column_name from information_schema.columns
      where table_schema = 'public'`,
  );

  const columns = new Map<string, Set<string>>();
  for (const row of result.rows) {
    const existing = columns.get(row.table_name) ?? new Set<string>();
    existing.add(row.column_name);
    columns.set(row.table_name, existing);
  }

  return columns;
}

/**
 * True when the hand-applied 001–004 tables already exist, so those files should
 * be recorded rather than re-run.
 *
 * Every table they create must be there, not just one. Checking a single name
 * was enough when the only way `procli_users` could exist was migration 001
 * having created it — but in a database shared with another application, a table
 * of that name may belong to something else entirely, and reading it as "001–004
 * have run" records four migrations that never ran and leaves the rest of the
 * schema referencing tables that do not exist.
 */
async function preLedgerTablesPresent(
  client: PgClient,
  files: MigrationFile[],
): Promise<boolean> {
  const expected = tablesCreatedBy(
    files.filter((file) => (PRE_LEDGER_MIGRATIONS as readonly string[]).includes(file.filename)),
  );

  if (expected.length === 0) {
    return false;
  }

  const result = await client.query<{ tablename: string }>(
    "select tablename from pg_tables where schemaname = 'public' and tablename = any($1)",
    [expected],
  );

  const present = new Set(result.rows.map((row) => row.tablename));
  return expected.every((table) => present.has(table));
}

function describePlan(plan: MigrationPlan): void {
  for (const entry of plan.entries) {
    if (entry.action === "skip") {
      continue;
    }
    console.log(`  ${entry.action.padEnd(8)} ${entry.filename}  (${entry.reason})`);
  }

  const skipped = plan.entries.filter((entry) => entry.action === "skip").length;
  if (skipped > 0) {
    console.log(`  skipped  ${skipped} already-applied migration(s)`);
  }
}

export async function runMigrations(pool: PgPool): Promise<MigrationPlan> {
  const directory = migrationsDirectory();
  const files = readMigrationFiles(directory);
  const byName = new Map(files.map((file) => [file.filename, file]));

  const { plan, existingColumns } = await withTransaction(pool, async (client) => {
    await client.query(CREATE_LEDGER_SQL);
    const applied = await readAppliedMigrations(client);
    const legacyPresent = applied.length === 0 ? await preLedgerTablesPresent(client, files) : false;

    return {
      plan: planMigrations({ files, applied, preLedgerTablesPresent: legacyPresent }),
      existingColumns: await readExistingColumns(client),
    };
  });

  if (plan.drift.length > 0) {
    const details = plan.drift
      .map((entry) => `  ${entry.filename}: applied ${entry.appliedChecksum.slice(0, 12)}, file now ${entry.currentChecksum.slice(0, 12)}`)
      .join("\n");

    throw new Error(
      `Applied migrations were edited after they ran. An applied migration is history — ` +
        `add a new migration instead of changing one.\n${details}`,
    );
  }

  // Checked for everything not already recorded, because `create table if not
  // exists` is silent about a table it declined to create — whether this run
  // would have executed the file or is about to record it as hand-applied.
  const unrecorded = plan.entries.filter((entry) => entry.action !== "skip");
  const mismatches = findSchemaMismatches(
    unrecorded.map((entry) => byName.get(entry.filename)).filter((file): file is MigrationFile => file !== undefined),
    existingColumns,
  );

  if (mismatches.length > 0) {
    const details = mismatches
      .map((entry) => `  ${entry.table}: missing ${entry.missingColumns.join(", ")}`)
      .join("\n");

    throw new Error(
      `A table already exists under a name these migrations create, without the columns ` +
        `they declare. \`create table if not exists\` would leave it as it is and report ` +
        `success, so the server would fail against it at runtime instead.\n${details}\n` +
        `Reconcile the table, or point Procli at a database of its own ` +
        `(PROCLI_MIGRATION_DATABASE_URL and DATABASE_URL).`,
    );
  }

  describePlan(plan);

  for (const entry of plan.entries) {
    if (entry.action === "skip") {
      continue;
    }

    const file = byName.get(entry.filename);
    if (!file) {
      throw new Error(`Planned migration ${entry.filename} disappeared before it was applied.`);
    }

    // Each migration commits on its own, so a later failure leaves earlier
    // migrations applied and recorded rather than silently rolled back.
    await withTransaction(pool, async (client) => {
      if (entry.action === "apply") {
        try {
          await client.query(file.sql);
        } catch (error: unknown) {
          throw describeDatabaseError(error, entry.filename);
        }
      }

      await client.query(
        `insert into ${LEDGER_TABLE} (filename, checksum, applied_by)
         values ($1, $2, $3)
         on conflict (filename) do nothing`,
        [entry.filename, checksumMigration(file.sql), entry.action],
      );
    });
  }

  return plan;
}

async function main(): Promise<void> {
  const Pool = await loadPgPoolConstructor();
  // The owner's connection, not the application's. The application role has no
  // DDL privileges by design, and tables it created would be tables it owns —
  // and an owner's policies are only binding when the table forces them.
  const pool = new Pool({ connectionString: getMigrationDatabaseUrl() });

  console.log("Applying Procli database migrations.");
  const plan = await runMigrations(pool);

  const applied = plan.entries.filter((entry) => entry.action === "apply").length;
  console.log(applied === 0 ? "Database is up to date." : `Applied ${applied} migration(s).`);
}

if (require.main === module) {
  main().catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  });
}
