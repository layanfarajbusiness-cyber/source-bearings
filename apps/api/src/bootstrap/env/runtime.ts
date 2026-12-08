import { collectPreviewProblems, readPreviewConfig, type PreviewConfig } from '../../auth/preview-access';
import { applyPasswordOverride } from '@procli/persistence/database/database-url';

export interface ApiRuntimeConfig {
  readonly nodeEnv: string;
  readonly port: number;
  readonly host: string;
  readonly databaseUrl: string;
  /**
   * Preview access, when it is configured.
   *
   * Present means the dashboard authenticates with a shared secret and Clerk is
   * not consulted at all — see `auth/preview-access.ts`. Clerk's own variables
   * become optional in that case, because requiring credentials for a provider
   * the process will never call is how a deployment ends up with placeholder
   * secrets in it.
   */
  readonly preview?: PreviewConfig;
  readonly clerkSecretKey: string;
  readonly clerkJwtKey?: string;
  readonly clerkAuthorizedParties: string[];
  /**
   * Webhook signing secrets, each optional.
   *
   * Optional because neither is needed to run. Users provision on demand at
   * sign-in — `authenticate-dashboard` fetches the Clerk user and creates the
   * record when it is missing — so the Clerk webhook keeps *later* organization
   * and membership changes in sync rather than being how anyone gets an
   * account. The GitHub webhook likewise only carries installation updates.
   *
   * Absent disables the route entirely. It never falls through to verification
   * with an empty key: an HMAC keyed on the empty string is one an attacker can
   * compute, so a "disabled" webhook that still verified would be an
   * unauthenticated endpoint that changes account state.
   */
  readonly clerkWebhookSigningSecret?: string;
  readonly githubWebhookSecret?: string;
  readonly webOrigin: string;
  readonly keyPepper: string;
  readonly dailyLimit: number;
  readonly monthlyLimit: number;
  readonly maxPayloadMb: number;
  readonly maxConnections: number;
  readonly connectionTimeoutMs: number;
  readonly statementTimeoutMs: number;
  readonly requestTimeoutMs: number;
  readonly auditMaxFileBytes: number;
  /**
   * Whether a proxy in front of this process sets `x-forwarded-for`.
   *
   * Off unless the deployment says otherwise, because a client can set the
   * header themselves — and an abuse budget keyed on a value the attacker
   * chooses is not a budget. Only turn it on where a trusted proxy overwrites
   * it.
   */
  readonly trustProxyHeaders: boolean;
  /**
   * Whether this process runs workspace runs itself instead of queueing them.
   *
   * Off by default, and the default is the right one for the documented
   * three-service deployment: a run reads a whole repository and builds a
   * workspace from it, which belongs in the worker rather than in the process
   * that has to answer requests.
   *
   * It exists because the alternative to it, in a deployment with no worker
   * attached, is a queue nothing drains — every run accepted, none ever
   * started. A deployment that has deliberately chosen not to run a worker can
   * set this and get runs that actually complete, at the cost of an API process
   * doing analysis work. The connect page names the stalled-queue case when it
   * happens, so this is a choice an operator makes knowingly rather than a
   * fallback that hides which one is in force.
   */
  readonly workspaceRunsInline: boolean;
}

function required(env: NodeJS.ProcessEnv, name: string): string {
  const value = env[name]?.trim();
  if (!value) throw new Error(`${name} is required.`);
  return value;
}

function positiveInteger(env: NodeJS.ProcessEnv, name: string, fallback?: number): number {
  const raw = env[name]?.trim();
  if (!raw && fallback !== undefined) return fallback;
  const value = Number(raw);
  if (!Number.isInteger(value) || value <= 0) throw new Error(`${name} must be a positive integer.`);
  return value;
}

function positiveNumber(env: NodeJS.ProcessEnv, name: string): number {
  const value = Number(required(env, name));
  if (!Number.isFinite(value) || value <= 0) throw new Error(`${name} must be a positive number.`);
  return value;
}

function origin(value: string, name: string, requireHttps: boolean): string {
  let parsed: URL;
  try {
    parsed = new URL(value);
  } catch {
    throw new Error(`${name} must be a valid origin.`);
  }
  if (parsed.pathname !== '/' || parsed.search || parsed.hash || parsed.username || parsed.password) {
    throw new Error(`${name} must be an origin without a path, query, credentials, or fragment.`);
  }
  if (parsed.protocol !== 'https:') {
    if (requireHttps) throw new Error(`${name} must use HTTPS in production.`);
    const local = parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1';
    if (parsed.protocol !== 'http:' || !local) {
      throw new Error(`${name} must use HTTPS outside local development.`);
    }
  }
  return parsed.origin;
}

/** Every variable that must be present and non-empty, whatever the auth mode. */
const REQUIRED_STRINGS = [
  'DATABASE_URL',
  'GITHUB_APP_SLUG',
  'GITHUB_APP_ID',
  'PROCLI_WEB_ORIGIN',
  'PROCLI_KEY_PEPPER',
] as const;

/**
 * Additionally required when Clerk is the authenticator.
 *
 * Separate from the list above because preview mode never calls Clerk, and
 * demanding a secret key for a provider that will not be contacted only teaches
 * operators to paste something plausible into the field.
 *
 * GitHub is *not* on either list conditionally — repository connection works
 * the same in both modes, so its variables stay required throughout.
 */
const CLERK_REQUIRED_STRINGS = ['CLERK_SECRET_KEY', 'CLERK_AUTHORIZED_PARTIES'] as const;

/**
 * Operational tunables, with the values `.env.example` already documents.
 *
 * These have defaults where the secrets above do not, and the distinction is
 * deliberate. A missing signing secret is a security question with no safe
 * answer, so it must be answered explicitly. A missing daily quota is an
 * operational preference with a well-known conservative answer, and requiring
 * it only stops a deployment from starting for no gain — an operator who has
 * not thought about quotas is better served by a sensible limit than by a
 * container that will not boot.
 *
 * The defaults are the conservative end: raising a limit is a deliberate act,
 * and nothing here silently permits more than the documented example did.
 */
const NUMBER_DEFAULTS: Record<string, number> = {
  PROCLI_DAILY_LIMIT: 10,
  PROCLI_MONTHLY_LIMIT: 200,
  PROCLI_MAX_PAYLOAD_MB: 2,
  PROCLI_AUDIT_MAX_FILE_BYTES: 1_048_576,
};

/**
 * Every configuration problem at once.
 *
 * The startup path used to fail on the first missing variable, which turns
 * configuring a deployment into one redeploy per variable: set one, wait for a
 * build, learn the next name, repeat. With nine required strings and four
 * required numbers that is a long afternoon, and it gives the operator no way
 * to know how much is left.
 *
 * So every check runs and the failure names all of them. Same reasoning as the
 * durability assertion: someone who has misconfigured six things should learn
 * that from one failed boot rather than from six.
 *
 * Values are never echoed — only names and the rule that was broken. A startup
 * log is not a safe place for a connection string or a signing secret.
 */
export function collectConfigProblems(env: NodeJS.ProcessEnv): string[] {
  const problems: string[] = [];
  const nodeEnv = env.NODE_ENV ?? 'development';
  const isProduction = nodeEnv === 'production';

  if (isProduction && env.PROCLI_STORE_MODE !== 'postgres') {
    problems.push('PROCLI_STORE_MODE=postgres is required in production.');
  }
  if (isProduction && env.PROCLI_SERVER_ENGINE_MODE === 'test-placeholder') {
    problems.push('PROCLI_SERVER_ENGINE_MODE=test-placeholder is forbidden in production.');
  }
  if (isProduction && env.PROCLI_QUALITY_DISABLE_RULES === '1') {
    problems.push('PROCLI_QUALITY_DISABLE_RULES=1 is forbidden in production.');
  }

  const problemsFromPreview = collectPreviewProblems(env);
  problems.push(...problemsFromPreview);
  // A half-configured preview gate is reported, not treated as "off": falling
  // back to Clerk there would demand a different set of variables than the ones
  // the operator was in the middle of setting.
  const previewIntended = env.PROCLI_PREVIEW_MODE?.trim() === '1';

  for (const name of REQUIRED_STRINGS) {
    if (!env[name]?.trim()) problems.push(`${name} is required.`);
  }
  if (!previewIntended) {
    for (const name of CLERK_REQUIRED_STRINGS) {
      if (!env[name]?.trim()) problems.push(`${name} is required.`);
    }
  }

  // Absent is fine — the default applies. Present but nonsensical is not: a
  // caller who set it meant something by it, and silently replacing their value
  // with a default would hide the mistake.
  for (const name of Object.keys(NUMBER_DEFAULTS)) {
    const raw = env[name]?.trim();
    if (raw && !(Number(raw) > 0)) problems.push(`${name} must be a positive number.`);
  }

  const pepper = env.PROCLI_KEY_PEPPER?.trim();
  if (pepper && pepper.length < 32) {
    problems.push('PROCLI_KEY_PEPPER must contain at least 32 characters.');
  }

  const appId = env.GITHUB_APP_ID?.trim();
  if (appId && !/^\d+$/.test(appId)) {
    problems.push('GITHUB_APP_ID must be the numeric GitHub App id.');
  }

  if (!env.GITHUB_APP_PRIVATE_KEY?.trim() && !env.GITHUB_APP_PRIVATE_KEY_BASE64?.trim()) {
    problems.push('GITHUB_APP_PRIVATE_KEY or GITHUB_APP_PRIVATE_KEY_BASE64 is required.');
  }

  // Origin shape is checked here too, so a malformed one is reported alongside
  // the missing ones rather than after the operator has fixed everything else.
  const parties = (env.CLERK_AUTHORIZED_PARTIES?.trim() ?? '')
    .split(',')
    .map((value) => value.trim())
    .filter(Boolean);
  for (const party of parties) {
    try {
      origin(party, 'CLERK_AUTHORIZED_PARTIES', isProduction);
    } catch (error: unknown) {
      problems.push(error instanceof Error ? error.message : 'CLERK_AUTHORIZED_PARTIES is invalid.');
    }
  }

  const webOriginRaw = env.PROCLI_WEB_ORIGIN?.trim();
  if (webOriginRaw) {
    try {
      const parsed = origin(webOriginRaw, 'PROCLI_WEB_ORIGIN', isProduction);
      if (parties.length > 0 && !parties.map((p) => safeOrigin(p)).includes(parsed)) {
        problems.push('PROCLI_WEB_ORIGIN must be present in CLERK_AUTHORIZED_PARTIES.');
      }
    } catch (error: unknown) {
      problems.push(error instanceof Error ? error.message : 'PROCLI_WEB_ORIGIN is invalid.');
    }
  }

  return problems;
}

/** Parses an origin for comparison, tolerating one that is already invalid. */
function safeOrigin(value: string): string {
  try {
    return new URL(value).origin;
  } catch {
    return value;
  }
}

export function readApiRuntimeConfig(env: NodeJS.ProcessEnv = process.env): ApiRuntimeConfig {
  const nodeEnv = env.NODE_ENV ?? 'development';

  // Everything wrong, in one message, before any single-value check can throw.
  const problems = collectConfigProblems(env);
  if (problems.length > 0) {
    throw new Error(
      `Configuration is incomplete. ${problems.length} problem(s):\n` +
        problems.map((problem) => `  - ${problem}`).join('\n'),
    );
  }

  const { preview } = readPreviewConfig(env);

  const parties = preview
    ? []
    : required(env, 'CLERK_AUTHORIZED_PARTIES')
        .split(',')
        .map((value) => origin(value.trim(), 'CLERK_AUTHORIZED_PARTIES', nodeEnv === 'production'))
        .filter(Boolean);
  if (!preview && parties.length === 0) {
    throw new Error('CLERK_AUTHORIZED_PARTIES must contain at least one origin.');
  }
  const webOrigin = origin(required(env, 'PROCLI_WEB_ORIGIN'), 'PROCLI_WEB_ORIGIN', nodeEnv === 'production');
  if (!preview && !parties.includes(webOrigin)) {
    throw new Error('PROCLI_WEB_ORIGIN must be present in CLERK_AUTHORIZED_PARTIES.');
  }

  const keyPepper = required(env, 'PROCLI_KEY_PEPPER');
  if (keyPepper.length < 32) throw new Error('PROCLI_KEY_PEPPER must contain at least 32 characters.');
  required(env, 'GITHUB_APP_SLUG');
  if (!/^\d+$/.test(required(env, 'GITHUB_APP_ID'))) throw new Error('GITHUB_APP_ID must be the numeric GitHub App id.');
  if (!env.GITHUB_APP_PRIVATE_KEY?.trim() && !env.GITHUB_APP_PRIVATE_KEY_BASE64?.trim()) {
    throw new Error('GITHUB_APP_PRIVATE_KEY or GITHUB_APP_PRIVATE_KEY_BASE64 is required.');
  }

  return {
    nodeEnv,
    port: positiveInteger(env, 'PORT', positiveInteger(env, 'PROCLI_SERVER_PORT', 3001)),
    host: env.HOST?.trim() || '0.0.0.0',
    // PROCLI_DATABASE_PASSWORD, when set, replaces the password inside the
    // URL. A password buried mid-string cannot be compared by eye against the
    // one the schema task provisioned, and every way of getting it wrong
    // produces the same authentication failure.
    databaseUrl: applyPasswordOverride(required(env, 'DATABASE_URL'), env.PROCLI_DATABASE_PASSWORD),
    ...(preview ? { preview } : {}),
    // Empty only when preview mode is on, where nothing reads it: the Clerk
    // branch of `authenticateDashboardRequest` is unreachable in that mode.
    clerkSecretKey: preview ? '' : required(env, 'CLERK_SECRET_KEY'),
    ...(env.CLERK_JWT_KEY?.trim() ? { clerkJwtKey: env.CLERK_JWT_KEY.trim() } : {}),
    clerkAuthorizedParties: parties,
    ...(env.CLERK_WEBHOOK_SIGNING_SECRET?.trim()
      ? { clerkWebhookSigningSecret: env.CLERK_WEBHOOK_SIGNING_SECRET.trim() }
      : {}),
    ...(env.GITHUB_WEBHOOK_SECRET?.trim()
      ? { githubWebhookSecret: env.GITHUB_WEBHOOK_SECRET.trim() }
      : {}),
    webOrigin,
    keyPepper,
    dailyLimit: positiveInteger(env, 'PROCLI_DAILY_LIMIT', NUMBER_DEFAULTS.PROCLI_DAILY_LIMIT),
    monthlyLimit: positiveInteger(env, 'PROCLI_MONTHLY_LIMIT', NUMBER_DEFAULTS.PROCLI_MONTHLY_LIMIT),
    maxPayloadMb: Number(env.PROCLI_MAX_PAYLOAD_MB?.trim() || NUMBER_DEFAULTS.PROCLI_MAX_PAYLOAD_MB),
    maxConnections: positiveInteger(env, 'PROCLI_DB_MAX_CONNECTIONS', 10),
    connectionTimeoutMs: positiveInteger(env, 'PROCLI_DB_CONNECTION_TIMEOUT_MS', 5000),
    statementTimeoutMs: positiveInteger(env, 'PROCLI_DB_STATEMENT_TIMEOUT_MS', 30000),
    requestTimeoutMs: positiveInteger(env, 'PROCLI_REQUEST_TIMEOUT_MS', 30000),
    auditMaxFileBytes: positiveInteger(env, 'PROCLI_AUDIT_MAX_FILE_BYTES', NUMBER_DEFAULTS.PROCLI_AUDIT_MAX_FILE_BYTES),
    trustProxyHeaders: env.PROCLI_TRUST_PROXY_HEADERS?.trim() === '1',
    workspaceRunsInline: env.PROCLI_WORKSPACE_RUNS_INLINE?.trim() === '1',
  };
}
