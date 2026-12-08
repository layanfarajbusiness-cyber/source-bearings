import { describe, expect, test } from "vitest";

import { createPostgresServerStore } from "@procli/persistence/store/postgres-store";
import type {
  ProcliApiKeyRecord,
  ProcliUsageCounterRecord,
  ProcliUserRecord,
} from "@procli/persistence/types/server-records";

type QueryCall = {
  text: string;
  values: unknown[];
};

function createFakePool(rows: Record<string, unknown>[] = []) {
  const calls: QueryCall[] = [];

  return {
    calls,
    pool: {
      async query(text: string, values: unknown[] = []) {
        calls.push({
          text,
          values,
        });

        return {
          rows,
        };
      },
    },
  };
}

function createRejectingPool(error: Error) {
  return {
    async query() {
      throw error;
    },
  };
}

describe("postgres store contract", () => {
  test("creates users without storing source code or scan results", async () => {
    const fake = createFakePool();
    const store = await createPostgresServerStore({
      connectionString: "postgres://example",
      pool: fake.pool,
    });

    const user: ProcliUserRecord = {
      id: "user_1",
      email: "beta@example.com",
      name: "Beta User",
      googleId: "google_1",
      status: "active",
      createdAt: "2026-06-14T00:00:00.000Z",
      updatedAt: "2026-06-14T00:00:00.000Z",
    };

    await store.createUser(user);

    const insert = fake.calls.at(-1);

    expect(insert?.text).toContain("insert into procli_users");
    expect(insert?.text).not.toContain("source_code");
    expect(insert?.text).not.toContain("raw_payload");
    expect(insert?.text).not.toContain("scan_results");
  });

  test("creates API keys with hash and prefix only", async () => {
    const fake = createFakePool();
    const store = await createPostgresServerStore({
      connectionString: "postgres://example",
      pool: fake.pool,
    });

    const apiKey: ProcliApiKeyRecord = {
      id: "key_1",
      userId: "user_1",
      keyHash: "hash_1",
      keyPrefix: "procli_beta_sk_abc",
      keyLast4: "1234",
      status: "active",
      createdAt: "2026-06-14T00:00:00.000Z",
    };

    await store.createApiKey(apiKey);

    const insert = fake.calls.at(-1);

    expect(insert?.text).toContain("insert into procli_api_keys");
    expect(insert?.values).toContain("hash_1");
    expect(insert?.values).toContain("procli_beta_sk_abc");
    expect(insert?.values).not.toContain("procli_beta_sk_full_secret");
  });

  test("upserts usage counters by user, key, command, and period", async () => {
    const fake = createFakePool();
    const store = await createPostgresServerStore({
      connectionString: "postgres://example",
      pool: fake.pool,
    });

    const counter: ProcliUsageCounterRecord = {
      id: "user_1:key_1:quality:daily:2026-06-14",
      userId: "user_1",
      apiKeyId: "key_1",
      command: "quality",
      period: "daily",
      periodKey: "2026-06-14",
      count: 1,
      createdAt: "2026-06-14T00:00:00.000Z",
      updatedAt: "2026-06-14T00:01:00.000Z",
    };

    await store.saveUsageCounter(counter);

    const upsert = fake.calls.at(-1);

    expect(upsert?.text).toContain("insert into procli_usage_counters");
    expect(upsert?.text).toContain(
      "on conflict (user_id, api_key_id, command, period_type, period_key)",
    );
  });

  test("records only minimal scan metadata", async () => {
    const fake = createFakePool();
    const store = await createPostgresServerStore({
      connectionString: "postgres://example",
      pool: fake.pool,
    });

    await store.recordScanEvent({
      id: "scan_1",
      userId: "user_1",
      apiKeyId: "key_1",
      command: "audit",
      createdAt: "2026-06-14T00:00:00.000Z",
      payloadSizeBytes: 1234,
      summaryRisk: "medium",
      findingsCount: 7,
    });

    const insert = fake.calls.at(-1);

    expect(insert?.text).toContain("insert into procli_scan_events");
    expect(insert?.text).toContain("payload_size_bytes");
    expect(insert?.text).toContain("summary_risk");
    expect(insert?.text).toContain("findings_count");
    expect(insert?.text).not.toContain("source_code");
    expect(insert?.text).not.toContain("file_content");
    expect(insert?.text).not.toContain("raw_payload");
    expect(insert?.text).not.toContain("full_result");
  });

  test("propagates postgres query errors from user lookup", async () => {
    const store = await createPostgresServerStore({
      connectionString: "postgres://example",
      pool: createRejectingPool(new Error("database unavailable")),
    });

    await expect(
      store.findUserByEmailOrGoogleId({ email: "beta@example.com" }),
    ).rejects.toThrow("database unavailable");
  });
});
