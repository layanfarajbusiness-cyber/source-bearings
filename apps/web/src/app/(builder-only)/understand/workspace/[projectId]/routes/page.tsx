import * as React from 'react';

import { RouteWorkspaceScreen } from '../../../../../../features/builder-only/routes';

export const metadata = { title: 'Routes · Source Bearings' };

/**
 * The whole workspace state lives in the URL — search, filters, expansion and
 * the open route — so the search parameters are passed through rather than
 * read into component state. A filtered, searched view with one route open is
 * a link somebody else opens and sees the same thing.
 */
export default async function BuilderOnlyRoutesPage({
  params,
  searchParams,
}: {
  params: Promise<{ projectId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}): Promise<React.JSX.Element> {
  const [{ projectId }, query] = await Promise.all([params, searchParams]);
  const snapshot = typeof query.snapshot === 'string' ? query.snapshot : undefined;

  return <RouteWorkspaceScreen projectId={projectId} snapshot={snapshot} query={query} />;
}
