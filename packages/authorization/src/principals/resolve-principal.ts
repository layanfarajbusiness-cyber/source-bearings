/**
 * Resolving who is calling.
 *
 * Resolution is: credential -> user -> project membership. Both lookups have to
 * succeed. A user with no active membership in the requested project is
 * reported as not-found rather than forbidden, because a distinct error would
 * confirm the project exists.
 */
import {
  collaborationError,
  type ActorContext,
  type CollaborationUser,
  type ProjectMembership,
} from "@procli/domain/collaboration";
import type { CollaborationStore } from "@procli/persistence/collaboration/collaboration-store";

export interface ResolvePrincipalInput {
  readonly store: CollaborationStore;
  readonly tenantId: string;
  readonly projectId: string;
  readonly userId: string;
  readonly correlationId: string;
}

export async function resolvePrincipal(input: ResolvePrincipalInput): Promise<ActorContext> {
  const { store, tenantId, projectId, userId, correlationId } = input;

  const resolved = await store.withUnitOfWork({ tenantId, userId }, async (uow) => {
    const membership = await uow.memberships.findProjectMembership(projectId, userId);
    if (!membership || membership.status !== "active") {
      return null;
    }

    const user = await uow.users.find(userId);
    if (!user || user.status !== "active") {
      return null;
    }

    return { membership, user };
  });

  if (!resolved) {
    // Not "forbidden": a distinct error would confirm the project exists.
    throw collaborationError("RESOURCE_NOT_FOUND", {
      correlationId,
      technicalMessage:
        `no active membership for user ${userId} in project ${projectId} of tenant ${tenantId}`,
    });
  }

  return buildActorContext({
    membership: resolved.membership,
    user: resolved.user,
    tenantId,
    correlationId,
  });
}

export interface BuildActorContextInput {
  readonly membership: ProjectMembership;
  readonly user: CollaborationUser;
  readonly tenantId: string;
  readonly correlationId: string;
}

export function buildActorContext(input: BuildActorContextInput): ActorContext {
  const { membership } = input;

  return {
    userId: membership.userId,
    tenantId: input.tenantId,
    organizationId: membership.organizationId,
    projectId: membership.projectId,
    role: membership.role,
    isProjectOwner: membership.isProjectOwner,
    correlationId: input.correlationId,
  };
}
