import { afterEach, describe, expect, test } from "vitest";

import { verifyDashboardSecret } from "../../apps/api/src/auth/verify-dashboard-secret";
import {
  getAdminDatabaseUrl,
  getDatabaseUrl,
  getMigrationDatabaseUrl,
  shouldUsePostgresStore,
} from "@procli/persistence/database/database-url";

const ORIGINAL_DASHBOARD_SECRET = process.env.PROCLI_DASHBOARD_SECRET;
const ORIGINAL_DATABASE_URL = process.env.DATABASE_URL;
const ORIGINAL_STORE_MODE = process.env.PROCLI_STORE_MODE;
const ORIGINAL_MIGRATION_URL = process.env.PROCLI_MIGRATION_DATABASE_URL;
const ORIGINAL_ADMIN_URL = process.env.PROCLI_ADMIN_DATABASE_URL;

function restore(name: string, value: string | undefined): void {
  if (value === undefined) {
    delete process.env[name];
    return;
  }
  process.env[name] = value;
}

afterEach(() => {
  restore("PROCLI_DASHBOARD_SECRET", ORIGINAL_DASHBOARD_SECRET);
  restore("DATABASE_URL", ORIGINAL_DATABASE_URL);
  restore("PROCLI_STORE_MODE", ORIGINAL_STORE_MODE);
  restore("PROCLI_MIGRATION_DATABASE_URL", ORIGINAL_MIGRATION_URL);
  restore("PROCLI_ADMIN_DATABASE_URL", ORIGINAL_ADMIN_URL);
});

describe("dashboard secret and database-url guards", () => {
  test("throws when the dashboard secret is not configured", () => {
    delete process.env.PROCLI_DASHBOARD_SECRET;

    expect(() => verifyDashboardSecret("secret")).toThrow(
      "PROCLI_DASHBOARD_SECRET is not configured.",
    );
  });

  test("throws when the dashboard secret does not match", () => {
    process.env.PROCLI_DASHBOARD_SECRET = "expected-secret";

    expect(() => verifyDashboardSecret("wrong-secret")).toThrow(
      "Invalid dashboard secret.",
    );
  });

  test("accepts the first dashboard secret header value", () => {
    process.env.PROCLI_DASHBOARD_SECRET = "expected-secret";

    expect(() =>
      verifyDashboardSecret(["expected-secret", "ignored-secret"]),
    ).not.toThrow();
  });

  test("throws when postgres mode is missing DATABASE_URL", () => {
    delete process.env.DATABASE_URL;

    expect(() => getDatabaseUrl()).toThrow(
      "DATABASE_URL is required when PROCLI_STORE_MODE=postgres.",
    );
  });

  test("detects postgres store mode from the environment", () => {
    process.env.PROCLI_STORE_MODE = "postgres";
    process.env.DATABASE_URL = "postgres://example";

    expect(shouldUsePostgresStore()).toBe(true);
    expect(getDatabaseUrl()).toBe("postgres://example");
  });
});

describe("connection roles", () => {
  test("migrations and provisioning use their own roles when configured", () => {
    process.env.DATABASE_URL = "postgres://app";
    process.env.PROCLI_MIGRATION_DATABASE_URL = "postgres://owner";
    process.env.PROCLI_ADMIN_DATABASE_URL = "postgres://admin";

    // The application's role cannot run DDL and cannot create roles; that is the
    // point of it. Each task connects as the role that may perform it.
    expect(getDatabaseUrl()).toBe("postgres://app");
    expect(getMigrationDatabaseUrl()).toBe("postgres://owner");
    expect(getAdminDatabaseUrl()).toBe("postgres://admin");
  });

  test("falls back to DATABASE_URL so a single-role development database still works", () => {
    process.env.DATABASE_URL = "postgres://example";
    delete process.env.PROCLI_MIGRATION_DATABASE_URL;
    delete process.env.PROCLI_ADMIN_DATABASE_URL;

    expect(getMigrationDatabaseUrl()).toBe("postgres://example");
    expect(getAdminDatabaseUrl()).toBe("postgres://example");
  });

  test("provisioning falls back to the migration role before the application role", () => {
    process.env.DATABASE_URL = "postgres://app";
    process.env.PROCLI_MIGRATION_DATABASE_URL = "postgres://owner";
    delete process.env.PROCLI_ADMIN_DATABASE_URL;

    expect(getAdminDatabaseUrl()).toBe("postgres://owner");
  });

  test("each resolver names the variable it reads, not DATABASE_URL", () => {
    // Reporting "DATABASE_URL is required when PROCLI_STORE_MODE=postgres" for a
    // migration sends the operator to set a variable that was never consulted.
    delete process.env.DATABASE_URL;
    delete process.env.PROCLI_MIGRATION_DATABASE_URL;
    delete process.env.PROCLI_ADMIN_DATABASE_URL;

    expect(() => getMigrationDatabaseUrl()).toThrow(/PROCLI_MIGRATION_DATABASE_URL/);
    expect(() => getMigrationDatabaseUrl()).not.toThrow(/PROCLI_STORE_MODE/);
    expect(() => getAdminDatabaseUrl()).toThrow(/PROCLI_ADMIN_DATABASE_URL/);
  });

  test("rejects a malformed connection string, naming the variable", () => {
    // A hand-assembled string that lost its @host reaches pg as a bare
    // "TypeError: Invalid URL", which names neither the variable nor the value.
    process.env.DATABASE_URL = "postgresql://procli_app:secret:5432/Procli";

    expect(() => getDatabaseUrl()).toThrow(/DATABASE_URL is not a valid connection string/);
  });

  test("rejects a connection string for another kind of database", () => {
    process.env.DATABASE_URL = "mysql://user:secret@host:3306/db";

    expect(() => getDatabaseUrl()).toThrow(/must be a postgresql:\/\/ connection string/);
  });
});
