/**
 * Who is acting, and in what capacity.
 *
 * Roles are necessary but never sufficient. Every read additionally checks
 * project membership and resource scope — a BUILDER_LEAD of one tenant is a
 * stranger to another tenant's project.
 */
export type WorkspaceRole =
  | "TENANT_OWNER"
  | "TENANT_ADMIN"
  | "BUILDER_LEAD"
  | "BUILDER_ENGINEER"
  | "BUILDER_REVIEWER"
  | "INDEPENDENT_REVIEWER";

export const WORKSPACE_ROLES: readonly WorkspaceRole[] = [
  "TENANT_OWNER",
  "TENANT_ADMIN",
  "BUILDER_LEAD",
  "BUILDER_ENGINEER",
  "BUILDER_REVIEWER",
  "INDEPENDENT_REVIEWER",
] as const;

export type OrganizationType = "builder" | "reviewer";

/**
 * A resolved caller. Built once per request from credentials plus membership,
 * and passed to every handler — no handler re-derives authority from headers.
 */
export interface ActorContext {
  readonly userId: string;
  readonly tenantId: string;
  readonly organizationId: string;
  readonly projectId: string;
  readonly role: WorkspaceRole;
  /** Ownership is granted per project, so it is distinct from the role. */
  readonly isProjectOwner: boolean;
  readonly correlationId: string;
}
