import * as React from 'react';
import Link from 'next/link';

import { previewEnabled } from '../../../../server/preview';

export const metadata = { title: 'Create account · Source Bearings' };

export default async function SignUpPage(): Promise<React.JSX.Element> {
  // There is nothing to sign up for in preview mode — the personas are seeded,
  // and the access secret is the only credential. Saying so is better than
  // routing to a form that cannot create anything.
  if (previewEnabled()) {
    return (
      <main className="pc-main">
        <div className="pc-page" aria-label="Account creation is unavailable">
          <h1>No accounts to create</h1>
          <p>
            This deployment runs in preview mode. Its personas are seeded, and access is a single
            shared secret rather than an account.
          </p>
          <Link href="/sign-in">Enter with the access secret</Link>
        </div>
      </main>
    );
  }

  const { SignUp } = await import('@clerk/nextjs');
  return (
    <main className="pc-main">
      <div className="pc-page" aria-label="Create a Source Bearings account">
        <SignUp path="/sign-up" routing="path" signInUrl="/sign-in" fallbackRedirectUrl="/onboarding" />
      </div>
    </main>
  );
}
