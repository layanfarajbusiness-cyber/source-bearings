import * as React from 'react';

import { previewEnabled } from '../../server/preview';

/**
 * Picks the account bar that matches the deployment's authenticator.
 *
 * A server component, so the choice is made from server-only configuration and
 * the unused half is never sent to the browser. Clerk's controls are imported
 * lazily for the same reason the API's Clerk branch is unreachable in preview
 * mode: a preview deployment holds no Clerk keys, and a static import would
 * pull a provider that throws on render into the bundle regardless.
 */
export async function AccountControls(): Promise<React.JSX.Element | null> {
  if (previewEnabled()) {
    const { PreviewAccountControls } = await import('./PreviewAccountControls');
    return <PreviewAccountControls />;
  }

  const { ClerkAccountControls } = await import('./ClerkAccountControls');
  return <ClerkAccountControls />;
}
