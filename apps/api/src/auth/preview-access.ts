import { createHash, timingSafeEqual } from 'node:crypto';
import type { IncomingMessage } from 'node:http';

import { MIN_PREVIEW_SECRET_LENGTH, PREVIEW_IDENTITY_HEADER, previewIdentity } from '@procli/contracts';
import type { SaasActor, SaasStore } from '@procli/persistence/saas/saas-store';

import { DashboardAuthError } from './dashboard-auth-error';

/**
 * Preview access: one shared secret instead of an identity provider.
 *
 * This exists so the product can be exercised end to end without standing up
 * Clerk. It is not a lighter authentication scheme — it is **no** user
 * authentication at all. Anyone holding the secret is every persona at once,
 * and switching between them is a request header. That is the point (a single
 * fixed identity could not show that two workspaces stay apart) and it is also
 * exactly why the gate below is deliberately awkward.
 *
 * What it deliberately does *not* do:
 *
 *   - It does not weaken tenant isolation. Each persona provisions a real
 *     workspace through the same `procli_provision_clerk_user` path a Clerk
 *     user takes, gets its own tenant, and is subject to the same row-level
 *     security. Preview mode changes who you are allowed to be, never what
 *     the tenant you are may see.
 *   - It does not grant roles. The persona's role comes from its membership
 *     row like anyone else's.
 *   - It is not a fallback. If preview mode is off, none of this code runs;
 *     if it is on, Clerk is not consulted. There is no path where a failed
 *     Clerk verification quietly lands here.
 */

/** The two-variable gate. Both must be set, on purpose. */
export interface PreviewConfig {
  readonly secret: string;
}

/**
 * Reads the gate, or nothing.
 *
 * Two variables rather than one. A long secret alone would mean a value left
 * behind in an environment — copied from a staging config, inherited by a
 * cloned service — silently disables authentication on whatever it lands in.
 * Requiring an explicit `PROCLI_PREVIEW_MODE=1` alongside it means turning
 * this on is always a decision someone made in the same breath, not a leftover.
 *
 * A too-short secret is a hard failure rather than a silent downgrade to Clerk:
 * an operator who set these variables intends preview mode, and quietly running
 * something else would leave them staring at a Clerk sign-in they did not ask
 * for while wondering why their secret does nothing.
 */
export function readPreviewConfig(env: NodeJS.ProcessEnv): { preview?: PreviewConfig } {
  if (env.PROCLI_PREVIEW_MODE?.trim() !== '1') return {};
  const secret = env.PROCLI_PREVIEW_SECRET?.trim() ?? '';
  if (secret.length < MIN_PREVIEW_SECRET_LENGTH) return {};
  return { preview: { secret } };
}

/** The problems a half-configured preview gate should report at startup. */
export function collectPreviewProblems(env: NodeJS.ProcessEnv): string[] {
  if (env.PROCLI_PREVIEW_MODE?.trim() !== '1') return [];
  const secret = env.PROCLI_PREVIEW_SECRET?.trim() ?? '';
  if (secret.length === 0) {
    // The matching requirement belongs in the message, not only in the docs:
    // setting it on one service and not the other trades this failure for a
    // 401 on the next deploy, which is a whole round to discover.
    return [
      'PROCLI_PREVIEW_SECRET is required when PROCLI_PREVIEW_MODE=1. ' +
        `It must be at least ${MIN_PREVIEW_SECRET_LENGTH} characters, and identical on the API and web services.`,
    ];
  }
  if (secret.length < MIN_PREVIEW_SECRET_LENGTH) {
    return [
      `PROCLI_PREVIEW_SECRET must contain at least ${MIN_PREVIEW_SECRET_LENGTH} characters, ` +
        'and must be identical on the API and web services.',
    ];
  }
  return [];
}

/**
 * Constant-time comparison that does not leak length.
 *
 * `timingSafeEqual` throws on differing lengths, so comparing the raw strings
 * would turn a length mismatch into a distinguishable failure. Digesting first
 * makes both sides 32 bytes whatever was presented.
 */
function secretMatches(presented: string, expected: string): boolean {
  const a = createHash('sha256').update(presented, 'utf8').digest();
  const b = createHash('sha256').update(expected, 'utf8').digest();
  return timingSafeEqual(a, b);
}

function header(request: IncomingMessage, name: string): string | undefined {
  const value = request.headers[name];
  return Array.isArray(value) ? value[0] : value;
}

/**
 * Authenticates a preview request and returns the persona's real actor.
 *
 * The persona is provisioned through the ordinary path rather than
 * special-cased, so what is being tested is the actual workspace machinery —
 * tenant, collaboration user, membership, role — and not a stub that behaves
 * differently from the thing it stands in for.
 */
export async function authenticatePreviewRequest(input: {
  request: IncomingMessage;
  store: SaasStore;
  preview: PreviewConfig;
}): Promise<SaasActor> {
  /*
   * The codes name the authenticator, not just the outcome.
   *
   * Both authenticators reject a bad credential with 401, and while they shared
   * one `SESSION_INVALID` there was no way to tell "this API is in Clerk mode
   * and read your shared secret as a malformed token" from "this API is in
   * preview mode and your two services hold different secrets". Those have
   * completely different fixes, and the pair is the single most common way a
   * two-service preview deployment is misconfigured — so the code says which.
   */
  const authorization = header(input.request, 'authorization');
  if (!authorization?.startsWith('Bearer ')) {
    throw new DashboardAuthError(401, 'PREVIEW_SECRET_REQUIRED', 'The preview access secret is required.');
  }

  const presented = authorization.slice('Bearer '.length).trim();
  if (!presented || !secretMatches(presented, input.preview.secret)) {
    throw new DashboardAuthError(
      401,
      'PREVIEW_SECRET_REJECTED',
      'The preview access secret does not match the one this API is configured with. Both services must hold the same value.',
    );
  }

  const identity = previewIdentity(header(input.request, PREVIEW_IDENTITY_HEADER)?.trim());

  let actor = await input.store.resolveClerkActor(identity.id, null);
  if (!actor) {
    // Idempotent: `procli_provision_clerk_user` derives every id from the
    // subject and upserts, so a persona that already exists is re-activated
    // rather than duplicated.
    await input.store.provisionClerkUser({
      clerkUserId: identity.id,
      email: identity.email,
      displayName: `Preview ${identity.label}`,
      emailVerified: true,
    });
    actor = await input.store.resolveClerkActor(identity.id, null);
  }

  if (!actor) {
    throw new DashboardAuthError(403, 'WORKSPACE_NOT_AVAILABLE', 'The preview workspace could not be prepared.');
  }
  return actor;
}
