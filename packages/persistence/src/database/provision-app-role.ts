/**
 * Creates (or corrects) the login role the server connects as — the I/O half.
 * Planning lives in `app-role-plan.ts`.
 *
 * Run as the role that owns the tables:
 *
 *   PROCLI_ADMIN_DATABASE_URL="postgresql://postgres:…@host:5432/postgres" \
 *   PROCLI_APP_ROLE_PASSWORD="…" \
 *   npm run db:provision-app-role
 *
 * Idempotent: run it again after adding a migration and the new tables are
 * granted, the append-only ones are narrowed back to SELECT and INSERT, and the
 * role's attributes are re-asserted.
 *
 * Everything happens in one transaction, so a failure anywhere leaves the
 * database as it was rather than half-provisioned.
 */
import { getAdminDatabaseUrl, getDatabaseUrl } from "./database-url";
import {
  planAppRolePrivileges,
  type AppRoleStatement,
  type FunctionIdentity,
} from "./app-role-plan";
import { tablesWithWritesRevoked } from "./migration-sql";
import {
  describeConnectingRole,
  loadPgPoolConstructor,
  withTransaction,
  type PgClient,
  type PgPool,
} from "./pg-pool";
import { migrationsDirectory, readMigrationFiles } from "./run-migrations";

export const DEFAULT_APP_ROLE_NAME = "procli_app";
export const DEFAULT_SCHEMA_NAME = "public";

export interface ProvisionAppRoleOptions {
  readonly roleName?: string;
  readonly schemaName?: string;
  /** Required only when the role does not exist yet. */
  readonly password?: string;
  /**
   * Changes the password of a role that already exists.
   *
   * Off by default, and that default is the point. This file is idempotent and
   * is meant to be re-run — it is how a migration's new tables and functions
   * get granted. Rotating the credential as a side effect of that means every
   * already-running service keeps the old password in its DATABASE_URL and
   * starts failing authentication the moment the schema task finishes, which
   * reads as "the database broke" rather than "the password was changed".
   *
   * Rotating is a legitimate thing to want; it just has to be asked for, and
   * every service's DATABASE_URL has to be updated in the same breath.
   */
  readonly rotatePassword?: boolean;
  /** Plans and reports without executing anything. */
  readonly dryRun?: boolean;
}

export interface ProvisionAppRoleResult {
  readonly roleName: string;
  readonly ownerRoleName: string;
  readonly databaseName: string;
  readonly created: boolean;
  readonly statements: AppRoleStatement[];
  /** Posture problems a grant cannot fix, reported rather than swallowed. */
  readonly warnings: string[];
}

export class AppRoleProvisioningError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "AppRoleProvisioningError";
  }
}

interface SchemaObjects {
  readonly tables: string[];
  readonly sequences: string[];
  readonly functions: FunctionIdentity[];
}

/** The `procli_` tables, sequences and callable functions in the target schema. */
async function introspect(client: PgClient, schemaName: string): Promise<SchemaObjects> {
  const tables = await client.query<{ tablename: string }>(
    `select tablename from pg_tables
      where schemaname = $1 and tablename like 'procli\\_%'`,
    [schemaName],
  );

  const sequences = await client.query<{ sequencename: string }>(
    `select sequencename from pg_sequences
      where schemaname = $1 and sequencename like 'procli\\_%'`,
    [schemaName],
  );

  // Trigger functions are excluded: a trigger invokes them itself, and the
  // application never calls one.
  const functions = await client.query<{ proname: string; args: string }>(
    `select p.proname, pg_get_function_identity_arguments(p.oid) as args
       from pg_proc p
       join pg_namespace n on n.oid = p.pronamespace
      where n.nspname = $1
        and p.proname like 'procli\\_%'
        and p.prorettype <> 'pg_catalog.trigger'::regtype`,
    [schemaName],
  );

  return {
    tables: tables.rows.map((row) => row.tablename),
    sequences: sequences.rows.map((row) => row.sequencename),
    functions: functions.rows.map((row) => ({
      name: row.proname,
      identityArguments: row.args ?? "",
    })),
  };
}

/**
 * Builds a role statement server-side with `format()`, so Postgres escapes the
 * role name and the password. `CREATE ROLE` accepts no bind parameters and a DO
 * block takes no arguments, which rules out the usual ways of keeping a secret
 * out of statement text. `template` is a literal from this module; the values
 * are bound.
 */
async function formatRoleStatement(
  client: PgClient,
  template: string,
  values: unknown[],
): Promise<string> {
  const result = await client.query<{ sql: string }>(`select format(${template}) as sql`, values);

  const sql = result.rows[0]?.sql;
  if (!sql) {
    throw new AppRoleProvisioningError("Postgres returned no statement text for format().");
  }

  return sql;
}

/**
 * The append-only tables, discovered rather than listed here.
 *
 * The catalog is the primary source: a table is append-only when it carries a
 * trigger calling `procli_reject_mutation()`, which is the enforcement itself.
 * That works in a built server, where the migration `.sql` files are not on
 * disk — `tsc` emits JavaScript only, so a deployment image has
 * `provision-app-role.js` and no `migrations/` beside it.
 *
 * The migration files are still read when they are there, and the two are
 * unioned: a checkout knows about a table that a not-yet-migrated database has
 * not created, and the catalog knows about one whose migration has been applied
 * but whose file has since moved.
 */
export function appendOnlyTablesFromMigrationFiles(): string[] {
  try {
    const sql = readMigrationFiles(migrationsDirectory())
      .map((file) => file.sql)
      .join("\n");

    return [...tablesWithWritesRevoked(sql)];
  } catch {
    // No migrations directory: a built server rather than a checkout.
    return [];
  }
}

async function appendOnlyTablesFromCatalog(
  client: PgClient,
  schemaName: string,
): Promise<string[]> {
  const result = await client.query<{ relname: string }>(
    `select distinct c.relname
       from pg_trigger t
       join pg_class c on c.oid = t.tgrelid
       join pg_namespace n on n.oid = c.relnamespace
       join pg_proc p on p.oid = t.tgfoid
      where n.nspname = $1
        and not t.tgisinternal
        and p.proname = 'procli_reject_mutation'`,
    [schemaName],
  );

  return result.rows.map((row) => row.relname);
}

/**
 * Confirms the role that now exists is the role that was asked for. A grant that
 * succeeded proves nothing about isolation; these properties do.
 */
async function verify(client: PgClient, roleName: string, schemaName: string): Promise<string[]> {
  const posture = await client.query<{ rolsuper: boolean; rolbypassrls: boolean }>(
    "select rolsuper, rolbypassrls from pg_roles where rolname = $1",
    [roleName],
  );

  const row = posture.rows[0];
  if (!row) {
    throw new AppRoleProvisioningError(`Role ${roleName} does not exist after provisioning.`);
  }

  if (row.rolsuper || row.rolbypassrls) {
    throw new AppRoleProvisioningError(
      `Role ${roleName} still ${row.rolsuper ? "is a superuser" : "has BYPASSRLS"}, so every ` +
        "tenant isolation policy would remain inert. Provisioning has been rolled back.",
    );
  }

  const warnings: string[] = [];

  const owned = await client.query<{ tablename: string }>(
    `select tablename from pg_tables
      where schemaname = $1 and tableowner = $2 and tablename like 'procli\\_%'`,
    [schemaName, roleName],
  );

  if (owned.rows.length > 0) {
    warnings.push(
      `${roleName} owns ${owned.rows.length} procli_ table(s) ` +
        `(${owned.rows.map((entry) => entry.tablename).join(", ")}). An owner bypasses its own ` +
        "tables' policies unless the table forces row-level security. Run migrations as the " +
        "owner role, not as this one.",
    );
  }

  // The third silent failure mode, after BYPASSRLS and a missing transaction: a
  // table whose policies are enabled but not forced protects everyone except the
  // owner, which is who a migration creates it as.
  const unforced = await client.query<{ relname: string }>(
    `select c.relname
       from pg_class c
       join pg_namespace n on n.oid = c.relnamespace
      where n.nspname = $1
        and c.relkind = 'r'
        and c.relname like 'procli\\_%'
        and c.relrowsecurity
        and not c.relforcerowsecurity`,
    [schemaName],
  );

  if (unforced.rows.length > 0) {
    warnings.push(
      `${unforced.rows.length} table(s) enable row-level security without forcing it ` +
        `(${unforced.rows.map((entry) => entry.relname).join(", ")}). Their owner bypasses them.`,
    );
  }

  return warnings;
}

// NOINHERIT so that being granted a membership later does not silently widen
// this role — using one would take a deliberate SET ROLE.
const ROLE_ATTRIBUTES =
  "login nosuperuser nocreatedb nocreaterole noreplication nobypassrls noinherit";

async function planRoleStatements(
  client: PgClient,
  roleName: string,
  created: boolean,
  password: string | undefined,
  rotatePassword: boolean,
): Promise<AppRoleStatement[]> {
  if (created) {
    return [
      {
        sql: await formatRoleStatement(
          client,
          `'create role %I with ${ROLE_ATTRIBUTES} password %L', $1::text, $2::text`,
          [roleName, password],
        ),
        reason: "a dedicated login role that owns nothing and cannot bypass policies",
      },
    ];
  }

  const statements: AppRoleStatement[] = [
    {
      sql: await formatRoleStatement(
        client,
        `'alter role %I with ${ROLE_ATTRIBUTES}', $1::text`,
        [roleName],
      ),
      reason: "re-asserts the attributes on a role that already exists",
    },
  ];

  // Only when asked. See `rotatePassword` above: re-running this file to grant
  // privileges on a migration's new objects must not invalidate the credential
  // every running service is already connected with.
  if (password && rotatePassword) {
    statements.push({
      sql: await formatRoleStatement(
        client,
        "'alter role %I with password %L', $1::text, $2::text",
        [roleName, password],
      ),
      reason: "rotates the credential — every service's DATABASE_URL must be updated to match",
    });
  }

  return statements;
}

export async function provisionAppRole(
  pool: PgPool,
  options: ProvisionAppRoleOptions = {},
): Promise<ProvisionAppRoleResult> {
  const roleName = options.roleName ?? DEFAULT_APP_ROLE_NAME;
  const schemaName = options.schemaName ?? DEFAULT_SCHEMA_NAME;

  return withTransaction(pool, async (client) => {
    const context = await client.query<{ database_name: string; owner_name: string }>(
      "select current_database() as database_name, current_user as owner_name",
    );

    const databaseName = context.rows[0]?.database_name ?? "";
    const ownerRoleName = context.rows[0]?.owner_name ?? "";

    const existing = await client.query<{ present: boolean }>(
      "select true as present from pg_roles where rolname = $1",
      [roleName],
    );
    const created = existing.rows.length === 0;

    if (created && !options.password) {
      throw new AppRoleProvisioningError(
        `Role ${roleName} does not exist and no credential was given. Set ` +
          "PROCLI_APP_ROLE_PASSWORD to a strong secret; it is what the server's DATABASE_URL " +
          "will carry.",
      );
    }

    const objects = await introspect(client, schemaName);
    const appendOnly = [
      ...new Set([
        ...(await appendOnlyTablesFromCatalog(client, schemaName)),
        ...appendOnlyTablesFromMigrationFiles(),
      ]),
    ];

    if (appendOnly.length === 0) {
      // Never grant blanket DML on a schema whose history tables could not be
      // identified: the append-only triggers would still refuse a rewrite, but
      // the plan would be claiming a narrowing it did not perform.
      throw new AppRoleProvisioningError(
        "Could not identify the append-only tables from either the database or the " +
          "migration files. Apply the migrations first (npm run db:migrate); provisioning " +
          "has been rolled back rather than granting more than the server needs.",
      );
    }

    const statements = [
      ...(await planRoleStatements(client, roleName, created, options.password, options.rotatePassword === true)),
      ...planAppRolePrivileges({
        roleName,
        ownerRoleName,
        databaseName,
        schemaName,
        tables: objects.tables,
        appendOnlyTables: appendOnly,
        sequences: objects.sequences,
        functions: objects.functions,
      }),
    ];

    if (options.dryRun) {
      return {
        roleName,
        ownerRoleName,
        databaseName,
        created,
        statements,
        warnings: ["Dry run: nothing was executed."],
      };
    }

    for (const statement of statements) {
      await client.query(statement.sql);
    }

    const warnings = await verify(client, roleName, schemaName);

    return { roleName, ownerRoleName, databaseName, created, statements, warnings };
  });
}

/** Statement text with any credential literal replaced, so a plan can be printed. */
export function redactCredential(sql: string): string {
  return sql.replace(/password\s+'(?:[^']|'')*'/gi, "password '<redacted>'");
}

/**
 * Reports the posture of the role in DATABASE_URL and changes nothing.
 *
 * The same question the server asks at startup, askable without starting the
 * server — so "is the role fixed yet?" does not have to be answered by watching
 * a deployment either boot or die.
 */
async function check(): Promise<void> {
  const Pool = await loadPgPoolConstructor();
  const pool = new Pool({ connectionString: getDatabaseUrl() });
  const posture = await describeConnectingRole(pool);

  console.log(`DATABASE_URL connects as: ${posture.roleName || "<unknown role>"}`);
  console.log(`  superuser: ${posture.isSuperuser}`);
  console.log(`  bypassrls: ${posture.hasBypassRlsAttribute}`);

  if (!posture.bypassesRowLevelSecurity) {
    console.log("");
    console.log("This role cannot bypass row-level security. The policies apply to it.");
    return;
  }

  console.log("");
  console.log(
    "This role bypasses row-level security, so every tenant isolation policy is inert " +
      "and the server will refuse to start in production. Provision the application role " +
      "(npm run db:provision-app-role, or packages/persistence/src/database/roles/app-role.sql through a " +
      "SQL console) and point DATABASE_URL at it.",
  );
  process.exitCode = 1;
}

async function main(): Promise<void> {
  if (process.argv.includes("--check")) {
    await check();
    return;
  }

  const dryRun = process.argv.includes("--dry-run");
  const Pool = await loadPgPoolConstructor();
  const pool = new Pool({ connectionString: getAdminDatabaseUrl() });

  const result = await provisionAppRole(pool, {
    roleName: process.env.PROCLI_APP_ROLE_NAME,
    password: process.env.PROCLI_APP_ROLE_PASSWORD,
    rotatePassword: process.env.PROCLI_APP_ROLE_ROTATE_PASSWORD?.trim() === "1",
    dryRun,
  });

  console.log(
    `${dryRun ? "Planned" : "Provisioned"} role ${result.roleName} in database ` +
      `${result.databaseName}, granted by ${result.ownerRoleName}.`,
  );

  for (const statement of result.statements) {
    console.log(`  ${redactCredential(statement.sql)};  -- ${statement.reason}`);
  }

  for (const warning of result.warnings) {
    console.warn(`WARNING: ${warning}`);
  }

  if (!dryRun) {
    console.log("");
    console.log("Point the server's DATABASE_URL at this role, keep migrations on the owner role");
    console.log("(PROCLI_MIGRATION_DATABASE_URL), and re-run this command after adding one.");
  }
}

if (require.main === module) {
  main().catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  });
}
