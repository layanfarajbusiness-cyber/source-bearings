import * as React from 'react';

import { ConnectRepositoriesScreen } from '../../../../features/repository-context/components/ConnectRepositoriesScreen';
import { REPOSITORIES_PAGE } from '../../../../features/repository-context/navigation';

export const metadata = { title: `${REPOSITORIES_PAGE.title} · Source Bearings` };

/**
 * Tenant-scoped, not project-scoped: connecting a repository is what creates a
 * workspace, so this page sits outside the workspace shell and is where every
 * workspace is opened from.
 */
export const dynamic = 'force-dynamic';

function first(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

export default async function RepositoriesPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}): Promise<React.JSX.Element> {
  const params = await searchParams;

  return (
    <ConnectRepositoriesScreen
      outcome={{
        connected: first(params.connected),
        disconnected: first(params.disconnected),
        runStarted: first(params.run_started),
        connection: first(params.connection),
        errorCode: first(params.connection_error),
      }}
    />
  );
}
