import { describe, expect, test } from "vitest";

import { RepositoryConnectionService } from "@procli/application/repositories/repository-connection-service";
import { RepositoryConnectionError } from "@procli/application/repositories/repository-ports";
import type { WorkspaceRunReader } from "@procli/application/repositories/workspace-run-service";
import { createInMemoryCollaborationStore } from "@procli/persistence/collaboration/in-memory-collaboration-store";

import {
  INSTALLATION,
  OTHER_TENANT,
  TENANT,
  USER,
  actor,
  createFakeGateway,
  repository,
  seedWorkspace,
  type FakeGatewayScript,
} from "./fixtures";

const noRuns: WorkspaceRunReader = {
  async latestRunFor() {
    return null;
  },
  find() {
    return null;
  },
};

async function serviceWith(script: FakeGatewayScript = {}) {
  const store = createInMemoryCollaborationStore();
  await seedWorkspace(store);

  const gateway = createFakeGateway(script);
  const service = new RepositoryConnectionService({ store, gateway, runs: noRuns });

  return { store, gateway, service };
}

describe("repository connection", () => {
  test("a deployment without provider credentials says so instead of offering a dead button", async () => {
    const { service } = await serviceWith({ configured: false });

    const overview = await service.readOverview(actor());

    expect(overview.status).toBe("PROVIDER_NOT_CONFIGURED");
    expect(overview.installUrl).toBeNull();
    expect(overview.unavailability?.code).toBe("PROVIDER_NOT_CONFIGURED");
    expect(overview.unavailability?.retryable).toBe(false);
  });

  test("a tenant with no grant is 'not connected', not 'no repositories'", async () => {
    const { service } = await serviceWith();

    const overview = await service.readOverview(actor());

    expect(overview.status).toBe("NOT_CONNECTED");
    expect(overview.installUrl).not.toBeNull();
    // Nothing failed, so nothing is claimed to have failed.
    expect(overview.unavailability).toBeNull();
  });

  test("linking an installation reads it from the provider before recording it", async () => {
    const { service, gateway } = await serviceWith();

    const summary = await service.linkInstallation(actor(), INSTALLATION);

    expect(gateway.calls).toContain(`readInstallation:${INSTALLATION}`);
    expect(summary.accountLogin).toBe("acme");
    expect(summary.manageUrl).toContain(INSTALLATION);
  });

  test("an installation already held by another tenant is refused, not silently re-pointed", async () => {
    const store = createInMemoryCollaborationStore();
    await seedWorkspace(store);
    await seedWorkspace(store, OTHER_TENANT, "user-other");

    const gateway = createFakeGateway();
    const service = new RepositoryConnectionService({ store, gateway, runs: noRuns });

    await service.linkInstallation(actor(), INSTALLATION);

    await expect(
      service.linkInstallation(actor(OTHER_TENANT, "user-other"), INSTALLATION),
    ).rejects.toMatchObject({ code: "INSTALLATION_OWNED_BY_ANOTHER_TENANT" });
  });

  test("connecting a repository creates the project and a membership that can open it", async () => {
    const { service, store } = await serviceWith();
    await service.linkInstallation(actor(), INSTALLATION);

    const connected = await service.connectRepository(actor(), {
      provider: "github",
      installationId: INSTALLATION,
      fullName: "acme/storefront",
    });

    expect(connected.fullName).toBe("acme/storefront");
    expect(connected.defaultBranch).toBe("main");
    // Offered from the moment it is connected: the workspace is also where
    // the repository is scanned and managed.
    expect(connected.workspaceHref).toBe(
      `/understand/workspace/${encodeURIComponent(connected.projectId)}`,
    );

    // The stored connections read back without asking the provider anything.
    const stored = await service.readConnected(actor());
    expect(stored.map((entry) => entry.projectId)).toEqual([connected.projectId]);

    const membership = await store.withUnitOfWork({ tenantId: TENANT, userId: USER }, (uow) =>
      uow.memberships.findProjectMembership(connected.projectId, USER),
    );

    expect(membership?.status).toBe("active");
    expect(membership?.isProjectOwner).toBe(true);
  });

  test("connecting the same repository twice keeps one project rather than splitting its history", async () => {
    const { service } = await serviceWith();
    await service.linkInstallation(actor(), INSTALLATION);

    const first = await service.connectRepository(actor(), {
      provider: "github",
      installationId: INSTALLATION,
      fullName: "acme/storefront",
    });
    const second = await service.connectRepository(actor(), {
      provider: "github",
      installationId: INSTALLATION,
      fullName: "acme/storefront",
    });

    expect(second.projectId).toBe(first.projectId);
    expect(second.repositoryId).toBe(first.repositoryId);
  });

  test("a repository not shared with the installation cannot be connected by naming it", async () => {
    const { service } = await serviceWith({ repositories: [repository()] });
    await service.linkInstallation(actor(), INSTALLATION);

    await expect(
      service.connectRepository(actor(), {
        provider: "github",
        installationId: INSTALLATION,
        fullName: "acme/private-payroll",
      }),
    ).rejects.toMatchObject({ code: "REPOSITORY_MISSING_ON_PROVIDER" });
  });

  test("an installation this tenant does not hold is refused before the provider is called", async () => {
    const { service, gateway } = await serviceWith();

    await expect(
      service.connectRepository(actor(), {
        provider: "github",
        installationId: "9999",
        fullName: "acme/storefront",
      }),
    ).rejects.toMatchObject({ code: "INSTALLATION_NOT_LINKED" });

    expect(gateway.calls).not.toContain("listRepositories:9999");
  });

  test("a provider outage downgrades the page instead of emptying it", async () => {
    const { service, store } = await serviceWith();
    await service.linkInstallation(actor(), INSTALLATION);
    await service.connectRepository(actor(), {
      provider: "github",
      installationId: INSTALLATION,
      fullName: "acme/storefront",
    });

    // The same tenant, now with GitHub refusing to answer.
    const failing = new RepositoryConnectionService({
      store,
      gateway: createFakeGateway({
        failListRepositories: new RepositoryConnectionError({
          code: "PROVIDER_RATE_LIMITED",
          message: "GitHub is rate-limiting requests.",
          retryable: true,
        }),
      }),
      runs: noRuns,
    });

    const overview = await failing.readOverview(actor());

    expect(overview.status).toBe("CONNECTED");
    expect(overview.unavailability?.code).toBe("PROVIDER_RATE_LIMITED");
    // The connection is this tenant's own record. GitHub being unavailable does
    // not un-connect it.
    expect(overview.connected).toHaveLength(1);
    expect(overview.available).toHaveLength(0);
  });

  test("an already-connected repository is not offered again", async () => {
    const { service } = await serviceWith({
      repositories: [repository(), repository({ externalId: "9002", fullName: "acme/admin", name: "admin" })],
    });
    await service.linkInstallation(actor(), INSTALLATION);
    await service.connectRepository(actor(), {
      provider: "github",
      installationId: INSTALLATION,
      fullName: "acme/storefront",
    });

    const overview = await service.readOverview(actor());
    const storefront = overview.available.find((item) => item.fullName === "acme/storefront");

    expect(storefront?.connectedRepositoryId).toBeDefined();
    expect(overview.available.find((item) => item.fullName === "acme/admin")?.connectedRepositoryId)
      .toBeUndefined();
  });

  test("disconnecting keeps the record and stops offering the workspace", async () => {
    const { service } = await serviceWith();
    await service.linkInstallation(actor(), INSTALLATION);
    const connected = await service.connectRepository(actor(), {
      provider: "github",
      installationId: INSTALLATION,
      fullName: "acme/storefront",
    });

    await service.disconnectRepository(actor(), connected.repositoryId);

    const overview = await service.readOverview(actor());
    expect(overview.connected).toHaveLength(0);

    // And disconnecting twice is a named refusal, not a silent success.
    await expect(
      service.disconnectRepository(actor(), connected.repositoryId),
    ).rejects.toMatchObject({ code: "REPOSITORY_NOT_CONNECTED" });
  });

  test("reconnecting a disconnected repository restores the original project", async () => {
    const { service } = await serviceWith();
    await service.linkInstallation(actor(), INSTALLATION);
    const first = await service.connectRepository(actor(), {
      provider: "github",
      installationId: INSTALLATION,
      fullName: "acme/storefront",
    });

    await service.disconnectRepository(actor(), first.repositoryId);

    const again = await service.connectRepository(actor(), {
      provider: "github",
      installationId: INSTALLATION,
      fullName: "acme/storefront",
    });

    expect(again.projectId).toBe(first.projectId);
  });

  test("a caller with no workspace membership is told that, not sent to GitHub", async () => {
    const store = createInMemoryCollaborationStore();
    const service = new RepositoryConnectionService({
      store,
      gateway: createFakeGateway(),
      runs: noRuns,
    });

    await expect(service.linkInstallation(actor(), INSTALLATION)).rejects.toMatchObject({
      code: "ACTOR_NOT_PROVISIONED",
    });
  });
});
