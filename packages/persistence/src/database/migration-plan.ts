/**
 * Migration planning — the pure half of the migration runner.
 *
 * Migrations 001–004 predate this runner and were applied by hand against the
 * Supabase SQL editor (`server/DEPLOYMENT.md`). Everything from 005 onwards
 * carries row-level-security policies, and applying those by copy-paste is not
 * workable, so this module decides *what* to apply and `run-migrations.ts`
 * performs the I/O.
 *
 * Splitting it this way keeps ordering, checksum drift, and back-fill decisions
 * unit-testable without a live database — the same posture as the rest of the
 * server layer, where the router is a pure function and only the adapter
 * touches a socket.
 */
import { createHash } from "node:crypto";

import { parseCreateTables } from "./migration-sql";

/** Filenames must sort lexically into apply order, so the numeric prefix is fixed-width. */
export const MIGRATION_FILENAME_PATTERN = /^\d{3}_[a-z0-9_]+\.sql$/;

/**
 * Migrations applied before this runner existed. When the ledger is empty but
 * their tables are already present, they are recorded as applied rather than
 * re-run — re-running them is harmless (every statement is `if not exists`) but
 * recording the truth keeps the ledger honest about what this runner did.
 */
export const PRE_LEDGER_MIGRATIONS = [
  "001_beta_schema.sql",
  "002_manifest_graph.sql",
  "003_manifest_document.sql",
  "004_manifest_reconciliation_row_id.sql",
] as const;

export interface MigrationFile {
  readonly filename: string;
  readonly sql: string;
}

export interface AppliedMigration {
  readonly filename: string;
  readonly checksum: string;
}

export type MigrationAction = "apply" | "skip" | "backfill";

export interface MigrationPlanEntry {
  readonly filename: string;
  readonly checksum: string;
  readonly action: MigrationAction;
  /** Human-readable justification, surfaced in the runner's output. */
  readonly reason: string;
}

export interface MigrationDrift {
  readonly filename: string;
  readonly appliedChecksum: string;
  readonly currentChecksum: string;
}

export interface MigrationPlan {
  readonly entries: MigrationPlanEntry[];
  /**
   * Files whose content changed after they were applied. An applied migration
   * is history; editing one means the database and the repository disagree, so
   * the runner refuses rather than guessing which is right.
   */
  readonly drift: MigrationDrift[];
}

export class MigrationPlanError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "MigrationPlanError";
  }
}

/**
 * Content hash of a migration. Line endings are normalized and trailing
 * whitespace stripped so a checkout on a different platform does not read as
 * drift.
 */
export function checksumMigration(sql: string): string {
  const normalized = sql.replace(/\r\n/g, "\n").replace(/[ \t]+$/gm, "").trim();
  return createHash("sha256").update(normalized).digest("hex");
}

/** Lexical order over validated fixed-width filenames is apply order. */
export function orderMigrations(files: MigrationFile[]): MigrationFile[] {
  for (const file of files) {
    if (!MIGRATION_FILENAME_PATTERN.test(file.filename)) {
      throw new MigrationPlanError(
        `Migration filename "${file.filename}" must match NNN_lower_snake_case.sql`,
      );
    }
  }

  // The complete filename, not only its numeric prefix, is the durable ledger
  // identity. Two historical 018 migrations shipped before a prefix invariant
  // existed. Renaming either would rewrite applied history; lexical ordering of
  // their complete names remains deterministic, and all new migrations use the
  // next free prefix.

  return [...files].sort((left, right) =>
    left.filename < right.filename ? -1 : left.filename > right.filename ? 1 : 0,
  );
}

export interface PlanMigrationsInput {
  readonly files: MigrationFile[];
  readonly applied: AppliedMigration[];
  /**
   * True when the pre-ledger tables already exist in the target database, so
   * migrations 001–004 should be recorded rather than executed.
   */
  readonly preLedgerTablesPresent: boolean;
}

export function planMigrations(input: PlanMigrationsInput): MigrationPlan {
  const ordered = orderMigrations(input.files);
  const appliedByName = new Map(input.applied.map((row) => [row.filename, row.checksum]));

  const entries: MigrationPlanEntry[] = [];
  const drift: MigrationDrift[] = [];

  for (const file of ordered) {
    const checksum = checksumMigration(file.sql);
    const appliedChecksum = appliedByName.get(file.filename);

    if (appliedChecksum !== undefined) {
      if (appliedChecksum !== checksum) {
        drift.push({ filename: file.filename, appliedChecksum, currentChecksum: checksum });
      }
      entries.push({
        filename: file.filename,
        checksum,
        action: "skip",
        reason: "already recorded in procli_schema_migrations",
      });
      continue;
    }

    const isPreLedger = (PRE_LEDGER_MIGRATIONS as readonly string[]).includes(file.filename);
    if (isPreLedger && input.preLedgerTablesPresent) {
      entries.push({
        filename: file.filename,
        checksum,
        action: "backfill",
        reason: "applied by hand before the ledger existed; recording without re-running",
      });
      continue;
    }

    entries.push({ filename: file.filename, checksum, action: "apply", reason: "not yet applied" });
  }

  return { entries, drift };
}

/** The migrations this plan will actually execute, in order. */
export function pendingMigrations(plan: MigrationPlan): MigrationPlanEntry[] {
  return plan.entries.filter((entry) => entry.action === "apply");
}

export interface SchemaMismatch {
  readonly table: string;
  readonly missingColumns: string[];
}

/**
 * Tables that already exist under a name a migration creates, but without the
 * columns that migration declares.
 *
 * Every `create table` here is `if not exists`, which is what makes the runner
 * safe to re-run — and also what makes it dangerous in a database shared with
 * another application. A table of the same name and a different shape is not
 * created, not reported, and not usable: the migration succeeds, the ledger
 * records it, and the first query against the table fails at runtime instead.
 *
 * Extra columns are not a mismatch. Another application widening a table it
 * shares is fine; a missing column the server selects is not.
 */
export function findSchemaMismatches(
  files: MigrationFile[],
  existingColumns: Map<string, Set<string>>,
): SchemaMismatch[] {
  const mismatches: SchemaMismatch[] = [];

  for (const file of files) {
    for (const table of parseCreateTables(file.sql)) {
      const existing = existingColumns.get(table.name);
      if (!existing) {
        continue;
      }

      const missingColumns = table.columns.filter((column) => !existing.has(column));
      if (missingColumns.length > 0) {
        mismatches.push({ table: table.name, missingColumns });
      }
    }
  }

  return mismatches;
}
