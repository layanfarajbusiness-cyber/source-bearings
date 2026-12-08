/**
 * Preview personas, shared by the API and the frontend.
 *
 * Preview mode authenticates with one shared secret and picks *which* seeded
 * persona the request acts as, so both ends need the same list: the frontend to
 * render the switcher, the API to resolve the header it sends. Two copies would
 * drift, and the failure would be a persona the UI offers and the API does not
 * recognise — which resolves to the default and silently shows the wrong
 * workspace.
 *
 * The security reasoning for the mode as a whole lives in
 * `apps/api/src/auth/preview-access.ts`. This module is only the vocabulary.
 */

export interface PreviewIdentity {
  /** Stable synthetic id, used wherever a Clerk user id would be. */
  readonly id: string;
  readonly label: string;
  readonly email: string;
  readonly description: string;
}

/**
 * The shortest access secret worth calling one.
 *
 * 48 characters, not the 32 the key pepper requires: the pepper is mixed with
 * per-key material, whereas this single string is the entire authentication
 * boundary of a preview deployment. A guessable one opens every workspace in
 * the database.
 */
export const MIN_PREVIEW_SECRET_LENGTH = 48;

/** The header naming which persona a request acts as. */
export const PREVIEW_IDENTITY_HEADER = 'x-procli-preview-identity';

/** The cookie the frontend stores the chosen persona in. */
export const PREVIEW_IDENTITY_COOKIE = 'procli_preview_identity';

/** The cookie holding proof that the access secret was presented. */
export const PREVIEW_SESSION_COOKIE = 'procli_preview_session';

/**
 * Two personas, each with its own workspace.
 *
 * The second is there so a preview deployment can show that one workspace
 * never sees another's repositories — the tenant boundary is the one property
 * a single identity cannot exercise. The ids carry a `preview_` prefix so a
 * synthetic workspace is recognisable as one in any table, log or export.
 *
 * The `.invalid` domain is reserved by RFC 2606 and can never be delivered to,
 * so a preview account cannot be confused for — or accidentally mailed as — a
 * real person.
 */
export const PREVIEW_IDENTITIES: readonly PreviewIdentity[] = [
  {
    id: 'preview_builder',
    label: 'Builder',
    email: 'builder@preview.invalid',
    description: 'Connects repositories and reads how each application is built.',
  },
  {
    id: 'preview_second_builder',
    label: 'Second builder',
    email: 'second-builder@preview.invalid',
    description: 'A separate workspace, for checking that workspaces stay apart.',
  },
] as const;

/** Resolves a requested persona id, falling back to the first. */
export function previewIdentity(id: string | null | undefined): PreviewIdentity {
  const found = PREVIEW_IDENTITIES.find((identity) => identity.id === id);
  return found ?? PREVIEW_IDENTITIES[0]!;
}
