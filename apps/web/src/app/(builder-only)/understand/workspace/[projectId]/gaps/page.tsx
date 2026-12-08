import * as React from 'react';

import { GapsScreen } from '../../../../../../features/builder-only/gaps';

export const metadata = { title: 'Gaps · Source Bearings' };

export default async function BuilderOnlyGapsPage({
  params,
  searchParams,
}: {
  params: Promise<{ projectId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}): Promise<React.JSX.Element> {
  const [{ projectId }, query] = await Promise.all([params, searchParams]);
  const snapshot = typeof query.snapshot === 'string' ? query.snapshot : undefined;

  return <GapsScreen projectId={projectId} snapshot={snapshot} query={query} />;
}
