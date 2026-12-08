import * as React from 'react';

import { OverviewScreen } from '../../../../../features/builder-only/overview';

export const metadata = { title: 'Overview · Source Bearings' };

export default async function BuilderOnlyOverviewPage({
  params,
  searchParams,
}: {
  params: Promise<{ projectId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}): Promise<React.JSX.Element> {
  const [{ projectId }, query] = await Promise.all([params, searchParams]);
  const text = (key: string): string | undefined =>
    typeof query[key] === 'string' ? query[key] : undefined;

  return (
    <OverviewScreen
      projectId={projectId}
      snapshot={text('snapshot')}
      // The selected application lives in the URL, so a link to one
      // application's overview reopens that application rather than the
      // repository summary.
      application={text('app')}
      tree={text('tree') === 'structure' ? 'structure' : undefined}
      scan={text('scan')}
      scanError={text('scan_error')}
    />
  );
}
