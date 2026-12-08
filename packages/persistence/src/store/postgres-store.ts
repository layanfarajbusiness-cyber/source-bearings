import type { ProcliCommand } from "@procli/shared/types/analysis";
import type { ProcliServerStore } from "./server-store";
import type {
  ProcliApiKeyRecord,
  ProcliScanEventRecord,
  ProcliUsageCounterRecord,
  ProcliUsagePeriod,
  ProcliUserRecord,
} from "../types/server-records";
const WHERE_ID_TEXT = "where id = $1";

type QueryResult<Row> = {
  rows: Row[];
};

type PgPool = {
  query<Row = Record<string, unknown>>(
    text: string,
    values?: unknown[],
  ): Promise<QueryResult<Row>>;
};

type PgPoolConstructor = new (config: {
  connectionString: string;
  ssl?: { rejectUnauthorized: boolean };
}) => PgPool;

type PgModule = {
  Pool: PgPoolConstructor;
};

export type CreatePostgresServerStoreInput = {
  connectionString: string;
  ssl?: boolean;
  pool?: PgPool;
};

function emptyCompatibilityMap<T>(): Map<string, T> {
  return new Map<string, T>();
}

async function loadPgModule(): Promise<PgModule> {
  const dynamicImport = new Function(
    "specifier",
    "return import(specifier)",
  ) as (specifier: string) => Promise<PgModule>;

  try {
    return await dynamicImport("pg");
  } catch {
    throw new Error(
      [
        "The pg package is required when PROCLI_STORE_MODE=postgres.",
        "Install it in the server deployment environment:",
        "  npm install pg",
      ].join("\n"),
    );
  }
}

function toOptionalString(value: unknown): string | undefined {
  return typeof value === "string" && value.length > 0 ? value : undefined;
}

function mapUser(row: Record<string, unknown>): ProcliUserRecord {
  return {
    id: String(row.id),
    email: String(row.email),
    name: toOptionalString(row.display_name),
    googleId: toOptionalString(row.google_id),
    status: row.status === "disabled" ? "disabled" : "active",
    createdAt: new Date(String(row.created_at)).toISOString(),
    updatedAt: new Date(String(row.updated_at)).toISOString(),
  };
}

function mapApiKey(row: Record<string, unknown>): ProcliApiKeyRecord {
  return {
    id: String(row.id),
    userId: String(row.user_id),
    keyHash: String(row.key_hash),
    keyPrefix: String(row.key_prefix),
    keyLast4: String(row.key_last4 ?? ""),
    status: row.status === "revoked" ? "revoked" : "active",
    createdAt: new Date(String(row.created_at)).toISOString(),
    lastUsedAt: row.last_used_at
      ? new Date(String(row.last_used_at)).toISOString()
      : undefined,
    revokedAt: row.revoked_at
      ? new Date(String(row.revoked_at)).toISOString()
      : undefined,
  };
}

function mapUsageCounter(
  row: Record<string, unknown>,
): ProcliUsageCounterRecord {
  return {
    id: String(row.id),
    userId: String(row.user_id),
    apiKeyId: String(row.api_key_id),
    command: String(row.command) as ProcliCommand,
    period: String(row.period_type) as ProcliUsagePeriod,
    periodKey: String(row.period_key),
    count: Number(row.count),
    createdAt: new Date(String(row.created_at)).toISOString(),
    updatedAt: new Date(String(row.updated_at)).toISOString(),
  };
}

export async function createPostgresServerStore(
  input: CreatePostgresServerStoreInput,
): Promise<ProcliServerStore> {
  const pool =
    input.pool ??
    new (await loadPgModule()).Pool({
      connectionString: input.connectionString,
      ssl: input.ssl === true ? { rejectUnauthorized: false } : undefined,
    });

  return {
    users: emptyCompatibilityMap<ProcliUserRecord>(),
    apiKeys: emptyCompatibilityMap<ProcliApiKeyRecord>(),
    usageCounters: emptyCompatibilityMap<ProcliUsageCounterRecord>(),

    async findUserByEmailOrGoogleId(userInput) {
      const normalizedEmail = userInput.email.trim().toLowerCase();

      const result = await pool.query<Record<string, unknown>>(
        [
          "select id, email, display_name, google_id, status, created_at, updated_at",
          "from procli_users",
          "where email = $1 or ($2::text is not null and google_id = $2)",
          "limit 1",
        ].join(" "),
        [normalizedEmail, userInput.googleId ?? null],
      );

      return result.rows[0] ? mapUser(result.rows[0]) : undefined;
    },

    async findUserById(userId) {
      const result = await pool.query<Record<string, unknown>>(
        [
          "select id, email, display_name, google_id, status, created_at, updated_at",
          "from procli_users",
          WHERE_ID_TEXT,
          "limit 1",
        ].join(" "),
        [userId],
      );

      return result.rows[0] ? mapUser(result.rows[0]) : undefined;
    },

    async createUser(user) {
      await pool.query(
        [
          "insert into procli_users",
          "(id, email, display_name, google_id, status, created_at, updated_at)",
          "values ($1, $2, $3, $4, $5, $6, $7)",
          "on conflict (email) do update set",
          "display_name = excluded.display_name,",
          "google_id = coalesce(procli_users.google_id, excluded.google_id),",
          "updated_at = excluded.updated_at",
        ].join(" "),
        [
          user.id,
          user.email,
          user.name ?? null,
          user.googleId ?? null,
          user.status,
          user.createdAt,
          user.updatedAt,
        ],
      );
    },

    async createApiKey(apiKey) {
      await pool.query(
        [
          "insert into procli_api_keys",
          "(id, user_id, key_hash, key_prefix, key_last4, status, created_at, last_used_at, revoked_at)",
          "values ($1, $2, $3, $4, $5, $6, $7, $8, $9)",
        ].join(" "),
        [
          apiKey.id,
          apiKey.userId,
          apiKey.keyHash,
          apiKey.keyPrefix,
          apiKey.keyLast4,
          apiKey.status,
          apiKey.createdAt,
          apiKey.lastUsedAt ?? null,
          apiKey.revokedAt ?? null,
        ],
      );
    },

      async findActiveApiKeyByUserId(userId) {
        const result = await pool.query<Record<string, unknown>>(
          [
            "select id, user_id, key_hash, key_prefix, key_last4, status, created_at, last_used_at, revoked_at",
            "from procli_api_keys",
            "where user_id = $1 and status = 'active'",
            "order by created_at asc",
            "limit 1",
          ].join(" "),
          [userId],
        );

        return result.rows[0] ? mapApiKey(result.rows[0]) : undefined;
      },

    async findActiveApiKeyByHash(keyHash) {
      const result = await pool.query<Record<string, unknown>>(
        [
          "select id, user_id, key_hash, key_prefix, key_last4, status, created_at, last_used_at, revoked_at",
          "from procli_api_keys",
          "where key_hash = $1 and status = 'active'",
          "limit 1",
        ].join(" "),
        [keyHash],
      );

      return result.rows[0] ? mapApiKey(result.rows[0]) : undefined;
    },

    async touchApiKeyLastUsedAt(input) {
      await pool.query(
        [
          "update procli_api_keys",
          "set last_used_at = $2",
          WHERE_ID_TEXT,
        ].join(" "),
        [input.apiKeyId, input.lastUsedAt],
      );
    },

    async getUsageCounter(id) {
      const result = await pool.query<Record<string, unknown>>(
        [
          "select id, user_id, api_key_id, command, period_type, period_key, count, created_at, updated_at",
          "from procli_usage_counters",
          WHERE_ID_TEXT,
          "limit 1",
        ].join(" "),
        [id],
      );

      return result.rows[0] ? mapUsageCounter(result.rows[0]) : undefined;
    },

    async saveUsageCounter(counter) {
      await pool.query(
        [
          "insert into procli_usage_counters",
          "(id, user_id, api_key_id, command, period_type, period_key, count, created_at, updated_at)",
          "values ($1, $2, $3, $4, $5, $6, $7, $8, $9)",
          "on conflict (user_id, api_key_id, command, period_type, period_key)",
          "do update set count = excluded.count, updated_at = excluded.updated_at",
        ].join(" "),
        [
          counter.id,
          counter.userId,
          counter.apiKeyId,
          counter.command,
          counter.period,
          counter.periodKey,
          counter.count,
          counter.createdAt,
          counter.updatedAt,
        ],
      );
    },

    async listUsageCounters() {
      const result = await pool.query<Record<string, unknown>>(
        [
          "select id, user_id, api_key_id, command, period_type, period_key, count, created_at, updated_at",
          "from procli_usage_counters",
          "order by updated_at desc",
        ].join(" "),
      );

      return result.rows.map(mapUsageCounter);
    },

    async recordScanEvent(scanEvent: ProcliScanEventRecord) {
      await pool.query(
        [
          "insert into procli_scan_events",
          "(id, user_id, api_key_id, command, created_at, payload_size_bytes, summary_risk, findings_count)",
          "values ($1, $2, $3, $4, $5, $6, $7, $8)",
        ].join(" "),
        [
          scanEvent.id,
          scanEvent.userId,
          scanEvent.apiKeyId,
          scanEvent.command,
          scanEvent.createdAt,
          scanEvent.payloadSizeBytes,
          scanEvent.summaryRisk ?? null,
          scanEvent.findingsCount ?? null,
        ],
      );
    },
  };
}
