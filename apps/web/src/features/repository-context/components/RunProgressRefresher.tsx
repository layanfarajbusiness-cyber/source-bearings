'use client';

import * as React from 'react';
import { useRouter } from 'next/navigation';

/**
 * Re-reads the page while a run is in flight.
 *
 * A workspace run finishes on the server without telling the browser, so
 * without this the reader would sit on "Building workspace" until they thought
 * to refresh — and would reasonably conclude it had hung. It re-reads on an
 * interval and stops the moment nothing is running, so a settled page makes no
 * requests at all.
 *
 * Deliberately a refresh rather than a client-side fetch: the server component
 * above already knows how to render every state, and duplicating that in the
 * browser would create a second, drifting answer to "what is happening".
 */
export function RunProgressRefresher({
  active,
  intervalMs = 4000,
}: {
  /** True while at least one run has not settled. */
  active: boolean;
  intervalMs?: number;
}): null {
  const router = useRouter();

  React.useEffect(() => {
    if (!active) return;

    const timer = setInterval(() => router.refresh(), intervalMs);
    return () => clearInterval(timer);
  }, [active, intervalMs, router]);

  return null;
}
