/**
 * The privileges granted to the role the server connects as.
 *
 * These assertions are about what the role may *not* do as much as what it may:
 * a plan that quietly grants UPDATE on an append-only table, or that hands the
 * owner role back to the application, is the failure this whole mechanism exists
 * to prevent.
 */
import { describe, expect, test } from "vitest";

import {
  AppRolePlanError,
  planAppRolePrivileges,
  quoteIdentifier,
  type AppRolePlanInput,
} from "@procli/persistence/database/app-role-plan";

function planInput(overrides: Partial<AppRolePlanInput> = {}): AppRolePlanInput {
  return {
    roleName: "procli_app",
    ownerRoleName: "postgres",
    databaseName: "procli",
    schemaName: "public",
    tables: ["procli_projects", "procli_domain_events", "procli_tenants"],
    appendOnlyTables: ["procli_domain_events"],
    sequences: ["procli_event_outbox_sequence_seq"],
    functions: [
      { name: "procli_authenticate_collaboration_user", identityArguments: "p_id text" },
    ],
    ...overrides,
  };
}

function sqlOf(input: AppRolePlanInput = planInput()): string[] {
  return planAppRolePrivileges(input).map((statement) => statement.sql);
}

describe("planAppRolePrivileges", () => {
  test("grants full DML on ordinary tables and nothing more on append-only ones", () => {
    const statements = sqlOf();

    const writable = statements.find((sql) => sql.startsWith("grant select, insert, update, delete"));
    expect(writable).toContain('"public"."procli_projects"');
    expect(writable).toContain('"public"."procli_tenants"');
    expect(writable).not.toContain("procli_domain_events");

    expect(statements).toContain(
      'grant select, insert on "public"."procli_domain_events" to "procli_app"',
    );
  });

  test("revokes update and delete on append-only tables even on a first run", () => {
    // A re-run against a role that was previously granted too much is the case
    // that matters: the grant above would not take the old privilege away.
    expect(sqlOf()).toContain(
      'revoke update, delete on "public"."procli_domain_events" from "procli_app"',
    );
  });

  test("orders the append-only revoke after its grant", () => {
    const statements = sqlOf();
    const granted = statements.findIndex((sql) => sql.startsWith("grant select, insert on"));
    const revoked = statements.findIndex((sql) => sql.startsWith("revoke update, delete"));

    expect(granted).toBeGreaterThanOrEqual(0);
    expect(revoked).toBeGreaterThan(granted);
  });

  test("grants execute on the definer-rights authentication functions", () => {
    // Migration 007 revokes these from PUBLIC, so an explicit grant is the only
    // way the application can authenticate anyone.
    expect(sqlOf()).toContain(
      'grant execute on function "public"."procli_authenticate_collaboration_user"(p_id text) to "procli_app"',
    );
  });

  test("grants sequence usage, without which an insert into an outbox fails", () => {
    expect(sqlOf()).toContain(
      'grant usage, select on sequence "public"."procli_event_outbox_sequence_seq" to "procli_app"',
    );
  });

  test("carries the grants forward to tables a later migration creates", () => {
    const defaults = sqlOf().filter((sql) => sql.startsWith("alter default privileges"));

    expect(defaults).toHaveLength(2);
    for (const statement of defaults) {
      // Attached to the owner: default privileges follow the creating role, and
      // migrations run as the owner.
      expect(statement).toContain('for role "postgres" in schema "public"');
      expect(statement).toContain('to "procli_app"');
    }
  });

  test("grants connect and schema usage, which every other grant depends on", () => {
    const statements = sqlOf();

    expect(statements).toContain('grant connect on database "procli" to "procli_app"');
    expect(statements).toContain('grant usage on schema "public" to "procli_app"');
  });

  test("never grants anything the plan was not given", () => {
    const statements = sqlOf(planInput({ sequences: [], functions: [] }));

    // The default-privilege statements still mention tables and sequences; what
    // must not appear is a grant on an object that was not introspected.
    expect(statements.some((sql) => sql.includes('on sequence "'))).toBe(false);
    expect(statements.some((sql) => sql.includes("on function"))).toBe(false);
    expect(statements.some((sql) => sql.includes("all tables in schema"))).toBe(false);
  });

  test("refuses to plan the owner role as the application role", () => {
    expect(() => planAppRolePrivileges(planInput({ roleName: "postgres" }))).toThrow(
      AppRolePlanError,
    );
  });

  test("refuses to plan against an unmigrated database", () => {
    // Granting on nothing would look like success and leave the server unable to
    // read a single table.
    expect(() => planAppRolePrivileges(planInput({ tables: [] }))).toThrow(/db:migrate/);
  });

  test("is deterministic, so a re-run is diffable", () => {
    expect(sqlOf(planInput({ tables: ["procli_tenants", "procli_projects", "procli_domain_events"] })))
      .toEqual(sqlOf(planInput({ tables: ["procli_domain_events", "procli_projects", "procli_tenants"] })));
  });
});

describe("quoteIdentifier", () => {
  test("quotes a plain name", () => {
    expect(quoteIdentifier("procli_app")).toBe('"procli_app"');
  });

  test("refuses a name carrying a quote rather than escaping it", () => {
    expect(() => quoteIdentifier('app"; drop database procli; --')).toThrow(AppRolePlanError);
    expect(() => quoteIdentifier("")).toThrow(AppRolePlanError);
  });
});
