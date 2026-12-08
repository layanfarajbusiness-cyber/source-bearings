import 'server-only';

import { createHash, timingSafeEqual } from 'node:crypto';
import { cookies } from 'next/headers';

import {
  MIN_PREVIEW_SECRET_LENGTH,
  PREVIEW_IDENTITY_COOKIE,
  PREVIEW_SESSION_COOKIE,
  previewIdentity,
  type PreviewIdentity,
} from '@procli/contracts';

/**
 * The frontend half of preview mode.
 *
 * Preview mode swaps the identity provider for one shared secret typed into a
 * form. The reasoning for the mode — and for how deliberately awkward its gate
 * is — lives in `apps/api/src/auth/preview-access.ts`. This module only has to
 * answer three questions: is the mode on, has this browser presented the
 * secret, and which persona is it acting as.
 *
 * **The secret never reaches the browser.** What is stored in the cookie is a
 * digest derived from it, which the server recomputes to verify. That means a
 * stolen cookie is worth no more than access to the deployment it came from —
 * it cannot be pasted into a second one, and it cannot be read back out as the
 * secret itself.
 */

/** Whether preview mode is configured, from this process's point of view. */
export function previewEnabled(): boolean {
  return process.env.PROCLI_PREVIEW_MODE?.trim() === '1' && previewSecret() !== null;
}

function previewSecret(): string | null {
  const secret = process.env.PROCLI_PREVIEW_SECRET?.trim() ?? '';
  return secret.length >= MIN_PREVIEW_SECRET_LENGTH ? secret : null;
}

/**
 * The cookie value proving the secret was presented.
 *
 * A digest rather than the secret, and domain-separated by a fixed label so the
 * value cannot double as anything else derived from the same secret.
 */
function sessionToken(secret: string): string {
  return createHash('sha256').update(`procli.preview.session:${secret}`, 'utf8').digest('hex');
}

function constantTimeEquals(a: string, b: string): boolean {
  const left = createHash('sha256').update(a, 'utf8').digest();
  const right = createHash('sha256').update(b, 'utf8').digest();
  return timingSafeEqual(left, right);
}

/** Whether a submitted secret is the configured one. */
export function previewSecretMatches(submitted: string): boolean {
  const secret = previewSecret();
  return secret !== null && constantTimeEquals(submitted.trim(), secret);
}

/** The cookie to set once the secret has been accepted. */
export function previewSessionCookie(): { name: string; value: string } | null {
  const secret = previewSecret();
  return secret === null ? null : { name: PREVIEW_SESSION_COOKIE, value: sessionToken(secret) };
}

/** Whether this request carries a valid preview session. */
export async function previewSessionActive(): Promise<boolean> {
  const secret = previewSecret();
  if (secret === null) return false;
  const presented = (await cookies()).get(PREVIEW_SESSION_COOKIE)?.value;
  return typeof presented === 'string' && constantTimeEquals(presented, sessionToken(secret));
}

/**
 * The persona this request is acting as.
 *
 * Unauthenticated on purpose: with a valid session, being any persona is the
 * feature. So the selection is an ordinary cookie and an unknown value falls
 * back to the first persona rather than failing — there is nothing to protect
 * here that the session cookie does not already protect.
 */
export async function currentPreviewIdentity(): Promise<PreviewIdentity> {
  return previewIdentity((await cookies()).get(PREVIEW_IDENTITY_COOKIE)?.value ?? null);
}

/**
 * Headers that authenticate a server-to-API call in preview mode.
 *
 * Empty when there is no valid session. Returning nothing rather than throwing
 * keeps the failure on the path the UI already handles: the API answers 401,
 * `apiGet` turns that into a named unavailability, and the page says the
 * section could not be loaded instead of crashing.
 */
export async function previewRequestHeaders(): Promise<Record<string, string>> {
  const secret = previewSecret();
  if (secret === null || !(await previewSessionActive())) return {};
  const identity = await currentPreviewIdentity();
  return {
    authorization: `Bearer ${secret}`,
    'x-procli-preview-identity': identity.id,
  };
}
