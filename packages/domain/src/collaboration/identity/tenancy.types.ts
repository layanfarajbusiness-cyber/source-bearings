/**
 * Tenancy and project shapes.
 *
 * A project is one connected repository inside a tenant. People reach it
 * through a project membership, so removing a membership removes exactly one
 * project's access and nothing else.
 */
import type { OrganizationType, WorkspaceRole } from "./actor.types";

export type TenantStatus = "active" | "suspended" | "closed";

export interface Tenant {
  readonly id: string;
  readonly name: string;
  readonly slug: string;
  readonly status: TenantStatus;
}

export interface Organization {
  readonly id: string;
  /** Null for an external organization that has no workspace of its own. */
  readonly tenantId: string | null;
  readonly name: string;
  readonly organizationType: OrganizationType;
  readonly isExternal: boolean;
}

export type UserStatus = "invited" | "active" | "disabled";

/**
 * A collaboration user.
 *
 * Distinct from `procli_users`, which is the beta CLI account: that table is
 * read by API-key verification with no tenant context, has a globally unique
 * email, and assumes one active key per person. A collaboration user may
 * legitimately belong to two tenants. `procliUserId` links the two when the
 * same human is both.
 */
export interface CollaborationUser {
  readonly id: string;
  readonly email: string;
  readonly displayName: string;
  readonly status: UserStatus;
  readonly procliUserId: string | null;
}

/**
 * Where a project is in its life: created, connected, being analysed, or
 * analysed and ready to read. Archived projects are kept, not deleted.
 */
export type ProjectStatus =
  | "draft"
  | "repository_connected"
  | "analysis_in_progress"
  | "analysed"
  | "archived";

export const PROJECT_STATUSES: readonly ProjectStatus[] = [
  "draft",
  "repository_connected",
  "analysis_in_progress",
  "analysed",
  "archived",
] as const;

export interface Project {
  readonly id: string;
  readonly tenantId: string;
  readonly builderOrganizationId: string;
  readonly name: string;
  readonly description: string | null;
  readonly status: ProjectStatus;
  readonly createdBy: string;
  readonly createdAt: string;
}

export type MembershipStatus = "active" | "suspended" | "removed";

export interface ProjectMembership {
  readonly projectId: string;
  readonly userId: string;
  readonly organizationId: string;
  readonly role: WorkspaceRole;
  readonly status: MembershipStatus;
  readonly isProjectOwner: boolean;
  readonly invitedBy: string | null;
  readonly joinedAt: string | null;
}

export interface TenantMembership {
  readonly tenantId: string;
  readonly userId: string;
  readonly role: WorkspaceRole;
  readonly status: MembershipStatus;
}

export function isActiveMembership(
  membership: Pick<ProjectMembership, "status"> | Pick<TenantMembership, "status">,
): boolean {
  return membership.status === "active";
}
