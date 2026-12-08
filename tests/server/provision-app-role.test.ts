/**
 * Provisioning against a fake pool: what it plans, and what it refuses to do.
 *
 * The privilege arithmetic is covered by `app-role-plan.test.ts`. What matters
 * here is where the facts come from — the catalog knows which tables are
 * append-only, and the migration files on disk do not exist in a built server.
 */
import { describe, expect, test } from "vitest";

import { provisionAppRole } from "@procli/persistence/database/provision-app-role";
import { createFakePgPool, type FakeQueryHandler } from "./fake-pg-pool";

const CONTEXT_ROWS = [{ database_name: "procli", owner_name: "postgres" }];

/**
 * Answers the introspection queries. `appendOnly` stands in for the tables
 * carrying the append-only trigger, which is what the catalog reports.
 */
function catalog(options: {
  tables: string[];
  appendOnly: string[];
  roleExists?: boolean;
}): FakeQueryHandler {
  return (text) => {
    if (text.includes("current_database()")) return CONTEXT_ROWS;
    if (text.includes("from pg_roles")) return options.roleExists ? [{ present: true }] : [];
    if (text.includes("from pg_tables")) {
      return options.tables.map((tablename) => ({ tablename }));
    }
    if (text.includes("from pg_sequences")) return [];
    if (text.includes("from pg_proc p")) return [];
    if (text.includes("procli_reject_mutation")) {
      return options.appendOnly.map((relname) => ({ relname }));
    }
    if (text.includes("format(")) return [{ sql: "alter role procli_app with login" }];
    return undefined;
  };
}

describe("provisionAppRole", () => {
  test("takes the append-only tables from the catalog, not only from the files", async () => {
    // The trigger is the enforcement, so a table carrying it is append-only
    // whether or not any migration also revoked writes on it.
    const pool = createFakePgPool({
      handler: catalog({
        tables: ["procli_projects", "procli_reconsideration_outcomes"],
        appendOnly: ["procli_reconsideration_outcomes"],
        roleExists: true,
      }),
    });

    const result = await provisionAppRole(pool, { dryRun: true });
    const sql = result.statements.map((statement) => statement.sql);

    expect(sql).toContain(
      'grant select, insert on "public"."procli_reconsideration_outcomes" to "procli_app"',
    );
    expect(sql).toContain(
      'revoke update, delete on "public"."procli_reconsideration_outcomes" from "procli_app"',
    );
    expect(sql.find((text) => text.startsWith("grant select, insert, update, delete"))).not.toContain(
      "procli_reconsideration_outcomes",
    );
  });

  test("a dry run executes nothing", async () => {
    const pool = createFakePgPool({
      handler: catalog({
        tables: ["procli_projects"],
        appendOnly: ["procli_domain_events"],
        roleExists: true,
      }),
    });

    const result = await provisionAppRole(pool, { dryRun: true });

    expect(result.statements.length).toBeGreaterThan(0);
    const issued = pool.allStatements().map((statement) => statement.text);
    expect(issued.some((text) => text.startsWith("grant") || text.startsWith("revoke"))).toBe(false);
    expect(issued).toContain("commit");
  });

  test("refuses to create a role without a credential", async () => {
    const pool = createFakePgPool({
      handler: catalog({ tables: ["procli_projects"], appendOnly: ["procli_domain_events"] }),
    });

    await expect(provisionAppRole(pool)).rejects.toThrow(/PROCLI_APP_ROLE_PASSWORD/);
  });

  test("rolls back rather than granting when the plan is impossible", async () => {
    // No tables: granting on nothing would report success and leave the server
    // unable to read a row.
    const pool = createFakePgPool({
      handler: catalog({ tables: [], appendOnly: ["procli_domain_events"], roleExists: true }),
    });

    await expect(provisionAppRole(pool, { dryRun: true })).rejects.toThrow(/db:migrate/);
    expect(pool.lastTranscript()).toContain("rollback");
  });
});

/**
 * Re-running this is how a migration's new tables and functions get granted, so
 * it must not invalidate the credential every running service is connected
 * with. It used to: an existing role's password was reset on every run, and the
 * services — still holding the old one in DATABASE_URL — began failing
 * authentication the moment the schema task finished. From outside that reads
 * as "the database broke", not "the password was changed".
 */
describe("provisionAppRole credential handling", () => {
  const existingRole = () =>
    createFakePgPool({
      handler: catalog({ tables: ["procli_projects"], appendOnly: [], roleExists: true }),
    });

  function reasons(statements: ReadonlyArray<{ reason: string }>): string[] {
    return statements.map((statement) => statement.reason);
  }

  test("leaves an existing role's password alone by default", async () => {
    const result = await provisionAppRole(existingRole(), {
      password: "a-new-password-that-must-not-be-applied",
      dryRun: true,
    });

    expect(reasons(result.statements).some((reason) => /rotates the credential/.test(reason))).toBe(
      false,
    );
    // The attributes are still re-asserted — that is the idempotent part.
    expect(reasons(result.statements)).toContain(
      "re-asserts the attributes on a role that already exists",
    );
  });

  test("rotates only when explicitly asked", async () => {
    const result = await provisionAppRole(existingRole(), {
      password: "a-new-password",
      rotatePassword: true,
      dryRun: true,
    });

    const rotation = result.statements.find((statement) =>
      /rotates the credential/.test(statement.reason),
    );
    expect(rotation).toBeDefined();
    // The reason is what an operator reads in the plan, so it has to say what
    // else must change, not merely that something rotated.
    expect(rotation?.reason).toMatch(/DATABASE_URL/);
  });

  test("still sets a password when creating the role, without asking to rotate", async () => {
    const pool = createFakePgPool({
      handler: catalog({ tables: ["procli_projects"], appendOnly: [], roleExists: false }),
    });

    const result = await provisionAppRole(pool, { password: "first-credential", dryRun: true });

    // Creation is not a rotation: there is no prior credential to invalidate.
    expect(reasons(result.statements)).toContain(
      "a dedicated login role that owns nothing and cannot bypass policies",
    );
  });
});
