import * as React from 'react';

import { previewEnabled } from '../../../../server/preview';

export const metadata = { title: 'Sign in · Source Bearings' };

export default async function SignInPage(): Promise<React.JSX.Element> {
  if (previewEnabled()) {
    const { PreviewSignInForm } = await import('../../../../shared/ui/PreviewSignInForm');
    return (
      <main className="pc-main">
        <div className="pc-page" aria-label="Enter the Source Bearings preview">
          <h1>Preview access</h1>
          <p>
            This deployment runs in preview mode: there are no user accounts, only a shared access
            secret. Anyone holding it can act as any persona, so it is not suitable for real
            customer data.
          </p>
          <PreviewSignInForm />
        </div>
      </main>
    );
  }

  const { SignIn } = await import('@clerk/nextjs');
  return (
    <main className="pc-main">
      <div className="pc-page" aria-label="Sign in to Source Bearings">
        <SignIn path="/sign-in" routing="path" signUpUrl="/sign-up" fallbackRedirectUrl="/onboarding" />
      </div>
    </main>
  );
}
