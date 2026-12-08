/**
 * Postgres client abstraction that supports transactions.
 *
 * The pre-existing stores (`postgres-store.ts`, `postgres-manifest-store.ts`)
 * declare a pool as `{ query() }` only. That is sufficient for autocommit
 * statements but not for anything this subsystem does, for one specific reason:
 *
 *   `set_config('app.tenant_id', $1, true)` is **transaction-scoped**, and
 *   `pg.Pool.query()` may hand each call a different physical connection.
 *
 * So setting the tenant on one `pool.query()` and reading on the next is not an
 * error — it silently reads with no tenant set, which under row-level security
 * is a cross-tenant leak. Every tenant-scoped statement must therefore run on a
 * single checked-out client inside one transaction.
 *
 * `PgPool` here widens the narrow interface with `connect()`. The narrow shape
 * remains structurally assignable, so the existing stores are unaffected.
 */

export interface PgQueryResult<Row> {
  rows: Row[];
  rowCount?: number | null;
}

export interface PgQueryable {
  query<Row = Record<string, unknown>>(
    text: string,
    values?: unknown[],
  ): Promise<PgQueryResult<Row>>;
}

export interface PgClient extends PgQueryable {
  release(): void;
}

export interface PgPool extends PgQueryable {
  connect(): Promise<PgClient>;
}

export interface PgPoolConstructor {
  new (config: {
    connectionString: string;
    ssl?: { rejectUnauthorized: boolean };
  }): PgPool;
}

/**
 * Loads `pg` at runtime so the package stays an optional dependency — a static
 * import would make it mandatory for the in-memory store path too.
 *
 * Two strategies, because neither works everywhere. The `new Function` shim
 * (used by `postgres-manifest-store.ts`) fails with "A dynamic import callback
 * was not specified" in any host that does not install one, which includes
 * Vitest — so the real loader could never be exercised by a test. `createRequire`
 * resolves from this module's own location and works in both, but is only
 * available where a CommonJS resolver exists.
 */
export async function loadPgPoolConstructor(): Promise<PgPoolConstructor> {
  const dynamicImport = new Function("specifier", "return import(specifier)") as (
    specifier: string,
  ) => Promise<{ Pool?: PgPoolConstructor; default?: { Pool: PgPoolConstructor } }>;

  try {
    const loaded = await dynamicImport("pg");
    const Pool = loaded.Pool ?? loaded.default?.Pool;
    if (Pool) {
      return Pool;
    }
  } catch {
    // Fall through to the CommonJS resolver.
  }

  try {
    const { createRequire } = await import("node:module");
    return createRequire(__filename)("pg").Pool as PgPoolConstructor;
  } catch {
    throw new Error(
      "The pg package is required when PROCLI_STORE_MODE=postgres. Install it: npm install pg",
    );
  }
}

export interface TenantContext {
  readonly tenantId: string;
  readonly userId: string | null;
}

/**
 * Runs `work` on a single checked-out client inside one transaction, with the
 * tenant and user bound as transaction-local settings so row-level-security
 * policies (`procli_current_tenant_id()`) evaluate correctly.
 *
 * The third argument to `set_config` is `is_local = true`, which scopes the
 * setting to the transaction; it is reset on COMMIT or ROLLBACK, so a pooled
 * connection can never carry one tenant's context into another's request.
 */
export async function withTenantTransaction<T>(
  pool: PgPool,
  context: TenantContext,
  work: (client: PgClient) => Promise<T>,
): Promise<T> {
  const client = await pool.connect();

  try {
    await client.query("begin");
    await client.query("select set_config('app.tenant_id', $1, true)", [context.tenantId]);
    await client.query("select set_config('app.user_id', $1, true)", [context.userId ?? ""]);

    const result = await work(client);

    await client.query("commit");
    return result;
  } catch (error: unknown) {
    try {
      await client.query("rollback");
    } catch {
      // A rollback failure means the connection is already unusable; surface the
      // original error, which is the one that explains what went wrong.
    }
    throw error;
  } finally {
    client.release();
  }
}

/**
 * Runs `work` in a transaction with no tenant binding. Reserved for operations
 * that are legitimately tenant-independent — migrations, and the startup checks
 * that run before any tenant is known.
 */
export async function withTransaction<T>(
  pool: PgPool,
  work: (client: PgClient) => Promise<T>,
): Promise<T> {
  const client = await pool.connect();

  try {
    await client.query("begin");
    const result = await work(client);
    await client.query("commit");
    return result;
  } catch (error: unknown) {
    try {
      await client.query("rollback");
    } catch {
      // See above.
    }
    throw error;
  } finally {
    client.release();
  }
}

export interface ConnectingRolePosture {
  /** Empty when the role is not visible in `pg_roles`, which should not happen. */
  readonly roleName: string;
  readonly isSuperuser: boolean;
  readonly hasBypassRlsAttribute: boolean;
  /** True when either attribute makes every policy inert. */
  readonly bypassesRowLevelSecurity: boolean;
}

/**
 * The row-level-security posture of the role in the connection string.
 *
 * Two attributes bypass policies, and only one of them is obvious:
 *
 *   - BYPASSRLS. Supabase's default `postgres` role has it.
 *   - SUPERUSER. It bypasses regardless of `rolbypassrls`, and a role created
 *     with `CREATE ROLE … SUPERUSER` shows `rolbypassrls = false`, so checking
 *     the one attribute alone reports a superuser as correctly scoped.
 *
 * Either way the queries still succeed and the policies simply never apply,
 * which is invisible without an explicit check.
 */
export async function describeConnectingRole(
  pool: PgQueryable,
): Promise<ConnectingRolePosture> {
  const result = await pool.query<{
    rolname: string;
    rolsuper: boolean;
    rolbypassrls: boolean;
  }>("select rolname, rolsuper, rolbypassrls from pg_roles where rolname = current_user");

  const row = result.rows[0];
  const isSuperuser = row?.rolsuper === true;
  const hasBypassRlsAttribute = row?.rolbypassrls === true;

  return {
    roleName: row?.rolname ?? "",
    isSuperuser,
    hasBypassRlsAttribute,
    bypassesRowLevelSecurity: isSuperuser || hasBypassRlsAttribute,
  };
}

/**
 * True when the connecting role can bypass row-level security, by either route.
 *
 * The store refuses to start in production when it is true, because every
 * tenant isolation policy would be present and inert.
 */
export async function connectingRoleBypassesRls(pool: PgQueryable): Promise<boolean> {
  const posture = await describeConnectingRole(pool);
  return posture.bypassesRowLevelSecurity;
}
