'use client';

import * as React from 'react';

/**
 * The map's scrolling frame, opened on the selected route.
 *
 * A map wider than its column scrolls, and a scroller opens at its left edge —
 * which, for a map drawn around a centre line, is the one place the selected
 * route is not. So once the frame is laid out it is scrolled to put the
 * focused card in the middle. Nothing else moves, and without script the map
 * still renders and still scrolls; it just opens at the edge.
 */
export function MapViewport({ children }: { children: React.ReactNode }): React.JSX.Element {
  const frame = React.useRef<HTMLDivElement | null>(null);

  React.useEffect(() => {
    const element = frame.current;
    const focused = element?.querySelector<HTMLElement>('[aria-current="true"]');
    if (!element || !focused || element.scrollWidth <= element.clientWidth) return;

    const frameBox = element.getBoundingClientRect();
    const focusBox = focused.getBoundingClientRect();
    element.scrollLeft += focusBox.left + focusBox.width / 2 - (frameBox.left + frameBox.width / 2);
  }, []);

  return (
    <div className="pc-rw-map__canvas" ref={frame}>
      {children}
    </div>
  );
}
