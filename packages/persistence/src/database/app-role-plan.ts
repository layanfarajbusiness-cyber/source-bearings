/**
 * Privileges for the role the application connects as — the pure half of
 * `provision-app-role.ts`.
 *
 * The application must not connect as the database owner. An owner holds every
 * privilege on its own tables implicitly, and — for anything short of FORCE ROW
 * LEVEL SECURITY — bypasses their policies; Supabase's default `postgres` role
 * additionally carries BYPASSRLS, against which policies are inert everywhere.
 * `create-collaboration-store.ts` refuses to start in production against such a
 * role. This module says what the alternative looks like: a login role that owns
 * nothing and holds exactly the privileges the running server uses.
 *
 * Least privilege here is not decoration. It is what makes the append-only
 * tables append-only for the application: the trigger in migration 006 is the
 * enforcement that survives an owner, but a role that was never granted UPDATE
 * or DELETE cannot even reach it.
 *
 * Planning is separated from execution for the same reason as `migration-plan.ts`:
 * the decisions — which tables are writable, which are history, what future
 * migrations inherit — are testable without a live database, and the runner only
 * performs I/O.
 */

export class AppRolePlanError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "AppRolePlanError";
  }
}

/** A function to grant EXECUTE on, as the catalog reports it. */
export interface FunctionIdentity {
  readonly name: string;
  /**
   * The argument list that identifies the function, from
   * `pg_get_function_identity_arguments`. Empty for a no-argument function.
   */
  readonly identityArguments: string;
}

export interface AppRolePlanInput {
  /** The login role the server's DATABASE_URL will name. */
  readonly roleName: string;
  /** The role that owns the tables, i.e. the one migrations run as. */
  readonly ownerRoleName: string;
  readonly databaseName: string;
  readonly schemaName: string;
  /** Every `procli_` table present, from the catalog. */
  readonly tables: readonly string[];
  /** Tables that record history and must never be rewritten. */
  readonly appendOnlyTables: readonly string[];
  readonly sequences: readonly string[];
  readonly functions: readonly FunctionIdentity[];
}

export interface AppRoleStatement {
  readonly sql: string;
  /** Why this statement is in the plan, surfaced in the runner's output. */
  readonly reason: string;
}

/**
 * SQL-quotes an identifier. Every name in a plan comes either from the catalog
 * or from operator configuration, so this is quoting rather than validation —
 * but an embedded quote or a NUL byte is refused outright rather than escaped,
 * since neither can appear in a name this tool should be touching.
 */
export function quoteIdentifier(name: string): string {
  if (name.length === 0) {
    throw new AppRolePlanError("An identifier in the app role plan was empty.");
  }

  if (name.includes('"') || name.includes("\0")) {
    throw new AppRolePlanError(`Refusing to quote the identifier ${JSON.stringify(name)}.`);
  }

  return `"${name}"`;
}

function qualified(schemaName: string, names: readonly string[]): string {
  const schema = quoteIdentifier(schemaName);
  return [...names]
    .sort()
    .map((name) => `${schema}.${quoteIdentifier(name)}`)
    .join(", ");
}

/**
 * The statements that give `roleName` exactly the access the server needs.
 *
 * Ordering matters in one place: the append-only revoke follows its grant, so a
 * re-run against a role that was previously granted too much narrows it rather
 * than leaving the old grant standing.
 */
export function planAppRolePrivileges(input: AppRolePlanInput): AppRoleStatement[] {
  if (input.roleName === input.ownerRoleName) {
    throw new AppRolePlanError(
      `The application role must not be the owner role (${input.ownerRoleName}). An owner ` +
        "bypasses the policies on its own tables unless every one of them forces row-level " +
        "security, and holds privileges no grant can take away.",
    );
  }

  if (input.tables.length === 0) {
    throw new AppRolePlanError(
      `No procli_ tables exist in schema ${input.schemaName}. Run the migrations ` +
        "(npm run db:migrate) before provisioning the application role, so the grants " +
        "cover the tables that actually exist.",
    );
  }

  const role = quoteIdentifier(input.roleName);
  const owner = quoteIdentifier(input.ownerRoleName);
  const schema = quoteIdentifier(input.schemaName);
  const statements: AppRoleStatement[] = [];

  statements.push({
    sql: `grant connect on database ${quoteIdentifier(input.databaseName)} to ${role}`,
    reason: "the server opens connections as this role",
  });

  statements.push({
    sql: `grant usage on schema ${schema} to ${role}`,
    reason: "without USAGE on the schema every object in it is unreachable",
  });

  const appendOnly = new Set(input.appendOnlyTables.map((name) => name.toLowerCase()));
  const present = [...input.tables].map((name) => name.toLowerCase());
  const history = present.filter((name) => appendOnly.has(name));
  const writable = present.filter((name) => !appendOnly.has(name));

  if (writable.length > 0) {
    statements.push({
      sql: `grant select, insert, update, delete on ${qualified(input.schemaName, writable)} to ${role}`,
      reason: `${writable.length} table(s) the server reads and writes`,
    });
  }

  if (history.length > 0) {
    statements.push({
      sql: `grant select, insert on ${qualified(input.schemaName, history)} to ${role}`,
      reason: `${history.length} append-only table(s): recorded and read, never rewritten`,
    });

    // Deliberately unconditional. The role may hold UPDATE or DELETE from an
    // earlier provisioning run or from a default privilege granted before a
    // table became append-only, and this is what takes it back.
    statements.push({
      sql: `revoke update, delete on ${qualified(input.schemaName, history)} from ${role}`,
      reason: "history is corrected by a superseding row, never by a rewrite",
    });
  }

  if (input.sequences.length > 0) {
    statements.push({
      sql: `grant usage, select on sequence ${qualified(input.schemaName, input.sequences)} to ${role}`,
      reason: "bigserial columns (procli_event_outbox.sequence) draw from these",
    });
  }

  for (const fn of [...input.functions].sort((left, right) =>
    `${left.name}(${left.identityArguments})` < `${right.name}(${right.identityArguments})` ? -1 : 1,
  )) {
    statements.push({
      sql: `grant execute on function ${schema}.${quoteIdentifier(fn.name)}(${fn.identityArguments}) to ${role}`,
      reason:
        "functions the server calls; the authentication lookups are SECURITY DEFINER with " +
        "execution revoked from PUBLIC",
    });
  }

  // Default privileges are attached to the *creating* role, so this only covers
  // objects a later migration creates while connected as the owner — which is
  // exactly how migrations are meant to run. A future append-only table would
  // inherit UPDATE and DELETE here; re-running the provisioner after adding one
  // revokes them again, which is why the revoke above is unconditional.
  statements.push({
    sql:
      `alter default privileges for role ${owner} in schema ${schema} ` +
      `grant select, insert, update, delete on tables to ${role}`,
    reason: "tables added by future migrations are reachable without a second provisioning step",
  });

  statements.push({
    sql:
      `alter default privileges for role ${owner} in schema ${schema} ` +
      `grant usage, select on sequences to ${role}`,
    reason: "same, for sequences",
  });

  return statements;
}
