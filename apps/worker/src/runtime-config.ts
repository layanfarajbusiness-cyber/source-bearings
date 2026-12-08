import { applyPasswordOverride } from "@procli/persistence/database/database-url";
import { hostname } from 'node:os';

export interface WorkerRuntimeConfig {
  readonly databaseUrl: string;
  readonly workerId: string;
  readonly pollIntervalMs: number;
  readonly leaseSeconds: number;
  readonly globalConcurrency: number;
  readonly perTenantConcurrency: number;
  readonly maxConnections: number;
}

function required(env: NodeJS.ProcessEnv, name: string): string {
  const value = env[name]?.trim();
  if (!value) throw new Error(`${name} is required.`);
  return value;
}

function integer(env: NodeJS.ProcessEnv, name: string, fallback: number): number {
  const value = Number(env[name] ?? fallback);
  if (!Number.isInteger(value) || value <= 0) throw new Error(`${name} must be a positive integer.`);
  return value;
}

/**
 * Every configuration problem at once.
 *
 * Same reasoning as the API's: failing on the first missing variable turns
 * configuring a deployment into one redeploy per variable, and gives the
 * operator no way to see how much is left.
 *
 * Names and rules only. A startup log is not a safe place for a connection
 * string or a provider key.
 */
export function collectWorkerConfigProblems(env: NodeJS.ProcessEnv): string[] {
  const problems: string[] = [];
  const isProduction = env.NODE_ENV === 'production';

  if (isProduction && env.PROCLI_STORE_MODE !== 'postgres') {
    problems.push('PROCLI_STORE_MODE=postgres is required in production.');
  }
  if (env.PROCLI_WORKER_TENANTS?.trim()) {
    problems.push('PROCLI_WORKER_TENANTS is obsolete; tenants are discovered from PostgreSQL.');
  }

  for (const name of ['DATABASE_URL', 'GITHUB_APP_SLUG', 'GITHUB_APP_ID']) {
    if (!env[name]?.trim()) problems.push(`${name} is required.`);
  }

  const appId = env.GITHUB_APP_ID?.trim();
  if (appId && !/^\d+$/.test(appId)) problems.push('GITHUB_APP_ID must be numeric.');

  if (!env.GITHUB_APP_PRIVATE_KEY?.trim() && !env.GITHUB_APP_PRIVATE_KEY_BASE64?.trim()) {
    problems.push('GITHUB_APP_PRIVATE_KEY or GITHUB_APP_PRIVATE_KEY_BASE64 is required.');
  }

  return problems;
}

export function readWorkerRuntimeConfig(env: NodeJS.ProcessEnv = process.env): WorkerRuntimeConfig {
  const problems = collectWorkerConfigProblems(env);
  if (problems.length > 0) {
    throw new Error(
      `Configuration is incomplete. ${problems.length} problem(s):\n` +
        problems.map((problem) => `  - ${problem}`).join('\n'),
    );
  }

  return {
    // PROCLI_DATABASE_PASSWORD, when set, replaces the password inside the
    // URL. A password buried mid-string cannot be compared by eye against the
    // one the schema task provisioned, and every way of getting it wrong
    // produces the same authentication failure.
    databaseUrl: applyPasswordOverride(required(env, 'DATABASE_URL'), env.PROCLI_DATABASE_PASSWORD),
    workerId: env.PROCLI_WORKER_ID?.trim() || `${hostname()}-${process.pid}`,
    pollIntervalMs: integer(env, 'PROCLI_WORKER_POLL_INTERVAL_MS', 2000),
    leaseSeconds: integer(env, 'PROCLI_WORKER_LEASE_SECONDS', 300),
    globalConcurrency: integer(env, 'PROCLI_WORKER_GLOBAL_CONCURRENCY', 4),
    perTenantConcurrency: integer(env, 'PROCLI_WORKER_TENANT_CONCURRENCY', 1),
    maxConnections: integer(env, 'PROCLI_DB_MAX_CONNECTIONS', 8),
  };
}
