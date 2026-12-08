import * as React from 'react';
import Link from 'next/link';
import { redirect } from 'next/navigation';

import { apiGet } from '../../server/api-client';
import { currentPreviewIdentity, previewEnabled, previewSessionActive } from '../../server/preview';

type SessionView = {
  actor: { tenantId: string; workspaceType: 'personal' | 'organization' };
  workspaces: Array<{ tenantId: string; name: string; workspaceType: string }>;
};

/**
 * Preview onboarding is a confirmation, not a setup step.
 *
 * A persona's workspace is provisioned by the API the first time that persona
 * makes a request — through the same path a Clerk user takes — so by the time
 * this page can read `/v1/session` the workspace already exists. There is no
 * organization to create because preview mode has no organization directory to
 * create one in.
 */
async function PreviewOnboarding(): Promise<React.JSX.Element> {
  if (!(await previewSessionActive())) redirect('/sign-in');

  const identity = await currentPreviewIdentity();
  const current = await apiGet<SessionView>('/v1/session', { revalidate: 0 });

  if (current.status !== 'OK') {
    return (
      <main className="pc-main"><div className="pc-page">
        <h1>Preparing your workspace…</h1>
        <p>The API could not be read, so the workspace for the {identity.label} persona has not been confirmed yet.</p>
        <p className="pc-muted">{current.code}: {current.message}</p>
      </div></main>
    );
  }

  return (
    <main className="pc-main"><div className="pc-page">
      <h1>Your {identity.label.toLowerCase()} workspace is ready.</h1>
      <p>You are acting as the {identity.label} persona. Switch personas from the bar at the top of the page.</p>
      <ul>
        {current.data.workspaces.map((workspace) => (
          <li key={workspace.tenantId}>{workspace.name} — {workspace.workspaceType}</li>
        ))}
      </ul>
      <Link href="/understand/repositories">Connect a repository</Link>
    </div></main>
  );
}

export default async function OnboardingPage(): Promise<React.JSX.Element> {
  if (previewEnabled()) return PreviewOnboarding();

  const { auth } = await import('@clerk/nextjs/server');
  const { CreateOrganization, OrganizationList } = await import('@clerk/nextjs');

  const session = await auth();
  if (!session.userId) redirect('/sign-in');
  const current = await apiGet<SessionView>('/v1/session', { revalidate: 0 });

  if (current.status === 'OK' && current.data.workspaces.length > 0) {
    return (
      <main className="pc-main"><div className="pc-page">
        <h1>Your workspace is ready.</h1>
        <p>Select your personal workspace or a Clerk organization, then connect a repository.</p>
        <OrganizationList hidePersonal={false} afterSelectOrganizationUrl="/understand/repositories" afterSelectPersonalUrl="/understand/repositories" />
        <CreateOrganization afterCreateOrganizationUrl="/onboarding" />
      </div></main>
    );
  }

  return (
    <main className="pc-main"><div className="pc-page">
      <h1>Preparing your workspace…</h1>
      <p>Your verified account is signed in, but workspace synchronization has not completed. If you selected an organization, its Clerk membership webhook must arrive first.</p>
    </div></main>
  );
}
