import * as React from 'react';

import { PREVIEW_IDENTITIES } from '@procli/contracts';

import { currentPreviewIdentity, previewSessionActive } from '../../server/preview';
import { signOutOfPreview, switchPreviewIdentity } from '../../server/preview-actions';

/**
 * The account bar in preview mode: which persona you are, and how to stop.
 *
 * Each persona has its own workspace, so switching shows that one workspace
 * never sees another's repositories. Switching is a form post rather than
 * client state so the server rebuilds the page as the new persona, with the
 * new persona's tenant, rather than re-labelling the old one's data.
 *
 * The banner is not decoration. Preview mode has no user authentication, and
 * anyone looking at a screenshot of this app should be able to tell that from
 * the screenshot.
 */
export async function PreviewAccountControls(): Promise<React.JSX.Element | null> {
  if (!(await previewSessionActive())) return null;

  const active = await currentPreviewIdentity();

  return (
    <header className="pc-account-controls" aria-label="Preview account controls">
      <p className="pc-preview-banner" role="status">
        <strong>Preview mode.</strong> Access is one shared secret and no user accounts. Not for
        real customer data.
      </p>

      <form action={switchPreviewIdentity} className="pc-preview-identity">
        <label htmlFor="preview-identity">Acting as</label>
        <select id="preview-identity" name="identity" defaultValue={active.id}>
          {PREVIEW_IDENTITIES.map((identity) => (
            <option key={identity.id} value={identity.id}>
              {identity.label} — {identity.description}
            </option>
          ))}
        </select>
        <button type="submit" className="pc-button pc-button--secondary">
          Switch
        </button>
      </form>

      <form action={signOutOfPreview}>
        <button type="submit" className="pc-button pc-button--secondary">
          Sign out
        </button>
      </form>
    </header>
  );
}
