import { describe, expect, test } from "vitest";

import {
  getProcliDatabaseTable,
  PROCLI_DATABASE_SCHEMA,
} from "@procli/persistence/database/schema";

describe("Procli database schema contract", () => {
  test("defines the required production beta tables", () => {
    expect(PROCLI_DATABASE_SCHEMA.map((table) => table.name)).toEqual([
      "procli_users",
      "procli_api_keys",
      "procli_usage_counters",
      "procli_scan_events",
    ]);
  });

  test("stores only API key hashes, not plaintext API keys", () => {
    const apiKeys = getProcliDatabaseTable("procli_api_keys");
    const columnNames = apiKeys.columns.map((column) => column.name);

    expect(columnNames).toContain("key_hash");
    expect(columnNames).toContain("key_prefix");
    expect(columnNames).not.toContain("api_key");
    expect(columnNames).not.toContain("plain_text_api_key");
    expect(columnNames).not.toContain("plaintext_api_key");
  });

  test("usage counters are scoped by user, key, command, and period", () => {
    const usage = getProcliDatabaseTable("procli_usage_counters");
    const columnNames = usage.columns.map((column) => column.name);

    expect(columnNames).toEqual(
      expect.arrayContaining([
        "user_id",
        "api_key_id",
        "command",
        "period_type",
        "period_key",
        "count",
      ]),
    );
  });

  test("scan events store only minimal metadata", () => {
    const scanEvents = getProcliDatabaseTable("procli_scan_events");
    const columnNames = scanEvents.columns.map((column) => column.name);

    expect(columnNames).toEqual(
      expect.arrayContaining([
        "id",
        "user_id",
        "api_key_id",
        "command",
        "created_at",
        "payload_size_bytes",
        "summary_risk",
        "findings_count",
      ]),
    );

    expect(columnNames).not.toContain("source_code");
    expect(columnNames).not.toContain("file_content");
    expect(columnNames).not.toContain("raw_payload");
    expect(columnNames).not.toContain("scan_results");
    expect(columnNames).not.toContain("full_result");
    expect(columnNames).not.toContain("findings_json");
  });

  test("all tables have primary keys and timestamps", () => {
    for (const table of PROCLI_DATABASE_SCHEMA) {
      const primaryKeys = table.columns.filter((column) => column.primaryKey);

      expect(primaryKeys.length).toBe(1);
      expect(table.columns.map((column) => column.name)).toContain(
        "created_at",
      );
    }
  });
});
