/**
 * Test doubles for repository connection.
 *
 * The gateway double is scriptable per method so a test can make GitHub fail in
 * exactly one place — listing repositories, resolving a commit, reading source —
 * and assert that the failure is reported as itself rather than as a generic
 * outage.
 */
import type {
  ProviderCommitDetails,
  ProviderInstallationDetails,
  ProviderRepositoryDetails,
  ProviderSourceSnapshot,
  RepositoryProviderGateway,
} from "@procli/application/repositories/repository-ports";
import type {
  CollaborationStore,
  CollaborationUnitOfWork,
} from "@procli/persistence/collaboration/collaboration-store";

export const TENANT = "tenant-builder";
export const OTHER_TENANT = "tenant-other";
export const USER = "user-lead";
export const INSTALLATION = "4242";

export function actor(tenantId = TENANT, userId = USER) {
  return { tenantId, userId, correlationId: "correlation-test" };
}

export interface FakeGatewayScript {
  configured?: boolean;
  installation?: ProviderInstallationDetails;
  repositories?: ProviderRepositoryDetails[];
  commit?: ProviderCommitDetails;
  source?: ProviderSourceSnapshot;
  failListRepositories?: Error;
  failResolveCommit?: Error;
  failReadSource?: Error;
  failReadInstallation?: Error;
}

export function repository(
  overrides: Partial<ProviderRepositoryDetails> = {},
): ProviderRepositoryDetails {
  return {
    externalId: "9001",
    owner: "acme",
    name: "storefront",
    fullName: "acme/storefront",
    defaultBranch: "main",
    visibility: "private",
    pushedAt: "2026-07-01T00:00:00.000Z",
    ...overrides,
  };
}

export function createFakeGateway(script: FakeGatewayScript = {}): RepositoryProviderGateway & {
  calls: string[];
} {
  const calls: string[] = [];

  return {
    calls,
    provider: "github",
    isConfigured: () => script.configured ?? true,
    installUrl: () => "https://github.com/apps/procli/installations/select_target",
    manageUrl: (installationId) => `https://github.com/settings/installations/${installationId}`,

    async readInstallation(installationId) {
      calls.push(`readInstallation:${installationId}`);
      if (script.failReadInstallation) throw script.failReadInstallation;

      return (
        script.installation ?? {
          installationId,
          accountLogin: "acme",
          accountType: "Organization",
          repositorySelection: "selected",
        }
      );
    },

    async listRepositories(installationId) {
      calls.push(`listRepositories:${installationId}`);
      if (script.failListRepositories) throw script.failListRepositories;
      return script.repositories ?? [repository()];
    },

    async resolveCommit(input) {
      calls.push(`resolveCommit:${input.owner}/${input.repo}@${input.ref}`);
      if (script.failResolveCommit) throw script.failResolveCommit;

      return (
        script.commit ?? {
          sha: "c0ffee1234567890",
          message: "Add checkout",
          authorName: "Dev",
          authoredAt: "2026-07-01T00:00:00.000Z",
        }
      );
    },

    async readSource(input) {
      calls.push(`readSource:${input.owner}/${input.repo}@${input.commitSha}`);
      if (script.failReadSource) throw script.failReadSource;

      return (
        script.source ?? {
          files: [
            {
              path: "app/page.tsx",
              content: "export default function Page() { return <main>Home</main>; }",
            },
            {
              path: "package.json",
              content: JSON.stringify({ name: "storefront", dependencies: { next: "15.0.0" } }),
            },
          ],
          skippedCount: 0,
          truncated: false,
        }
      );
    },
  };
}

/** Seeds the tenant, user and membership every write path requires. */
export async function seedWorkspace(
  store: CollaborationStore,
  tenantId = TENANT,
  userId = USER,
): Promise<void> {
  await store.withUnitOfWork({ tenantId, userId }, async (uow: CollaborationUnitOfWork) => {
    await uow.tenants.create({
      id: tenantId,
      name: "Acme Software",
      slug: tenantId,
      status: "active",
    });

    await uow.users.create({
      id: userId,
      email: `${userId}@example.test`,
      displayName: "Lead",
      status: "active",
      procliUserId: null,
    });

    await uow.memberships.addTenantMembership({
      tenantId,
      userId,
      role: "BUILDER_LEAD",
      status: "active",
    });
  });
}
