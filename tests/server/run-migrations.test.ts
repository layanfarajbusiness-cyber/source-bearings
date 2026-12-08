import { describe, expect, test } from "vitest";

import {
  migrationsDirectory,
  readMigrationFiles,
  runMigrations,
} from "@procli/persistence/database/run-migrations";
import {
  checksumMigration,
  orderMigrations,
  PRE_LEDGER_MIGRATIONS,
} from "@procli/persistence/database/migration-plan";
import { parseCreateTables } from "@procli/persistence/database/migration-sql";
import { allClientsReleased, createFakePgPool, normalizeStatement } from "./fake-pg-pool";

/**
 * A pool that behaves like a database with a working ledger: rows inserted into
 * procli_schema_migrations come back on the next read.
 */
function preLedgerTableNames(): string[] {
  return readMigrationFiles(migrationsDirectory())
    .filter((file) => (PRE_LEDGER_MIGRATIONS as readonly string[]).includes(file.filename))
    .flatMap((file) => parseCreateTables(file.sql).map((table) => table.name));
}

/**
 * A pool that behaves like a database with a working ledger: rows inserted into
 * procli_schema_migrations come back on the next read.
 *
 * `presentTables` is what `pg_tables` reports, and `existingColumns` what
 * `information_schema` does — the two facts the runner consults before deciding
 * that a file has already been applied by hand or would be skipped silently.
 */
function createLedgerPool(options: {
  legacyTablesPresent: boolean;
  preApplied?: string[];
  presentTables?: string[];
  existingColumns?: Record<string, string[]>;
}) {
  const ledger = new Map<string, string>();

  for (const filename of options.preApplied ?? []) {
    const file = readMigrationFiles(migrationsDirectory()).find(
      (candidate) => candidate.filename === filename,
    );
    ledger.set(filename, checksumMigration(file?.sql ?? ""));
  }

  const presentTables = options.presentTables ?? (options.legacyTablesPresent ? preLedgerTableNames() : []);

  const pool = createFakePgPool({
    handler: (text, values) => {
      if (text.includes("from procli_schema_migrations")) {
        return [...ledger.entries()].map(([filename, checksum]) => ({ filename, checksum }));
      }
      if (text.includes("from pg_tables")) {
        const asked = new Set((values[0] as string[] | undefined) ?? []);
        return presentTables
          .filter((tablename) => asked.size === 0 || asked.has(tablename))
          .map((tablename) => ({ tablename }));
      }
      if (text.includes("information_schema.columns")) {
        return Object.entries(options.existingColumns ?? {}).flatMap(([table, columns]) =>
          columns.map((column) => ({ table_name: table, column_name: column })),
        );
      }
      if (text.includes("insert into procli_schema_migrations")) {
        ledger.set(String(values[0]), String(values[1]));
        return [];
      }
      return undefined;
    },
  });

  return { pool, ledger };
}

describe("runMigrations", () => {
  test("the repository's own migration files form a valid, ordered set", () => {
    const files = readMigrationFiles(migrationsDirectory());

    expect(files.length).toBeGreaterThan(0);
    expect(() => orderMigrations(files)).not.toThrow();
  });

  test("creates the ledger before reading it", async () => {
    const { pool } = createLedgerPool({ legacyTablesPresent: true });
    await runMigrations(pool);

    const first = pool.transcripts[0]?.statements.map((statement) => statement.text) ?? [];
    const createIndex = first.findIndex((text) => text.includes("create table if not exists procli_schema_migrations"));
    const readIndex = first.findIndex((text) => text.includes("from procli_schema_migrations"));

    expect(createIndex).toBeGreaterThanOrEqual(0);
    expect(readIndex).toBeGreaterThan(createIndex);
  });

  test("records the hand-applied migrations without executing their SQL", async () => {
    const { pool, ledger } = createLedgerPool({ legacyTablesPresent: true });
    const plan = await runMigrations(pool);

    const backfilled = plan.entries.filter((entry) => entry.action === "backfill");
    expect(backfilled.length).toBeGreaterThan(0);

    // The whole point of a back-fill is that the DDL is not re-issued.
    const executed = pool.allStatements().map((statement) => statement.text);
    expect(executed.some((text) => text.includes("create table if not exists procli_users"))).toBe(
      false,
    );

    for (const entry of backfilled) {
      expect(ledger.has(entry.filename)).toBe(true);
    }
  });

  test("executes migrations on a fresh database", async () => {
    const { pool, ledger } = createLedgerPool({ legacyTablesPresent: false });
    const plan = await runMigrations(pool);

    expect(plan.entries.every((entry) => entry.action === "apply")).toBe(true);

    const executed = pool.allStatements().map((statement) => statement.text);
    expect(executed.some((text) => text.includes("create table if not exists procli_users"))).toBe(
      true,
    );

    for (const entry of plan.entries) {
      expect(ledger.get(entry.filename)).toBe(entry.checksum);
    }
  });

  test("is idempotent — a second run applies nothing", async () => {
    const { pool } = createLedgerPool({ legacyTablesPresent: false });
    await runMigrations(pool);

    const secondRun = await runMigrations(pool);
    expect(secondRun.entries.every((entry) => entry.action === "skip")).toBe(true);
  });

  test("applies each migration in its own transaction", async () => {
    const { pool } = createLedgerPool({ legacyTablesPresent: false });
    const plan = await runMigrations(pool);

    // One transaction for planning, then one per non-skipped migration.
    const applied = plan.entries.filter((entry) => entry.action !== "skip").length;
    expect(pool.transcripts).toHaveLength(applied + 1);

    for (const transcript of pool.transcripts) {
      const statements = transcript.statements.map((statement) => normalizeStatement(statement.text));
      expect(statements[0]).toBe("begin");
      expect(statements[statements.length - 1]).toBe("commit");
    }
  });

  test("refuses to run when an applied migration was edited afterwards", async () => {
    const { pool, ledger } = createLedgerPool({ legacyTablesPresent: false });
    const files = readMigrationFiles(migrationsDirectory());
    ledger.set(files[0]!.filename, checksumMigration("something else entirely"));

    await expect(runMigrations(pool)).rejects.toThrow(/edited after they ran/);
  });

  test("releases every client, including on the drift failure path", async () => {
    const { pool, ledger } = createLedgerPool({ legacyTablesPresent: false });
    const files = readMigrationFiles(migrationsDirectory());
    ledger.set(files[0]!.filename, checksumMigration("drifted"));

    await expect(runMigrations(pool)).rejects.toThrow();
    expect(allClientsReleased(pool)).toBe(true);
  });

  test("does not treat one shared table name as proof the hand-applied migrations ran", async () => {
    // A database shared with another application can hold a procli_users of its
    // own. Reading that as "001–004 have already run" would record four
    // migrations that never ran and leave the rest of the schema referencing
    // tables that do not exist.
    const { pool, ledger } = createLedgerPool({
      legacyTablesPresent: false,
      presentTables: ["procli_users"],
      existingColumns: {
        procli_users: [
          "id",
          "email",
          "display_name",
          "google_id",
          "status",
          "created_at",
          "updated_at",
        ],
      },
    });

    const plan = await runMigrations(pool);

    expect(plan.entries.every((entry) => entry.action === "apply")).toBe(true);
    expect(ledger.size).toBe(plan.entries.length);
  });

  test("refuses when a table of the same name exists with a different shape", async () => {
    // `create table if not exists` would decline to create it, report success,
    // and leave the server to fail against the foreign table at runtime.
    const { pool } = createLedgerPool({
      legacyTablesPresent: false,
      presentTables: ["procli_users"],
      existingColumns: { procli_users: ["id", "email", "avatar_url"] },
    });

    await expect(runMigrations(pool)).rejects.toThrow(/without the columns they declare/);
    await expect(runMigrations(pool)).rejects.toThrow(/procli_users: missing/);
  });

  test("accepts a shared table that carries extra columns of its own", async () => {
    const columns = readMigrationFiles(migrationsDirectory())
      .filter((file) => file.filename === "001_beta_schema.sql")
      .flatMap((file) => parseCreateTables(file.sql))
      .filter((table) => table.name === "procli_users")
      .flatMap((table) => table.columns);

    const { pool } = createLedgerPool({
      legacyTablesPresent: false,
      presentTables: ["procli_users"],
      existingColumns: { procli_users: [...columns, "someone_elses_column"] },
    });

    await expect(runMigrations(pool)).resolves.toBeDefined();
  });

  test("surfaces the DETAIL and HINT Postgres attaches to a failure", async () => {
    // `could not create unique index "…"` does not say which row is duplicated.
    // DETAIL does, and pg puts it on a property Error rendering never prints.
    const files = orderMigrations(readMigrationFiles(migrationsDirectory()));
    const firstFile = files[0]!;

    const failure = Object.assign(new Error('could not create unique index "some_idx"'), {
      detail: "Key (user_id)=(user_3FHb) is duplicated.",
      hint: "Remove the duplicate rows and retry.",
    });

    const { pool } = createLedgerPool({ legacyTablesPresent: false });
    const failing = createFakePgPool({
      handler: (text) => {
        if (text.includes("from procli_schema_migrations")) return [];
        if (text.includes("from pg_tables")) return [];
        if (text.includes("information_schema.columns")) return [];
        return undefined;
      },
      failOn: (text) => (text === firstFile.sql ? failure : undefined),
    });

    await expect(runMigrations(failing)).rejects.toThrow(/Key \(user_id\)=\(user_3FHb\) is duplicated/);
    await expect(runMigrations(failing)).rejects.toThrow(/Remove the duplicate rows and retry/);
    // The filename, so a bare message identifies which migration failed.
    await expect(runMigrations(failing)).rejects.toThrow(new RegExp(firstFile.filename));

    expect(allClientsReleased(pool)).toBe(true);
  });

  test("leaves earlier migrations recorded when a later one fails", async () => {
    const files = orderMigrations(readMigrationFiles(migrationsDirectory()));
    const failingFile = files[files.length - 1]!;
    const ledger = new Map<string, string>();

    const pool = createFakePgPool({
      handler: (text, values) => {
        if (text.includes("from procli_schema_migrations")) {
          return [...ledger.entries()].map(([filename, checksum]) => ({ filename, checksum }));
        }
        if (text.includes("to_regclass")) return [{ present: false }];
        if (text.includes("insert into procli_schema_migrations")) {
          ledger.set(String(values[0]), String(values[1]));
          return [];
        }
        return undefined;
      },
      failOn: (text) => (text === failingFile.sql ? new Error("syntax error at or near") : undefined),
    });

    await expect(runMigrations(pool)).rejects.toThrow("syntax error at or near");

    expect(ledger.has(files[0]!.filename)).toBe(true);
    expect(ledger.has(failingFile.filename)).toBe(false);
    expect(allClientsReleased(pool)).toBe(true);
  });
});
