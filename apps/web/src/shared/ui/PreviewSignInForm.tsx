'use client';

import * as React from 'react';
import { useActionState } from 'react';

import { signInWithPreviewSecret } from '../../server/preview-actions';

/**
 * The whole of preview sign-in: one secret, one field.
 *
 * `type="password"` and `autoComplete="off"` because the value is a deployment
 * credential rather than a personal one — offering to save it in a password
 * manager under this site's name would spread a secret that is meant to live in
 * exactly one place.
 *
 * The action returns its error rather than throwing so a wrong secret re-renders
 * the form with a message, instead of replacing the page with an error boundary
 * the user cannot retry from.
 */
export function PreviewSignInForm(): React.JSX.Element {
  const [state, action, pending] = useActionState(signInWithPreviewSecret, null);

  return (
    <form action={action} className="pc-preview-signin">
      <label htmlFor="preview-secret">Access secret</label>
      <input
        id="preview-secret"
        name="secret"
        type="password"
        autoComplete="off"
        spellCheck={false}
        required
        aria-describedby={state?.error ? 'preview-secret-error' : undefined}
        aria-invalid={state?.error ? true : undefined}
      />

      {state?.error ? (
        <p id="preview-secret-error" role="alert" className="pc-form-error">
          {state.error}
        </p>
      ) : null}

      <button type="submit" className="pc-button" disabled={pending}>
        {pending ? 'Checking…' : 'Enter'}
      </button>
    </form>
  );
}
