/**
 * Connecting a repository, and reading what is connected.
 *
 * Three states are kept apart throughout, because collapsing any two of them
 * produces a screen that lies:
 *
 *   1. The deployment has no provider credentials. Nobody can connect anything,
 *      and no amount of clicking will change that.
 *   2. The tenant holds no grant. GitHub has never been installed, or it was
 *      uninstalled. This is the one case where "Connect GitHub" is the answer.
 *   3. The tenant holds a grant but has connected no repository from it. The
 *      integration works; there is simply nothing chosen yet.
 *
 * A provider read that fails never empties the list. Connected repositories are
 * facts recorded in this tenant's own database, and GitHub being unreachable
 * does not un-connect them — so the overview returns them alongside a named
 * unavailability rather than replacing them with an empty state.
 */
import { createHash } from "node:crypto";

import {
  githubInstallationReference,
  installationIdFromReference,
  type Organization,
  type Project,
  type ProviderInstallation,
  type RepositoryRef,
} from "@procli/domain/collaboration";
import type {
  AvailableRepository,
  ConnectRepositoryRequest,
  ConnectedRepositorySummary,
  ProviderInstallationSummary,
  RepositoryConnectionOverview,
  RepositoryUnavailability,
  WorkspaceRunSummary,
} from "@procli/contracts";
import type {
  CollaborationStore,
  CollaborationUnitOfWork,
} from "@procli/persistence/collaboration/collaboration-store";

import {
  RepositoryConnectionError,
  toRepositoryConnectionError,
  type RepositoryActor,
  type RepositoryProviderGateway,
} from "./repository-ports";
import type { WorkspaceRunReader } from "./workspace-run-service";

function tenantResourceId(kind: 'project' | 'repository', tenantId: string, providerId: string): string {
  const digest = createHash('sha256').update(`${tenantId}\0${providerId}`).digest('hex').slice(0, 24);
  return `${kind}-${digest}`;
}

export interface RepositoryConnectionServiceDeps {
  readonly store: CollaborationStore;
  readonly gateway: RepositoryProviderGateway;
  /** Supplies the last run for each connected repository. */
  readonly runs: WorkspaceRunReader;
  readonly now?: () => Date;
}

function summariseInstallation(
  installation: ProviderInstallation,
  gateway: RepositoryProviderGateway,
): ProviderInstallationSummary {
  return {
    installationId: installation.installationId,
    provider: installation.provider,
    accountLogin: installation.accountLogin,
    accountType: installation.accountType,
    repositorySelection: installation.repositorySelection,
    linkedAt: installation.linkedAt,
    manageUrl: gateway.manageUrl(installation.installationId),
  };
}

function summariseRepository(input: {
  repository: RepositoryRef;
  project: Project | null;
  latestRun: WorkspaceRunSummary | null;
}): ConnectedRepositorySummary {
  const { repository, project, latestRun } = input;
  const owner = repository.ownerName;

  return {
    repositoryId: repository.id,
    projectId: repository.projectId,
    projectName: project?.name ?? repository.repositoryName,
    provider: repository.provider,
    installationId: installationIdFromReference(repository.credentialReference),
    owner,
    name: repository.repositoryName,
    fullName: owner ? `${owner}/${repository.repositoryName}` : repository.repositoryName,
    defaultBranch: repository.defaultBranch,
    visibility: repository.visibility,
    connectedAt: repository.connectedAt,
    latestRun,
    // Always offered: the workspace is also where a repository is re-scanned
    // and disconnected, and its pages say plainly when nothing has run yet.
    workspaceHref: `/understand/workspace/${encodeURIComponent(repository.projectId)}`,
  };
}

export class RepositoryConnectionService {
  private readonly store: CollaborationStore;
  private readonly gateway: RepositoryProviderGateway;
  private readonly runs: WorkspaceRunReader;
  private readonly now: () => Date;

  constructor(deps: RepositoryConnectionServiceDeps) {
    this.store = deps.store;
    this.gateway = deps.gateway;
    this.runs = deps.runs;
    this.now = deps.now ?? (() => new Date());
  }

  /**
   * The connected repositories alone, from this workspace's own records.
   *
   * No provider call: a workspace page needs to know which repository it is
   * showing, and that answer must not depend on GitHub being reachable.
   */
  async readConnected(actor: RepositoryActor): Promise<ConnectedRepositorySummary[]> {
    const connected = await this.store.withUnitOfWork(
      { tenantId: actor.tenantId, userId: actor.userId },
      (uow) => this.listConnected(uow),
    );

    return this.summarise(actor, connected);
  }

  /** Everything the connect page needs, in one read. */
  async readOverview(actor: RepositoryActor): Promise<RepositoryConnectionOverview> {
    const readAt = this.now().toISOString();

    const { installations, connected } = await this.store.withUnitOfWork(
      { tenantId: actor.tenantId, userId: actor.userId },
      async (uow) => ({
        installations: await uow.providerInstallations.listForTenant(this.gateway.provider),
        connected: await this.listConnected(uow),
      }),
    );

    const connectedSummaries = await this.summarise(actor, connected);

    if (!this.gateway.isConfigured()) {
      return {
        status: "PROVIDER_NOT_CONFIGURED",
        installUrl: null,
        installations: installations.map((installation) =>
          summariseInstallation(installation, this.gateway),
        ),
        available: [],
        connected: connectedSummaries,
        unavailability: {
          code: "PROVIDER_NOT_CONFIGURED",
          message:
            "This deployment has no GitHub App configured, so repositories cannot be connected. " +
            "That is a Procli configuration problem, not something you can fix from here.",
          retryable: false,
          correlationId: actor.correlationId,
          occurredAt: readAt,
        },
        readAt,
      };
    }

    const installUrl = this.gateway.installUrl();

    if (installations.length === 0) {
      return {
        status: "NOT_CONNECTED",
        installUrl,
        installations: [],
        available: [],
        connected: connectedSummaries,
        unavailability: null,
        readAt,
      };
    }

    // Reading the provider is the only part that can fail here. It is done
    // after the stored state is in hand so a failure downgrades the page rather
    // than emptying it.
    const alreadyConnected = new Map(
      connectedSummaries.map((summary) => [summary.fullName.toLowerCase(), summary.repositoryId]),
    );

    const available: AvailableRepository[] = [];
    let unavailability: RepositoryUnavailability | null = null;

    for (const installation of installations) {
      try {
        const repositories = await this.gateway.listRepositories(installation.installationId);

        for (const repository of repositories) {
          available.push({
            externalId: repository.externalId,
            installationId: installation.installationId,
            owner: repository.owner,
            name: repository.name,
            fullName: repository.fullName,
            defaultBranch: repository.defaultBranch,
            visibility: repository.visibility,
            connectedRepositoryId: alreadyConnected.get(repository.fullName.toLowerCase()),
            pushedAt: repository.pushedAt ?? undefined,
          });
        }

        await this.store.withUnitOfWork(
          { tenantId: actor.tenantId, userId: actor.userId },
          (uow) =>
            uow.providerInstallations.markRead(
              this.gateway.provider,
              installation.installationId,
              readAt,
            ),
        );
      } catch (error) {
        // The first failure is reported. A second installation failing for the
        // same reason adds nothing, and one message per installation would bury
        // the repositories that were read successfully.
        unavailability ??= toRepositoryConnectionError(error).toUnavailability(
          actor.correlationId,
        );
      }
    }

    available.sort((left, right) => left.fullName.localeCompare(right.fullName));

    return {
      status: "CONNECTED",
      installUrl,
      installations: installations.map((installation) =>
        summariseInstallation(installation, this.gateway),
      ),
      available,
      connected: connectedSummaries,
      unavailability,
      readAt,
    };
  }

  /**
   * Completes the install handshake: the browser came back from the provider
   * with an installation id, and this records the tenant that now holds it.
   *
   * The installation is read from the provider before it is stored. An id that
   * arrives in a redirect is an unverified claim, and storing it unread would
   * let a link with someone else's id in it register a grant this tenant does
   * not have.
   */
  async linkInstallation(
    actor: RepositoryActor,
    installationId: string,
  ): Promise<ProviderInstallationSummary> {
    if (!this.gateway.isConfigured()) {
      throw new RepositoryConnectionError({
        code: "PROVIDER_NOT_CONFIGURED",
        message: "This deployment has no GitHub App configured.",
        retryable: false,
      });
    }

    const details = await this.gateway.readInstallation(installationId);
    const linkedAt = this.now().toISOString();

    const installation: ProviderInstallation = {
      tenantId: actor.tenantId,
      provider: this.gateway.provider,
      installationId: details.installationId,
      accountLogin: details.accountLogin,
      accountType: details.accountType,
      repositorySelection: details.repositorySelection,
      linkedBy: actor.userId,
      linkedAt,
      lastReadAt: null,
    };

    const linked = await this.store.withUnitOfWork(
      { tenantId: actor.tenantId, userId: actor.userId },
      async (uow) => {
        await assertProvisionedActor(uow, actor);
        return uow.providerInstallations.link(installation);
      },
    );

    if (!linked) {
      throw new RepositoryConnectionError({
        code: "INSTALLATION_OWNED_BY_ANOTHER_TENANT",
        message:
          "That GitHub installation is already connected to a different Procli workspace. " +
          "Disconnect it there first, or install the app on another account.",
        retryable: false,
      });
    }

    return summariseInstallation(installation, this.gateway);
  }

  /**
   * Connects one repository, creating the project it will be analysed under.
   *
   * A repository and a project are created together because neither is useful
   * alone: a project with no repository has nothing to analyse, and a
   * repository with no project has nowhere to put what the analysis finds.
   * Connecting the same repository twice returns the existing pair instead of
   * creating a second project, which would split one application's history in two.
   */
  async connectRepository(
    actor: RepositoryActor,
    request: ConnectRepositoryRequest,
  ): Promise<ConnectedRepositorySummary> {
    const [owner, name] = request.fullName.split("/");

    if (!owner || !name) {
      throw new RepositoryConnectionError({
        code: "REPOSITORY_MISSING_ON_PROVIDER",
        message: "That repository name is not in owner/name form.",
        retryable: false,
      });
    }

    const installation = await this.store.withUnitOfWork(
      { tenantId: actor.tenantId, userId: actor.userId },
      (uow) => uow.providerInstallations.find(this.gateway.provider, request.installationId),
    );

    // The grant has to be one this tenant holds. Trusting the installation id in
    // the request would let any caller read any repository the app is installed
    // on anywhere, which is the whole ballgame.
    if (!installation) {
      throw new RepositoryConnectionError({
        code: "INSTALLATION_NOT_LINKED",
        message:
          "That GitHub installation is not connected to this workspace. Connect GitHub first.",
        retryable: false,
      });
    }

    const repositories = await this.gateway.listRepositories(installation.installationId);
    const match = repositories.find(
      (repository) => repository.fullName.toLowerCase() === request.fullName.toLowerCase(),
    );

    if (!match) {
      throw new RepositoryConnectionError({
        code: "REPOSITORY_MISSING_ON_PROVIDER",
        message:
          "That repository is not shared with this GitHub installation. " +
          "Open 'Manage repositories' on GitHub and add it, then try again.",
        retryable: false,
      });
    }

    const connectedAt = this.now().toISOString();
    const defaultBranch = request.branch?.trim() || match.defaultBranch;

    const result = await this.store.withUnitOfWork(
      { tenantId: actor.tenantId, userId: actor.userId },
      async (uow) => {
        await assertProvisionedActor(uow, actor);

        const existing = await uow.repositories.findByProviderRepository(
          this.gateway.provider,
          match.externalId,
        );

        if (existing && existing.connectionStatus === "connected") {
          return {
            repository: existing,
            project: await uow.projects.find(existing.projectId),
          };
        }

        if (existing) {
          // Reconnecting a repository that was disconnected keeps its project,
          // its snapshots and every decision made against them.
          await uow.repositories.setConnectionStatus({
            repositoryId: existing.id,
            status: "connected",
            occurredAt: connectedAt,
          });

          return {
            repository: { ...existing, connectionStatus: "connected" as const, disconnectedAt: null },
            project: await uow.projects.find(existing.projectId),
          };
        }

        const organization = await ensureBuilderOrganization(uow, actor, connectedAt);

        const project: Project = {
          id: tenantResourceId('project', actor.tenantId, match.externalId),
          tenantId: actor.tenantId,
          builderOrganizationId: organization.id,
          name: request.projectName?.trim() || match.name,
          description: null,
          status: "repository_connected",
          createdBy: actor.userId,
          createdAt: connectedAt,
        };

        await uow.projects.create(project);

        // The person who connected it has to be able to open it. Without this
        // membership the project would exist and its creator would be told it
        // does not, because membership is what resolution is built on.
        await uow.memberships.addProjectMembership({
          tenantId: actor.tenantId,
          projectId: project.id,
          userId: actor.userId,
          organizationId: organization.id,
          role: "BUILDER_LEAD",
          status: "active",
          isProjectOwner: true,
          // Nobody invited them: they created the project by connecting the
          // repository, and recording a phantom inviter would put a false name
          // in the audit trail.
          invitedBy: null,
          joinedAt: connectedAt,
        });

        const repository: RepositoryRef = {
          id: tenantResourceId('repository', actor.tenantId, match.externalId),
          tenantId: actor.tenantId,
          projectId: project.id,
          provider: this.gateway.provider,
          ownerName: match.owner,
          repositoryName: match.name,
          defaultBranch,
          providerRepositoryId: match.externalId,
          visibility: match.visibility,
          credentialReference: githubInstallationReference(installation.installationId),
          connectionStatus: "connected",
          connectedAt,
          disconnectedAt: null,
        };

        await uow.repositories.create({ ...repository, connectedBy: actor.userId });

        return { repository, project };
      },
    );

    return summariseRepository({
      repository: result.repository,
      project: result.project,
      latestRun: await this.runs.latestRunFor({ actor, repository: result.repository }),
    });
  }

  private async listConnected(
    uow: CollaborationUnitOfWork,
  ): Promise<{ repository: RepositoryRef; project: Project | null }[]> {
    const repositories = (await uow.repositories.listForTenant()).filter(
      (repository) =>
        repository.provider === this.gateway.provider &&
        repository.connectionStatus === "connected",
    );

    const projects = new Map<string, Project | null>();
    for (const repository of repositories) {
      if (!projects.has(repository.projectId)) {
        projects.set(repository.projectId, await uow.projects.find(repository.projectId));
      }
    }

    return repositories.map((repository) => ({
      repository,
      project: projects.get(repository.projectId) ?? null,
    }));
  }

  private summarise(
    actor: RepositoryActor,
    connected: readonly { repository: RepositoryRef; project: Project | null }[],
  ): Promise<ConnectedRepositorySummary[]> {
    return Promise.all(
      connected.map(async ({ repository, project }) =>
        summariseRepository({
          repository,
          project,
          latestRun: await this.runs.latestRunFor({ actor, repository }),
        }),
      ),
    );
  }

  /**
   * Stops analysing a repository, without erasing what was already analysed.
   *
   * The row is marked disconnected rather than deleted. Snapshots and the
   * analysis built from them point at it, and a reconnect picks the same
   * project back up rather than starting a second one.
   */
  async disconnectRepository(actor: RepositoryActor, repositoryId: string): Promise<void> {
    const occurredAt = this.now().toISOString();

    await this.store.withUnitOfWork(
      { tenantId: actor.tenantId, userId: actor.userId },
      async (uow) => {
        const repository = await uow.repositories.find(repositoryId);

        if (!repository || repository.connectionStatus !== "connected") {
          throw new RepositoryConnectionError({
            code: "REPOSITORY_NOT_CONNECTED",
            message: "That repository is not connected to this workspace.",
            retryable: false,
          });
        }

        await uow.repositories.setConnectionStatus({
          repositoryId,
          status: "disconnected",
          occurredAt,
        });
      },
    );
  }
}

/**
 * The tenant's builder organization, created on first use.
 *
 * A project needs one, and requiring an administrator to create it before the
 * first repository can be connected would put an empty form in front of someone
 * whose only intent was to connect a repository. Creating it here is safe
 * because there is exactly one shape it can have.
 */
async function ensureBuilderOrganization(
  uow: CollaborationUnitOfWork,
  actor: RepositoryActor,
  createdAt: string,
): Promise<Organization> {
  const existing = (await uow.organizations.listForTenant()).find(
    (organization) => organization.organizationType === "builder" && !organization.isExternal,
  );

  if (existing) return existing;

  const tenant = await uow.tenants.find(actor.tenantId);

  const organization: Organization = {
    id: `organization-${actor.tenantId}-builder`,
    tenantId: actor.tenantId,
    name: tenant?.name ?? "Builder",
    organizationType: "builder",
    isExternal: false,
  };

  await uow.organizations.create(organization);
  void createdAt;

  return organization;
}

/**
 * Refuses to write anything for a caller the workspace does not know.
 *
 * Every row created here has a foreign key to the user. Without this the first
 * symptom of an unprovisioned caller would be a constraint violation surfaced
 * as an internal error, which says nothing about the invitation they are
 * actually missing.
 */
async function assertProvisionedActor(
  uow: CollaborationUnitOfWork,
  actor: RepositoryActor,
): Promise<void> {
  const user = await uow.users.find(actor.userId);
  const membership = await uow.memberships.findTenantMembership(actor.userId);

  if (!user || user.status !== "active" || !membership || membership.status !== "active") {
    throw new RepositoryConnectionError({
      code: "ACTOR_NOT_PROVISIONED",
      message:
        "Your account is not a member of this workspace yet, so nothing can be connected to it. " +
        "Ask a workspace administrator to invite you.",
      retryable: false,
    });
  }
}
