/**
 * Three connection strings, because three different roles are correct.
 *
 * `DATABASE_URL` is the running server's, and must name a role that cannot
 * bypass row-level security (`provision-app-role.ts` creates one). That role
 * deliberately cannot run DDL, so migrations need the owner's connection, and
 * creating the role itself needs one that can create roles. Both fall back to
 * `DATABASE_URL` so a single-role development database keeps working unchanged.
 *
 * Each resolver reports the variables *it* reads. A migration failing with
 * "DATABASE_URL is required when PROCLI_STORE_MODE=postgres" sends the operator
 * to set a variable that was never the one being looked for.
 */

/**
 * Rejects a value that is not a connection string before `pg` sees it.
 *
 * `pg` throws a bare `TypeError: Invalid URL` naming neither the variable nor
 * the value, which reads like a bug in the tool — and a hand-assembled string
 * that lost its `@host` is easy to produce and hard to spot.
 */
function assertConnectionString(value: string, variableName: string): string {
  let parsed: URL;

  try {
    parsed = new URL(value);
  } catch {
    throw new Error(
      `${variableName} is not a valid connection string. Expected ` +
        "postgresql://user:password@host:port/database — check the @ before the host is " +
        "present, and that the whole value is quoted.",
    );
  }

  if (!parsed.protocol.startsWith("postgres")) {
    throw new Error(
      `${variableName} must be a postgresql:// connection string, not ${parsed.protocol}//`,
    );
  }

  if (!parsed.hostname) {
    throw new Error(`${variableName} names no host.`);
  }

  return value;
}

/**
 * Replaces the password in a connection string, if one is supplied separately.
 *
 * A password buried mid-string in a long URL is the hardest part of a
 * deployment to get right and the hardest to check. It cannot be compared by
 * eye against the value the schema task provisioned, an editor that trims or
 * wraps corrupts it invisibly, and any reserved character in it has to be
 * percent-encoded by hand — while every one of those mistakes produces the
 * same `password authentication failed for user "x"`, which names the role and
 * gives no hint that the string is the problem.
 *
 * So `PROCLI_DATABASE_PASSWORD` may carry it on its own. It is set verbatim,
 * encoded here rather than by whoever typed it, and it can be read side by side
 * with the role's password wherever both are configured. When it is unset,
 * nothing changes: the URL is used exactly as given.
 */
export function applyPasswordOverride(connectionString: string, password?: string): string {
  const supplied = password?.trim();
  if (!supplied) return connectionString;

  const url = new URL(connectionString);
  // The setter percent-encodes; the value must not arrive pre-encoded or it
  // would be encoded twice and sent wrong.
  url.password = supplied;
  return url.toString();
}

export function getDatabaseUrl(): string {
  // Trimmed because an environment editor that appends a newline otherwise
  // pushes the whitespace into the database name, and the failure that produces
  // says nothing about whitespace.
  const databaseUrl = process.env.DATABASE_URL?.trim();

  if (!databaseUrl) {
    throw new Error(
      "DATABASE_URL is required when PROCLI_STORE_MODE=postgres. It is the running " +
        "server's connection, and must name a role that cannot bypass row-level security.",
    );
  }

  return applyPasswordOverride(
    assertConnectionString(databaseUrl, "DATABASE_URL"),
    process.env.PROCLI_DATABASE_PASSWORD,
  );
}

/**
 * The connection migrations run on: the role that owns the tables. Keeping the
 * application off this role is what makes its grants meaningful — an owner holds
 * every privilege on its own tables implicitly.
 */
export function getMigrationDatabaseUrl(): string {
  const migrationUrl = process.env.PROCLI_MIGRATION_DATABASE_URL;

  if (migrationUrl) {
    return assertConnectionString(migrationUrl, "PROCLI_MIGRATION_DATABASE_URL");
  }

  if (!process.env.DATABASE_URL) {
    throw new Error(
      "Set PROCLI_MIGRATION_DATABASE_URL to the connection string of the role that owns " +
        "the tables. Migrations run as the owner; the application role has no DDL " +
        "privileges by design. On a single-role development database, DATABASE_URL is used " +
        "when this is unset.",
    );
  }

  return getDatabaseUrl();
}

/** The connection role provisioning runs on: one that may CREATE ROLE. */
export function getAdminDatabaseUrl(): string {
  const adminUrl = process.env.PROCLI_ADMIN_DATABASE_URL;

  if (adminUrl) {
    return assertConnectionString(adminUrl, "PROCLI_ADMIN_DATABASE_URL");
  }

  if (!process.env.PROCLI_MIGRATION_DATABASE_URL && !process.env.DATABASE_URL) {
    throw new Error(
      "Set PROCLI_ADMIN_DATABASE_URL to the connection string of a role that may CREATE " +
        "ROLE. Provisioning creates the application role and grants it. " +
        "PROCLI_MIGRATION_DATABASE_URL, then DATABASE_URL, are used when this is unset.",
    );
  }

  return getMigrationDatabaseUrl();
}

export function shouldUsePostgresStore(): boolean {
  return process.env.PROCLI_STORE_MODE === "postgres";
}
