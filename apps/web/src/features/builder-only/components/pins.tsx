'use client';

import * as React from 'react';

/**
 * Routes a reader has pinned for attention, kept in this browser.
 *
 * A personal bookmark, not a finding: nothing here is written to the project,
 * nobody else sees it, and it says nothing about the route beyond "I wanted to
 * come back to this". That is why it lives in local storage rather than beside
 * the analysis — a pin stored with the snapshot would read to the next person
 * as something Source Bearings concluded.
 */
export interface PinnedRoute {
  readonly subjectId: string;
  readonly label: string;
  readonly kind?: string;
}

const EVENT = 'procli:pins';

function storageKey(projectId: string): string {
  return `procli.pins.${projectId}`;
}

function read(projectId: string): PinnedRoute[] {
  try {
    const raw = window.localStorage.getItem(storageKey(projectId));
    const parsed: unknown = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed)
      ? parsed.filter(
          (entry): entry is PinnedRoute =>
            typeof entry === 'object' &&
            entry !== null &&
            typeof (entry as PinnedRoute).subjectId === 'string' &&
            typeof (entry as PinnedRoute).label === 'string',
        )
      : [];
  } catch {
    return [];
  }
}

function write(projectId: string, pins: readonly PinnedRoute[]): void {
  try {
    window.localStorage.setItem(storageKey(projectId), JSON.stringify(pins));
  } catch {
    /* Storage can be unavailable; the pin then lasts until the page reloads. */
  }
  window.dispatchEvent(new CustomEvent(EVENT, { detail: projectId }));
}

/** The pins for one project, kept in step across every component showing them. */
export function usePinnedRoutes(projectId: string): {
  pins: readonly PinnedRoute[];
  ready: boolean;
  toggle: (route: PinnedRoute) => void;
  remove: (subjectId: string) => void;
} {
  const [pins, setPins] = React.useState<readonly PinnedRoute[]>([]);
  const [ready, setReady] = React.useState(false);

  React.useEffect(() => {
    const sync = (): void => setPins(read(projectId));
    sync();
    setReady(true);
    window.addEventListener(EVENT, sync);
    window.addEventListener('storage', sync);
    return () => {
      window.removeEventListener(EVENT, sync);
      window.removeEventListener('storage', sync);
    };
  }, [projectId]);

  const toggle = React.useCallback(
    (route: PinnedRoute) => {
      const current = read(projectId);
      write(
        projectId,
        current.some((pin) => pin.subjectId === route.subjectId)
          ? current.filter((pin) => pin.subjectId !== route.subjectId)
          : [...current, route],
      );
    },
    [projectId],
  );

  const remove = React.useCallback(
    (subjectId: string) => {
      write(
        projectId,
        read(projectId).filter((pin) => pin.subjectId !== subjectId),
      );
    },
    [projectId],
  );

  return { pins, ready, toggle, remove };
}

/** Pins or unpins one route, so it is listed on the overview. */
export function PinRouteButton({
  projectId,
  route,
}: {
  projectId: string;
  route: PinnedRoute;
}): React.JSX.Element {
  const { pins, toggle } = usePinnedRoutes(projectId);
  const pinned = pins.some((pin) => pin.subjectId === route.subjectId);

  return (
    <button
      type="button"
      className="pc-bo-nodeaction"
      aria-pressed={pinned}
      onClick={() => toggle(route)}
      title={pinned ? 'Pinned on the overview — click to unpin' : 'Pin to the overview for attention'}
    >
      <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden="true">
        <circle cx="12" cy="12" r="7.5" />
        <circle cx="12" cy="12" r="3" fill={pinned ? 'currentColor' : 'none'} />
        <path d="M12 2.5v2.5M12 19v2.5M2.5 12H5M19 12h2.5" />
      </svg>
      <span className="pc-visually-hidden">
        {pinned ? 'Unpin from the overview' : 'Pin to the overview for attention'}
      </span>
    </button>
  );
}
