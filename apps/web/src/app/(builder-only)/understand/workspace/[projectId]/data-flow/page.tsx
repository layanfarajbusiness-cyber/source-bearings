import * as React from 'react';

import { DataFlowScreen } from '../../../../../../features/builder-only/data-flow';

export const metadata = { title: 'Data Flow · Source Bearings' };

export default async function BuilderOnlyDataFlowPage({
  params,
  searchParams,
}: {
  params: Promise<{ projectId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}): Promise<React.JSX.Element> {
  const [{ projectId }, query] = await Promise.all([params, searchParams]);
  const snapshot = typeof query.snapshot === 'string' ? query.snapshot : undefined;

  return <DataFlowScreen projectId={projectId} snapshot={snapshot} query={query} />;
}
