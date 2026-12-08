import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, test } from "vitest";

import {
  getProcliDatabaseTable,
  PROCLI_DATABASE_SCHEMA,
} from "@procli/persistence/database/schema";

describe("database migration contract", () => {
  test("defines beta database tables", () => {
    const tableNames = PROCLI_DATABASE_SCHEMA.map((table) => table.name);

    expect(tableNames).toEqual([
      "procli_users",
      "procli_api_keys",
      "procli_usage_counters",
      "procli_scan_events",
    ]);

    expect(getProcliDatabaseTable("procli_users").name).toBe("procli_users");
    expect(getProcliDatabaseTable("procli_api_keys").name).toBe(
      "procli_api_keys",
    );
    expect(getProcliDatabaseTable("procli_usage_counters").name).toBe(
      "procli_usage_counters",
    );
    expect(getProcliDatabaseTable("procli_scan_events").name).toBe(
      "procli_scan_events",
    );
  });

  test("migration creates required tables", () => {
    const migration = readFileSync(
      resolve("packages/persistence/src/database/migrations/001_beta_schema.sql"),
      "utf8",
    );

    expect(migration).toContain("create table if not exists procli_users");
    expect(migration).toContain("create table if not exists procli_api_keys");
    expect(migration).toContain(
      "create table if not exists procli_usage_counters",
    );
    expect(migration).toContain("create table if not exists procli_scan_events");
  });

  test("migration does not store source code or full scan results", () => {
    const migration = readFileSync(
      resolve("packages/persistence/src/database/migrations/001_beta_schema.sql"),
      "utf8",
    ).toLowerCase();

    const forbiddenTerms = [
      "source_code",
      "sourcecode",
      "file_content",
      "file_contents",
      "raw_payload",
      "request_payload",
      "project_payload",
      "scan_payload",
      "full_result",
      "full_results",
      "scan_result",
      "scan_results",
      "findings_json",
      "report_json",
      "raw_report",
    ];

    for (const term of forbiddenTerms) {
      expect(migration).not.toContain(term);
    }
  });

  test("API key table stores hashes and prefixes only", () => {
    const apiKeyTable = getProcliDatabaseTable("procli_api_keys");
    const columnNames = apiKeyTable.columns.map((column) => column.name);

    expect(columnNames).toContain("key_hash");
    expect(columnNames).toContain("key_prefix");
    expect(columnNames).not.toContain("plain_text_api_key");
    expect(columnNames).not.toContain("api_key");
  });
});
