const TIMESTAMPTZ_TEXT = "timestamptz";
const CREATED_AT_TEXT = "created_at";
const PROCLI_USERS_ID = "procli_users(id)";
export type ProcliDatabaseTableName =
  | "procli_users"
  | "procli_api_keys"
  | "procli_usage_counters"
  | "procli_scan_events";

export type ProcliDatabaseColumn = {
  name: string;
  type: string;
  nullable: boolean;
  primaryKey?: boolean;
  unique?: boolean;
  indexed?: boolean;
  references?: string;
};

export type ProcliDatabaseTable = {
  name: ProcliDatabaseTableName;
  purpose: string;
  columns: ProcliDatabaseColumn[];
};

export const PROCLI_DATABASE_SCHEMA: ProcliDatabaseTable[] = [
  {
    name: "procli_users",
    purpose: "Stores beta users created from website login.",
    columns: [
      {
        name: "id",
        type: "text",
        nullable: false,
        primaryKey: true,
      },
      {
        name: "email",
        type: "text",
        nullable: false,
        unique: true,
      },
      {
        name: "display_name",
        type: "text",
        nullable: true,
      },
      { name: "clerk_user_id", type: "text", nullable: true, unique: true },
      { name: "lifecycle_state", type: "text", nullable: false, indexed: true },
      { name: "primary_email_verified_at", type: TIMESTAMPTZ_TEXT, nullable: true },
      { name: "deleted_at", type: TIMESTAMPTZ_TEXT, nullable: true },
      {
        name: "status",
        type: "text",
        nullable: false,
        indexed: true,
      },
      {
        name: CREATED_AT_TEXT,
        type: TIMESTAMPTZ_TEXT,
        nullable: false,
      },
      {
        name: "updated_at",
        type: TIMESTAMPTZ_TEXT,
        nullable: false,
      },
    ],
  },
  {
    name: "procli_api_keys",
    purpose:
      "Stores hashed API keys only. Plaintext API keys are returned once and never stored.",
    columns: [
      {
        name: "id",
        type: "text",
        nullable: false,
        primaryKey: true,
      },
      {
        name: "user_id",
        type: "text",
        nullable: false,
        indexed: true,
        references: PROCLI_USERS_ID,
      },
      { name: "tenant_id", type: "text", nullable: false, indexed: true, references: "procli_tenants(id)" },
      { name: "created_by_user_id", type: "text", nullable: false, references: PROCLI_USERS_ID },
      { name: "name", type: "text", nullable: false },
      {
        name: "key_hash",
        type: "text",
        nullable: false,
        unique: true,
      },
      {
        name: "key_prefix",
        type: "text",
        nullable: false,
      },
      { name: "key_last4", type: "text", nullable: false },
      { name: "rotated_from_id", type: "text", nullable: true, references: "procli_api_keys(id)" },
      {
        name: "status",
        type: "text",
        nullable: false,
        indexed: true,
      },
      {
        name: CREATED_AT_TEXT,
        type: TIMESTAMPTZ_TEXT,
        nullable: false,
      },
      {
        name: "last_used_at",
        type: TIMESTAMPTZ_TEXT,
        nullable: true,
      },
      { name: "revoked_at", type: TIMESTAMPTZ_TEXT, nullable: true },
      { name: "expires_at", type: TIMESTAMPTZ_TEXT, nullable: true },
    ],
  },
  {
    name: "procli_usage_counters",
    purpose:
      "Stores daily and monthly usage counters for beta limits without storing scan payloads.",
    columns: [
      {
        name: "id",
        type: "text",
        nullable: false,
        primaryKey: true,
      },
      {
        name: "user_id",
        type: "text",
        nullable: false,
        indexed: true,
        references: PROCLI_USERS_ID,
      },
      { name: "tenant_id", type: "text", nullable: false, indexed: true, references: "procli_tenants(id)" },
      {
        name: "api_key_id",
        type: "text",
        nullable: false,
        indexed: true,
        references: "procli_api_keys(id)",
      },
      {
        name: "command",
        type: "text",
        nullable: false,
        indexed: true,
      },
      {
        name: "period_type",
        type: "text",
        nullable: false,
        indexed: true,
      },
      {
        name: "period_key",
        type: "text",
        nullable: false,
        indexed: true,
      },
      {
        name: "count",
        type: "integer",
        nullable: false,
      },
      {
        name: CREATED_AT_TEXT,
        type: TIMESTAMPTZ_TEXT,
        nullable: false,
      },
      {
        name: "updated_at",
        type: TIMESTAMPTZ_TEXT,
        nullable: false,
      },
    ],
  },
  {
    name: "procli_scan_events",
    purpose:
      "Stores minimal scan metadata only. It must not store source code, raw payloads, or full scan results.",
    columns: [
      {
        name: "id",
        type: "text",
        nullable: false,
        primaryKey: true,
      },
      {
        name: "user_id",
        type: "text",
        nullable: false,
        indexed: true,
        references: PROCLI_USERS_ID,
      },
      { name: "tenant_id", type: "text", nullable: false, indexed: true, references: "procli_tenants(id)" },
      {
        name: "api_key_id",
        type: "text",
        nullable: false,
        indexed: true,
        references: "procli_api_keys(id)",
      },
      {
        name: "command",
        type: "text",
        nullable: false,
        indexed: true,
      },
      {
        name: CREATED_AT_TEXT,
        type: TIMESTAMPTZ_TEXT,
        nullable: false,
        indexed: true,
      },
      {
        name: "payload_size_bytes",
        type: "integer",
        nullable: false,
      },
      {
        name: "summary_risk",
        type: "text",
        nullable: true,
      },
      {
        name: "findings_count",
        type: "integer",
        nullable: true,
      },
    ],
  },
];

export function getProcliDatabaseTable(
  tableName: ProcliDatabaseTableName,
): ProcliDatabaseTable {
  const table = PROCLI_DATABASE_SCHEMA.find((entry) => entry.name === tableName);

  if (!table) {
    throw new Error(`Unknown Procli database table: ${tableName}`);
  }

  return table;
}
