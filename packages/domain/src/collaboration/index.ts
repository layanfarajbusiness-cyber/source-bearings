/**
 * Procli tenancy and repository substrate — tenants, organizations, users,
 * projects and their memberships, connected repositories and the snapshots
 * analysed from them.
 *
 * This module is pure: types and the rules over them, with no filesystem,
 * network, database or clock.
 */

// Errors
export {
  CollaborationError,
  COLLABORATION_ERROR_STATUS,
  RETRYABLE_COLLABORATION_ERRORS,
  collaborationError,
  collaborationErrorResponse,
  defaultMessageFor,
  type CollaborationErrorCode,
  type CollaborationErrorDetail,
  type CollaborationErrorResponse,
  type CollaborationFailureOptions,
  type CollaborationFieldError,
} from "./substrate/errors";

// Snapshots
export {
  EMPTY_ANALYSIS_COVERAGE,
  githubInstallationReference,
  installationIdFromReference,
  type AnalysisCoverage,
  type ProviderInstallation,
  type RepositoryConnectionStatus,
  type RepositoryProvider,
  type RepositoryRef,
  type RepositorySnapshot,
  type RepositoryVisibility,
} from "./substrate/snapshot.types";

// Identity
export {
  WORKSPACE_ROLES,
  type ActorContext,
  type OrganizationType,
  type WorkspaceRole,
} from "./identity/actor.types";
export {
  PROJECT_STATUSES,
  isActiveMembership,
  type CollaborationUser,
  type MembershipStatus,
  type Organization,
  type Project,
  type ProjectMembership,
  type ProjectStatus,
  type Tenant,
  type TenantMembership,
  type TenantStatus,
  type UserStatus,
} from "./identity/tenancy.types";
