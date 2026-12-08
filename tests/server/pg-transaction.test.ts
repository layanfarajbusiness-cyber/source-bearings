import { describe, expect, test } from "vitest";

import {
  connectingRoleBypassesRls,
  describeConnectingRole,
  withTenantTransaction,
  withTransaction,
} from "@procli/persistence/database/pg-pool";
import { allClientsReleased, createFakePgPool, normalizeStatement } from "./fake-pg-pool";

describe("withTenantTransaction", () => {
  test("binds tenant and user inside one transaction on one client", async () => {
    const pool = createFakePgPool();

    await withTenantTransaction(
      pool,
      { tenantId: "tenant-a", userId: "user-1" },
      async (client) => {
        await client.query("select * from shared_review_packages");
      },
    );

    expect(pool.transcripts).toHaveLength(1);
    expect(pool.lastTranscript().map(normalizeStatement)).toEqual([
      "begin",
      "select set_config('app.tenant_id', $1, true)",
      "select set_config('app.user_id', $1, true)",
      "select * from shared_review_packages",
      "commit",
    ]);
  });

  test("binds the tenant before any work runs", async () => {
    const pool = createFakePgPool();
    let tenantBoundBeforeWork = false;

    await withTenantTransaction(pool, { tenantId: "tenant-a", userId: "u" }, async (client) => {
      const seen = pool.transcripts[0]?.statements.map((statement) => statement.text) ?? [];
      tenantBoundBeforeWork = seen.some((text) => text.includes("app.tenant_id"));
      await client.query("select 1");
    });

    expect(tenantBoundBeforeWork).toBe(true);
  });

  test("passes the tenant id as a bound parameter, never interpolated", async () => {
    const pool = createFakePgPool();

    await withTenantTransaction(
      pool,
      { tenantId: "'; drop table tenants; --", userId: null },
      async (client) => {
        await client.query("select 1");
      },
    );

    const setTenant = pool.transcripts[0]?.statements.find((statement) =>
      statement.text.includes("app.tenant_id"),
    );

    expect(setTenant?.values).toEqual(["'; drop table tenants; --"]);
    expect(setTenant?.text).not.toContain("drop table");
  });

  test("sends an empty string rather than null when there is no acting user", async () => {
    const pool = createFakePgPool();

    await withTenantTransaction(pool, { tenantId: "tenant-a", userId: null }, async (client) => {
      await client.query("select 1");
    });

    const setUser = pool.transcripts[0]?.statements.find((statement) =>
      statement.text.includes("app.user_id"),
    );

    // set_config rejects null, and a policy comparing against '' matches nothing —
    // which is the correct outcome for an unauthenticated context.
    expect(setUser?.values).toEqual([""]);
  });

  test("rolls back and rethrows when the work fails", async () => {
    const pool = createFakePgPool();
    const boom = new Error("constraint violation");

    await expect(
      withTenantTransaction(pool, { tenantId: "tenant-a", userId: "u" }, async () => {
        throw boom;
      }),
    ).rejects.toThrow(boom);

    expect(pool.lastTranscript().map(normalizeStatement)).toContain("rollback");
    expect(pool.lastTranscript().map(normalizeStatement)).not.toContain("commit");
  });

  test("releases the client on success, on failure, and when rollback itself fails", async () => {
    const success = createFakePgPool();
    await withTenantTransaction(success, { tenantId: "t", userId: "u" }, async () => undefined);
    expect(allClientsReleased(success)).toBe(true);

    const failure = createFakePgPool();
    await expect(
      withTenantTransaction(failure, { tenantId: "t", userId: "u" }, async () => {
        throw new Error("work failed");
      }),
    ).rejects.toThrow("work failed");
    expect(allClientsReleased(failure)).toBe(true);

    const rollbackBroken = createFakePgPool({
      failOn: (text) => (text === "rollback" ? new Error("connection lost") : undefined),
    });
    await expect(
      withTenantTransaction(rollbackBroken, { tenantId: "t", userId: "u" }, async () => {
        throw new Error("original failure");
      }),
    ).rejects.toThrow("original failure");
    expect(allClientsReleased(rollbackBroken)).toBe(true);
  });

  test("never issues tenant-scoped work directly on the pool", async () => {
    const pool = createFakePgPool();

    await withTenantTransaction(pool, { tenantId: "t", userId: "u" }, async (client) => {
      await client.query("select * from buyer_requests");
    });

    // A statement on the pool would round-robin to an arbitrary connection and
    // miss the transaction-local tenant binding entirely.
    expect(pool.poolStatements).toEqual([]);
  });

  test("uses a separate client per concurrent transaction", async () => {
    const pool = createFakePgPool();

    await Promise.all([
      withTenantTransaction(pool, { tenantId: "tenant-a", userId: "u" }, async (client) => {
        await client.query("select 'a'");
      }),
      withTenantTransaction(pool, { tenantId: "tenant-b", userId: "u" }, async (client) => {
        await client.query("select 'b'");
      }),
    ]);

    expect(pool.transcripts).toHaveLength(2);
    const tenants = pool.transcripts.map(
      (transcript) =>
        transcript.statements.find((statement) => statement.text.includes("app.tenant_id"))
          ?.values[0],
    );
    expect(new Set(tenants)).toEqual(new Set(["tenant-a", "tenant-b"]));
  });
});

describe("withTransaction", () => {
  test("wraps work without binding a tenant", async () => {
    const pool = createFakePgPool();

    await withTransaction(pool, async (client) => {
      await client.query("create table if not exists procli_schema_migrations ()");
    });

    const statements = pool.lastTranscript().map(normalizeStatement);
    expect(statements[0]).toBe("begin");
    expect(statements[statements.length - 1]).toBe("commit");
    expect(statements.some((text) => text.includes("set_config"))).toBe(false);
  });
});

describe("connectingRoleBypassesRls", () => {
  test("detects a role that would make every policy inert", async () => {
    const bypassing = createFakePgPool({
      handler: (text) => (text.includes("rolbypassrls") ? [{ rolbypassrls: true }] : undefined),
    });
    const scoped = createFakePgPool({
      handler: (text) => (text.includes("rolbypassrls") ? [{ rolbypassrls: false }] : undefined),
    });

    expect(await connectingRoleBypassesRls(bypassing)).toBe(true);
    expect(await connectingRoleBypassesRls(scoped)).toBe(false);
  });

  test("detects a superuser, which bypasses without the BYPASSRLS attribute", async () => {
    // `CREATE ROLE x SUPERUSER` leaves rolbypassrls false, so a check on that
    // attribute alone reports a superuser as correctly scoped.
    const superuser = createFakePgPool({
      handler: (text) =>
        text.includes("rolsuper")
          ? [{ rolname: "postgres", rolsuper: true, rolbypassrls: false }]
          : undefined,
    });

    expect(await connectingRoleBypassesRls(superuser)).toBe(true);
  });

  test("treats an unknown role as not bypassing rather than throwing", async () => {
    const unknown = createFakePgPool({ handler: () => [] });
    expect(await connectingRoleBypassesRls(unknown)).toBe(false);
  });
});

describe("describeConnectingRole", () => {
  test("reports which attribute is responsible, for the startup message", async () => {
    const pool = createFakePgPool({
      handler: (text) =>
        text.includes("rolsuper")
          ? [{ rolname: "postgres", rolsuper: false, rolbypassrls: true }]
          : undefined,
    });

    expect(await describeConnectingRole(pool)).toEqual({
      roleName: "postgres",
      isSuperuser: false,
      hasBypassRlsAttribute: true,
      bypassesRowLevelSecurity: true,
    });
  });

  test("reports a correctly scoped role", async () => {
    const pool = createFakePgPool({
      handler: (text) =>
        text.includes("rolsuper")
          ? [{ rolname: "procli_app", rolsuper: false, rolbypassrls: false }]
          : undefined,
    });

    const posture = await describeConnectingRole(pool);

    expect(posture.bypassesRowLevelSecurity).toBe(false);
    expect(posture.roleName).toBe("procli_app");
  });
});
