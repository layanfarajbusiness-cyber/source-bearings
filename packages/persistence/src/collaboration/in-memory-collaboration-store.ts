/**
 * In-memory collaboration store.
 *
 * Used by tests and by local development. It enforces the same tenant isolation
 * the Postgres policies do, on purpose: if isolation lived only in SQL, every
 * test written against this store would pass while proving nothing about the
 * rule it depends on.
 *
 * Transaction semantics are honest too — `withUnitOfWork` snapshots the maps and
 * restores them if the work throws, so a test can assert that a failed command
 * left nothing behind.
 */
import {
  collaborationError,
  type CollaborationUser,
  type Organization,
  type Project,
  type ProjectMembership,
  type ProviderInstallation,
  type RepositoryRef,
  type RepositorySnapshot,
  type Tenant,
  type TenantMembership,
} from "@procli/domain/collaboration";
import type {
  CollaborationStore,
  CollaborationUnitOfWork,
  UnitOfWorkContext,
} from "./collaboration-store";
import {
  cloneSystemModelState,
  createInMemorySystemModelStore,
  emptySystemModelState,
  type InMemorySystemModelState,
} from "../system/system-model-store";
import {
  clonePageModelState,
  clonePageReconstructionState,
  createInMemoryPageModelStore,
  createInMemoryPageReconstructionStore,
  emptyPageModelState,
  emptyPageReconstructionState,
  type InMemoryPageModelState,
  type InMemoryPageReconstructionState,
} from "../builder-only/page-model-store";
import {
  cloneDataFlowState,
  createInMemoryDataFlowStore,
  emptyDataFlowState,
  type InMemoryDataFlowState,
} from "../builder-only/data-flow-store";
import {
  cloneGapState,
  createInMemoryGapAnalysisStore,
  createInMemoryGapAnnotationStore,
  emptyGapState,
  type InMemoryGapState,
} from "../builder-only/gap-store";
import { createInMemorySystemReadStore } from "../system/system-read-store";

interface TenantScopedRow {
  readonly tenantId: string;
}

interface Tables {
  tenants: Map<string, Tenant>;
  organizations: Map<string, Organization>;
  users: Map<string, CollaborationUser>;
  tenantMemberships: Map<string, TenantMembership>;
  projects: Map<string, Project>;
  projectMemberships: Map<string, ProjectMembership & TenantScopedRow>;
  providerInstallations: Map<string, ProviderInstallation>;
  repositories: Map<string, RepositoryRef & { connectedBy: string }>;
  snapshots: Map<string, RepositorySnapshot>;
  /**
   * The canonical system model, held here rather than beside the store so a
   * rolled-back unit of work discards a model build along with everything else
   * it wrote.
   */
  systemModel: InMemorySystemModelState;
  pageModels: InMemoryPageModelState;
  pageReconstructions: InMemoryPageReconstructionState;
  dataFlows: InMemoryDataFlowState;
  gaps: InMemoryGapState;
}

function emptyTables(): Tables {
  return {
    tenants: new Map(),
    organizations: new Map(),
    users: new Map(),
    tenantMemberships: new Map(),
    projects: new Map(),
    projectMemberships: new Map(),
    providerInstallations: new Map(),
    repositories: new Map(),
    snapshots: new Map(),
    systemModel: emptySystemModelState(),
    pageModels: emptyPageModelState(),
    pageReconstructions: emptyPageReconstructionState(),
    dataFlows: emptyDataFlowState(),
    gaps: emptyGapState(),
  };
}

function cloneTables(tables: Tables): Tables {
  return {
    tenants: new Map(tables.tenants),
    organizations: new Map(tables.organizations),
    users: new Map(tables.users),
    tenantMemberships: new Map(tables.tenantMemberships),
    projects: new Map(tables.projects),
    projectMemberships: new Map(tables.projectMemberships),
    providerInstallations: new Map(tables.providerInstallations),
    repositories: new Map(tables.repositories),
    snapshots: new Map(tables.snapshots),
    systemModel: cloneSystemModelState(tables.systemModel),
    pageModels: clonePageModelState(tables.pageModels),
    pageReconstructions: clonePageReconstructionState(tables.pageReconstructions),
    dataFlows: cloneDataFlowState(tables.dataFlows),
    gaps: cloneGapState(tables.gaps),
  };
}

export function createInMemoryCollaborationStore(): CollaborationStore {
  let tables = emptyTables();

  // Reads `tables` at call time rather than capturing the state object, so a
  // rollback that swaps `tables` wholesale is followed rather than written past.
  const systemModel = createInMemorySystemModelStore(() => tables.systemModel);
  const pageModels = createInMemoryPageModelStore(() => tables.pageModels);
  const pageReconstructions = createInMemoryPageReconstructionStore(() => tables.pageReconstructions);
  const dataFlows = createInMemoryDataFlowStore(() => tables.dataFlows);
  const gapAnalyses = createInMemoryGapAnalysisStore(() => tables.gaps);
  const gapAnnotations = createInMemoryGapAnnotationStore(() => tables.gaps);

  // One instance for the store's lifetime, so a projection written through one
  // unit of work is readable from the next.
  const systemReadModels = createInMemorySystemReadStore();

  function buildUnitOfWork(context: UnitOfWorkContext): CollaborationUnitOfWork {
    const { tenantId } = context;

    /** Mirrors the RLS predicate: a row of another tenant is invisible. */
    function visible<T extends TenantScopedRow>(row: T | undefined): T | null {
      return row && row.tenantId === tenantId ? row : null;
    }

    function assertOwnTenant(row: TenantScopedRow, what: string): void {
      if (row.tenantId !== tenantId) {
        // The SQL equivalent is a WITH CHECK violation.
        throw collaborationError("TENANT_MISMATCH", {
          correlationId: "in-memory-store",
          technicalMessage: `refused to write ${what} for tenant ${row.tenantId} under ${tenantId}`,
        });
      }
    }

    return {
      context,

      tenants: {
        async create(tenant) {
          if (tenant.id !== tenantId) {
            throw collaborationError("TENANT_MISMATCH", {
              correlationId: "in-memory-store",
              technicalMessage: `refused to create tenant ${tenant.id} under context ${tenantId}`,
            });
          }
          tables.tenants.set(tenant.id, tenant);
        },
        async find(id) {
          const tenant = tables.tenants.get(id);
          return tenant && tenant.id === tenantId ? tenant : null;
        },
      },

      organizations: {
        async create(organization) {
          if (organization.tenantId !== null && organization.tenantId !== tenantId) {
            throw collaborationError("TENANT_MISMATCH", {
              correlationId: "in-memory-store",
              technicalMessage: `refused to create organization for tenant ${organization.tenantId}`,
            });
          }
          tables.organizations.set(organization.id, organization);
        },
        async find(id) {
          const organization = tables.organizations.get(id);
          if (!organization) return null;
          if (organization.tenantId === tenantId) return organization;

          // An external organization is visible to a tenant that has a project
          // with it, matching the SQL policy.
          if (organization.tenantId === null) {
            const linked = [...tables.projects.values()].some(
              (project) =>
                project.tenantId === tenantId &&
                project.builderOrganizationId === id,
            );
            return linked ? organization : null;
          }

          return null;
        },
        async listForTenant() {
          return [...tables.organizations.values()].filter(
            (organization) => organization.tenantId === tenantId,
          );
        },
      },

      users: {
        async create(user) {
          // Not gated on membership: the membership that authorises reading the
          // row cannot exist until the row does.
          tables.users.set(user.id, user);
        },
        async find(id) {
          const user = tables.users.get(id);
          return user && isUserVisible(tables, tenantId, id) ? user : null;
        },
        async findByEmail(email) {
          const user = [...tables.users.values()].find(
            (candidate) => candidate.email.toLowerCase() === email.toLowerCase(),
          );
          return user && isUserVisible(tables, tenantId, user.id) ? user : null;
        },
      },

      memberships: {
        async addTenantMembership(membership) {
          assertOwnTenant(membership, "tenant membership");
          tables.tenantMemberships.set(`${membership.tenantId}::${membership.userId}`, membership);
        },
        async findTenantMembership(userId) {
          return tables.tenantMemberships.get(`${tenantId}::${userId}`) ?? null;
        },
        async addProjectMembership(membership) {
          assertOwnTenant(membership, "project membership");
          tables.projectMemberships.set(
            `${membership.projectId}::${membership.userId}`,
            membership,
          );
        },
        async findProjectMembership(projectId, userId) {
          const membership = visible(tables.projectMemberships.get(`${projectId}::${userId}`));
          if (!membership) return null;
          const { tenantId: _tenant, ...rest } = membership;
          return rest;
        },
        async listProjectMemberships(projectId) {
          return [...tables.projectMemberships.values()]
            .filter(
              (membership) =>
                membership.tenantId === tenantId && membership.projectId === projectId,
            )
            .map(({ tenantId: _tenant, ...rest }) => rest);
        },
        async listProjectsForUser(userId) {
          return [...tables.projectMemberships.values()]
            .filter(
              (membership) =>
                membership.tenantId === tenantId &&
                membership.userId === userId &&
                membership.status === "active",
            )
            .map((membership) => membership.projectId);
        },
      },

      projects: {
        async create(project) {
          assertOwnTenant(project, "project");
          tables.projects.set(project.id, project);
        },
        async find(id) {
          return visible(tables.projects.get(id));
        },
        async list() {
          return [...tables.projects.values()].filter(
            (project) => project.tenantId === tenantId,
          );
        },
        async updateStatus(projectId, status, expectedVersion) {
          const project = visible(tables.projects.get(projectId));
          if (!project) return false;

          // Mirrors UPDATE ... WHERE version = $expected: a stale write affects
          // no rows rather than silently winning.
          const current = (project as Project & { version?: number }).version ?? 1;
          if (current !== expectedVersion) return false;

          tables.projects.set(projectId, {
            ...project,
            status,
            ...({ version: current + 1 } as Partial<Project>),
          });
          return true;
        },
      },

      providerInstallations: {
        async link(installation) {
          assertOwnTenant(installation, "provider installation");

          const key = `${installation.provider}::${installation.installationId}`;
          const existing = tables.providerInstallations.get(key);

          // Mirrors the unique (provider, installation_id) constraint, which is
          // deliberately not tenant-scoped: one installation has one owner.
          if (existing && existing.tenantId !== tenantId) return false;

          tables.providerInstallations.set(key, {
            ...installation,
            linkedAt: existing?.linkedAt ?? installation.linkedAt,
          });
          return true;
        },
        async listForTenant(provider) {
          return [...tables.providerInstallations.values()]
            .filter(
              (installation) =>
                installation.tenantId === tenantId && installation.provider === provider,
            )
            .sort((left, right) => (left.linkedAt < right.linkedAt ? 1 : -1));
        },
        async find(provider, installationId) {
          return visible(tables.providerInstallations.get(`${provider}::${installationId}`));
        },
        async markRead(provider, installationId, readAt) {
          const key = `${provider}::${installationId}`;
          const installation = tables.providerInstallations.get(key);
          if (!installation || installation.tenantId !== tenantId) return;

          tables.providerInstallations.set(key, { ...installation, lastReadAt: readAt });
        },
        async unlink(provider, installationId) {
          const key = `${provider}::${installationId}`;
          const installation = tables.providerInstallations.get(key);
          if (installation && installation.tenantId === tenantId) {
            tables.providerInstallations.delete(key);
          }
        },
      },

      repositories: {
        async create(repository) {
          assertOwnTenant(repository, "repository");
          tables.repositories.set(repository.id, repository);
        },
        async find(id) {
          return visible(tables.repositories.get(id));
        },
        async listForProject(projectId) {
          return [...tables.repositories.values()].filter(
            (repository) =>
              repository.tenantId === tenantId && repository.projectId === projectId,
          );
        },
        async listForTenant() {
          return [...tables.repositories.values()]
            .filter((repository) => repository.tenantId === tenantId)
            .sort((left, right) => (left.connectedAt < right.connectedAt ? 1 : -1));
        },
        async findByProviderRepository(provider, providerRepositoryId) {
          return (
            [...tables.repositories.values()].find(
              (repository) =>
                repository.tenantId === tenantId &&
                repository.provider === provider &&
                repository.providerRepositoryId === providerRepositoryId,
            ) ?? null
          );
        },
        async setConnectionStatus({ repositoryId, status, occurredAt }) {
          const repository = tables.repositories.get(repositoryId);
          if (!repository || repository.tenantId !== tenantId) return;

          tables.repositories.set(repositoryId, {
            ...repository,
            connectionStatus: status,
            disconnectedAt: status === "disconnected" ? occurredAt : null,
          });
        },
      },

      snapshots: {
        async create(snapshot) {
          assertOwnTenant(snapshot, "snapshot");
          tables.snapshots.set(snapshot.id, snapshot);
        },
        async find(id) {
          return visible(tables.snapshots.get(id));
        },
        async listForProject(projectId) {
          return [...tables.snapshots.values()]
            .filter(
              (snapshot) => snapshot.tenantId === tenantId && snapshot.projectId === projectId,
            )
            .sort((left, right) => (left.capturedAt < right.capturedAt ? 1 : -1));
        },
        async latestForProject(projectId) {
          const [latest] = [...tables.snapshots.values()]
            .filter(
              (snapshot) => snapshot.tenantId === tenantId && snapshot.projectId === projectId,
            )
            .sort((left, right) => (left.capturedAt < right.capturedAt ? 1 : -1));
          return latest ?? null;
        },
        async latestForRepository(repositoryId) {
          const [latest] = [...tables.snapshots.values()]
            .filter(
              (snapshot) =>
                snapshot.tenantId === tenantId && snapshot.repositoryId === repositoryId,
            )
            .sort((left, right) => (left.capturedAt < right.capturedAt ? 1 : -1));
          return latest ?? null;
        },
        async linkAnalysis({ snapshotId, manifestScanId, analysisCoverage }) {
          const snapshot = tables.snapshots.get(snapshotId);
          if (!snapshot || snapshot.tenantId !== tenantId) return;

          tables.snapshots.set(snapshotId, { ...snapshot, manifestScanId, analysisCoverage });
        },
      },

      system: { readModels: systemReadModels },

      // Inside the rollback snapshot, unlike the read models above: the system
      // model is canonical, not derived, so a command that fails must not leave a model
      // build behind.
      systemModel,
      pageModels,
      pageReconstructions,
      dataFlows,
      gapAnalyses,
      gapAnnotations,
    };
  }

  return {
    async withUnitOfWork(context, work) {
      const rollbackPoint = cloneTables(tables);

      try {
        return await work(buildUnitOfWork(context));
      } catch (error: unknown) {
        tables = rollbackPoint;
        throw error;
      }
    },

    async findUserForAuthentication(email) {
      return (
        [...tables.users.values()].find(
          (candidate) => candidate.email.toLowerCase() === email.toLowerCase(),
        ) ?? null
      );
    },

    async close() {
      tables = emptyTables();
    },
  };
}

/** Mirrors the users read policy: membership of the tenant, or of one of its projects. */
function isUserVisible(tables: Tables, tenantId: string, userId: string): boolean {
  const hasTenantMembership = [...tables.tenantMemberships.values()].some(
    (membership) => membership.userId === userId && membership.tenantId === tenantId,
  );
  if (hasTenantMembership) return true;

  return [...tables.projectMemberships.values()].some(
    (membership) => membership.userId === userId && membership.tenantId === tenantId,
  );
}
