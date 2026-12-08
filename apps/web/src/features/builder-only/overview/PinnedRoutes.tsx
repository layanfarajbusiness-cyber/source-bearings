'use client';

import * as React from 'react';

import { usePinnedRoutes } from '../components/pins';

/**
 * The routes this reader pinned from the map, so they are one click away.
 *
 * Renders nothing until pins exist. An empty "pinned" card on every overview
 * would be a section that is almost always blank, and the map already offers
 * the pin where it is useful.
 */
export function PinnedRoutes({
  projectId,
  routesPath,
}: {
  projectId: string;
  routesPath: string;
}): React.JSX.Element | null {
  const { pins, ready, remove } = usePinnedRoutes(projectId);

  if (!ready || pins.length === 0) return null;

  return (
    <section className="pc-bo-card pc-bo-pinned" aria-labelledby="pc-bo-pinned-title">
      <header className="pc-bo-card__head">
        <h2 className="pc-bo-card__title" id="pc-bo-pinned-title">
          Pinned for attention
        </h2>
        <span className="pc-bo-card__meta">Kept in this browser only</span>
      </header>
      <ul className="pc-bo-pinned__list">
        {pins.map((pin) => (
          <li className="pc-bo-pinned__item" key={pin.subjectId}>
            <a
              className="pc-bo-pinned__link"
              href={`${routesPath}?${new URLSearchParams({ route: pin.subjectId, view: 'map' }).toString()}`}
            >
              <code>{pin.label}</code>
              {pin.kind ? <span className="pc-bo-pinned__kind">{pin.kind}</span> : null}
            </a>
            <button
              type="button"
              className="pc-bo-pinned__remove"
              onClick={() => remove(pin.subjectId)}
              aria-label={`Unpin ${pin.label}`}
              title="Unpin"
            >
              ×
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}
