import { createHash, randomBytes, randomUUID } from "node:crypto";
import { Pool } from "pg";

import type { ProcliCommand } from "@procli/shared/types/analysis";

import { generateApiKey } from "../keys/api-key-hash";
import { markDurable } from "../durability";
import {
  describeConnectingRole,
  withTenantTransaction,
  type PgPool,
} from "../database/pg-pool";

export interface SaasActor {
  readonly clerkUserId: string;
  readonly clerkOrganizationId: string | null;
  readonly procliUserId: string;
  readonly userId: string;
  readonly tenantId: string;
  readonly tenantName: string;
  readonly workspaceType: "personal" | "organization";
  readonly role: string;
}

export interface SaasWorkspace {
  readonly tenantId: string;
  readonly name: string;
  readonly workspaceType: "personal" | "organization";
  readonly clerkOrganizationId: string | null;
  readonly role: string;
}

export interface ApiKeySummary {
  readonly id: string;
  readonly tenantId: string;
  readonly userId: string;
  readonly name: string;
  readonly prefix: string;
  readonly last4: string;
  readonly status: "active" | "revoked";
  readonly createdAt: string;
  readonly lastUsedAt: string | null;
  readonly revokedAt: string | null;
  readonly expiresAt: string | null;
}

export interface CreatedApiKey extends ApiKeySummary {
  /** Returned by create/rotate only. It is never persisted or logged. */
  readonly plainTextKey: string;
}

export interface VerifiedSaasApiKey {
  readonly apiKeyId: string;
  readonly procliUserId: string;
  readonly userId: string;
  readonly tenantId: string;
  readonly prefix: string;
  readonly last4: string;
  readonly name: string;
}

export interface TenantJob {
  readonly id: string;
  readonly tenantId: string;
  readonly kind: string;
  readonly payload: Record<string, unknown>;
  readonly status: "queued" | "processing" | "succeeded" | "partial" | "dead" | "cancelled";
  readonly attempts: number;
  readonly maxAttempts: number;
  readonly leaseToken?: string;
  readonly result?: unknown;
  readonly createdAt?: string;
  readonly updatedAt?: string;
  /** The stage the handler last reported, while it is running. */
  readonly stage?: string;
  /**
   * The last failure recorded against this job.
   *
   * Carried on the row rather than only in the worker's logs because the only
   * place a person looks is the screen that asked for the work. A job that died
   * with `INSTALLATION_NOT_LINKED` and one that died with `BRANCH_NOT_FOUND`
   * need different actions, and "the run failed" tells the reader neither.
   */
  readonly lastErrorCode?: string;
  readonly lastErrorMessage?: string;
}

export interface SaasStoreReadiness {
  readonly ok: boolean;
  readonly migrationCurrent: boolean;
  readonly safeRuntimeRole: boolean;
  readonly roleName: string;
  readonly issues: string[];
}

export interface SaasStore {
  resolveClerkActor(clerkUserId: string, clerkOrganizationId?: string | null): Promise<SaasActor | null>;
  provisionClerkUser(input: {
    clerkUserId: string;
    email: string;
    displayName: string;
    emailVerified: boolean;
  }): Promise<{ procliUserId: string; userId: string; tenantId: string }>;
  listWorkspaces(clerkUserId: string): Promise<SaasWorkspace[]>;
  syncClerkOrganization(input: {
    clerkOrganizationId: string;
    name: string;
    slug: string;
    deleted?: boolean;
  }): Promise<string>;
  syncClerkMembership(input: {
    clerkOrganizationId: string;
    clerkUserId: string;
    role: string;
    status: "active" | "removed";
  }): Promise<void>;
  deactivateClerkUser(clerkUserId: string, deleted: boolean): Promise<void>;
  recordWebhookDelivery(input: {
    provider: "clerk" | "github";
    deliveryId: string;
    eventType: string;
    rawBody: string;
    retentionDays?: number;
  }): Promise<boolean>;
  markWebhookProcessed(provider: "clerk" | "github", deliveryId: string): Promise<void>;
  releaseWebhookDelivery(provider: "clerk" | "github", deliveryId: string): Promise<void>;
  tenantForGitHubInstallation(installationId: string): Promise<string | null>;
  updateGitHubInstallation(input: {
    tenantId: string;
    installationId: string;
    status: "active" | "suspended" | "deleted";
  }): Promise<void>;
  syncGitHubRepositories(input: {
    tenantId: string;
    installationId: string;
    action: "added" | "removed";
    repositories: Array<{ id: string; fullName: string }>;
  }): Promise<void>;
  createInstallState(actor: SaasActor, ttlSeconds?: number): Promise<string>;
  redeemInstallState(actor: SaasActor, state: string): Promise<boolean>;
  createApiKey(actor: SaasActor, name: string, pepper: string): Promise<CreatedApiKey>;
  listApiKeys(actor: SaasActor): Promise<ApiKeySummary[]>;
  revokeApiKey(actor: SaasActor, apiKeyId: string): Promise<boolean>;
  rotateApiKey(actor: SaasActor, apiKeyId: string, pepper: string): Promise<CreatedApiKey | null>;
  authenticateApiKey(keyHash: string): Promise<VerifiedSaasApiKey | null>;
  touchApiKey(input: { tenantId: string; apiKeyId: string; usedAt?: Date }): Promise<void>;
  consumeQuota(input: {
    actor: VerifiedSaasApiKey;
    command: ProcliCommand;
    dailyLimit: number;
    monthlyLimit: number;
    payloadSizeBytes: number;
  }): Promise<void>;
  consumeRateLimit(input: {
    tenantId: string;
    subjectType: "user" | "tenant" | "api_key" | "ip";
    subject: string;
    routeGroup: string;
    limit: number;
    windowSeconds: number;
  }): Promise<boolean>;
  enqueueJob(input: {
    tenantId: string;
    userId: string | null;
    kind: string;
    deduplicationKey: string;
    payload: Record<string, unknown>;
    maxAttempts?: number;
    priority?: number;
  }): Promise<TenantJob>;
  findJob(tenantId: string, jobId: string): Promise<TenantJob | null>;
  /**
   * The newest job for one deduplication key, whatever its status.
   *
   * `findJob` answers "how is this run going" only for a caller that kept the
   * run id. A page re-read in a new browser tab, or served by a different API
   * instance, has no run id and would otherwise report a repository with a
   * queued or dead job as never run. The key is the durable handle on "the run
   * for this repository", so this is the read that makes a queue visible.
   */
  latestJobForKey(tenantId: string, kind: string, deduplicationKey: string): Promise<TenantJob | null>;
  claimJob(input: {
    workerId: string;
    kinds: string[];
    leaseSeconds: number;
    globalLimit: number;
    perTenantLimit: number;
  }): Promise<TenantJob | null>;
  completeJob(job: TenantJob, result: unknown): Promise<boolean>;
  /**
   * Records a failure and decides whether the job runs again.
   *
   * `terminal` is the caller's classification, and it is the only thing that
   * can distinguish "GitHub timed out" from "this repository is not shared with
   * the app any more". Without it the second one was re-queued on an hour's
   * backoff until its attempts ran out, and for those hours the only thing
   * anyone could be told was that the run was queued.
   */
  failJob(
    job: TenantJob,
    errorCode: string,
    safeMessage: string,
    backoffSeconds: number,
    terminal?: boolean,
  ): Promise<string | null>;
  /**
   * Renews a lease and records progress.
   *
   * `renewed: false` means the lease is no longer this worker's. A worker that
   * sees it must stop touching the job — continuing would mean two workers
   * writing the same result. The cancellation flag rides back on the same call
   * so a handler learns of a cancellation at its next heartbeat.
   */
  heartbeatJob(
    job: TenantJob,
    input: {
      leaseSeconds: number;
      stage?: string;
      completed?: number;
      total?: number;
    },
  ): Promise<{ renewed: boolean; cancellationRequested: boolean }>;
  /** Cancels a queued job outright; flags a running one for its handler. */
  cancelJob(tenantId: string, jobId: string): Promise<string | null>;
  /** Terminal, like completion: a partial result is not retried. */
  partialJob(
    job: TenantJob,
    result: unknown,
    errorCode: string,
    safeMessage: string,
  ): Promise<boolean>;
  jobQueueDepth(): Promise<Array<{ kind: string; status: string; depth: number }>>;
  readiness(expectedMigration: string): Promise<SaasStoreReadiness>;
  close(): Promise<void>;
}

type Row = Record<string, unknown>;

function text(value: unknown): string {
  return String(value ?? "");
}

function iso(value: unknown): string | null {
  return value ? new Date(String(value)).toISOString() : null;
}

function sha256(value: string): string {
  return createHash("sha256").update(value, "utf8").digest("hex");
}

function mapKey(row: Row): ApiKeySummary {
  return {
    id: text(row.id),
    tenantId: text(row.tenant_id),
    userId: text(row.user_id),
    name: text(row.name),
    prefix: text(row.key_prefix),
    last4: text(row.key_last4),
    status: row.status === "revoked" ? "revoked" : "active",
    createdAt: iso(row.created_at) ?? new Date(0).toISOString(),
    lastUsedAt: iso(row.last_used_at),
    revokedAt: iso(row.revoked_at),
    expiresAt: iso(row.expires_at),
  };
}

function mapJob(row: Row): TenantJob {
  return {
    id: text(row.id),
    tenantId: text(row.tenant_id),
    kind: text(row.kind),
    payload: (row.payload_json ?? {}) as Record<string, unknown>,
    status: text(row.status) as TenantJob["status"],
    attempts: Number(row.attempts ?? 0),
    maxAttempts: Number(row.max_attempts ?? 5),
    ...(row.lease_token ? { leaseToken: text(row.lease_token) } : {}),
    ...(row.result_json === null || row.result_json === undefined ? {} : { result: row.result_json }),
    ...(row.created_at ? { createdAt: iso(row.created_at) ?? undefined } : {}),
    ...(row.updated_at ? { updatedAt: iso(row.updated_at) ?? undefined } : {}),
    ...(row.stage ? { stage: text(row.stage) } : {}),
    ...(row.last_error_code ? { lastErrorCode: text(row.last_error_code) } : {}),
    ...(row.last_error_message ? { lastErrorMessage: text(row.last_error_message) } : {}),
  };
}

export interface CreateSaasStoreInput {
  readonly connectionString?: string;
  readonly pool?: PgPool;
  readonly maxConnections?: number;
  readonly connectionTimeoutMs?: number;
  readonly idleTimeoutMs?: number;
  readonly statementTimeoutMs?: number;
}

export function createSaasStore(input: CreateSaasStoreInput = {}): SaasStore {
  const ownedPool = input.pool
    ? null
    : new Pool({
        connectionString: input.connectionString,
        max: input.maxConnections ?? 10,
        connectionTimeoutMillis: input.connectionTimeoutMs ?? 5_000,
        idleTimeoutMillis: input.idleTimeoutMs ?? 30_000,
        statement_timeout: input.statementTimeoutMs ?? 30_000,
        application_name: "procli-saas",
      });
  const pool = (input.pool ?? ownedPool) as PgPool;

  // This store is Postgres-only — there is no in-memory variant of it — so the
  // mark is unconditional. It is here so the job queue it exposes can be
  // asserted durable at startup alongside everything else.
  return markDurable({
    async resolveClerkActor(clerkUserId, clerkOrganizationId = null) {
      const result = await pool.query<Row>(
        "select * from procli_resolve_clerk_actor($1, $2)",
        [clerkUserId, clerkOrganizationId],
      );
      const row = result.rows[0];
      if (!row) return null;
      return {
        clerkUserId,
        clerkOrganizationId,
        procliUserId: text(row.procli_user_id),
        userId: text(row.collaboration_user_id),
        tenantId: text(row.tenant_id),
        tenantName: text(row.tenant_name),
        workspaceType: row.workspace_type === "organization" ? "organization" : "personal",
        role: text(row.membership_role),
      };
    },

    async provisionClerkUser(user) {
      const result = await pool.query<Row>(
        "select * from procli_provision_clerk_user($1, $2, $3, $4)",
        [user.clerkUserId, user.email.trim().toLowerCase(), user.displayName, user.emailVerified],
      );
      const row = result.rows[0];
      if (!row) throw new Error("Clerk user provisioning did not return an identity.");
      return {
        procliUserId: text(row.procli_user_id),
        userId: text(row.collaboration_user_id),
        tenantId: text(row.personal_tenant_id),
      };
    },

    async listWorkspaces(clerkUserId) {
      const result = await pool.query<Row>("select * from procli_list_clerk_workspaces($1)", [clerkUserId]);
      return result.rows.map((row) => ({
        tenantId: text(row.tenant_id),
        name: text(row.name),
        workspaceType: row.workspace_type === "organization" ? "organization" : "personal",
        clerkOrganizationId: row.clerk_organization_id ? text(row.clerk_organization_id) : null,
        role: text(row.role),
      }));
    },

    async syncClerkOrganization(org) {
      const result = await pool.query<{ procli_sync_clerk_organization: string }>(
        "select procli_sync_clerk_organization($1, $2, $3, $4)",
        [org.clerkOrganizationId, org.name, org.slug, org.deleted === true],
      );
      return result.rows[0]?.procli_sync_clerk_organization ?? "";
    },

    async syncClerkMembership(membership) {
      await pool.query("select procli_sync_clerk_membership($1, $2, $3, $4)", [
        membership.clerkOrganizationId,
        membership.clerkUserId,
        membership.role,
        membership.status,
      ]);
    },

    async deactivateClerkUser(clerkUserId, deleted) {
      await pool.query("select procli_deactivate_clerk_user($1, $2)", [clerkUserId, deleted]);
    },

    async recordWebhookDelivery(delivery) {
      const result = await pool.query(
        [
          "insert into procli_webhook_deliveries",
          "(provider, delivery_id, event_type, expires_at, payload_sha256)",
          "values ($1, $2, $3, now() + make_interval(days => $4), $5)",
          "on conflict do nothing returning delivery_id",
        ].join(" "),
        [delivery.provider, delivery.deliveryId, delivery.eventType, delivery.retentionDays ?? 30, sha256(delivery.rawBody)],
      );
      return (result.rowCount ?? result.rows.length) === 1;
    },

    async markWebhookProcessed(provider, deliveryId) {
      await pool.query(
        "update procli_webhook_deliveries set processed_at = now() where provider = $1 and delivery_id = $2",
        [provider, deliveryId],
      );
    },

    async releaseWebhookDelivery(provider, deliveryId) {
      await pool.query(
        "delete from procli_webhook_deliveries where provider = $1 and delivery_id = $2 and processed_at is null",
        [provider, deliveryId],
      );
    },

    async tenantForGitHubInstallation(installationId) {
      const result = await pool.query<{ procli_tenant_for_github_installation: string | null }>(
        "select procli_tenant_for_github_installation($1)", [installationId],
      );
      return result.rows[0]?.procli_tenant_for_github_installation ?? null;
    },

    async updateGitHubInstallation(update) {
      await withTenantTransaction(pool, { tenantId: update.tenantId, userId: null }, async (client) => {
        await client.query(
          [
            "update procli_provider_installations set status=$3, updated_at=now(),",
            "suspended_at=case when $3='suspended' then now() when $3='active' then null else suspended_at end,",
            "deleted_at=case when $3='deleted' then now() else null end",
            "where tenant_id=$1 and provider='github' and installation_id=$2",
          ].join(" "),
          [update.tenantId, update.installationId, update.status],
        );
        if (update.status === 'deleted') {
          await client.query(
            "update procli_repositories set connection_status='disconnected', disconnected_at=now() where tenant_id=$1 and credential_reference=$2",
            [update.tenantId, `github-installation:${update.installationId}`],
          );
        }
      });
    },

    async syncGitHubRepositories(sync) {
      await withTenantTransaction(pool, { tenantId: sync.tenantId, userId: null }, async (client) => {
        for (const repository of sync.repositories) {
          await client.query(
            [
              "insert into procli_provider_repositories",
              "(tenant_id,provider,installation_id,provider_repository_id,full_name,active,synchronized_at)",
              "values ($1,'github',$2,$3,$4,$5,now())",
              "on conflict (tenant_id,provider,provider_repository_id) do update set",
              "installation_id=excluded.installation_id,full_name=excluded.full_name,active=excluded.active,synchronized_at=now()",
            ].join(" "),
            [sync.tenantId, sync.installationId, repository.id, repository.fullName, sync.action === 'added'],
          );
          if (sync.action === 'removed') {
            await client.query(
              "update procli_repositories set connection_status='disconnected',disconnected_at=now() where tenant_id=$1 and provider='github' and provider_repository_id=$2",
              [sync.tenantId, repository.id],
            );
          }
        }
      });
    },

    async createInstallState(actor, ttlSeconds = 900) {
      const state = randomBytes(32).toString("base64url");
      await withTenantTransaction(pool, { tenantId: actor.tenantId, userId: actor.userId }, (client) =>
        client.query(
          "insert into procli_github_install_states (tenant_id, state_hash, user_id, expires_at) values ($1, $2, $3, now() + make_interval(secs => $4))",
          [actor.tenantId, sha256(state), actor.userId, Math.min(1800, Math.max(60, ttlSeconds))],
        ).then(() => undefined),
      );
      return state;
    },

    async redeemInstallState(actor, state) {
      return withTenantTransaction(pool, { tenantId: actor.tenantId, userId: actor.userId }, async (client) => {
        const result = await client.query(
          [
            "update procli_github_install_states set redeemed_at = now()",
            "where tenant_id = $1 and state_hash = $2 and user_id = $3",
            "and redeemed_at is null and expires_at > now() returning state_hash",
          ].join(" "),
          [actor.tenantId, sha256(state), actor.userId],
        );
        return (result.rowCount ?? result.rows.length) === 1;
      });
    },

    async createApiKey(actor, name, pepper) {
      const normalizedName = name.trim().slice(0, 80) || "CLI key";
      const generated = generateApiKey({ userId: actor.procliUserId, pepper });
      const id = `key_${randomUUID()}`;
      const createdAt = new Date().toISOString();
      await withTenantTransaction(pool, { tenantId: actor.tenantId, userId: actor.userId }, async (client) => {
        await client.query(
          [
            "insert into procli_api_keys",
            "(id, tenant_id, user_id, created_by_user_id, name, key_hash, key_prefix, key_last4, status, created_at)",
            "values ($1,$2,$3,$3,$4,$5,$6,$7,'active',$8)",
          ].join(" "),
          [id, actor.tenantId, actor.procliUserId, normalizedName, generated.keyHash,
            generated.keyPrefix, generated.keyLast4, createdAt],
        );
        await client.query(
          "insert into procli_security_audit_log (id, tenant_id, actor_user_id, action, target_type, target_id) values ($1,$2,$3,'api_key.created','api_key',$4)",
          [`audit_${randomUUID()}`, actor.tenantId, actor.procliUserId, id],
        );
      });
      return {
        id, tenantId: actor.tenantId, userId: actor.procliUserId, name: normalizedName,
        prefix: generated.keyPrefix, last4: generated.keyLast4, status: "active",
        createdAt, lastUsedAt: null, revokedAt: null, expiresAt: null,
        plainTextKey: generated.plainTextKey,
      };
    },

    async listApiKeys(actor) {
      return withTenantTransaction(pool, { tenantId: actor.tenantId, userId: actor.userId }, async (client) => {
        const result = await client.query<Row>(
          "select id, tenant_id, user_id, name, key_prefix, key_last4, status, created_at, last_used_at, revoked_at, expires_at from procli_api_keys where tenant_id = $1 and user_id = $2 order by created_at desc",
          [actor.tenantId, actor.procliUserId],
        );
        return result.rows.map(mapKey);
      });
    },

    async revokeApiKey(actor, apiKeyId) {
      return withTenantTransaction(pool, { tenantId: actor.tenantId, userId: actor.userId }, async (client) => {
        const result = await client.query(
          "update procli_api_keys set status = 'revoked', revoked_at = now() where tenant_id = $1 and id = $2 and user_id = $3 and status = 'active' returning id",
          [actor.tenantId, apiKeyId, actor.procliUserId],
        );
        if ((result.rowCount ?? result.rows.length) === 1) {
          await client.query(
            "insert into procli_security_audit_log (id, tenant_id, actor_user_id, action, target_type, target_id) values ($1,$2,$3,'api_key.revoked','api_key',$4)",
            [`audit_${randomUUID()}`, actor.tenantId, actor.procliUserId, apiKeyId],
          );
          return true;
        }
        return false;
      });
    },

    async rotateApiKey(actor, apiKeyId, pepper) {
      const generated = generateApiKey({ userId: actor.procliUserId, pepper });
      const id = `key_${randomUUID()}`;
      return withTenantTransaction(pool, { tenantId: actor.tenantId, userId: actor.userId }, async (client) => {
        const current = await client.query<Row>(
          "select name from procli_api_keys where tenant_id = $1 and id = $2 and user_id = $3 and status = 'active' for update",
          [actor.tenantId, apiKeyId, actor.procliUserId],
        );
        const row = current.rows[0];
        if (!row) return null;
        const createdAt = new Date().toISOString();
        await client.query(
          "update procli_api_keys set status = 'revoked', revoked_at = now() where tenant_id = $1 and id = $2",
          [actor.tenantId, apiKeyId],
        );
        await client.query(
          [
            "insert into procli_api_keys",
            "(id, tenant_id, user_id, created_by_user_id, name, key_hash, key_prefix, key_last4, status, created_at, rotated_from_id)",
            "values ($1,$2,$3,$3,$4,$5,$6,$7,'active',$8,$9)",
          ].join(" "),
          [id, actor.tenantId, actor.procliUserId, text(row.name), generated.keyHash,
            generated.keyPrefix, generated.keyLast4, createdAt, apiKeyId],
        );
        await client.query(
          "insert into procli_security_audit_log (id, tenant_id, actor_user_id, action, target_type, target_id, metadata_json) values ($1,$2,$3,'api_key.rotated','api_key',$4,jsonb_build_object('rotated_from',$5))",
          [`audit_${randomUUID()}`, actor.tenantId, actor.procliUserId, id, apiKeyId],
        );
        return {
          id, tenantId: actor.tenantId, userId: actor.procliUserId, name: text(row.name),
          prefix: generated.keyPrefix, last4: generated.keyLast4, status: "active" as const,
          createdAt, lastUsedAt: null, revokedAt: null, expiresAt: null,
          plainTextKey: generated.plainTextKey,
        };
      });
    },

    async authenticateApiKey(keyHash) {
      const result = await pool.query<Row>("select * from procli_authenticate_api_key($1)", [keyHash]);
      const row = result.rows[0];
      return row ? {
        apiKeyId: text(row.api_key_id), procliUserId: text(row.procli_user_id),
        userId: text(row.collaboration_user_id), tenantId: text(row.tenant_id),
        prefix: text(row.key_prefix), last4: text(row.key_last4), name: text(row.key_name),
      } : null;
    },

    async touchApiKey(usage) {
      await withTenantTransaction(pool, { tenantId: usage.tenantId, userId: null }, (client) =>
        client.query(
          "update procli_api_keys set last_used_at = $3 where tenant_id = $1 and id = $2",
          [usage.tenantId, usage.apiKeyId, (usage.usedAt ?? new Date()).toISOString()],
        ).then(() => undefined),
      );
    },

    async consumeQuota(usage) {
      await withTenantTransaction(pool, { tenantId: usage.actor.tenantId, userId: usage.actor.userId }, async (client) => {
        const now = new Date();
        const periods = [
          { type: "daily", key: now.toISOString().slice(0, 10), limit: usage.dailyLimit },
          { type: "monthly", key: now.toISOString().slice(0, 7), limit: usage.monthlyLimit },
        ];
        for (const period of periods) {
          const result = await client.query(
            [
              "insert into procli_usage_counters",
              "(id, tenant_id, user_id, api_key_id, command, period_type, period_key, count, created_at, updated_at)",
              "values ($1,$2,$3,$4,$5,$6,$7,1,now(),now())",
              "on conflict (user_id, api_key_id, command, period_type, period_key)",
              "do update set count = procli_usage_counters.count + 1, updated_at = now()",
              "where procli_usage_counters.count < $8 returning count",
            ].join(" "),
            [`usage_${randomUUID()}`, usage.actor.tenantId, usage.actor.procliUserId,
              usage.actor.apiKeyId, usage.command, period.type, period.key, period.limit],
          );
          if ((result.rowCount ?? result.rows.length) !== 1) {
            throw new Error(`${period.type} limit reached`);
          }
        }
        await client.query(
          "insert into procli_scan_events (id, tenant_id, user_id, api_key_id, command, payload_size_bytes) values ($1,$2,$3,$4,$5,$6)",
          [`scan_${randomUUID()}`, usage.actor.tenantId, usage.actor.procliUserId,
            usage.actor.apiKeyId, usage.command, usage.payloadSizeBytes],
        );
      });
    },

    async consumeRateLimit(limit) {
      const nowSeconds = Math.floor(Date.now() / 1000);
      const windowStart = new Date((nowSeconds - (nowSeconds % limit.windowSeconds)) * 1000).toISOString();
      return withTenantTransaction(pool, { tenantId: limit.tenantId, userId: null }, async (client) => {
        const result = await client.query(
          [
            "insert into procli_rate_limit_windows",
            "(tenant_id,subject_type,subject_hash,route_group,window_start,count,expires_at)",
            "values ($1,$2,$3,$4,$5,1,$5::timestamptz + make_interval(secs => $6))",
            "on conflict (tenant_id,subject_type,subject_hash,route_group,window_start)",
            "do update set count=procli_rate_limit_windows.count+1",
            "where procli_rate_limit_windows.count < $7 returning count",
          ].join(" "),
          [limit.tenantId, limit.subjectType, sha256(limit.subject), limit.routeGroup,
            windowStart, limit.windowSeconds * 2, limit.limit],
        );
        return (result.rowCount ?? result.rows.length) === 1;
      });
    },

    async enqueueJob(job) {
      return withTenantTransaction(pool, { tenantId: job.tenantId, userId: job.userId }, async (client) => {
        const id = `job_${randomUUID()}`;
        const inserted = await client.query<Row>(
          [
            "insert into procli_jobs",
            "(id,tenant_id,kind,deduplication_key,payload_json,max_attempts,priority,created_by_user_id)",
            "values ($1,$2,$3,$4,$5,$6,$7,$8)",
            "on conflict (tenant_id,kind,deduplication_key) where status in ('queued','processing')",
            "do update set updated_at = procli_jobs.updated_at",
            "returning *",
          ].join(" "),
          [id, job.tenantId, job.kind, job.deduplicationKey, JSON.stringify(job.payload),
            job.maxAttempts ?? 5, job.priority ?? 100, job.userId],
        );
        return mapJob(inserted.rows[0] ?? {});
      });
    },

    async findJob(tenantId, jobId) {
      return withTenantTransaction(pool, { tenantId, userId: null }, async (client) => {
        const result = await client.query<Row>("select * from procli_jobs where tenant_id = $1 and id = $2", [tenantId, jobId]);
        return result.rows[0] ? mapJob(result.rows[0]) : null;
      });
    },

    async latestJobForKey(tenantId, kind, deduplicationKey) {
      return withTenantTransaction(pool, { tenantId, userId: null }, async (client) => {
        const result = await client.query<Row>(
          [
            "select * from procli_jobs",
            "where tenant_id = $1 and kind = $2 and deduplication_key = $3",
            "order by created_at desc limit 1",
          ].join(" "),
          [tenantId, kind, deduplicationKey],
        );
        return result.rows[0] ? mapJob(result.rows[0]) : null;
      });
    },

    async claimJob(claim) {
      const leaseToken = randomBytes(24).toString("base64url");
      const result = await pool.query<Row>(
        "select * from procli_claim_job($1,$2,$3,$4,$5,$6)",
        [claim.workerId, leaseToken, claim.kinds, claim.leaseSeconds, claim.globalLimit, claim.perTenantLimit],
      );
      const row = result.rows[0];
      return row ? mapJob({ ...row, status: "processing" }) : null;
    },

    async completeJob(job, resultValue) {
      if (!job.leaseToken) return false;
      const result = await pool.query<{ procli_complete_job: boolean }>(
        "select procli_complete_job($1,$2,$3,$4)",
        [job.tenantId, job.id, job.leaseToken, JSON.stringify(resultValue ?? null)],
      );
      return result.rows[0]?.procli_complete_job === true;
    },

    async heartbeatJob(job, input) {
      if (!job.leaseToken) return { renewed: false, cancellationRequested: false };
      const result = await pool.query<{ renewed: boolean; cancellation_requested: boolean }>(
        "select * from procli_heartbeat_job($1,$2,$3,$4,$5,$6,$7)",
        [
          job.tenantId,
          job.id,
          job.leaseToken,
          input.leaseSeconds,
          input.stage ?? null,
          input.completed ?? null,
          input.total ?? null,
        ],
      );
      const row = result.rows[0];
      return {
        renewed: row?.renewed === true,
        cancellationRequested: row?.cancellation_requested === true,
      };
    },

    async cancelJob(tenantId, jobId) {
      const result = await pool.query<{ procli_cancel_job: string | null }>(
        "select procli_cancel_job($1,$2)",
        [tenantId, jobId],
      );
      return result.rows[0]?.procli_cancel_job ?? null;
    },

    async partialJob(job, resultValue, errorCode, safeMessage) {
      if (!job.leaseToken) return false;
      const result = await pool.query<{ procli_partial_job: boolean }>(
        "select procli_partial_job($1,$2,$3,$4,$5,$6)",
        [job.tenantId, job.id, job.leaseToken, JSON.stringify(resultValue ?? null), errorCode, safeMessage],
      );
      return result.rows[0]?.procli_partial_job === true;
    },

    async jobQueueDepth() {
      const result = await pool.query<{ kind: string; status: string; depth: string }>(
        "select * from procli_job_queue_depth()",
      );
      return result.rows.map((row) => ({
        kind: row.kind,
        status: row.status,
        depth: Number(row.depth),
      }));
    },

    async failJob(job, errorCode, safeMessage, backoffSeconds, terminal = false) {
      if (!job.leaseToken) return null;
      const result = await pool.query<{ procli_fail_job: string | null }>(
        "select procli_fail_job($1,$2,$3,$4,$5,$6,$7)",
        [job.tenantId, job.id, job.leaseToken, errorCode, safeMessage, backoffSeconds, terminal],
      );
      return result.rows[0]?.procli_fail_job ?? null;
    },

    async readiness(expectedMigration) {
      const issues: string[] = [];
      const posture = await describeConnectingRole(pool);
      // Each issue names the remedy, not just the fault. An operator reading
      // this on a startup page has no other channel to consult, and "the
      // posture is unsafe" without a next step is a dead end rather than a
      // diagnosis.
      if (posture.bypassesRowLevelSecurity) {
        issues.push(
          "runtime database role bypasses row-level security — every tenant isolation policy is inert against it. " +
            "Point DATABASE_URL at the restricted role (procli_app), not a superuser or the database owner.",
        );
      }
      const owner = await pool.query<{ owned: number }>(
        "select count(*)::int as owned from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='public' and c.relname like 'procli_%' and pg_get_userbyid(c.relowner)=current_user",
      );
      if (Number(owner.rows[0]?.owned ?? 0) > 0) {
        issues.push(
          "runtime database role owns the Procli tables — row-level security does not apply to a table's owner. " +
            "Migrate as an owner role and connect as the restricted role instead.",
        );
      }
      const migration = await pool.query<{ present: boolean }>(
        "select exists(select 1 from procli_schema_migrations where filename=$1) as present",
        [expectedMigration],
      );
      const migrationCurrent = migration.rows[0]?.present === true;
      if (!migrationCurrent) {
        // The commonest cause of a stuck deployment, and the one where the
        // fault gives least hint of the fix. Two different situations land
        // here and they read very differently to an operator: a database that
        // is empty, and one that worked yesterday and is one release behind.
        // Calling the second "no schema" sends them looking for lost data, so
        // say which it is.
        const latest = await pool.query<{ filename: string }>(
          "select filename from procli_schema_migrations order by filename desc limit 1",
        );
        const applied = latest.rows[0]?.filename;
        const state = applied
          ? `the database is behind this release — its latest applied migration is ${applied}. ` +
            "Existing data is intact; the schema only needs updating. "
          : "the database is reachable but has no schema. ";
        issues.push(
          `migration ${expectedMigration} is not applied — ${state}` +
            "Run the schema task: set PROCLI_SERVICE=migrate with PROCLI_MIGRATION_DATABASE_URL " +
            "(and PROCLI_ADMIN_DATABASE_URL, so new objects are granted to the runtime role) on one service, " +
            "deploy, read its page, then set PROCLI_SERVICE back. See docs/deployment.md.",
        );
      }
      /*
       * Whether the role can actually *use* the schema, not just find it.
       *
       * Everything above establishes that a schema is present and that the
       * connecting role is appropriately restricted. Neither answers the
       * question that produced two silent outages: can this role reach the
       * objects the code reaches?
       *
       * Privileges are granted against the schema as it stands when the
       * provisioner runs, so a migration applied afterwards leaves new objects
       * ungranted. That is invisible in the obvious place — table access is
       * usually fine, because default privileges cover tables — and shows up as
       * an internal error naming nothing, or as jobs that are claimed and then
       * never finish. Asking the catalog directly turns both into a list of
       * object names.
       *
       * `has_*_privilege(current_user, ...)` is the same question Postgres asks
       * when it refuses, so this cannot drift from the real answer.
       */
      const unreadable = await pool.query<{ name: string }>(
        "select c.relname as name from pg_class c join pg_namespace n on n.oid=c.relnamespace " +
          "where n.nspname='public' and c.relkind='r' and c.relname like 'procli_%' " +
          "and not has_table_privilege(current_user, c.oid, 'SELECT') order by 1",
      );
      if (unreadable.rowCount) {
        issues.push(
          `runtime database role cannot read ${unreadable.rowCount} table(s): ` +
            `${unreadable.rows.map((row) => row.name).join(', ')}. ` +
            "Privileges were granted before these existed. Re-run the schema task — it grants after migrating.",
        );
      }

      const uncallable = await pool.query<{ name: string }>(
        "select distinct p.proname as name from pg_proc p join pg_namespace n on n.oid=p.pronamespace " +
          "where n.nspname='public' and p.proname like 'procli_%' " +
          // Trigger functions are invoked by the table's trigger, not called by
          // the client, and Postgres does not check EXECUTE on them. Flagging
          // one would refuse a startup over a privilege nothing needs.
          "and p.prorettype <> 'trigger'::regtype " +
          "and not has_function_privilege(current_user, p.oid, 'EXECUTE') order by 1",
      );
      if (uncallable.rowCount) {
        // Called out separately because it is the one that hides. A role can
        // hold every table privilege and still not execute the functions the
        // code reaches those tables through.
        issues.push(
          `runtime database role cannot execute ${uncallable.rowCount} function(s): ` +
            `${uncallable.rows.map((row) => row.name).join(', ')}. ` +
            "Re-run the schema task with PROCLI_ADMIN_DATABASE_URL set, so the runtime role is granted against the migrated schema.",
        );
      }

      return {
        ok: issues.length === 0,
        migrationCurrent,
        safeRuntimeRole: !posture.bypassesRowLevelSecurity && Number(owner.rows[0]?.owned ?? 0) === 0,
        roleName: posture.roleName,
        issues,
      };
    },

    async close() {
      if (ownedPool) await ownedPool.end();
    },
  }, "postgres");
}
