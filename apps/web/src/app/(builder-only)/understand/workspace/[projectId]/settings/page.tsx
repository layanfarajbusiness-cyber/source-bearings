import * as React from 'react';

import { SettingsScreen } from '../../../../../../features/builder-only/settings';

export const metadata = { title: 'Settings · Source Bearings' };

/** Read on every request: this page is where a scan is started and watched. */
export const dynamic = 'force-dynamic';

function first(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

export default async function WorkspaceSettingsPage({
  params,
  searchParams,
}: {
  params: Promise<{ projectId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}): Promise<React.JSX.Element> {
  const [{ projectId }, query] = await Promise.all([params, searchParams]);

  return (
    <SettingsScreen
      projectId={projectId}
      outcome={{
        runStarted: first(query.run_started),
        errorCode: first(query.connection_error),
      }}
    />
  );
}
