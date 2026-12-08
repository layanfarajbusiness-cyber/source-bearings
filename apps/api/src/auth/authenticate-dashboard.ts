import type { IncomingMessage } from 'node:http';
import { createClerkClient, verifyToken } from '@clerk/backend';

import type { SaasActor, SaasStore } from '@procli/persistence/saas/saas-store';
import type { ApiRuntimeConfig } from '../bootstrap/env/runtime';
import { DashboardAuthError } from './dashboard-auth-error';
import { authenticatePreviewRequest } from './preview-access';

export { DashboardAuthError };

function bearer(request: IncomingMessage): string {
  const value = request.headers.authorization;
  if (!value?.startsWith('Bearer ')) {
    throw new DashboardAuthError(401, 'CLERK_AUTHENTICATION_REQUIRED', 'A valid Clerk session is required.');
  }
  const token = value.slice('Bearer '.length).trim();
  if (!token) throw new DashboardAuthError(401, 'CLERK_AUTHENTICATION_REQUIRED', 'A valid Clerk session is required.');
  return token;
}

function claim(payload: Record<string, unknown>, name: string): string | null {
  const value = payload[name];
  return typeof value === 'string' && value.length > 0 ? value : null;
}

export async function authenticateDashboardRequest(input: {
  request: IncomingMessage;
  store: SaasStore;
  config: ApiRuntimeConfig;
}): Promise<SaasActor> {
  /*
   * Preview mode replaces this path rather than backing it up.
   *
   * The branch is first and unconditional on the configuration, never on the
   * outcome of a Clerk check. A fallback — try Clerk, accept the shared secret
   * if it fails — would mean a deployment that still had the variable set
   * accepted the secret in place of any real session, which is the failure this
   * whole feature has to avoid.
   */
  if (input.config.preview) {
    return authenticatePreviewRequest({
      request: input.request,
      store: input.store,
      preview: input.config.preview,
    });
  }

  let payload: Record<string, unknown>;
  try {
    payload = await verifyToken(bearer(input.request), {
      secretKey: input.config.clerkSecretKey,
      ...(input.config.clerkJwtKey ? { jwtKey: input.config.clerkJwtKey } : {}),
      authorizedParties: input.config.clerkAuthorizedParties,
    }) as Record<string, unknown>;
  } catch (error) {
    if (error instanceof DashboardAuthError) throw error;
    throw new DashboardAuthError(401, 'CLERK_SESSION_INVALID', 'The Clerk session is invalid or expired. If this deployment is meant to run in preview mode, this API is not: it has no PROCLI_PREVIEW_MODE/PROCLI_PREVIEW_SECRET set.');
  }

  const clerkUserId = claim(payload, 'sub');
  if (!clerkUserId || claim(payload, 'sts') === 'pending') {
    throw new DashboardAuthError(401, 'CLERK_SESSION_INVALID', 'The Clerk session is not active.');
  }
  const clerkOrganizationId = claim(payload, 'org_id');

  let actor = await input.store.resolveClerkActor(clerkUserId, clerkOrganizationId);
  if (!actor && !clerkOrganizationId) {
    const clerk = createClerkClient({ secretKey: input.config.clerkSecretKey });
    const user = await clerk.users.getUser(clerkUserId);
    const primary = user.primaryEmailAddress;
    if (!primary || primary.verification?.status !== 'verified') {
      throw new DashboardAuthError(403, 'EMAIL_NOT_VERIFIED', 'A verified email address is required.');
    }
    await input.store.provisionClerkUser({
      clerkUserId,
      email: primary.emailAddress,
      displayName: [user.firstName, user.lastName].filter(Boolean).join(' ') || primary.emailAddress.split('@')[0] || 'Procli user',
      emailVerified: true,
    });
    actor = await input.store.resolveClerkActor(clerkUserId, null);
  }

  if (!actor) {
    throw new DashboardAuthError(
      403,
      clerkOrganizationId ? 'ORGANIZATION_MEMBERSHIP_REQUIRED' : 'WORKSPACE_NOT_AVAILABLE',
      'The signed-in user does not have an active membership in this workspace.',
    );
  }
  return actor;
}
