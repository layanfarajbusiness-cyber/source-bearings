import { describe, expect, test } from "vitest";

import {
  checksumMigration,
  orderMigrations,
  pendingMigrations,
  planMigrations,
  MigrationPlanError,
  PRE_LEDGER_MIGRATIONS,
  type MigrationFile,
} from "@procli/persistence/database/migration-plan";

function file(filename: string, sql = `-- ${filename}\nselect 1;\n`): MigrationFile {
  return { filename, sql };
}

const PRE_LEDGER_FILES = PRE_LEDGER_MIGRATIONS.map((filename) => file(filename));

describe("checksumMigration", () => {
  test("is stable across line endings and trailing whitespace", () => {
    const unix = "create table a (\n  id text\n);\n";
    const windows = "create table a (\r\n  id text\r\n);\r\n";
    const trailing = "create table a (   \n  id text\t\n);\n\n";

    expect(checksumMigration(windows)).toBe(checksumMigration(unix));
    expect(checksumMigration(trailing)).toBe(checksumMigration(unix));
  });

  test("changes when the statement changes", () => {
    expect(checksumMigration("select 1;")).not.toBe(checksumMigration("select 2;"));
  });
});

describe("orderMigrations", () => {
  test("sorts lexically, which is apply order for fixed-width prefixes", () => {
    const ordered = orderMigrations([
      file("010_j.sql"),
      file("002_b.sql"),
      file("001_a.sql"),
    ]);

    expect(ordered.map((entry) => entry.filename)).toEqual([
      "001_a.sql",
      "002_b.sql",
      "010_j.sql",
    ]);
  });

  test("rejects a filename that would not sort into a deterministic position", () => {
    expect(() => orderMigrations([file("9_no_padding.sql")])).toThrow(MigrationPlanError);
    expect(() => orderMigrations([file("005-Dashes-And-Caps.sql")])).toThrow(MigrationPlanError);
  });

  test("retains historical same-prefix migrations by full ledger identity", () => {
    expect(orderMigrations([file("018_two.sql"), file("018_one.sql")]).map((row) => row.filename))
      .toEqual(["018_one.sql", "018_two.sql"]);
  });
});

describe("planMigrations", () => {
  test("applies everything when the ledger is empty and no legacy tables exist", () => {
    const plan = planMigrations({
      files: [file("001_beta_schema.sql"), file("005_collaboration_tenancy.sql")],
      applied: [],
      preLedgerTablesPresent: false,
    });

    expect(plan.entries.map((entry) => entry.action)).toEqual(["apply", "apply"]);
    expect(plan.drift).toEqual([]);
  });

  test("back-fills the hand-applied migrations instead of re-running them", () => {
    const plan = planMigrations({
      files: [...PRE_LEDGER_FILES, file("005_collaboration_tenancy.sql")],
      applied: [],
      preLedgerTablesPresent: true,
    });

    const byName = new Map(plan.entries.map((entry) => [entry.filename, entry.action]));

    for (const filename of PRE_LEDGER_MIGRATIONS) {
      expect(byName.get(filename)).toBe("backfill");
    }
    expect(byName.get("005_collaboration_tenancy.sql")).toBe("apply");
  });

  test("only ever back-fills the known pre-ledger set", () => {
    const plan = planMigrations({
      files: [file("006_collaboration_command_log.sql")],
      applied: [],
      preLedgerTablesPresent: true,
    });

    expect(plan.entries[0]?.action).toBe("apply");
  });

  test("skips migrations already recorded in the ledger", () => {
    const target = file("005_collaboration_tenancy.sql");

    const plan = planMigrations({
      files: [target],
      applied: [{ filename: target.filename, checksum: checksumMigration(target.sql) }],
      preLedgerTablesPresent: false,
    });

    expect(plan.entries[0]?.action).toBe("skip");
    expect(pendingMigrations(plan)).toEqual([]);
  });

  test("reports drift when an applied migration was edited afterwards", () => {
    const plan = planMigrations({
      files: [file("005_collaboration_tenancy.sql", "select 2;")],
      applied: [
        { filename: "005_collaboration_tenancy.sql", checksum: checksumMigration("select 1;") },
      ],
      preLedgerTablesPresent: false,
    });

    expect(plan.drift).toHaveLength(1);
    expect(plan.drift[0]?.filename).toBe("005_collaboration_tenancy.sql");
    expect(plan.drift[0]?.appliedChecksum).not.toBe(plan.drift[0]?.currentChecksum);
  });

  test("preserves apply order in the plan", () => {
    const plan = planMigrations({
      files: [file("012_last.sql"), file("005_first.sql"), file("008_middle.sql")],
      applied: [],
      preLedgerTablesPresent: false,
    });

    expect(plan.entries.map((entry) => entry.filename)).toEqual([
      "005_first.sql",
      "008_middle.sql",
      "012_last.sql",
    ]);
  });
});
