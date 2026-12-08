/**
 * Postgres-backed collaboration store.
 *
 * Every tenant-scoped statement runs on a checked-out client inside one
 * transaction with the tenant bound, because the binding is transaction-local.
 * Nothing here calls `pool.query` directly — a test asserts that, since the
 * failure mode is silent rather than loud.
 *
 * Row-level security is the backstop, not the mechanism. Each query also
 * carries its own tenant predicate, so a misconfigured connecting role (one
 * with BYPASSRLS, say) does not turn the store into an open door.
 */
import {
  EMPTY_ANALYSIS_COVERAGE,
  type AnalysisCoverage,
  type CollaborationUser,
  type Organization,
  type Project,
  type ProjectMembership,
  type ProviderInstallation,
  type RepositoryRef,
  type RepositorySnapshot,
  type Tenant,
  type TenantMembership,
  type WorkspaceRole,
} from "@procli/domain/collaboration";
import { withTenantTransaction, type PgClient, type PgPool } from "../database/pg-pool";
import {
  createPostgresPageModelStore,
  createPostgresPageReconstructionStore,
} from "../builder-only/page-model-store";
import { createPostgresDataFlowStore } from "../builder-only/data-flow-store";
import {
  createPostgresGapAnalysisStore,
  createPostgresGapAnnotationStore,
} from "../builder-only/gap-store";
import { createPostgresSystemModelStore } from "../system/system-model-store";
import { createPostgresSystemReadStore } from "../system/system-read-store";
import { markDurable } from "../durability";
import type {
  CollaborationStore,
  CollaborationUnitOfWork,
  UnitOfWorkContext,
} from "./collaboration-store";

interface UserRow {
  id: string;
  email: string;
  display_name: string;
  status: string;
  procli_user_id: string | null;
}

function toUser(row: UserRow): CollaborationUser {
  return {
    id: row.id,
    email: row.email,
    displayName: row.display_name,
    status: row.status as CollaborationUser["status"],
    procliUserId: row.procli_user_id,
  };
}

function toCoverage(value: unknown): AnalysisCoverage {
  if (!value || typeof value !== "object") {
    return EMPTY_ANALYSIS_COVERAGE;
  }
  return { ...EMPTY_ANALYSIS_COVERAGE, ...(value as Partial<AnalysisCoverage>) };
}

/** Builds the repository handles bound to one open transaction. */
function unitOfWorkFor(client: PgClient, context: UnitOfWorkContext): CollaborationUnitOfWork {
  const { tenantId } = context;

  return {
    context,

    tenants: {
      async create(tenant: Tenant) {
        await client.query(
          "insert into procli_tenants (id, name, slug, status) values ($1, $2, $3, $4)",
          [tenant.id, tenant.name, tenant.slug, tenant.status],
        );
      },
      async find(id) {
        const result = await client.query<{ id: string; name: string; slug: string; status: string }>(
          "select id, name, slug, status from procli_tenants where id = $1",
          [id],
        );
        const row = result.rows[0];
        return row ? { ...row, status: row.status as Tenant["status"] } : null;
      },
    },

    organizations: {
      async create(organization: Organization) {
        await client.query(
          `insert into procli_organizations (id, tenant_id, name, organization_type, is_external)
           values ($1, $2, $3, $4, $5)`,
          [
            organization.id,
            organization.tenantId,
            organization.name,
            organization.organizationType,
            organization.isExternal,
          ],
        );
      },
      async find(id) {
        const result = await client.query<{
          id: string;
          tenant_id: string | null;
          name: string;
          organization_type: string;
          is_external: boolean;
        }>(
          "select id, tenant_id, name, organization_type, is_external from procli_organizations where id = $1",
          [id],
        );

        const row = result.rows[0];
        return row
          ? {
              id: row.id,
              tenantId: row.tenant_id,
              name: row.name,
              organizationType: row.organization_type as Organization["organizationType"],
              isExternal: row.is_external,
            }
          : null;
      },
      async listForTenant() {
        const result = await client.query<{
          id: string;
          tenant_id: string | null;
          name: string;
          organization_type: string;
          is_external: boolean;
        }>(
          `select id, tenant_id, name, organization_type, is_external
             from procli_organizations
            where tenant_id = $1
            order by name`,
          [tenantId],
        );

        return result.rows.map((row) => ({
          id: row.id,
          tenantId: row.tenant_id,
          name: row.name,
          organizationType: row.organization_type as Organization["organizationType"],
          isExternal: row.is_external,
        }));
      },
    },

    users: {
      async create(user) {
        await client.query(
          `insert into procli_collaboration_users (id, email, display_name, status, procli_user_id)
           values ($1, $2, $3, $4, $5)`,
          [user.id, user.email, user.displayName, user.status, user.procliUserId],
        );
      },
      async find(id) {
        const result = await client.query<UserRow>(
          `select id, email, display_name, status, procli_user_id
             from procli_collaboration_users where id = $1`,
          [id],
        );
        const row = result.rows[0];
        return row ? toUser(row) : null;
      },
      async findByEmail(email) {
        const result = await client.query<UserRow>(
          `select id, email, display_name, status, procli_user_id
             from procli_collaboration_users where lower(email) = lower($1)`,
          [email],
        );
        const row = result.rows[0];
        return row ? toUser(row) : null;
      },
    },

    memberships: {
      async addTenantMembership(membership: TenantMembership) {
        await client.query(
          `insert into procli_tenant_memberships (tenant_id, user_id, role, status)
           values ($1, $2, $3, $4)`,
          [membership.tenantId, membership.userId, membership.role, membership.status],
        );
      },

      async findTenantMembership(userId) {
        const result = await client.query<{
          tenant_id: string;
          user_id: string;
          role: string;
          status: string;
        }>(
          `select tenant_id, user_id, role, status from procli_tenant_memberships
            where tenant_id = $1 and user_id = $2`,
          [tenantId, userId],
        );
        const row = result.rows[0];
        return row
          ? {
              tenantId: row.tenant_id,
              userId: row.user_id,
              role: row.role as WorkspaceRole,
              status: row.status as TenantMembership["status"],
            }
          : null;
      },

      async addProjectMembership(membership) {
        await client.query(
          `insert into procli_project_memberships
             (project_id, user_id, tenant_id, organization_id, role, status,
              is_project_owner, invited_by, joined_at)
           values ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
          [
            membership.projectId,
            membership.userId,
            membership.tenantId,
            membership.organizationId,
            membership.role,
            membership.status,
            membership.isProjectOwner,
            membership.invitedBy,
            membership.joinedAt,
          ],
        );
      },

      async findProjectMembership(projectId, userId) {
        const result = await client.query<Record<string, unknown>>(
          `select * from procli_project_memberships
            where tenant_id = $1 and project_id = $2 and user_id = $3`,
          [tenantId, projectId, userId],
        );
        const row = result.rows[0];
        return row ? toProjectMembership(row) : null;
      },

      async listProjectMemberships(projectId) {
        const result = await client.query<Record<string, unknown>>(
          `select * from procli_project_memberships
            where tenant_id = $1 and project_id = $2 order by user_id`,
          [tenantId, projectId],
        );
        return result.rows.map(toProjectMembership);
      },

      async listProjectsForUser(userId) {
        const result = await client.query<{ project_id: string }>(
          `select project_id from procli_project_memberships
            where tenant_id = $1 and user_id = $2 and status = 'active'
            order by project_id`,
          [tenantId, userId],
        );
        return result.rows.map((row) => row.project_id);
      },
    },

    projects: {
      async create(project: Project) {
        await client.query(
          `insert into procli_projects
             (id, tenant_id, builder_organization_id, name,
              description, status, created_by, created_at)
           values ($1, $2, $3, $4, $5, $6, $7, $8)`,
          [
            project.id,
            project.tenantId,
            project.builderOrganizationId,
            project.name,
            project.description,
            project.status,
            project.createdBy,
            project.createdAt,
          ],
        );
      },

      async find(id) {
        const result = await client.query<Record<string, unknown>>(
          "select * from procli_projects where tenant_id = $1 and id = $2",
          [tenantId, id],
        );
        const row = result.rows[0];
        return row ? toProject(row) : null;
      },

      async list() {
        const result = await client.query<Record<string, unknown>>(
          "select * from procli_projects where tenant_id = $1 order by created_at desc",
          [tenantId],
        );
        return result.rows.map(toProject);
      },

      async updateStatus(projectId, status, expectedVersion) {
        // The version predicate is the optimistic-concurrency check: a stale
        // write updates no rows rather than silently winning.
        const result = await client.query(
          `update procli_projects
              set status = $1, version = version + 1, updated_at = now()
            where tenant_id = $2 and id = $3 and version = $4`,
          [status, tenantId, projectId, expectedVersion],
        );
        return (result.rowCount ?? 0) > 0;
      },
    },

    providerInstallations: {
      async link(installation: ProviderInstallation) {
        // `on conflict (tenant_id, provider, installation_id)` refreshes this
        // tenant's own grant. A row held by *another* tenant does not match that
        // key, so it falls through to the tenant-blind unique index and raises
        // 23505 — which is the answer, not a fault: one installation, one owner.
        try {
          await client.query(
            `insert into procli_provider_installations
               (tenant_id, provider, installation_id, account_login, account_type,
                repository_selection, linked_by, linked_at)
             values ($1, $2, $3, $4, $5, $6, $7, $8)
             on conflict (tenant_id, provider, installation_id) do update set
               account_login = excluded.account_login,
               account_type = excluded.account_type,
               repository_selection = excluded.repository_selection`,
            [
              installation.tenantId,
              installation.provider,
              installation.installationId,
              installation.accountLogin,
              installation.accountType,
              installation.repositorySelection,
              installation.linkedBy,
              installation.linkedAt,
            ],
          );
          return true;
        } catch (error) {
          if ((error as { code?: string }).code === "23505") return false;
          throw error;
        }
      },

      async listForTenant(provider) {
        const result = await client.query<Record<string, unknown>>(
          `select * from procli_provider_installations
            where tenant_id = $1 and provider = $2
            order by linked_at desc`,
          [tenantId, provider],
        );
        return result.rows.map(toProviderInstallation);
      },

      async find(provider, installationId) {
        const result = await client.query<Record<string, unknown>>(
          `select * from procli_provider_installations
            where tenant_id = $1 and provider = $2 and installation_id = $3`,
          [tenantId, provider, installationId],
        );
        const row = result.rows[0];
        return row ? toProviderInstallation(row) : null;
      },

      async markRead(provider, installationId, readAt) {
        await client.query(
          `update procli_provider_installations set last_read_at = $4
            where tenant_id = $1 and provider = $2 and installation_id = $3`,
          [tenantId, provider, installationId, readAt],
        );
      },

      async unlink(provider, installationId) {
        await client.query(
          `delete from procli_provider_installations
            where tenant_id = $1 and provider = $2 and installation_id = $3`,
          [tenantId, provider, installationId],
        );
      },
    },

    repositories: {
      async create(repository) {
        await client.query(
          `insert into procli_repositories
             (id, tenant_id, project_id, provider, provider_repository_id, owner_name,
              repository_name, default_branch, visibility, connection_status,
              credential_reference, connected_by, connected_at)
           values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)`,
          [
            repository.id,
            repository.tenantId,
            repository.projectId,
            repository.provider,
            repository.providerRepositoryId,
            repository.ownerName,
            repository.repositoryName,
            repository.defaultBranch,
            repository.visibility,
            repository.connectionStatus,
            repository.credentialReference,
            repository.connectedBy,
            repository.connectedAt,
          ],
        );
      },

      async find(id) {
        const result = await client.query<Record<string, unknown>>(
          "select * from procli_repositories where tenant_id = $1 and id = $2",
          [tenantId, id],
        );
        const row = result.rows[0];
        return row ? toRepository(row) : null;
      },

      async listForProject(projectId) {
        const result = await client.query<Record<string, unknown>>(
          "select * from procli_repositories where tenant_id = $1 and project_id = $2 order by connected_at",
          [tenantId, projectId],
        );
        return result.rows.map(toRepository);
      },

      async listForTenant() {
        const result = await client.query<Record<string, unknown>>(
          "select * from procli_repositories where tenant_id = $1 order by connected_at desc",
          [tenantId],
        );
        return result.rows.map(toRepository);
      },

      async findByProviderRepository(provider, providerRepositoryId) {
        const result = await client.query<Record<string, unknown>>(
          `select * from procli_repositories
            where tenant_id = $1 and provider = $2 and provider_repository_id = $3
            order by connected_at desc limit 1`,
          [tenantId, provider, providerRepositoryId],
        );
        const row = result.rows[0];
        return row ? toRepository(row) : null;
      },

      async setConnectionStatus({ repositoryId, status, occurredAt }) {
        await client.query(
          `update procli_repositories
              set connection_status = $3,
                  disconnected_at = case when $3 = 'disconnected' then $4::timestamptz else null end
            where tenant_id = $1 and id = $2`,
          [tenantId, repositoryId, status, occurredAt],
        );
      },
    },

    snapshots: {
      async create(snapshot: RepositorySnapshot) {
        await client.query(
          `insert into procli_repository_snapshots
             (id, tenant_id, project_id, repository_id, branch_name, commit_sha,
              tree_sha, captured_at, manifest_scan_id, analysis_coverage_json)
           values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10::jsonb)`,
          [
            snapshot.id,
            snapshot.tenantId,
            snapshot.projectId,
            snapshot.repositoryId,
            snapshot.branchName,
            snapshot.commitSha,
            snapshot.treeSha,
            snapshot.capturedAt,
            snapshot.manifestScanId,
            JSON.stringify(snapshot.analysisCoverage),
          ],
        );
      },

      async find(id) {
        const result = await client.query<Record<string, unknown>>(
          "select * from procli_repository_snapshots where tenant_id = $1 and id = $2",
          [tenantId, id],
        );
        const row = result.rows[0];
        return row ? toSnapshot(row) : null;
      },

      async listForProject(projectId) {
        const result = await client.query<Record<string, unknown>>(
          `select * from procli_repository_snapshots
            where tenant_id = $1 and project_id = $2 order by captured_at desc`,
          [tenantId, projectId],
        );
        return result.rows.map(toSnapshot);
      },

      async latestForProject(projectId) {
        const result = await client.query<Record<string, unknown>>(
          `select * from procli_repository_snapshots
            where tenant_id = $1 and project_id = $2
            order by captured_at desc limit 1`,
          [tenantId, projectId],
        );
        const row = result.rows[0];
        return row ? toSnapshot(row) : null;
      },

      async latestForRepository(repositoryId) {
        const result = await client.query<Record<string, unknown>>(
          `select * from procli_repository_snapshots
            where tenant_id = $1 and repository_id = $2
            order by captured_at desc limit 1`,
          [tenantId, repositoryId],
        );
        const row = result.rows[0];
        return row ? toSnapshot(row) : null;
      },

      async linkAnalysis({ snapshotId, manifestScanId, analysisCoverage }) {
        await client.query(
          `update procli_repository_snapshots
              set manifest_scan_id = $3, analysis_coverage_json = $4::jsonb
            where tenant_id = $1 and id = $2`,
          [tenantId, snapshotId, manifestScanId, JSON.stringify(analysisCoverage)],
        );
      },
    },

    // Built on the same checked-out client, so the model's isolation policy
    // sees the tenant this transaction already set.
    systemModel: createPostgresSystemModelStore(client, tenantId),
    pageModels: createPostgresPageModelStore(client, tenantId),
    pageReconstructions: createPostgresPageReconstructionStore(client, tenantId),
    dataFlows: createPostgresDataFlowStore(client, tenantId),
    gapAnalyses: createPostgresGapAnalysisStore(client, tenantId),
    gapAnnotations: createPostgresGapAnnotationStore(client, tenantId),

    // Same client, same reason.
    system: { readModels: createPostgresSystemReadStore(client, tenantId) },
  };
}

function toProjectMembership(row: Record<string, unknown>): ProjectMembership {
  return {
    projectId: row.project_id as string,
    userId: row.user_id as string,
    organizationId: row.organization_id as string,
    role: row.role as WorkspaceRole,
    status: row.status as ProjectMembership["status"],
    isProjectOwner: row.is_project_owner as boolean,
    invitedBy: (row.invited_by as string | null) ?? null,
    joinedAt: row.joined_at ? new Date(row.joined_at as string).toISOString() : null,
  };
}

function toProject(row: Record<string, unknown>): Project {
  return {
    id: row.id as string,
    tenantId: row.tenant_id as string,
    builderOrganizationId: row.builder_organization_id as string,
    name: row.name as string,
    description: (row.description as string | null) ?? null,
    status: row.status as Project["status"],
    createdBy: row.created_by as string,
    createdAt: new Date(row.created_at as string).toISOString(),
  };
}

function toProviderInstallation(row: Record<string, unknown>): ProviderInstallation {
  return {
    tenantId: row.tenant_id as string,
    provider: row.provider as ProviderInstallation["provider"],
    installationId: row.installation_id as string,
    accountLogin: row.account_login as string,
    accountType: row.account_type as ProviderInstallation["accountType"],
    repositorySelection:
      row.repository_selection === "all" ? "all" : "selected",
    linkedBy: row.linked_by as string,
    linkedAt: new Date(row.linked_at as string | Date).toISOString(),
    lastReadAt: row.last_read_at
      ? new Date(row.last_read_at as string | Date).toISOString()
      : null,
  };
}

function toRepository(row: Record<string, unknown>): RepositoryRef {
  return {
    id: row.id as string,
    tenantId: row.tenant_id as string,
    projectId: row.project_id as string,
    provider: row.provider as RepositoryRef["provider"],
    ownerName: (row.owner_name as string | null) ?? null,
    repositoryName: row.repository_name as string,
    defaultBranch: (row.default_branch as string | null) ?? null,
    providerRepositoryId: (row.provider_repository_id as string | null) ?? null,
    visibility: (row.visibility as RepositoryRef["visibility"] | null) ?? null,
    credentialReference: (row.credential_reference as string | null) ?? null,
    connectionStatus:
      row.connection_status === "disconnected" ? "disconnected" : "connected",
    connectedAt: new Date(row.connected_at as string | Date).toISOString(),
    disconnectedAt: row.disconnected_at
      ? new Date(row.disconnected_at as string | Date).toISOString()
      : null,
  };
}

function toSnapshot(row: Record<string, unknown>): RepositorySnapshot {
  return {
    id: row.id as string,
    tenantId: row.tenant_id as string,
    projectId: row.project_id as string,
    repositoryId: row.repository_id as string,
    branchName: row.branch_name as string,
    commitSha: row.commit_sha as string,
    treeSha: (row.tree_sha as string | null) ?? null,
    capturedAt: new Date(row.captured_at as string).toISOString(),
    manifestScanId: (row.manifest_scan_id as string | null) ?? null,
    analysisCoverage: toCoverage(row.analysis_coverage_json),
  };
}

export interface CreatePostgresCollaborationStoreInput {
  readonly pool: PgPool;
}

export function createPostgresCollaborationStore(
  input: CreatePostgresCollaborationStoreInput,
): CollaborationStore {
  const { pool } = input;

  // Marked so the API's startup assertion can tell this store apart from the
  // in-memory one at composition time. The two satisfy the same interface by
  // design, so nothing else distinguishes them.
  return markDurable({
    async withUnitOfWork(context, work) {
      return withTenantTransaction(pool, context, (client) =>
        work(unitOfWorkFor(client, context)),
      );
    },

    /**
     * The one lookup that cannot run inside a tenant transaction, because the
     * tenant is what it is trying to establish. Goes through the narrow
     * SECURITY DEFINER function rather than reading the table directly.
     */
    async findUserForAuthentication(email) {
      const result = await pool.query<UserRow>(
        "select * from procli_authenticate_collaboration_user_by_email($1)",
        [email],
      );
      const row = result.rows[0];
      return row ? toUser(row) : null;
    },

    /**
     * The second pre-tenant read, and the last. Goes through the narrow
     * SECURITY DEFINER function from migration 024, which returns ids only.
     */

    /**
     * Claims due notifications across every tenant.
     *
     * `for update skip locked` inside one transaction is what makes running two
     * workers safe: the second skips rows the first has taken rather than
     * blocking on them or, worse, taking them too and mailing twice.
     */

    /**
     * Conditions falling due, across every tenant.
     *
     * Uses the partial index from migration 024, which is deliberately not
     * tenant-leading: the reminder worker's question has no tenant in it. Rows
     * already reminded for the state they are in are excluded in SQL rather
     * than filtered afterwards, so an hourly worker does not send twenty-four
     * reminders in a day.
     */


    /**
     * Counts an action against a durable budget.
     *
     * One statement, so two concurrent requests cannot both read a count below
     * the limit and both proceed. The window is reset inside the same upsert
     * rather than by a separate expiry pass, which means a counter nobody has
     * touched for a month costs nothing and is simply reset on next use.
     */

    async close() {
      // The pool is owned by the caller, which may share it with other stores.
    },
  }, "postgres");
}
