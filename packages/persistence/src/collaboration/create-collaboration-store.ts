/**
 * Store selection, mirroring `create-manifest-store.ts`.
 *
 * Also the place the row-level-security posture is checked. Supabase's default
 * `postgres` role has BYPASSRLS, and against such a role every policy is
 * silently inert — the queries succeed and the policies never apply. That is
 * invisible without an explicit check, so production refuses to start, the same
 * way `dev-server.ts` refuses to run production on the memory store.
 *
 * The remedy is a role that owns nothing and holds only the privileges the
 * server uses: `packages/persistence/src/database/provision-app-role.ts` creates it, and
 * `docs/deployment.md` §5.1 covers the deployment shape.
 */
import { getDatabaseUrl, shouldUsePostgresStore } from "../database/database-url";
import { describeConnectingRole, loadPgPoolConstructor, type PgPool } from "../database/pg-pool";
import type { CollaborationStore } from "./collaboration-store";
import { createInMemoryCollaborationStore } from "./in-memory-collaboration-store";
import { createPostgresCollaborationStore } from "./postgres-collaboration-store";

export class RowLevelSecurityBypassError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "RowLevelSecurityBypassError";
  }
}

export interface AssertRlsPostureInput {
  readonly pool: PgPool;
  readonly isProduction: boolean;
}

/**
 * Refuses a connecting role that bypasses row-level security in production, and
 * warns loudly elsewhere.
 *
 * Outside production this is a warning rather than a failure: a developer
 * pointing at a local superuser database should not be blocked, but should know
 * that tenant isolation is not being exercised on that connection.
 */
export async function assertRowLevelSecurityPosture(
  input: AssertRlsPostureInput,
): Promise<void> {
  const posture = await describeConnectingRole(input.pool);

  if (!posture.bypassesRowLevelSecurity) {
    return;
  }

  // Name the attribute and the role. "Fix the role" is not actionable when the
  // connection string is a managed provider's default and the operator has no
  // reason to suspect which of the two attributes is set.
  const attribute = posture.isSuperuser ? "is a superuser" : "has the BYPASSRLS attribute";
  const role = posture.roleName ? ` (${posture.roleName} ${attribute})` : "";

  const message =
    "The database role Procli connects as can bypass row-level security, so every " +
    "tenant isolation policy is inert. Connect as a role created with NOBYPASSRLS " +
    `and grant it only the privileges it needs${role}. ` +
    "`npm run db:provision-app-role` creates one; point DATABASE_URL at it and keep " +
    "migrations on PROCLI_MIGRATION_DATABASE_URL.";

  if (input.isProduction) {
    throw new RowLevelSecurityBypassError(message);
  }

  console.warn(`WARNING: ${message}`);
}

export interface CreateCollaborationStoreInput {
  readonly pool?: PgPool;
  readonly usePostgres?: boolean;
  readonly isProduction?: boolean;
}

export async function createCollaborationStore(
  input: CreateCollaborationStoreInput = {},
): Promise<CollaborationStore> {
  const usePostgres = input.usePostgres ?? shouldUsePostgresStore();

  if (!usePostgres) {
    return createInMemoryCollaborationStore();
  }

  const pool =
    input.pool ??
    (await (async () => {
      const Pool = await loadPgPoolConstructor();
      return new Pool({ connectionString: getDatabaseUrl() });
    })());

  await assertRowLevelSecurityPosture({
    pool,
    isProduction: input.isProduction ?? process.env.NODE_ENV === "production",
  });

  return createPostgresCollaborationStore({ pool });
}
