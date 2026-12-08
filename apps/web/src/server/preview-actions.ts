'use server';

import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';

import { PREVIEW_IDENTITY_COOKIE, PREVIEW_SESSION_COOKIE, previewIdentity } from '@procli/contracts';

import { previewEnabled, previewSecretMatches, previewSessionCookie } from './preview';

/**
 * The three preview session actions: sign in, switch persona, sign out.
 *
 * Every one of them re-checks `previewEnabled()` first. A server action is a
 * routable endpoint, so a build that once had preview mode on must not leave
 * behind a way to mint a session after it has been turned off.
 */

/** How long a preview session lasts. */
const SESSION_MAX_AGE_SECONDS = 60 * 60 * 12;

function cookieOptions(): {
  httpOnly: boolean;
  secure: boolean;
  sameSite: 'lax';
  path: string;
  maxAge: number;
} {
  return {
    httpOnly: true,
    // Off only where there is no HTTPS to require. A cookie marked secure on
    // plain-HTTP localhost is simply never sent, which reads as "the secret
    // did not work".
    secure: process.env.NODE_ENV === 'production',
    // `lax` rather than `strict`: strict would drop the cookie on the redirect
    // back from GitHub's app-installation flow, and connecting a repository is
    // the main thing preview mode exists to exercise.
    sameSite: 'lax',
    path: '/',
    maxAge: SESSION_MAX_AGE_SECONDS,
  };
}

export async function signInWithPreviewSecret(
  _previous: { error: string } | null,
  formData: FormData,
): Promise<{ error: string } | null> {
  if (!previewEnabled()) return { error: 'Preview access is not enabled on this deployment.' };

  const submitted = String(formData.get('secret') ?? '');
  if (!previewSecretMatches(submitted)) {
    // Deliberately one message for both empty and wrong. Distinguishing them
    // tells someone probing the form which half of the guess was right.
    return { error: 'That access secret was not accepted.' };
  }

  const session = previewSessionCookie();
  if (!session) return { error: 'Preview access is not enabled on this deployment.' };

  const jar = await cookies();
  jar.set(session.name, session.value, cookieOptions());

  redirect('/understand/repositories');
}

export async function switchPreviewIdentity(formData: FormData): Promise<void> {
  if (!previewEnabled()) return;

  const identity = previewIdentity(String(formData.get('identity') ?? ''));
  const jar = await cookies();
  // Readable by the client on purpose: it selects a persona, and with a valid
  // session every persona is reachable by design. There is nothing here that
  // the session cookie is not already the gate for.
  jar.set(PREVIEW_IDENTITY_COOKIE, identity.id, { ...cookieOptions(), httpOnly: false });

  redirect('/understand/repositories');
}

export async function signOutOfPreview(): Promise<void> {
  const jar = await cookies();
  jar.delete(PREVIEW_SESSION_COOKIE);
  jar.delete(PREVIEW_IDENTITY_COOKIE);
  redirect('/sign-in');
}
