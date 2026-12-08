'use client';

import * as React from 'react';
import { OrganizationSwitcher, Show, SignInButton, UserButton } from '@clerk/nextjs';

export function ClerkAccountControls(): React.JSX.Element {
  return (
    <header className="pc-account-controls" aria-label="Account and workspace controls">
      <Show when="signed-in">
        <OrganizationSwitcher
          hidePersonal={false}
          afterSelectOrganizationUrl="/understand/repositories"
          afterSelectPersonalUrl="/understand/repositories"
          afterCreateOrganizationUrl="/onboarding"
        />
        <UserButton />
      </Show>
      <Show when="signed-out">
        <SignInButton mode="redirect">
          <button type="button" className="pc-button pc-button--secondary">Sign in</button>
        </SignInButton>
      </Show>
    </header>
  );
}
