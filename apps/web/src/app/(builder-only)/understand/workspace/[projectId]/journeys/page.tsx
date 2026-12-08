import * as React from 'react';

import { JourneysScreen } from '../../../../../../features/builder-only/journeys';

export const metadata = { title: 'Journeys · Source Bearings' };

/**
 * The whole journey view lives in the URL — search, filters, the open
 * journey, the selected step, the storyboard's orientation and zoom, and both
 * ends of a path search — so the search parameters are passed through rather
 * than read into component state. A storyboard with one step open is a link
 * somebody else opens and sees the same thing.
 */
export default async function BuilderOnlyJourneysPage({
  params,
  searchParams,
}: {
  params: Promise<{ projectId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}): Promise<React.JSX.Element> {
  const [{ projectId }, query] = await Promise.all([params, searchParams]);
  const snapshot = typeof query.snapshot === 'string' ? query.snapshot : undefined;

  return <JourneysScreen projectId={projectId} snapshot={snapshot} query={query} />;
}
