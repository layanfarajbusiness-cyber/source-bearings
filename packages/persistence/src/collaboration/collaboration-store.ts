/**
 * The collaboration store contract.
 *
 * Shaped as a unit of work rather than a bag of methods, for one reason: every
 * tenant-scoped statement has to run on a single checked-out client inside one
 * transaction, because the tenant binding is transaction-local. A method-per-
 * operation interface would let a caller issue two statements on two
 * connections and silently lose the binding on the second.
 *
 * `withUnitOfWork` is therefore the only way in. Everything a run or a read
 * needs — tenancy, repositories, snapshots, the System Model and the Builder
 * Only projections — is reachable from the handle it yields, and writes commit
 * together or not at all.
 *
 * Both implementations satisfy this contract and are exercised by the same
 * suite, so the in-memory store used in tests cannot drift from the Postgres
 * one used in production.
 */
import type {
  CollaborationUser,
  Organization,
  Project,
  ProjectMembership,
  ProviderInstallation,
  RepositoryRef,
  RepositorySnapshot,
  Tenant,
  TenantMembership,
} from "@procli/domain/collaboration";
import type {
  DataFlowStore,
  GapAnalysisStore,
  GapAnnotationStore,
  PageModelStore,
  PageReconstructionStore,
} from "@procli/domain/application-knowledge";
import type { SystemModelStore, SystemReadModelStore } from "@procli/domain/system-model";

export interface UnitOfWorkContext {
  readonly tenantId: string;
  readonly userId: string | null;
}

export interface TenantRepository {
  create(tenant: Tenant): Promise<void>;
  find(tenantId: string): Promise<Tenant | null>;
}

export interface OrganizationRepository {
  create(organization: Organization): Promise<void>;
  find(organizationId: string): Promise<Organization | null>;
  /** The tenant's own organizations. External ones are reached through projects. */
  listForTenant(): Promise<Organization[]>;
}

export interface UserRepository {
  create(user: CollaborationUser): Promise<void>;
  find(userId: string): Promise<CollaborationUser | null>;
  findByEmail(email: string): Promise<CollaborationUser | null>;
}

export interface MembershipRepository {
  addTenantMembership(membership: TenantMembership): Promise<void>;
  findTenantMembership(userId: string): Promise<TenantMembership | null>;
  addProjectMembership(membership: ProjectMembership & { tenantId: string }): Promise<void>;
  findProjectMembership(projectId: string, userId: string): Promise<ProjectMembership | null>;
  listProjectMemberships(projectId: string): Promise<ProjectMembership[]>;
  /** Projects this user can reach in the current tenant. */
  listProjectsForUser(userId: string): Promise<string[]>;
}

export interface ProjectRepository {
  create(project: Project): Promise<void>;
  find(projectId: string): Promise<Project | null>;
  list(): Promise<Project[]>;
  updateStatus(projectId: string, status: Project["status"], expectedVersion: number): Promise<boolean>;
}

export interface ProviderInstallationRepository {
  /**
   * Records the grant, or reports that another tenant already holds it.
   *
   * Returns `false` rather than throwing when the installation belongs to
   * someone else, because that is an ordinary outcome of a handshake — someone
   * pasted a link, or installed the app on an org a colleague already
   * connected — and the caller answers it with a message, not an error page.
   */
  link(installation: ProviderInstallation): Promise<boolean>;
  listForTenant(provider: ProviderInstallation["provider"]): Promise<ProviderInstallation[]>;
  find(
    provider: ProviderInstallation["provider"],
    installationId: string,
  ): Promise<ProviderInstallation | null>;
  /** Stamps a successful read, so the interface can say when the list is from. */
  markRead(
    provider: ProviderInstallation["provider"],
    installationId: string,
    readAt: string,
  ): Promise<void>;
  unlink(provider: ProviderInstallation["provider"], installationId: string): Promise<void>;
}

export interface RepositoryRepository {
  create(repository: RepositoryRef & { connectedBy: string }): Promise<void>;
  find(repositoryId: string): Promise<RepositoryRef | null>;
  listForProject(projectId: string): Promise<RepositoryRef[]>;
  /** Every repository connected in this tenant, newest connection first. */
  listForTenant(): Promise<RepositoryRef[]>;
  /**
   * Looks a repository up by the provider's own id, so connecting the same
   * repository twice re-uses the existing project instead of creating a second
   * one that would split its history.
   */
  findByProviderRepository(
    provider: RepositoryRef["provider"],
    providerRepositoryId: string,
  ): Promise<RepositoryRef | null>;
  /**
   * Records a disconnect. The row is kept rather than deleted: snapshots and
   * the analysis built from them point at it, and deleting it would orphan the
   * history a reconnect picks back up.
   */
  setConnectionStatus(input: {
    repositoryId: string;
    status: RepositoryRef["connectionStatus"];
    occurredAt: string;
  }): Promise<void>;
}

export interface SnapshotRepository {
  create(snapshot: RepositorySnapshot): Promise<void>;
  find(snapshotId: string): Promise<RepositorySnapshot | null>;
  listForProject(projectId: string): Promise<RepositorySnapshot[]>;
  /** Most recently captured snapshot for a project, for staleness comparison. */
  latestForProject(projectId: string): Promise<RepositorySnapshot | null>;
  /** Most recently captured snapshot for one repository. */
  latestForRepository(repositoryId: string): Promise<RepositorySnapshot | null>;
  /** Attaches the fact layer's analysis run once the workspace has been built. */
  linkAnalysis(input: {
    snapshotId: string;
    manifestScanId: string;
    analysisCoverage: RepositorySnapshot["analysisCoverage"];
  }): Promise<void>;
}

export interface CollaborationUnitOfWork {
  readonly context: UnitOfWorkContext;
  readonly tenants: TenantRepository;
  readonly organizations: OrganizationRepository;
  readonly users: UserRepository;
  readonly memberships: MembershipRepository;
  readonly projects: ProjectRepository;
  readonly providerInstallations: ProviderInstallationRepository;
  readonly repositories: RepositoryRepository;
  readonly snapshots: SnapshotRepository;
  /**
   * The canonical system model for the "How is the system built?" workspace.
   *
   * Inside the unit of work for the same two reasons as everything else here:
   * its row-level-security policy reads a transaction-local tenant binding, so
   * a statement issued on a different connection would run with no tenant set;
   * and a model build commits together with the snapshot link that makes it
   * findable, instead of leaving a model nothing points at when a run dies
   * between the two writes.
   */
  readonly systemModel: SystemModelStore;
  /**
   * Reconstructed pages for the Builder Only route workspace.
   *
   * In the unit of work for the same reason the system model is: the pages for
   * a snapshot are written by the worker in the run that built them, and they
   * commit with the model and the snapshot link rather than after it. A page
   * set that landed separately could outlive a failed run and describe a
   * commit whose model was never stored.
   */
  readonly pageModels: PageModelStore;
  /**
   * Every eligible route's reconstruction outcome, including the ones with no
   * page. Written in the same transaction as the pages it explains.
   */
  readonly pageReconstructions: PageReconstructionStore;
  /**
   * Traced data flows for the Builder Only Data Flow destination.
   *
   * In the unit of work for the same reason the pages are: the flows for a
   * snapshot are traced by the worker in the run that read the source, and
   * they commit with the model, the pages and the snapshot link rather than
   * after them. A flow set that landed separately could outlive a failed run
   * and describe a commit whose model was never stored.
   */
  readonly dataFlows: DataFlowStore;
  /**
   * The gap analysis for the Builder Only Gaps destination.
   *
   * In the unit of work for the same reason the flows and pages are: the
   * analysis is produced by the worker in the run that read the source, and it
   * commits with the model, the pages, the flows and the snapshot link rather
   * than after them. An analysis that landed separately could outlive a failed
   * run and describe a commit whose model was never stored.
   */
  readonly gapAnalyses: GapAnalysisStore;
  /**
   * The notes people leave on findings.
   *
   * Not written by a run — written by a person, through the API. It is in the
   * unit of work so that the note and its audit entry commit together: a
   * decision that landed without a record of who made it is the one thing this
   * store must not allow.
   */
  readonly gapAnnotations: GapAnnotationStore;
  /**
   * Derived read models for the system workspace. The API process serves the
   * page and the worker process rebuilds the projection, so both go through
   * the unit of work rather than a per-process cache.
   */
  readonly system: {
    readonly readModels: SystemReadModelStore;
  };
}

export interface CollaborationStore {
  /**
   * Runs `work` inside one tenant-bound transaction. Everything written through
   * the handle commits together; a throw rolls all of it back.
   */
  withUnitOfWork<T>(
    context: UnitOfWorkContext,
    work: (unitOfWork: CollaborationUnitOfWork) => Promise<T>,
  ): Promise<T>;

  /**
   * Identity lookup performed before a tenant is known, so it cannot run inside
   * a tenant-bound transaction. Deliberately the only such method, and it
   * returns nothing beyond what is needed to establish who is calling.
   */
  findUserForAuthentication(email: string): Promise<CollaborationUser | null>;

  close(): Promise<void>;
}
